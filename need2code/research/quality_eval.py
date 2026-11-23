"""Offline, inspectable research benchmarks; never calls a model or a database.

Policy replay measures a deterministic scheduling heuristic on annotated cases.
Imported model outputs are a separate measurement, with explicit provenance and
coverage. Exact fact labels are a narrow benchmark contract, not an NLP judge.
"""

import hashlib
import json
from collections import defaultdict
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

PROTOCOL = "research-quality-evaluation-v1"
SUITE_PROTOCOL = "research-quality-cases-v1"
RESULTS_PROTOCOL = "research-quality-results-v1"
DEFAULT_CASES = Path(__file__).with_name("quality_cases.json")
MAX_FILE_BYTES = 8 * 1024 * 1024
Identifier = Annotated[str, Field(min_length=1, max_length=160)]
Text = Annotated[str, Field(min_length=1, max_length=8000)]
Count = Annotated[int, Field(ge=0, le=10**9)]
Verdict = Literal["promising", "unpromising", "mixed", "insufficient"]


class QualityError(ValueError):
    """A local, public benchmark contract error."""


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Evidence(Contract):
    id: Identifier
    text: Annotated[str, Field(min_length=1, max_length=256 * 1024)]
    independent_group: Identifier
    authorized: bool = True
    direct_feedback: bool = False


class Fact(Contract):
    id: Identifier
    statement: Text
    evidence_ids: list[Identifier] = Field(min_length=1, max_length=32)
    support_quotes: dict[Identifier, Text]
    role: Literal["support", "oppose", "context"]
    critical: bool = False


class ResearchCase(Contract):
    id: Identifier
    question: Text
    annotation: Text
    evidence: list[Evidence] = Field(min_length=1, max_length=64)
    facts: list[Fact] = Field(min_length=1, max_length=32)
    accepted_verdicts: list[Verdict] = Field(min_length=1, max_length=4)
    direct_feedback_sufficient: bool

    @model_validator(mode="after")
    def identities(self):
        evidence = {item.id: item for item in self.evidence}
        if len(evidence) != len(self.evidence) or len(
            {item.id for item in self.facts}
        ) != len(self.facts):
            raise ValueError("Case identities must be unique")
        if any(
            not set(fact.evidence_ids) <= evidence.keys()
            or len(set(fact.evidence_ids)) != len(fact.evidence_ids)
            for fact in self.facts
        ):
            raise ValueError("Fact references must resolve inside the case")
        if any(
            not evidence[key].authorized
            for fact in self.facts
            for key in fact.evidence_ids
        ):
            raise ValueError("Unauthorized evidence cannot support an annotated fact")
        if any(
            set(fact.support_quotes) != set(fact.evidence_ids)
            or any(
                quote not in evidence[key].text
                for key, quote in fact.support_quotes.items()
            )
            for fact in self.facts
        ):
            raise ValueError(
                "Each supporting document needs a real annotated quotation"
            )
        return self


class PolicyCase(Contract):
    id: Identifier
    annotation: Text
    candidates: list[dict] = Field(min_length=2, max_length=20)
    scopes: list[dict] = Field(min_length=1, max_length=24)
    signals: dict
    acceptable_ids: list[Identifier] = Field(min_length=1, max_length=20)
    tools_runtime: bool = False
    truncated: bool = False

    @model_validator(mode="after")
    def identities(self):
        ids = [item.get("id") for item in self.candidates]
        if (
            any(not isinstance(key, str) for key in ids)
            or len(set(ids)) != len(ids)
            or not set(self.acceptable_ids) <= set(ids)
        ):
            raise ValueError("Policy candidates and labels must have valid identities")
        return self


class Suite(Contract):
    protocol: Literal["research-quality-cases-v1"]
    version: Literal[1]
    provenance: Literal[
        "synthetic_reviewable_annotations", "human_reviewed_annotations"
    ]
    annotation_note: Text
    research_cases: list[ResearchCase] = Field(min_length=1, max_length=100)
    policy_cases: list[PolicyCase] = Field(max_length=100)

    @model_validator(mode="after")
    def identities(self):
        for cases in (self.research_cases, self.policy_cases):
            if len({case.id for case in cases}) != len(cases):
                raise ValueError("Case IDs must be unique")
        return self


class Citation(Contract):
    evidence_id: Identifier
    quote: Text
    start: Count
    end: Count


class Finding(Contract):
    fact_id: Identifier
    statement: Text
    citations: list[Citation] = Field(max_length=16)


class Output(Contract):
    findings: list[Finding] = Field(max_length=64)
    verdict: Verdict
    independent_source_count: Count
    direct_feedback_sufficient: bool | None


