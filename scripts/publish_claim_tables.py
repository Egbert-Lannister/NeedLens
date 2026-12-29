"""Publish the numeric tables of an already unblinded, registered A/B/C study.

Usage: python scripts/publish_claim_tables.py STUDY_ROOT EMPTY_OUTPUT_DIRECTORY
No worker replay, model, source, question file or answer key is needed.
"""

import argparse
import csv
import hashlib
import io
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts import claim_flow
from scripts import claim_statistics as stats
from scripts import combined_public_results as combined
from scripts import compare_claim_paths as compare
from scripts import score_public_claims as scoring
from scripts.inspect_public_claims import check
from scripts.trace_reference_sources import STAGES


def codes(text):
    return set(text.split())


FLAGS = codes(
    "blind_suspected blind_exposed agent_exposure_signal reference_article long_reference_overlap"
)
DOMAINS = codes("business history_culture institutions science_technology society")
ERRORS = codes(
    "ApiError SourceError ConnectError TimeoutError ValueError JSONDecodeError invalid_response unfinished_response"
)
PLAN = codes("booked invalid_contract query_boundary duplicate not_admitted") | ERRORS
SLOTS = codes("""search_error access_or_seen only_excluded no_leads all_seen invalid_selection
no_selection no_admitted_body verified suspected_disclosure unbound_quote invalid_analysis
rejected no_finding unknown interrupted""")
DECISIONS = codes("""fixed invalid_revision no_verified_trigger incomplete_forecast reorder retain
protected uncertain_gain transfer unresolved_selector not_proposed unbound_trigger
no_public_body_phrase invalid_phrase unsafe_witness invalid_query missing_phrase no_new_term
unapproved_extra_words insufficient_anchors repeated_query other_binding_or_hypothesis""")
TERMINALS = codes("""planning_failed delivery_failed role_guard review_guard abstention_despite_rejection
no_verified_observation only_context directional_but_abstained asserted""")
FORKS = codes("""none different_step different_request same_request_model_output
same_request_search_output same_request_page_output""")
RECEIPT = re.compile(
    r"-|[0-9]{3}/(?:plan|select|discovery|extract|analysis|semantic|fidelity|verified|"
    r"revise|allocation|dispatch|answer|final_audit|delivery)/[0-9a-f]{12}"
)
SOURCES = {
    "id",
    "index",
    "arm",
    "clean_complete",
    "questions",
    "linked_questions",
    "question_sources",
}
SOURCES.update(k + suffix for k in STAGES for suffix in ("", "_questions"))
EXCHANGES = codes("""id index domain set target trigger allocation dispatch search slot lower
upper_displaced leads pages reviewed role in_answer_input cited distinct_host
withdrawal_blocked term_full term_withdrawn""")
EXCHANGES.update(
    prefix + k
    for prefix in ("released_", "used_")
    for k in ("searches", "fetches", "windows", "model_calls", "actions")
)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def load(raw):
    return json.loads(raw, object_pairs_hook=combined.unique)


def checked_report(root, raw):
    report = load(raw)
    key = report["manifest"]
    count = dict(combined.COHORTS.values()).get(key)
    cases = report["cases"]
    check(
        count == len(cases) and scoring.REGISTRY[key] == report["sealed"],
        "Unknown cohort, seal or assignment count",
    )
    combined.validate(cases)
    check(
        all(
            c["domain"] in DOMAINS and set(c["contamination"]) <= FLAGS
            for c in cases.values()
        ),
        "Unknown domain or contamination reason",
    )

    source = digest((root / "primary/lock.json").read_bytes())
    for stage in ("verified", "exposure", "interventions"):
        filename = "verified.json" if stage == "verified" else stage + "/complete.json"
        data = (root / filename).read_bytes()
        check(digest(data) == report[stage], "Study completion digest mismatch")
        done = load(data)
        check(done["cases"].keys() == cases.keys(), "Incomplete audit coverage")
        if stage == "verified":
            check(
                not done["incomplete"]
                and done["manifest"] == key
                and done["lock"] == source,
                "Unverified research",
            )
        else:
            stamp = (root / stage / "lock.json").read_bytes()
            lock = load(stamp)
            check(
                done["lock"] == digest(stamp)
                and lock["protocol"] == stage
                and lock["research"] == source
                and lock["manifest"] == key
                and lock["verified"] == report["verified"]
                and lock["diagnostic_only"] is True
                and done["usage"] == report["diagnostic_only"][stage],
                "Unbound blind audit",
            )
    return report, source


