"""Real-question research benchmark over frozen pools of real public material.

A case freezes what live collectors returned for a real product question, so
every agent version later searches the same material with its own queries.
Gold labels are written per case (reviewed by a person before they count), an
LLM judge only maps run observations to those labels, and the existing strict
scorer checks grounding, citations, independence and verdicts.

Nothing here calls a model. Building a pool performs live source requests.
"""

import hashlib
import json
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import Field, ValidationError, model_validator

from . import quality_eval as q

CASE_PROTOCOL = "research-benchmark-case-v1"
QUESTIONS_PROTOCOL = "research-benchmark-questions-v1"
RESULT_PROTOCOL = "research-benchmark-run-v1"
REPORT_PROTOCOL = "research-benchmark-report-v1"
COMPARE_PROTOCOL = "research-benchmark-comparison-v1"
DEFAULT_SUITE = Path(__file__).resolve().parents[2] / "benchmarks" / "research-real-v1"
DISCOVERY_METHOD = "frozen_benchmark_corpus"
PAGE_SIZE = 10
MAX_PAGES = 3
METRICS = (
    "critical_fact_recall",
    "critical_counterevidence_recall",
    "annotated_claim_precision",
    "citation_accuracy",
    "independence_accuracy",
    "verdict_accuracy",
    "direct_feedback_accuracy",
)
Split = Literal["development", "holdout"]
Language = Literal["zh", "en"]
Query = Annotated[str, Field(min_length=1, max_length=200)]


class BenchmarkError(ValueError):
    """A benchmark file or comparison does not satisfy its contract."""


class Market(q.Contract):
    language: Language
    region: Annotated[str, Field(min_length=2, max_length=8)] | None = None
    priority: Annotated[int, Field(ge=1, le=8)] = 1


class Question(q.Contract):
    id: q.Identifier
    split: Split
    objective: q.Text
    input_kind: Literal["idea", "question"] = "idea"
    language: Language
    markets: list[Market] | None = Field(default=None, max_length=8)
    source_ids: list[q.Identifier] = Field(min_length=1, max_length=6)
    # Builder queries only decide which real material enters the frozen pool.
    # The agent under test writes its own queries against that pool.
    queries: dict[q.Identifier, list[Query]]
    notes: str = ""

    @model_validator(mode="after")
    def sources(self):
        if set(self.queries) != set(self.source_ids) or any(
            not 1 <= len(items) <= 8 for items in self.queries.values()
        ):
            raise ValueError("Each source needs one to eight builder queries")
        return self


class QuestionSet(q.Contract):
    protocol: Literal["research-benchmark-questions-v1"]
    version: q.Identifier
    provenance: q.Text
    questions: list[Question] = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def unique(self):
        if len({item.id for item in self.questions}) != len(self.questions):
            raise ValueError("Question ids must be unique")
        return self


class PoolEvidence(q.Contract):
    id: q.Identifier
    role: Literal["snippet", "original"]
    independent_group: q.Identifier
    direct_feedback: bool = False
    # Exactly what the live collector returned; replay serves it unchanged.
    raw: dict[str, Any]

    @model_validator(mode="after")
    def text(self):
        if not isinstance(self.raw.get("text"), str) or not self.raw["text"].strip():
            raise ValueError("Pool evidence needs text")
        if not isinstance(self.raw.get("url"), str):
            raise ValueError("Pool evidence needs a URL")  # noqa: TRY004
        return self

    @property
    def body(self):
        return self.raw["text"]


class PoolDocument(q.Contract):
    id: q.Identifier
    source_id: q.Identifier
    url: Annotated[str, Field(min_length=1, max_length=4000)]
    candidate: dict[str, Any]
    discovered_by: list[Query] = Field(min_length=1, max_length=64)
    evidence: list[PoolEvidence] = Field(max_length=200)
    extract_status: q.Identifier


