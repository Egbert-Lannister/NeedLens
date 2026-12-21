"""Manifest-locked gateway/model judging, preserving the v2 scoring protocol.

Live execution requires JUDGE_API_KEY, JUDGE_BASE_URL and JUDGE_MODEL. The latter
two must match the new manifest; there is no credential or model fallback.
"""

import argparse
import copy
import hashlib
import json
import os
import re
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts import judge_live_product_comparison_v2 as v2

legacy = v2.legacy
JudgeError = legacy.JudgeError
DIMENSIONS = dict(v2.DIMENSIONS)
ARMS = v2.ARMS
CASE_IDS = v2.CASE_IDS
INSTRUCTIONS = v2.INSTRUCTIONS
JUDGE_PROTOCOL = "live-product-judge-v3"
write_new = v2.write_new
prepare_case_arms = v2.prepare_case_arms
gather_source_urls = v2.gather_source_urls
validate_judgment = v2.validate_judgment
_strict_mean = v2._strict_mean

SAME_FAMILY_LIMITATION = (
    "The research writer and judge may belong to the same model family, including "
    "the same dated model. Correlated preferences and self-preference may favor "
    "that writer. Identity masking and swapped orders do not remove this bias. "
    "These judgments are not independent-family replication or proof of superiority."
)
PROTOCOL_SPEC = {
    **copy.deepcopy(v2.PROTOCOL_SPEC),
    "protocol": JUDGE_PROTOCOL,
    "model": "Explicit manifest judge.model; JUDGE_MODEL must match before any call.",
    "endpoint": "Explicit HTTPS manifest judge.endpoint; JUDGE_BASE_URL must match before any call; only terminal slashes are normalized.",
    "credentials": "JUDGE_API_KEY only; no fallback to research credentials or models.",
    "model_response_identity": "A supplied response model must equal the requested model. Missing response identity remains unverified; raw envelopes are retained. No aliases or fallbacks are inferred.",
    "same_family_limitation": SAME_FAMILY_LIMITATION,
    "identity_masking": "Mask configured writer and judge model IDs and DeepSeek version suffixes before legacy identity masking. Preserve original report hashes, citation URLs, line order and redaction audits.",
    "comparability": "Changing model or gateway is a new preregistered judge condition; do not pool its scores with earlier judge versions as the same instrument.",
}


def endpoint(value):
    """Validate a credential-free API root without guessing a /v1 path."""
    try:
        if not isinstance(value, str) or not value or value != value.strip():
            raise ValueError()
        parsed = urlsplit(value)
        _ = parsed.port  # Reject invalid ports without including the URL in errors.
        if (
            parsed.scheme != "https"
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
            or any(character.isspace() for character in value)
            or parsed.path.rstrip("/").endswith("/chat/completions")
        ):
            raise ValueError()
    except ValueError:
        raise JudgeError(
            "Judge endpoint must be a credential-free HTTPS API root"
        ) from None
    return urlunsplit((parsed.scheme, parsed.netloc, parsed.path.rstrip("/"), "", ""))


def model_id(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}", value
    ):
        raise JudgeError("An explicit nonempty model identifier is required")
    return value