def error_code(key):
    return key in ERRORS or re.fullmatch(r"HTTP_[1-5][0-9]{2}", key)


def numeric(record, keys, *, errors=False):
    for key, value in record.items():
        check(key in keys or errors and error_code(key), "Unexpected aggregate field")
        check(
            value is None
            or type(value) in (int, float)
            and math.isfinite(value)
            and value >= 0,
            "Unexpected aggregate value",
        )


def aggregates(report):
    """Allow only numeric leaves under known metrics, stages and status codes."""
    reasons = report["contamination_reasons"]
    numeric(reasons, FLAGS)
    check(
        reasons
        == dict(
            Counter(f for c in report["cases"].values() for f in c["contamination"])
        ),
        "Inconsistent contamination counts",
    )
    numeric(
        report["physical"],
        {
            k + s
            for k in stats.RESOURCES
            for s in ("", "_subtotal", "_missing_segments")
        },
    )
    check(
        set(report["diagnostic_only"]) == {"exposure", "interventions"},
        "Unknown diagnostic",
    )
    for record in report["diagnostic_only"].values():
        values = record.copy()
        numeric(values.pop("errors"), set(), errors=True)
        stages = {"test_choice", "answer", "final_audit", "blind_screen"}
        numeric(values.pop("stages"), stages)
        for stage, usage in values.pop("model_stages").items():
            check(stage in stages, "Unexpected model stage")
            numeric(
                usage,
                {
                    "calls",
                    "time_ms",
                    "prompt_tokens",
                    "completion_tokens",
                    "total_tokens",
                },
            )
        numeric(
            values, {k + s for k in stats.RESOURCES for s in ("", "_known", "_missing")}
        )
    check(set(report["flow"]) == set(stats.ARMS), "Unknown arm")
    for arm, record in report["flow"].items():
        expected = claim_flow.totals([c["arms"][arm] for c in report["cases"].values()])
        check(record == expected, "Inconsistent evidence flow")
        totals = record.copy()
        numeric(totals.pop("plan"), PLAN, errors=True)
        numeric(totals.pop("decisions"), DECISIONS)
        numeric(totals.pop("search_outcomes"), SLOTS)
        numeric(
            totals.pop("page_results"),
            {"empty", "partial", "quarantined", "ok", "complete", "None"},
            errors=True,
        )
        numeric(totals, expected.keys())


def check_cell(name, value):
    """A text column may contain only its closed vocabulary or a receipt pointer."""
    field = name.removesuffix("_B").removesuffix("_C")
    if field in {
        "first",
        "query",
        "page",
        "initial_claim",
        "answer_receipt",
        "delivery_receipt",
        "allocation",
        "dispatch",
        "search",
    }:
        return RECEIPT.fullmatch(value)
    if field == "reviewed" and value.isdecimal():
        return True
    if field in {"trigger", "reviewed"}:
        return re.fullmatch(r"f[0-9a-f]{9}|unknown", value)
    if field == "id":
        return re.fullmatch("[0-9a-f]{12}", value)
    if field == "plan":
        return value in PLAN or error_code(value)
    if field in {"draft", "answer", "target", "delivered"}:
        return value in stats.LABELS.values() or value in {"invalid", "missing"}
    if field.endswith("_questions"):
        return not value or re.fullmatch(r"[0-9]+(?:\|[0-9]+)*", value)
    if field == "order":
        return all(
            re.fullmatch(r"(primary|challenge|corroboration|alternative)\+?", s)
            for s in value.split("|")
            if s
        )
    lists = {
        "slots": SLOTS,
        "slot_outcome": SLOTS,
        "proposal_path": DECISIONS,
        "flags": FLAGS | {"none"},
    }
    if field in lists:
        return not value or set(value.split("|")) <= lists[field]
    labels = {
        "domain": DOMAINS,
        "set": {"clean", "exposure", "incomplete"},
        "arm": stats.ARMS,
        "terminal": TERMINALS,
        "first_fork": FORKS,
        "slot": {"alternative", "corroboration"},
        "role": {"support", "oppose", "context", "unknown"},
        "result": stats.CATEGORIES,
    }
    if field in labels:
        return value in labels[field]
    return value in {"", "True", "False", "unknown", "missing"} or re.fullmatch(
        r"[0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?", value
    )