class Labels(q.Contract):
    status: Literal["draft_model", "draft_human", "reviewed"]
    reviewer: q.Identifier
    annotation: q.Text
    facts: list[q.Fact] = Field(min_length=1, max_length=32)
    accepted_verdicts: list[q.Verdict] = Field(min_length=1, max_length=4)
    direct_feedback_sufficient: bool


class BenchmarkCase(q.Contract):
    protocol: Literal["research-benchmark-case-v1"]
    id: q.Identifier
    question: Question
    built_at: q.Identifier
    build_log: list[dict[str, Any]] = Field(max_length=512)
    documents: list[PoolDocument] = Field(min_length=1, max_length=200)
    labels: Labels | None = None

    @model_validator(mode="after")
    def identities(self):
        if self.id != self.question.id:
            raise ValueError("Case id must equal its question id")
        evidence = {}
        urls = set()
        for document in self.documents:
            if document.source_id not in self.question.source_ids:
                raise ValueError("Pool document source is outside the question")
            if (document.source_id, document.url) in urls:
                raise ValueError("Duplicate pool document")
            urls.add((document.source_id, document.url))
            for item in document.evidence:
                if item.id in evidence:
                    raise ValueError("Pool evidence ids must be unique")
                evidence[item.id] = item
        if self.labels:
            for fact in self.labels.facts:
                if not set(fact.evidence_ids) <= evidence.keys():
                    raise ValueError(f"Fact {fact.id} cites evidence outside the pool")
                if set(fact.support_quotes) != set(fact.evidence_ids) or any(
                    quote not in evidence[key].body
                    for key, quote in fact.support_quotes.items()
                ):
                    raise ValueError(
                        f"Fact {fact.id} needs an exact support quote from each cited item"
                    )
            if len({fact.id for fact in self.labels.facts}) != len(self.labels.facts):
                raise ValueError("Fact ids must be unique")
        return self

    def evidence_index(self):
        return {item.id: item for doc in self.documents for item in doc.evidence}


def digest(value):
    return hashlib.sha256(q._canonical(value).encode("ascii")).hexdigest()


def read_json(path):
    value = q._read(Path(path))
    return value


def load_questions(path):
    try:
        return QuestionSet.model_validate(read_json(path))
    except ValidationError as error:
        raise BenchmarkError(f"Invalid question set {path}: {error}") from None


def load_case(path):
    try:
        return BenchmarkCase.model_validate(read_json(path))
    except ValidationError as error:
        raise BenchmarkError(f"Invalid benchmark case {path}: {error}") from None


def load_suite(directory=DEFAULT_SUITE):
    directory = Path(directory)
    cases = sorted((directory / "cases").glob("*.json"))
    if not cases:
        raise BenchmarkError(f"No benchmark cases under {directory / 'cases'}")
    return [load_case(path) for path in cases]


def case_hashes(case):
    pool = [doc.model_dump() for doc in case.documents]
    return {
        "question_sha256": digest(case.question.model_dump()),
        "pool_sha256": digest(pool),
        "labels_sha256": digest(case.labels.model_dump()) if case.labels else None,
    }


def write_case(case, directory):
    path = Path(directory) / "cases" / f"{case.id}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(case.model_dump(), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return path


# --- Frozen corpus replay ----------------------------------------------------


_WORD = re.compile(r"[a-z0-9][a-z0-9+#.\-]*")
_CJK = re.compile(r"[㐀-鿿]+")


def tokens(text):
    lowered = (text or "").lower()
    words = {item.strip(".-") for item in _WORD.findall(lowered)}
    # Keep compounds such as "read-later" and also their parts.
    words |= {part for item in words for part in re.split(r"[-.]", item)}
    result = {item for item in words if len(item) >= 2}
    for run in _CJK.findall(lowered):
        result.update(run[i : i + 2] for i in range(max(1, len(run) - 1)))
    return result