def validate_manifest(manifest):
    if not isinstance(manifest, dict) or manifest.get("protocol") != legacy.PROTOCOL:
        raise JudgeError("Unsupported manifest protocol")
    tasks = manifest.get("tasks")
    if (
        not isinstance(tasks, list)
        or len(tasks) != 6
        or not all(isinstance(task, dict) for task in tasks)
        or any(not isinstance(task.get("case_id"), str) for task in tasks)
        or {task["case_id"] for task in tasks} != CASE_IDS
        or any(
            not isinstance(task.get("objective"), str) or not task["objective"].strip()
            for task in tasks
        )
    ):
        raise JudgeError("V3 requires exactly the six preregistered pilot cases")
    judge = manifest.get("judge")
    if not isinstance(judge, dict) or judge.get("protocol") != JUDGE_PROTOCOL:
        raise JudgeError("Manifest must explicitly register the v3 judge protocol")
    if (
        judge.get("orders") != ["AB", "BA"]
        or judge.get("dimensions") != DIMENSIONS
        or any(type(value) is not int for value in judge["dimensions"].values())
        or judge.get("reasoning_effort") != "low"
    ):
        raise JudgeError(
            "Original weights, AB/BA orders and low reasoning are required"
        )
    configured = {
        "model": model_id(judge.get("model")),
        "endpoint": endpoint(judge.get("endpoint")),
        "writer_model": model_id(judge.get("writer_model")),
    }
    for name in ("model_family", "writer_model_family"):
        family = judge.get(name)
        if not isinstance(family, str) or not re.fullmatch(
            r"[a-z0-9][a-z0-9_-]{0,63}", family
        ):
            raise JudgeError(
                "Explicit lowercase writer and judge model families are required"
            )
        configured[name] = family
    writer = manifest.get("need2code", {})
    if (
        not isinstance(writer, dict)
        or writer.get("model") != configured["writer_model"]
    ):
        raise JudgeError("Judge writer_model must match the registered research model")
    if judge.get("protocol_spec_sha256") != legacy.digest(PROTOCOL_SPEC):
        raise JudgeError(
            "Judge protocol specification hash differs from preregistration"
        )
    configured["same_model_family"] = (
        configured["model_family"] == configured["writer_model_family"]
    )
    configured["same_model"] = configured["model"] == configured["writer_model"]
    return configured


def load_manifest(path):
    manifest = legacy.read_json(path)
    validate_manifest(manifest)
    return manifest


def validate_target(configured, target):
    if not isinstance(target, dict) or (
        target.get("model") != configured["model"]
        or endpoint(target.get("base")) != configured["endpoint"]
    ):
        raise JudgeError("Judge target model or endpoint differs from preregistration")
    if not isinstance(target.get("key"), str) or not target["key"].strip():
        raise JudgeError("JUDGE_API_KEY is required for live judging")
    return {
        "model": target["model"],
        "base": configured["endpoint"],
        "key": target["key"],
    }


def judge_target(manifest, *, environ=None):
    configured = validate_manifest(manifest)
    values = os.environ if environ is None else environ
    return validate_target(
        configured,
        {
            "model": values.get("JUDGE_MODEL"),
            "base": values.get("JUDGE_BASE_URL"),
            "key": values.get("JUDGE_API_KEY"),
        },
    )


def anonymize_report(report, model_ids):
    # Apply complete configured identities before legacy masking can leave a
    # partial version suffix. URLs remain source provenance, even with names.
    events, urls = [], []

    def keep_url(match):
        urls.append(match.group(0))
        return f"@@V3_PUBLIC_URL_{len(urls) - 1}@@"

    masked = legacy.URL.sub(keep_url, report)
    identities = "|".join(
        re.escape(name) for name in sorted(set(model_ids), key=len, reverse=True)
    )
    pattern = re.compile(
        r"(?<![A-Za-z0-9])(?:"
        + identities
        + r"|DeepSeek(?:-[A-Za-z0-9_.-]+)+)(?![A-Za-z0-9])",
        re.IGNORECASE,
    )

    def redact(match):
        events.append({"kind": "system_identity", "removed": match.group(0)})
        return "[research system]"

    masked = pattern.sub(redact, masked)
    masked, old_events = legacy.anonymize_report(masked)
    for index, url in enumerate(urls):
        masked = masked.replace(f"@@V3_PUBLIC_URL_{index}@@", url)
    return masked, events + old_events


def _arm(record, report, sources, *, model_ids, completed, status):
    result = legacy._arm(record, report, sources, completed=completed, status=status)
    anonymous, redactions = anonymize_report(report, model_ids)
    result["report_markdown"] = anonymous if result["delivered"] else ""
    result["redactions"] = redactions
    return result


def make_payload(task, arms, sources, order, weights):
    payload = v2.make_payload(task, arms, sources, order, weights)
    payload["judge_protocol"] = JUDGE_PROTOCOL
    return payload