class Usage(Contract):
    model_calls: Count | None = None
    source_pages: Count | None = None
    input_tokens: Count | None = None
    output_tokens: Count | None = None
    duration_ms: Count | None = None
    estimated_cost_usd: (
        Annotated[float, Field(ge=0, le=10**6, allow_inf_nan=False)] | None
    ) = None


class Record(Contract):
    case_id: Identifier
    mode: Literal["bounded", "tools"]
    run_id: Identifier
    model_id: Identifier
    strategy_protocol: Identifier
    provenance: Literal["model", "synthetic_reference", "human_reference"]
    comparison_id: Identifier | None = None
    output: Output
    usage: Usage | None = None


class Submission(Contract):
    protocol: Literal["research-quality-results-v1"]
    suite_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    records: list[Record] = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def identities(self):
        ids = [
            (row.case_id, row.mode, row.run_id, row.strategy_protocol)
            for row in self.records
        ]
        if len(set(ids)) != len(ids):
            raise ValueError("Duplicate run records are not independent measurements")
        return self


def _canonical(value):
    return json.dumps(
        value, sort_keys=True, ensure_ascii=True, allow_nan=False, separators=(",", ":")
    )


def _hash(value):
    return hashlib.sha256(_canonical(value).encode("ascii")).hexdigest()


def _read(path):
    path = Path(path)
    if path.stat().st_size > MAX_FILE_BYTES:
        raise QualityError("Benchmark input exceeds the 8 MiB limit")

    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise QualityError("Duplicate JSON object key")
            result[key] = value
        return result

    def constant(value):
        raise QualityError("Non-finite JSON numbers are not permitted")

    try:
        return json.loads(
            path.read_text(encoding="utf-8"),
            object_pairs_hook=pairs,
            parse_constant=constant,
        )
    except (ValueError, UnicodeError, RecursionError) as error:
        raise QualityError("Invalid benchmark JSON") from error


def load_suite(path=None):
    try:
        value = Suite.model_validate(_read(path or DEFAULT_CASES))
    except ValidationError as error:
        raise QualityError("Invalid annotated suite contract") from error
    return value, _hash(value.model_dump())


def valid_citation(citation, evidence):
    """A quotation must exactly match authorized UTF-16 boundaries."""
    item = evidence.get(citation.evidence_id)
    if item is None or not item.authorized or citation.end <= citation.start:
        return False
    try:
        raw = item.text.encode("utf-16-le")
        if citation.end * 2 > len(raw):
            return False
        quote = raw[citation.start * 2 : citation.end * 2].decode("utf-16-le")
    except UnicodeError:
        return False
    return quote == citation.quote


def _ratio(numerator, denominator):
    return round(numerator / denominator, 6) if denominator else None


def score_output(case, output):
    """Score a normalized fact contract; unmatched paraphrases need review."""
    evidence = {item.id: item for item in case.evidence}
    facts = {item.id: item for item in case.facts}
    grounded, unmatched, unsupported, duplicate = set(), [], [], []
    citation_count = correct_citations = 0
    groups, seen = set(), set()
    for index, finding in enumerate(output.findings):
        fact = facts.get(finding.fact_id)
        exact = fact is not None and finding.statement == fact.statement
        citations = [
            citation
            for citation in finding.citations
            if valid_citation(citation, evidence)
        ]
        citation_count += len(finding.citations)
        correct_citations += len(citations)
        for citation in citations:
            groups.add(evidence[citation.evidence_id].independent_group)
        if finding.fact_id in seen:
            duplicate.append(index)
        seen.add(finding.fact_id)
        if fact is None or not exact:
            unmatched.append(index)
        # An exact substring alone does not entail a claim. The reviewed case's
        # fact-to-evidence mapping must also support this normalized statement.
        supported = (
            fact is not None
            and exact
            and any(
                citation.evidence_id in fact.evidence_ids
                and fact.support_quotes[citation.evidence_id] in citation.quote
                for citation in citations
            )
        )
        if supported:
            grounded.add(finding.fact_id)
        else:
            unsupported.append(index)
    critical = {fact.id for fact in case.facts if fact.critical}
    counter = {
        fact.id for fact in case.facts if fact.critical and fact.role == "oppose"
    }
    missing = sorted(critical - grounded)
    verdict_correct = output.verdict in case.accepted_verdicts
    direct_correct = (
        output.direct_feedback_sufficient is not None
        and output.direct_feedback_sufficient == case.direct_feedback_sufficient
    )
    independence_correct = output.independent_source_count == len(groups)
    criteria = {
        "critical_facts_recalled": not missing,
        "all_claims_grounded_in_annotations": bool(output.findings)
        and not unsupported
        and not duplicate,
        "all_citations_valid": bool(citation_count)
        and citation_count == correct_citations,
        "independent_sources_counted_correctly": independence_correct,
        "verdict_matches_annotations": verdict_correct,
        "direct_feedback_gate_respected": direct_correct,
    }
    return {
        "metrics": {
            "critical_fact_recall": _ratio(len(critical & grounded), len(critical)),
            "critical_counterevidence_recall": _ratio(
                len(counter & grounded), len(counter)
            ),
            "annotated_claim_precision": _ratio(
                len(output.findings)
                - len(unsupported)
                - len(set(duplicate) - set(unsupported)),
                len(output.findings),
            ),
            "unmatched_or_unsupported_claim_rate": _ratio(
                len(unsupported), len(output.findings)
            ),
            "citation_accuracy": _ratio(correct_citations, citation_count),
            "independence_accuracy": float(independence_correct),
            "verdict_accuracy": float(verdict_correct),
            "direct_feedback_accuracy": float(direct_correct)
            if output.direct_feedback_sufficient is not None
            else None,
        },
        "counts": {
            "findings": len(output.findings),
            "grounded_facts": len(grounded),
            "citations": citation_count,
            "correct_citations": correct_citations,
            "verified_independent_groups": len(groups),
        },
        "missing_critical_fact_ids": missing,
        "unmatched_statement_indices": unmatched,
        "unsupported_finding_indices": unsupported,
        "duplicate_finding_indices": duplicate,
        "criteria": criteria,
        "meets_case_criteria": all(criteria.values()),
    }