class FrozenCorpus:
    """Drop-in for ``sources.deep.collect_page`` that serves one frozen pool.

    Discovery ranks this pool's documents for the agent's own query; extraction
    returns the recorded originals. Unknown URLs fail like an unavailable page,
    so the agent cannot reach live material during a benchmark run.
    """

    def __init__(self, case):
        self.case = case
        self.log = []
        self._index = [
            (
                doc,
                tokens(doc.candidate.get("title", "")),
                tokens(
                    " ".join(
                        [doc.candidate.get("snippet", "") or ""]
                        + [item.body for item in doc.evidence]
                    )
                ),
            )
            for doc in case.documents
        ]

    def _coverage(self, body):
        return {
            "body": body,
            "replies": body,
            "scope": "Frozen benchmark pool; live sources are not contacted",
        }

    def discover(self, source_id, request, saved):
        page = (saved or {}).get("page", 1)
        if type(page) is not int or not 1 <= page <= MAX_PAGES:
            return {
                "status": "failed",
                "error": "Invalid frozen corpus page",
                "evidence": [],
                "warnings": [],
                "coverage": self._coverage("unavailable"),
            }
        wanted = tokens(request.get("query", ""))
        ranked = []
        for order, (doc, title, body) in enumerate(self._index):
            if doc.source_id != source_id:
                continue
            score = 3 * len(wanted & title) + len(wanted & body)
            if score:
                ranked.append((-score, order, doc))
        ranked.sort(key=lambda row: (row[0], row[1]))
        window = ranked[(page - 1) * PAGE_SIZE : page * PAGE_SIZE]
        candidates = [
            {
                **doc.candidate,
                "language": request["language"],
                "discoveryMethod": DISCOVERY_METHOD,
            }
            for _, _, doc in window
        ]
        result: dict[str, Any] = {
            "status": "available" if candidates else "empty",
            "candidates": candidates,
            "coverage": {
                "body": "unknown",
                "replies": "unknown",
                "scope": "Frozen benchmark pool ranked by term overlap",
            },
            "warnings": [],
        }
        if page < MAX_PAGES and len(ranked) > page * PAGE_SIZE:
            result["continuation"] = {"page": page + 1}
        return result

    def extract(self, source_id, request):
        url = request.get("url") or (request.get("urls") or [None])[0]
        doc = next(
            (
                item
                for item in self.case.documents
                if item.source_id == source_id and item.url == url
            ),
            None,
        )
        if doc is None or not doc.evidence:
            return {
                "status": "failed",
                "error": "Not in the frozen benchmark pool",
                "evidence": [],
                "warnings": [],
                "coverage": self._coverage("unavailable"),
            }
        originals = [
            dict(item.raw, language=request["language"])
            for item in doc.evidence
            if item.role == "original"
        ]
        return {
            "status": "available" if originals else "empty",
            "evidence": originals,
            "coverage": self._coverage("full"),
            "warnings": [],
        }

    def __call__(self, source_id, owner, request, saved=None, *, collector=None):
        kind = request.get("kind") if isinstance(request, dict) else None
        if source_id not in self.case.question.source_ids or kind not in (
            "discover",
            "extract",
            "replies",
        ):
            result = {
                "status": "failed",
                "error": "Source is outside the frozen benchmark pool",
                "evidence": [],
                "warnings": [],
                "coverage": self._coverage("unavailable"),
            }
        elif kind == "discover":
            result = self.discover(source_id, request, saved)
        else:
            result = self.extract(source_id, request)
        self.log.append(
            {
                "source_id": source_id,
                "kind": kind,
                "query": request.get("query") if isinstance(request, dict) else None,
                "url": request.get("url") if isinstance(request, dict) else None,
                "page": (saved or {}).get("page", 1) if kind == "discover" else None,
                "status": result["status"],
                "returned": len(result.get("candidates", result.get("evidence", []))),
            }
        )
        return result


# --- Building a pool from live sources ---------------------------------------