def make_request(payload, model):
    request = v2.make_request(payload)
    request["model"] = model_id(model)
    return request


def load_inputs(manifest, need2code_root, codex_results):
    configured = validate_manifest(manifest)
    model_ids = (configured["model"], configured["writer_model"])

    def create_arm(*args, **kwargs):
        return _arm(*args, model_ids=model_ids, **kwargs)

    tasks = {task["case_id"]: task for task in manifest["tasks"]}
    arms = {cid: {} for cid in tasks}
    for path in sorted(Path(need2code_root).rglob("result.json")):
        record = legacy.read_json(path)
        if record.get("protocol") != legacy.PROTOCOL:
            continue
        cid = record.get("case_id")
        if cid not in tasks:
            raise JudgeError("Research result names a nonregistered case")
        if "need2code" in arms[cid]:
            raise JudgeError("Duplicate research run: select a unique experiment root")
        if record.get("task_sha256") != legacy.digest(tasks[cid]):
            raise JudgeError("Research task hash differs from preregistration")
        report_path = path.with_name("final_report.md")
        report = (
            report_path.read_text(encoding="utf-8-sig") if report_path.exists() else ""
        )
        material_path = path.with_name("materials.json")
        sources = (
            legacy.source_rows(legacy.read_json(material_path))
            if material_path.exists()
            else []
        )
        completed = (
            record.get("research_completed") is True
            and record.get("report_available") is True
        )
        if completed and not report.strip():
            status = "missing_final_report_file"
        else:
            status = str(record.get("status") or "unknown")
        arms[cid]["need2code"] = create_arm(
            record, report, sources, completed=completed, status=status
        )
    codex = legacy.read_json(codex_results)
    if codex.get("protocol") != "open-web-research-results-v1":
        raise JudgeError("Unsupported comparison-results protocol")
    cases = codex.get("cases")
    if isinstance(cases, dict):
        cases = [dict(item, case_id=cid) for cid, item in cases.items()]
    if not isinstance(cases, list):
        raise JudgeError("Comparison results require cases")
    for record in cases:
        cid = record.get("case_id")
        if cid not in tasks or "codex" in arms[cid]:
            raise JudgeError("Unknown or duplicate comparison case")
        if record.get("objective") not in (None, tasks[cid]["objective"]):
            raise JudgeError("Comparison objective differs from preregistration")
        if record.get("task_sha256") not in (None, legacy.digest(tasks[cid])):
            raise JudgeError("Comparison task hash differs from preregistration")
        report = record.get("report_markdown") or ""
        status = str(
            record.get("status") or ("completed" if report.strip() else "no_report")
        )
        completed = record.get(
            "research_completed", bool(report.strip())
        ) is True and status not in {"failed", "cancelled", "paused", "partial"}
        arms[cid]["codex"] = create_arm(
            record,
            report,
            legacy.source_rows(record.get("sources", [])),
            completed=completed,
            status=status,
        )
    for cid in tasks:
        for arm in ARMS:
            if arm not in arms[cid]:
                arms[cid][arm] = create_arm(
                    {}, "", [], completed=False, status="missing_result"
                )
    raw_materials = {}
    for result in sorted(Path(need2code_root).rglob("result.json")):
        record = legacy.read_json(result)
        if record.get("protocol") != legacy.PROTOCOL:
            continue
        material_path = result.with_name("materials.json")
        raw_materials[record["case_id"]] = (
            legacy.read_json(material_path) if material_path.exists() else []
        )
    return {
        cid: prepare_case_arms(pair, raw_materials.get(cid, []))
        for cid, pair in arms.items()
    }