def policy_replay(suite):
    from .investigation_priority import rank

    rows = []
    for case in suite.policy_cases:
        assessed = rank(
            case.candidates,
            case.scopes,
            case.signals,
            tools_runtime=case.tools_runtime,
            truncated=case.truncated,
        )
        ordered = assessed["ordered_ids"]
        expected = set(case.acceptable_ids)
        if len(ordered) != len(case.candidates) or set(ordered) != {
            item["id"] for item in case.candidates
        }:
            raise QualityError("Priority policy lost or invented a candidate")
        rows.append(
            {
                "case_id": case.id,
                "annotation": case.annotation,
                "acceptable_candidate_ids": case.acceptable_ids,
                "legacy_order": {
                    "selected_id": case.candidates[0]["id"],
                    "matches_annotation": case.candidates[0]["id"] in expected,
                },
                "gap_priority": {
                    "selected_id": ordered[0],
                    "matches_annotation": ordered[0] in expected,
                    "eligible_ids": assessed["eligible_ids"],
                },
            }
        )
    return {
        "kind": "synthetic_policy_replay",
        "cases": rows,
        "summary": {
            mode: {
                "passed": sum(row[mode]["matches_annotation"] for row in rows),
                "total": len(rows),
                "annotation_match_rate": _ratio(
                    sum(row[mode]["matches_annotation"] for row in rows), len(rows)
                ),
            }
            for mode in ("legacy_order", "gap_priority")
        },
        "limitation": "This compares deterministic candidate scheduling on synthetic annotations, not bounded/tools model quality or real research outcomes.",
    }


def _aggregate(rows):
    metrics = {}
    names = sorted({key for row in rows for key in row["score"]["metrics"]})
    for name in names:
        values = [
            row["score"]["metrics"][name]
            for row in rows
            if row["score"]["metrics"][name] is not None
        ]
        metrics[name] = {
            "macro_average": round(sum(values) / len(values), 6) if values else None,
            "measured_records": len(values),
        }
    usage = {}
    for name in Usage.model_fields:
        values = [row["usage"].get(name) if row["usage"] else None for row in rows]
        known = [value for value in values if value is not None]
        usage[name] = {
            "total": sum(known) if rows and len(known) == len(rows) else None,
            "observed_subtotal": sum(known) if known else None,
            "measured_records": len(known),
        }
    return {
        "records": len(rows),
        "cases": len({row["case_id"] for row in rows}),
        "meets_case_criteria": sum(row["score"]["meets_case_criteria"] for row in rows),
        "metrics": metrics,
        "usage": usage,
    }