def build_case(
    question,
    owner_id,
    *,
    collect,
    collector_for,
    documents_per_query=4,
    max_items_per_document=20,
    max_text_chars=6000,
    now=None,
):
    """Collect real material once with the app's own collectors; no model calls."""
    documents, log = [], []
    seen: dict[tuple[str, str], dict[str, Any]] = {}
    for source_id in question.source_ids:
        for query in question.queries[source_id]:
            request = {
                "kind": "discover",
                "query": query,
                "language": question.language,
            }
            try:
                result = collect(
                    source_id,
                    owner_id,
                    request,
                    None,
                    collector=collector_for(source_id, "discover"),
                )
            except Exception as error:  # noqa: BLE001 - recorded, never hidden
                result = {"status": "failed", "error": type(error).__name__}
            candidates = [
                item
                for item in result.get("candidates", [])
                if isinstance(item, dict) and isinstance(item.get("url"), str)
            ]
            log.append(
                {
                    "source_id": source_id,
                    "kind": "discover",
                    "query": query,
                    "status": result.get("status"),
                    "error": result.get("error"),
                    "candidates": len(candidates),
                }
            )
            for candidate in candidates[:documents_per_query]:
                key = (source_id, candidate["url"])
                if key in seen:
                    seen[key]["discovered_by"].append(query)
                    continue
                seen[key] = {
                    "candidate": candidate,
                    "discovered_by": [query],
                    "source_id": source_id,
                }
    for index, (key, entry) in enumerate(seen.items()):
        source_id, url = key
        doc_id = f"d{index + 1:03d}"
        items: list[dict[str, Any]] = []
        status, saved = "empty", None
        for _ in range(MAX_PAGES):
            try:
                result = collect(
                    source_id,
                    owner_id,
                    {"kind": "extract", "url": url, "language": question.language},
                    saved,
                    collector=collector_for(source_id, "extract"),
                )
            except Exception as error:  # noqa: BLE001 - recorded, never hidden
                result = {"status": "failed", "error": type(error).__name__}
            status = result.get("status", "failed")
            items.extend(
                item
                for item in result.get("evidence", [])
                if isinstance(item, dict)
                and isinstance(item.get("text"), str)
                and item["text"].strip()
            )
            saved = result.get("continuation")
            if not saved or len(items) >= max_items_per_document:
                break
        log.append(
            {
                "source_id": source_id,
                "kind": "extract",
                "url": url,
                "status": status,
                "error": result.get("error"),
                "items": len(items),
            }
        )
        evidence = []
        snippet = entry["candidate"].get("snippet")
        if isinstance(snippet, str) and snippet.strip():
            evidence.append(
                PoolEvidence(
                    id=f"{doc_id}:s",
                    role="snippet",
                    independent_group=f"{doc_id}:0",
                    raw={
                        "url": url,
                        "title": entry["candidate"].get("title", ""),
                        "text": snippet[:max_text_chars],
                    },
                )
            )
        for number, item in enumerate(items[:max_items_per_document]):
            raw = {**item, "text": item["text"][:max_text_chars]}
            evidence.append(
                PoolEvidence(
                    id=f"{doc_id}:{number}",
                    role="original",
                    # Default: the opening post shares its snippet's origin and
                    # each reply is a separate voice. Labelers may merge groups.
                    independent_group=f"{doc_id}:{number}",
                    raw=raw,
                )
            )
        documents.append(
            PoolDocument(
                id=doc_id,
                source_id=source_id,
                url=url,
                candidate={
                    k: v
                    for k, v in entry["candidate"].items()
                    if k not in ("language", "discoveryMethod")
                },
                discovered_by=entry["discovered_by"],
                evidence=evidence,
                extract_status=status,
            )
        )
    if not documents:
        raise BenchmarkError(f"No real material was collected for {question.id}")
    return BenchmarkCase(
        protocol="research-benchmark-case-v1",
        id=question.id,
        question=question,
        built_at=(now or datetime.now(UTC)).isoformat(timespec="seconds"),
        build_log=log,
        documents=documents,
    )


# --- Scoring a run against reviewed labels -----------------------------------


def _material_index(case):
    by_pair: dict[tuple[str, str], str] = {}
    by_url: dict[str, set[str]] = {}
    for item in case.evidence_index().values():
        url_hash = q._hash(item.raw["url"])
        by_pair[(url_hash, item.body)] = item.id
        by_url.setdefault(url_hash, set()).add(item.id)
    return by_pair, by_url