def checked_rows(raw, columns):
    # Reject extra/duplicate columns, hidden multiline content and spreadsheet formulas.
    lines = raw.decode("ascii").split("\n")
    check(lines[-1] == "" and len(lines) >= 3, "Empty or incomplete table")
    reader = csv.reader(lines[:-1], strict=True)
    header = next(reader)
    check(set(header) == columns and len(header) == len(columns), "Unexpected columns")
    records = []
    for cells in reader:
        check(
            len(cells) == len(header)
            and all(check_cell(k, v) for k, v in zip(header, cells)),
            "Unsafe public table value",
        )
        records.append(dict(zip(header, cells, strict=True)))
    check(len(records) == len(lines) - 2, "Multiline field")
    return records


def rendered(rows):
    text = io.StringIO()
    writer = csv.DictWriter(text, fieldnames=list(rows[0]), lineterminator="\n")
    writer.writeheader()
    for row in rows:
        writer.writerow({k: "unknown" if v is None else v for k, v in row.items()})
    return text.getvalue().encode("utf8")


def tables(scored, report):
    cases = report["cases"]
    ordered = sorted(cases.items(), key=lambda pair: pair[1]["index"])
    rates, pairs = compare.summaries([c for _, c in ordered])
    deltas = [
        compare.paired_spend(ref, case, *p)
        for ref, case in ordered
        for p in compare.PAIRS
    ]
    expected = {
        "rates": rates,
        "pairs": pairs,
        "deltas": deltas,
        "outcomes": list(scoring.lines(report)),
    }
    comparison = scored / "comparison"
    result = {}
    for name, rows in expected.items():
        raw = (
            (scored if name == "outcomes" else comparison) / (name + ".csv")
        ).read_bytes()
        check(raw == rendered(rows), "Table disagrees with score")
        if name == "outcomes":
            checked_rows(raw, set(rows[0]))
        result[name + ".csv"] = raw

    # Only the column names are needed from pathdiff. Never open branch receipts here.
    ref, case = ordered[0]
    paths = set(compare.pathdiff(ref, case, {"B": [], "C": []}))
    links = Counter(
        (ref, l["trigger"])
        for ref, c in ordered
        for l in c["arms"]["C"]["trace"]["links"]
    )
    for name, columns in (
        ("sources", SOURCES),
        ("paths", paths),
        ("exchanges", EXCHANGES),
    ):
        file = (scored if name == "sources" else comparison) / (name + ".csv")
        if name == "exchanges" and not links and not file.exists():
            continue
        raw = file.read_bytes()
        records = checked_rows(raw, columns)
        for row in records:
            item = cases.get(row["id"])
            check(item and str(item["index"]) == row["index"], "Unbound assignment")
        if name == "sources":
            covered = Counter((row["id"], row["arm"]) for row in records)
            check(
                covered == Counter((k, a) for k in cases for a in stats.ARMS),
                "Missing source rows",
            )
        elif name == "paths":
            check(
                Counter(r["id"] for r in records) == Counter(cases.keys()),
                "Missing path rows",
            )
        else:
            check(
                Counter((r["id"], r["trigger"]) for r in records) == links,
                "Unbound exchange",
            )
        result[file.name] = raw
    return result


def publish(root, out):
    root, out = root.resolve(strict=True), out.resolve()
    check(
        not out.is_relative_to(root) and not root.is_relative_to(out),
        "Output must be independent",
    )
    check(
        not out.exists() or out.is_dir() and not any(out.iterdir()),
        "Output must be empty",
    )
    scored = root / "scored"
    raw = (scored / "results.json").read_bytes()
    report, source = checked_report(root, raw)
    aggregates(report)
    files = tables(scored, report)
    study = {
        k: report[k]
        for k in (
            "manifest",
            "sealed",
            "verified",
            "exposure",
            "interventions",
            "physical",
            "diagnostic_only",
            "flow",
            "contamination_reasons",
        )
    }
    study.update(
        source_lock=source,
        raw_results=digest(raw),
        tables={name: digest(data) for name, data in files.items()},
    )
    files["study.json"] = (
        json.dumps(study, indent=2, sort_keys=True, allow_nan=False) + "\n"
    ).encode()
    out.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        with (out / name).open("xb") as target:
            target.write(data)
    return study


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("study_root", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    print("Published", len(publish(args.study_root, args.out)["tables"]), "tables")