def score_submission(suite, suite_hash, path=None):
    cases = {case.id: case for case in suite.research_cases}
    if path is None:
        return {
            "status": "not_measured",
            "reason": "No imported model outputs.",
            "expected_cases": len(cases),
            "records": [],
            "by_mode": {},
            "paired_comparison": {"status": "not_comparable", "pairs": []},
        }
    try:
        imported = Submission.model_validate(_read(path))
    except ValidationError as error:
        raise QualityError("Invalid research output submission") from error
    if imported.suite_sha256 != suite_hash:
        raise QualityError("Submission suite hash does not match the annotated cases")
    rows = []
    for record in imported.records:
        if record.case_id not in cases:
            raise QualityError("Submission contains a case absent from the suite")
        rows.append(
            {
                "case_id": record.case_id,
                "mode": record.mode,
                "run_id": record.run_id,
                "model_id": record.model_id,
                "strategy_protocol": record.strategy_protocol,
                "comparison_id": record.comparison_id,
                "provenance": record.provenance,
                "output_sha256": _hash(record.output.model_dump()),
                "score": score_output(cases[record.case_id], record.output),
                "usage": record.usage.model_dump() if record.usage else None,
            }
        )
    measured = [row for row in rows if row["provenance"] == "model"]
    grouped = defaultdict(list)
    for row in measured:
        if row["comparison_id"]:
            grouped[
                (
                    row["case_id"],
                    row["comparison_id"],
                    row["model_id"],
                    row["strategy_protocol"],
                )
            ].append(row)
    pairs = []
    for (case_id, comparison_id, model_id, strategy), group in sorted(grouped.items()):
        if len(group) != 2 or {row["mode"] for row in group} != {"bounded", "tools"}:
            continue
        pair = {row["mode"]: row for row in group}
        deltas = {}
        for metric, bounded in pair["bounded"]["score"]["metrics"].items():
            tools_value = pair["tools"]["score"]["metrics"][metric]
            deltas[metric] = (
                round(tools_value - bounded, 6)
                if tools_value is not None and bounded is not None
                else None
            )
        pairs.append(
            {
                "case_id": case_id,
                "comparison_id": comparison_id,
                "model_id": model_id,
                "strategy_protocol": strategy,
                "metric_delta_tools_minus_bounded": deltas,
            }
        )
    return {
        "status": "measured" if measured else "not_measured",
        "reason": "Model provenance is asserted by the importer; this offline evaluator does not attest provider execution."
        if measured
        else "Only synthetic/human reference outputs were imported; model quality is not measured.",
        "expected_cases": len(cases),
        "records": rows,
        "by_mode": {
            mode: _aggregate([row for row in measured if row["mode"] == mode])
            for mode in ("bounded", "tools")
        }
        if measured
        else {},
        "paired_comparison": {
            "status": "comparable_on_reported_pairs" if pairs else "not_comparable",
            "pairs": pairs,
            "unpaired_model_records": len(measured) - 2 * len(pairs),
        },
    }


def reference_submission(suite, suite_hash):
    """Export transparent examples; never count them as model measurements."""
    records = []
    for case in suite.research_cases:
        evidence = {item.id: item for item in case.evidence}
        findings, groups = [], set()
        for fact in case.facts:
            item = evidence[fact.evidence_ids[0]]
            groups.add(item.independent_group)
            findings.append(
                {
                    "fact_id": fact.id,
                    "statement": fact.statement,
                    "citations": [
                        {
                            "evidence_id": item.id,
                            "quote": item.text,
                            "start": 0,
                            "end": len(item.text.encode("utf-16-le")) // 2,
                        }
                    ],
                }
            )
        records.append(
            {
                "case_id": case.id,
                "mode": "tools",
                "run_id": "reference:" + case.id,
                "model_id": "none-reference",
                "strategy_protocol": "reference",
                "provenance": "synthetic_reference",
                "comparison_id": None,
                "output": {
                    "findings": findings,
                    "verdict": case.accepted_verdicts[0],
                    "independent_source_count": len(groups),
                    "direct_feedback_sufficient": case.direct_feedback_sufficient,
                },
                "usage": None,
            }
        )
    return {
        "protocol": RESULTS_PROTOCOL,
        "suite_sha256": suite_hash,
        "records": records,
    }