def map_materials(case, bundle):
    """Translate run material ids to pool ids by exact URL and text."""
    by_pair, by_url = _material_index(case)
    mapping, unmatched = {}, []
    for material in bundle["materials"]:
        key = (material["source_url_sha256"], material["text"])
        pool_id = by_pair.get(key)
        if pool_id is None:
            candidates = by_url.get(material["source_url_sha256"], set())
            pool_id = next(iter(candidates)) if len(candidates) == 1 else None
        if pool_id is None:
            unmatched.append(material["id"])
        else:
            mapping[material["id"]] = pool_id
    return mapping, unmatched


def observations(bundle):
    return [
        {
            "ref": item["ref"],
            "sha256": item["sha256"],
            "statement": item["data"]["statement"],
            "evidence_id": item["data"]["citation"]["evidenceId"],
            "quote": item["data"]["citation"]["quote"],
            "start": item["data"]["citation"]["start"],
            "end": item["data"]["citation"]["end"],
            "independent_keys": item["data"].get("independentKeys", []),
        }
        for item in bundle["observations"]
    ]


def _direct_feedback(bundle):
    materials = {item["id"]: item for item in bundle["materials"]}
    scopes = [
        scope
        for scope in bundle["evaluation"]["data"]["scopes"]
        if scope["hypothesis"]["requiresDirectFeedback"]
    ]
    if not scopes:
        return None
    return all(
        any(
            materials.get(item["citation"]["evidenceId"], {}).get(
                "direct_feedback_recorded"
            )
            for item in scope["observations"]
        )
        for scope in scopes
    )


def score_run(case, record, mappings):
    """Score one saved run with judge (or human) observation-to-fact mappings."""
    if case.labels is None:
        raise BenchmarkError(f"Case {case.id} has no labels")
    bundle = record.get("bundle")
    if not bundle or bundle.get("evaluation") is None:
        return {"status": "no_evaluation", "run_status": record.get("status")}
    material_map, unmatched_materials = map_materials(case, bundle)
    pool = case.evidence_index()
    facts = {fact.id: fact for fact in case.labels.facts}
    grouped: dict[str, list] = {}
    order = []
    for item in observations(bundle):
        fact_id = mappings.get(item["ref"])
        if fact_id is not None and fact_id not in facts:
            raise BenchmarkError(f"Mapping for {item['ref']} names unknown fact")
        key = fact_id or "unmapped:" + item["ref"]
        if key not in grouped:
            grouped[key] = []
            order.append(key)
        grouped[key].append(
            {
                "evidence_id": material_map.get(
                    item["evidence_id"], "unmatched:" + item["evidence_id"]
                ),
                "quote": item["quote"],
                "start": item["start"],
                "end": item["end"],
            }
        )
    statements = {item["ref"]: item["statement"] for item in observations(bundle)}
    findings = [
        {
            "fact_id": key,
            "statement": facts[key].statement
            if key in facts
            else statements[key.split(":", 1)[1]],
            # Several observations of one fact merge into one finding, so
            # corroboration is not penalized as a duplicate claim.
            "citations": grouped[key][:16],
        }
        for key in order
    ]
    independent = set()
    for item in observations(bundle):
        independent.update(item["independent_keys"])
    value = bundle["evaluation"]["data"]
    output = q.Output.model_validate(
        {
            "findings": findings[:64],
            "verdict": value["opportunity"]
            if value["opportunity"] != "unknown"
            else "insufficient",
            "independent_source_count": len(independent),
            "direct_feedback_sufficient": _direct_feedback(bundle),
        }
    )
    used = {key for fact in case.labels.facts for key in fact.evidence_ids} | {
        citation["evidence_id"]
        for rows in grouped.values()
        for citation in rows
        if citation["evidence_id"] in pool
    }
    scored_case = q.ResearchCase(
        id=case.id,
        question=case.question.objective,
        annotation=case.labels.annotation,
        evidence=[
            q.Evidence(
                id=key,
                text=pool[key].body,
                independent_group=pool[key].independent_group,
                direct_feedback=pool[key].direct_feedback,
            )
            for key in sorted(used)
        ][:64],
        facts=case.labels.facts,
        accepted_verdicts=case.labels.accepted_verdicts,
        direct_feedback_sufficient=case.labels.direct_feedback_sufficient,
    )
    score = q.score_output(scored_case, output)
    return {
        "status": "scored",
        "score": score,
        "normalized_output": output.model_dump(),
        "unmatched_materials": unmatched_materials,
        "observations": len(statements),
        "mapped_observations": sum(1 for ref in statements if mappings.get(ref)),
    }