def judge_once(payload, request, target=None, *, send=None, save_response):
    if target is not None and request.get("model") != target.get("model"):
        raise JudgeError("Request model differs from the preregistered target")
    audit = {
        "status": "started",
        "request": request,
        "request_sha256": legacy.digest(request),
        "payload_sha256": legacy.digest(payload),
        "raw_response": None,
        "raw_response_text": None,
        "usage": None,
        "http_status": None,
    }
    started = time.monotonic()
    try:
        if send is None:
            import httpx

            from need2code.research.http_tls import verified_context

            if target is None:
                raise JudgeError("An explicit preregistered judge target is required")
            with httpx.Client(
                timeout=180, verify=verified_context(), trust_env=False
            ) as client:
                response = client.post(
                    target["base"] + "/chat/completions",
                    headers={"Authorization": "Bearer " + target["key"]},
                    json=request,
                )
            audit["http_status"] = response.status_code
            audit["raw_response_text"] = response.text
            try:
                envelope = response.json()
            except ValueError:
                envelope = None
        else:
            envelope = send(request)
            audit["raw_response_text"] = json.dumps(envelope, ensure_ascii=False)
        audit["raw_response"] = envelope
        audit["usage"] = envelope.get("usage") if isinstance(envelope, dict) else None
        save_response(
            {
                key: audit[key]
                for key in ("raw_response", "raw_response_text", "usage", "http_status")
            }
        )
        if audit["http_status"] is not None and not 200 <= audit["http_status"] < 300:
            raise JudgeError("Judge HTTP request failed; raw response preserved")
        if not isinstance(envelope, dict):
            raise JudgeError("Judge response envelope is not a JSON object")
        reported_model = envelope.get("model")
        audit["reported_model"] = reported_model
        audit["model_identity_status"] = (
            "unverified_absent" if reported_model is None else "matched"
        )
        if reported_model is not None and reported_model != request["model"]:
            audit["model_identity_status"] = "mismatched"
            raise JudgeError("Response model differs from the preregistered model")
        choice = envelope["choices"][0]
        if choice.get("finish_reason") not in (None, "stop"):
            raise JudgeError("Judge response was truncated or did not finish")
        value = legacy.parse_json(choice["message"]["content"])
        audit["judgment"] = validate_judgment(value, payload)
        audit["status"] = "valid"
    except Exception as error:  # noqa: BLE001 - retain every physical attempt; never retry
        audit["status"] = "failed"
        audit["failure"] = {
            "type": type(error).__name__,
            "reason": str(error)
            if isinstance(error, JudgeError)
            else "Transport, parsing, schema or persistence failure; available raw response retained.",
        }
    audit["duration_s"] = round(time.monotonic() - started, 3)
    return audit