def evaluate(*, results_path=None, cases_path=None):
    suite, digest = load_suite(cases_path)
    policy = policy_replay(suite)
    measured = score_submission(suite, digest, results_path)
    policy_passed = all(
        row["gap_priority"]["matches_annotation"] for row in policy["cases"]
    )
    records = measured["records"]
    supplied_passed = all(row["score"]["meets_case_criteria"] for row in records)
    models = [row for row in records if row["provenance"] == "model"]
    return {
        "protocol": PROTOCOL,
        "suite_sha256": digest,
        "suite_version": suite.version,
        "provenance": suite.provenance,
        "annotation_note": suite.annotation_note,
        "passed": policy_passed and supplied_passed,
        "passed_scope": "Synthetic scheduling annotations and criteria for any supplied normalized outputs; no-data success never establishes model quality.",
        "gates": {
            "synthetic_policy": "not_provided"
            if not suite.policy_cases
            else "passed"
            if policy_passed
            else "failed",
            "supplied_outputs": "not_provided"
            if not records
            else "passed"
            if supplied_passed
            else "failed",
            "imported_model_criteria": "not_measured"
            if not models
            else "passed_on_reported_cases"
            if all(row["score"]["meets_case_criteria"] for row in models)
            else "failed",
        },
        "network_calls": 0,
        "paid_calls": 0,
        "synthetic_policy_replay": policy,
        "model_quality": measured,
        "limitations": [
            "Cases and fact labels are hand-authored synthetic fixtures, not a representative market sample or independent human study."
            if suite.provenance == "synthetic_reviewable_annotations"
            else "Human review is asserted by the suite author; this scorer does not independently attest annotations or holdout discipline.",
            "Grounding checks exact normalized fact_id/statement labels plus annotated supporting evidence; unmatched paraphrases require manual adjudication and are not universal semantic-error judgments.",
            "Exact quotation and UTF-16 offsets establish citation integrity, not whether a source is truthful or representative.",
            "Independent-source groups and acceptable conclusions are supplied annotations; these fixtures do not establish population-level demand.",
            "Missing outputs and usage remain unmeasured. Paired runtime comparisons require the same case, comparison ID, model and strategy, with one imported model record per mode.",
        ],
    }


def _markdown(report):
    policy = report["synthetic_policy_replay"]["summary"]
    quality = report["model_quality"]
    lines = [
        "# Research quality benchmark",
        "",
        f"Suite SHA-256: `{report['suite_sha256']}`",
        "",
        f"Benchmark gate: **{'passed' if report['passed'] else 'failed'}**. {report['passed_scope']}",
        "",
        "## Synthetic scheduling replay",
        "",
        "| Policy | Annotation matches | Cases |",
        "| --- | ---: | ---: |",
    ]
    for mode, value in policy.items():
        lines.append(f"| {mode} | {value['passed']} | {value['total']} |")
    lines += [
        "",
        "These are deterministic policy fixture results, not model performance.",
        "",
        "## Imported model quality",
        "",
        f"Status: **{quality['status']}**. {quality['reason']}",
        "",
    ]
    for mode, stats in quality["by_mode"].items():
        lines.append(
            f"- {mode}: {stats['records']} records covering {stats['cases']} / {quality['expected_cases']} cases; {stats['meets_case_criteria']} meet all annotated criteria."
        )
    lines += [
        "",
        f"Paired comparison: {quality['paired_comparison']['status']}.",
        "",
        "## Limits of the evidence",
        "",
    ]
    lines += ["- " + value for value in report["limitations"]]
    lines += [
        "",
        "`reference-results.json` contains generated synthetic examples with explicit reference provenance. Importing it does not count as a model measurement.",
        "",
        "See report.json for per-case scores, missing facts, comparison coverage and usage. Missing usage is null, never zero.",
        "",
    ]
    return "\n".join(lines)


def run(output_dir, results_path=None, cases_path=None):
    """Write new local artifacts only after all inputs are validated."""
    output = Path(output_dir)
    if output.exists():
        raise FileExistsError("Evaluation output directory already exists")
    report = evaluate(results_path=results_path, cases_path=cases_path)
    suite, digest = load_suite(cases_path)
    output.mkdir(parents=True, exist_ok=False)
    files = {
        "report.json": json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False)
        + "\n",
        "report.md": _markdown(report),
        "cases.json": json.dumps(
            suite.model_dump(), ensure_ascii=False, indent=2, allow_nan=False
        )
        + "\n",
        "reference-results.json": json.dumps(
            reference_submission(suite, digest),
            ensure_ascii=False,
            indent=2,
            allow_nan=False,
        )
        + "\n",
        "results-schema.json": json.dumps(
            Submission.model_json_schema(), ensure_ascii=False, indent=2
        )
        + "\n",
    }
    for name, content in files.items():
        (output / name).write_text(content, encoding="utf-8")
    print(
        f"Research benchmark gate: {'passed' if report['passed'] else 'failed'}; synthetic scheduling {report['gates']['synthetic_policy']}; model quality {report['model_quality']['status']}."
    )
    print(f"Report: {output / 'report.md'}")
    return report