def _mean(values):
    measured = [value for value in values if value is not None]
    return (
        (round(sum(measured) / len(measured), 6), len(measured))
        if measured
        else (
            None,
            0,
        )
    )


def _aggregate(rows):
    result: dict[str, Any] = {}
    for name in METRICS:
        mean, count = _mean(
            [row["score"]["metrics"][name] for row in rows if row.get("score")]
        )
        result[name] = {"mean": mean, "measured_cases": count}
    result["cases_meeting_all_criteria"] = sum(
        1 for row in rows if row.get("score", {}).get("meets_case_criteria")
    )
    result["scored_cases"] = sum(1 for row in rows if row.get("score"))
    return result


def _usage(record):
    summary = (record.get("bundle") or {}).get("calls", {}).get("summary")
    return summary if isinstance(summary, dict) else None


def report(cases, records, judgments, *, config_id):
    """Aggregate per-case scores; only reviewed labels count as official."""
    by_case = {case.id: case for case in cases}
    rows = []
    for record in records:
        case = by_case.get(record["case_id"])
        if case is None:
            raise BenchmarkError(f"Run record for unknown case {record['case_id']}")
        row = {
            "case_id": case.id,
            "split": case.question.split,
            "label_status": case.labels.status if case.labels else None,
            **case_hashes(case),
            "run_status": record.get("status"),
            "run_stage": record.get("stage"),
            "run_error": record.get("error"),
            "usage": _usage(record),
        }
        if case.labels is not None:
            judged = judgments.get(case.id, {})
            row.update(score_run(case, record, judged.get("mappings", {})))
            row["judge"] = judged.get("judge")
        else:
            row["status"] = "unlabeled"
        rows.append(row)
    official = [row for row in rows if row["label_status"] == "reviewed"]
    provisional = [
        row for row in rows if row["label_status"] in ("draft_model", "draft_human")
    ]
    splits = {
        split: _aggregate([row for row in official if row["split"] == split])
        for split in ("development", "holdout")
    }
    return {
        "protocol": REPORT_PROTOCOL,
        "config_id": config_id,
        "cases": rows,
        "official": {
            "status": "measured"
            if any(r.get("score") for r in official)
            else "not_measured",
            "label_basis": "reviewed labels only",
            **splits,
        },
        "provisional": {
            "status": "measured"
            if any(r.get("score") for r in provisional)
            else "not_measured",
            "label_basis": "draft labels; not a quality claim",
            "all": _aggregate(provisional),
        },
        "limitations": [
            "Judge mappings decide semantic equivalence; grounding, citations and verdicts are checked deterministically.",
            "Frozen pools fix the material, not the live web; results show agent behavior on this material only.",
            "Draft labels are excluded from official aggregates until a person reviews them.",
        ],
    }