def run_comparison(
    manifest, arms, snapshots, output_dir, *, send=None, target=None, workers=3
):
    if type(workers) is not int or not 1 <= workers <= 3:
        raise JudgeError("Workers must be between one and three")
    configured = validate_manifest(manifest)
    if send is None:
        target = (
            judge_target(manifest)
            if target is None
            else validate_target(configured, target)
        )
    elif target is not None:
        target = validate_target(configured, target)
    else:
        target = {
            "model": configured["model"],
            "base": configured["endpoint"],
            "key": "offline-injected-transport",
        }
    if set(arms) != CASE_IDS or any(set(pair) != set(ARMS) for pair in arms.values()):
        raise JudgeError(
            "All six cases require both arms, including explicit missing results"
        )
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=False)
    write_new(output_dir / "manifest.json", manifest)
    write_new(
        output_dir / "protocol.json",
        {
            **PROTOCOL_SPEC,
            "locked_configuration": configured,
            "protocol_spec_sha256": legacy.digest(PROTOCOL_SPEC),
            "v2_helper_script_sha256": hashlib.sha256(
                Path(v2.__file__).read_bytes()
            ).hexdigest(),
            "workers": workers,
            "script_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
            "helper_script_sha256": hashlib.sha256(
                Path(legacy.__file__).read_bytes()
            ).hexdigest(),
        },
    )
    weights = manifest["judge"]["dimensions"]

    def process_case(task):
        cid = task["case_id"]
        case_arms = prepare_case_arms(arms[cid])
        directory = output_dir / cid
        directory.mkdir()
        result = {
            "case_id": cid,
            "arms": {
                arm: {
                    key: value
                    for key, value in record.items()
                    if key not in {"report_markdown", "sources"}
                }
                for arm, record in case_arms.items()
            },
            "judgments": [],
        }
        write_new(directory / "inputs.json", result["arms"])
        for index, order in enumerate(legacy.case_orders(manifest, cid), 1):
            audit = {"status": "skipped_no_reports", "usage": None, "duration_s": 0}
            if any(record["delivered"] for record in case_arms.values()):
                try:
                    payload = make_payload(
                        task,
                        case_arms,
                        legacy.make_sources(case_arms, snapshots),
                        order,
                        weights,
                    )
                    request = make_request(payload, configured["model"])
                    write_new(directory / f"payload-{index}.json", payload)
                    write_new(directory / f"request-{index}.json", request)
                    write_new(
                        directory / f"judge-{index}.started.json",
                        {
                            "status": "started",
                            "started_at": datetime.now(UTC).isoformat(),
                            "order": order,
                            "order_index": index,
                            "payload_sha256": legacy.digest(payload),
                            "request_sha256": legacy.digest(request),
                            "note": "Immutable pre-call checkpoint. Outcome is unknown until separate final audit; never retry automatically.",
                        },
                    )
                    audit = judge_once(
                        payload,
                        request,
                        target,
                        send=send,
                        save_response=lambda value, index=index: write_new(
                            directory / f"response-{index}.json", value
                        ),
                    )
                except Exception as error:  # noqa: BLE001 - failed preparation stays in the denominator
                    audit = {
                        "status": "failed",
                        "usage": None,
                        "duration_s": 0,
                        "failure": {
                            "type": type(error).__name__,
                            "reason": str(error)
                            if isinstance(error, JudgeError)
                            else "Input preparation or audit persistence failed",
                        },
                    }
            audit.update(order=order, order_index=index)
            if audit["status"] == "valid":
                audit["scores_by_arm"] = {
                    arm: legacy.weighted_score(
                        audit["judgment"]["reports"][label]["dimensions"], weights
                    )
                    if case_arms[arm]["delivered"]
                    else 0.0
                    for label, arm in order.items()
                }
                audit["preferred_arm"] = order.get(
                    audit["judgment"]["preference"], "tie"
                )
            write_new(directory / f"judge-{index}.json", audit)
            if send is None:
                print(
                    json.dumps(
                        {
                            "case_id": cid,
                            "order_index": index,
                            "judge_status": audit["status"],
                        }
                    ),
                    flush=True,
                )
            result["judgments"].append(
                {
                    key: value
                    for key, value in audit.items()
                    if key not in {"request", "raw_response", "raw_response_text"}
                }
            )
        valid = [row for row in result["judgments"] if row["status"] == "valid"]
        paired = len(valid) == 2
        result["paired_judge_status"] = (
            "complete"
            if paired
            else (
                "not_needed_no_reports"
                if not any(record["delivered"] for record in case_arms.values())
                else "incomplete"
            )
        )
        result["order_disagreement"] = (
            len({row["preferred_arm"] for row in valid}) > 1 if paired else None
        )
        result["scores"] = {}
        for arm, record in case_arms.items():
            measured = (
                _strict_mean([row["scores_by_arm"][arm] for row in valid])
                if paired and record["delivered"]
                else None
            )
            dimensions = (
                {
                    name: _strict_mean(
                        [
                            row["judgment"]["reports"][
                                next(
                                    label
                                    for label, product in row["order"].items()
                                    if product == arm
                                )
                            ]["dimensions"][name]["score"]
                            for row in valid
                        ]
                    )
                    for name in weights
                }
                if paired and record["delivered"]
                else (
                    {name: 0 for name in weights} if not record["delivered"] else None
                )
            )
            result["scores"][arm] = {
                "delivery_score": int(record["delivered"]),
                "quality_on_completed": measured,
                "delivery_adjusted_score": measured if record["delivered"] else 0.0,
                "valid_judgments": len(valid),
                "dimensions": dimensions,
                "zero_assigned_by_software_for_missing_report": not record["delivered"],
            }
        write_new(directory / "case-report.json", result)
        return result

    with ThreadPoolExecutor(max_workers=workers) as executor:
        results = list(executor.map(process_case, manifest["tasks"]))
    aggregate = {}
    for arm in ARMS:
        delivered = [row for row in results if row["arms"][arm]["delivered"]]
        values = [row["scores"][arm]["delivery_adjusted_score"] for row in results]
        aggregate[arm] = {
            "expected_cases": 6,
            "delivered_cases": len(delivered),
            "delivery_rate": len(delivered) / 6,
            "run_statuses": dict(
                Counter(row["arms"][arm]["status"] for row in results)
            ),
            "quality_on_completed": _strict_mean(
                [row["scores"][arm]["quality_on_completed"] for row in delivered]
            ),
            "quality_measured_cases": sum(
                row["scores"][arm]["quality_on_completed"] is not None
                for row in results
            ),
            "delivery_adjusted_mean": _strict_mean(values),
            "unmeasured_due_to_judge_failure": sum(value is None for value in values),
        }
    report = {
        "protocol": JUDGE_PROTOCOL,
        "experiment_id": manifest.get("experiment_id"),
        "manifest_sha256": legacy.digest(manifest),
        "created_at": datetime.now(UTC).isoformat(),
        "judge_model": configured["model"],
        "judge_endpoint": configured["endpoint"],
        "locked_configuration": configured,
        "reasoning_effort": "low",
        "weights": weights,
        "expected_cases": 6,
        "cases": results,
        "aggregate": aggregate,
        "order_disagreement_cases": [
            row["case_id"] for row in results if row["order_disagreement"]
        ],
        "judge_failed_cases": [
            row["case_id"]
            for row in results
            if row["paired_judge_status"] == "incomplete"
        ],
        "limitations": [
            SAME_FAMILY_LIMITATION,
            PROTOCOL_SPEC["comparability"],
            "Model families are preregistered labels; matching response model strings are not independent proof of a gateway's underlying model.",
            "Single runs and model-based judgments do not establish architectural superiority or statistical generalization.",
            "Both swapped judgments are retained; failures are not retried or excluded. Any required unknown makes the aggregate mean null.",
            "Missing final reports receive software zero, while missing judge measurements for delivered reports remain null.",
            "Line anchors establish report location, not semantic correctness of judge reasons or claims.",
            "Source snapshots can be unavailable, incomplete or reporter-supplied; source text is not guaranteed true.",
            "Anonymization masks explicit system names and local paths but writing style and public URLs may still reveal identity.",
            "A reused earlier Codex baseline is not a fresh synchronized rerun; source availability can change.",
        ],
    }
    write_new(output_dir / "comparison-report.json", report)
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--need2code-root", type=Path, required=True)
    parser.add_argument("--codex-results", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--source-snapshots", type=Path)
    parser.add_argument("--workers", type=int, choices=(1, 2, 3), default=3)
    parser.add_argument("--live-model", action="store_true", required=True)
    args = parser.parse_args(argv)
    try:
        if args.output_dir.exists():
            raise JudgeError("Output directory must be new")
        manifest = load_manifest(args.manifest)
        arms = load_inputs(manifest, args.need2code_root, args.codex_results)
        snapshots = legacy.load_snapshots(args.source_snapshots)
        target = judge_target(manifest)
        report = run_comparison(
            manifest,
            arms,
            snapshots,
            args.output_dir,
            target=target,
            workers=args.workers,
        )
    except (JudgeError, ValueError, OSError, KeyError, TypeError) as error:
        print(
            json.dumps(
                {
                    "error": type(error).__name__,
                    "reason": str(error)
                    if isinstance(error, JudgeError)
                    else "Invalid input or filesystem operation",
                }
            ),
            file=sys.stderr,
        )
        return 2
    print(
        json.dumps(
            {
                "expected_cases": 6,
                "aggregate": report["aggregate"],
                "judge_failed_cases": report["judge_failed_cases"],
            }
        )
    )
    return 2 if report["judge_failed_cases"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