def compare(base, candidate):
    """Paired per-case comparison of two reports on identical cases and labels."""
    if (
        base.get("protocol") != REPORT_PROTOCOL
        or candidate.get("protocol") != REPORT_PROTOCOL
    ):
        raise BenchmarkError("Both inputs must be benchmark reports")
    keys = ("question_sha256", "pool_sha256", "labels_sha256")
    left = {row["case_id"]: row for row in base["cases"]}
    right = {row["case_id"]: row for row in candidate["cases"]}
    pairs, excluded = [], []
    for case_id in sorted(left.keys() & right.keys()):
        a, b = left[case_id], right[case_id]
        if any(a[key] != b[key] for key in keys):
            excluded.append({"case_id": case_id, "reason": "case_or_labels_changed"})
        elif not (a.get("score") and b.get("score")):
            excluded.append({"case_id": case_id, "reason": "not_scored_in_both"})
        else:
            pairs.append((a, b))
    for case_id in sorted(left.keys() ^ right.keys()):
        excluded.append({"case_id": case_id, "reason": "present_in_one_report"})

    def summary(rows):
        result = {}
        for name in METRICS:
            deltas = []
            for a, b in rows:
                x, y = a["score"]["metrics"][name], b["score"]["metrics"][name]
                if x is not None and y is not None:
                    deltas.append(round(y - x, 6))
            result[name] = {
                "paired_cases": len(deltas),
                "mean_delta": _mean(deltas)[0],
                "improved": sum(1 for d in deltas if d > 0),
                "regressed": sum(1 for d in deltas if d < 0),
                "unchanged": sum(1 for d in deltas if d == 0),
            }
        return result

    groups = {}
    for status in ("reviewed", "draft"):
        for split in ("development", "holdout"):
            rows = [
                (a, b)
                for a, b in pairs
                if a["split"] == split
                and (a["label_status"] == "reviewed") == (status == "reviewed")
            ]
            groups[f"{status}:{split}"] = summary(rows)
    return {
        "protocol": COMPARE_PROTOCOL,
        "base_config": base["config_id"],
        "candidate_config": candidate["config_id"],
        "paired_cases": len(pairs),
        "groups": groups,
        "per_case": [
            {
                "case_id": a["case_id"],
                "split": a["split"],
                "label_status": a["label_status"],
                "deltas": {
                    name: (
                        None
                        if a["score"]["metrics"][name] is None
                        or b["score"]["metrics"][name] is None
                        else round(
                            b["score"]["metrics"][name] - a["score"]["metrics"][name], 6
                        )
                    )
                    for name in METRICS
                },
                "usage": {"base": a.get("usage"), "candidate": b.get("usage")},
            }
            for a, b in pairs
        ],
        "excluded": excluded,
        "interpretation": "Paired deltas on the same frozen material and labels. Reviewed holdout cases are the basis for a quality claim; development cases may have informed changes.",
    }


def calibrate(pairs):
    """Agreement between judge and human mappings over the same observations."""
    labels: list[tuple[str, str]] = []
    confusion: dict[str, dict[str, int]] = {}
    disagreements: list[dict[str, str]] = []
    matches = 0
    for case_id, judge, human in pairs:
        for ref in sorted(human):
            if ref not in judge:
                raise BenchmarkError(f"Judge mapping misses {case_id}/{ref}")
            a, b = judge[ref] or "none", human[ref] or "none"
            labels.append((a, b))
            matches += a == b
            confusion.setdefault(b, {}).setdefault(a, 0)
            confusion[b][a] += 1
            if a != b:
                disagreements.append(
                    {"case_id": case_id, "observation_ref": ref, "judge": a, "human": b}
                )
    total = len(labels)
    if not total:
        raise BenchmarkError("No overlapping observations to calibrate")
    observed = matches / total
    categories = {item for pair in labels for item in pair}
    expected = sum(
        (sum(1 for a, _ in labels if a == c) / total)
        * (sum(1 for _, b in labels if b == c) / total)
        for c in categories
    )
    kappa = 1.0 if expected == 1 else (observed - expected) / (1 - expected)
    return {
        "protocol": "research-benchmark-judge-calibration-v1",
        "observations": total,
        "agreement": round(observed, 6),
        "cohen_kappa": round(kappa, 6),
        "accept_judge": total >= 50 and kappa >= 0.8,
        "acceptance_rule": "At least 50 human-mapped observations and Cohen's kappa >= 0.8.",
        "confusion_human_to_judge": confusion,
        "disagreements": disagreements,
    }
