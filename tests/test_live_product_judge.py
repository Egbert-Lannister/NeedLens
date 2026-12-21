"""Offline contract checks for the open-web comparison judge."""

import copy
import json

import pytest

from scripts import judge_live_product_comparison as j


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


def manifest():
    return {
        "protocol": j.PROTOCOL,
        "experiment_id": "synthetic-comparison",
        "tasks": [
            {
                "case_id": "one",
                "objective": "Assess product one using public evidence.",
            },
            {
                "case_id": "two",
                "objective": "Assess product two using public evidence.",
            },
        ],
        "judge": {"model": j.MODEL, "orders": ["AB", "BA"], "dimensions": j.DIMENSIONS},
    }


def inputs(tmp_path):
    registered = manifest()
    root = tmp_path / "runs"
    case = root / "nested" / "one"
    result = {
        "protocol": j.PROTOCOL,
        "case_id": "one",
        "task_sha256": j.digest(registered["tasks"][0]),
        "report_available": True,
        "research_completed": True,
        "status": "awaiting_approval",
    }
    write(case / "result.json", result)
    (case / "final_report.md").write_text(
        "# Need2Code report\nStrong evidence. Next: test three users. https://example.com/one",
        encoding="utf-8",
    )
    write(
        case / "materials.json",
        [{"url": "https://example.com/one", "text": "Reported user experience."}],
    )
    codex = tmp_path / "codex.json"
    write(
        codex,
        {
            "protocol": "open-web-research-results-v1",
            "cases": [
                {
                    "case_id": cid,
                    "report_markdown": "Prepared by Codex. Limited evidence. https://example.com/one",
                    "sources": [{"url": "https://example.com/one"}],
                }
                for cid in ("one", "two")
            ],
        },
    )
    return registered, root, codex, result


def response(request, *, prefer_first=False):
    payload = json.loads(request["messages"][1]["content"])
    reports = {}
    scores = {}
    for label, report in payload["reports"].items():
        present = report["final_report_present"]
        score = (
            (3 if "Strong evidence" in report["report_markdown"] else 2)
            if present
            else 0
        )
        excerpt = report["report_markdown"][:35] if present else ""
        has_body = any(
            source["text"] and source["url"] in report["source_urls"]
            for source in payload["source_snapshots"]
        )
        reports[label] = {
            "dimensions": {
                name: {
                    "score": score,
                    "reason": "Specific evidence is limited."
                    if present
                    else "No final report delivered.",
                    "report_excerpt": excerpt,
                }
                for name in j.DIMENSIONS
            },
            "source_verification": {
                "status": "partially_verified" if has_body else "unverifiable",
                "reason": "Only supplied text was inspected.",
            },
            "uncertainties": ["User representativeness remains unknown."],
        }
        scores[label] = score
    preference = (
        "A"
        if prefer_first
        else ("tie" if scores["A"] == scores["B"] else max(scores, key=scores.get))
    )
    value = {
        "reports": reports,
        "preference": preference,
        "preference_reason": "The preferred report provides stronger evidence.",
        "uncertainty": "Small task set; source truth not independently established.",
    }
    return {
        "choices": [
            {"message": {"content": json.dumps(value)}, "finish_reason": "stop"}
        ],
        "usage": {"prompt_tokens": 100, "completion_tokens": 50},
    }


def test_blind_swapped_judging_preserves_missing_cases_and_zero_delivery(tmp_path):
    registered, root, codex, _ = inputs(tmp_path)
    loaded = j.load_inputs(registered, root, codex)
    calls = []

    def send(request):
        calls.append(request)
        assert request["model"] == "deepseek-v4-pro"
        assert request["reasoning_effort"] == "low"
        assert request["max_tokens"] == 8000
        assert request["response_format"] == {"type": "json_object"}
        payload = request["messages"][1]["content"]
        assert "Need2Code" not in payload and "Codex" not in payload
        assert "need2code" not in payload and "codex" not in payload
        assert "record_sha256" not in payload and str(root) not in payload
        return response(request)

    report = j.run_comparison(registered, loaded, {}, tmp_path / "judged", send=send)
    assert len(calls) == 4
    assert len(report["cases"]) == 2
    for case in report["cases"]:
        first, second = case["judgments"]
        assert first["order"]["A"] == second["order"]["B"]
        assert first["payload_sha256"] != second["payload_sha256"]
        assert first["request_sha256"] != second["request_sha256"]
    summary = report["aggregate"]["need2code"]
    assert summary["expected_cases"] == 2
    assert summary["delivered_cases"] == 1
    assert summary["delivery_rate"] == 0.5
    assert summary["quality_on_completed"] == 75
    assert summary["delivery_adjusted_mean"] == 37.5
    assert report["aggregate"]["codex"]["delivery_adjusted_mean"] == 50
    assert report["cases"][1]["arms"]["need2code"]["status"] == "missing_result"
    saved = j.read_json(tmp_path / "judged" / "one" / "judge-1.json")
    assert saved["raw_response"]["usage"]["prompt_tokens"] == 100
    assert saved["usage"]["completion_tokens"] == 50
    assert saved["duration_s"] >= 0
    assert j.read_json(tmp_path / "judged" / "one" / "inputs.json")["need2code"][
        "redactions"
    ]


def test_invalid_judgment_saved_without_retry_and_never_dropped_from_mean(tmp_path):
    registered, root, codex, _ = inputs(tmp_path)
    loaded = j.load_inputs(registered, root, codex)
    calls = []

    def send(request):
        calls.append(request)
        if len(calls) == 1:
            return {
                "choices": [{"message": {"content": "not JSON"}}],
                "usage": {"total_tokens": 12},
            }
        return response(request)

    report = j.run_comparison(registered, loaded, {}, tmp_path / "judged", send=send)
    assert len(calls) == 4
    assert report["judge_failed_cases"] == ["one"]
    assert report["cases"][0]["scores"]["need2code"]["quality_on_completed"] is None
    assert report["aggregate"]["need2code"]["delivery_adjusted_mean"] is None
    assert report["aggregate"]["need2code"]["unmeasured_due_to_judge_failure"] == 1
    audit = j.read_json(tmp_path / "judged" / "one" / "judge-1.json")
    assert audit["status"] == "failed"
    assert audit["raw_response"]["choices"][0]["message"]["content"] == "not JSON"
    assert audit["usage"]["total_tokens"] == 12


def test_order_bias_is_exposed_instead_of_selecting_a_favorable_judgment(tmp_path):
    registered, root, codex, _ = inputs(tmp_path)
    report = j.run_comparison(
        registered,
        j.load_inputs(registered, root, codex),
        {},
        tmp_path / "judged",
        send=lambda request: response(request, prefer_first=True),
    )
    assert report["order_disagreement_cases"] == ["one", "two"]
    assert all(case["paired_judge_status"] == "complete" for case in report["cases"])


def test_source_availability_is_explicit_and_failed_snapshot_not_replaced_by_claim(
    tmp_path,
):
    registered, root, codex, _ = inputs(tmp_path)
    arms = j.load_inputs(registered, root, codex)["one"]
    url = "https://example.com/one"
    fallback = j.make_sources(arms, {})[0]
    assert fallback["status"] == "reporter_supplied_unverified"
    assert fallback["text"] == "Reported user experience."
    unavailable = j.make_sources(
        arms, {url: {"url": url, "status": "failed", "error": "Timeout"}}
    )[0]
    assert unavailable["status"] == "snapshot_unavailable" and unavailable["text"] == ""
    long = j.make_sources(
        arms, {url: {"url": url, "status": "available", "text": "X" * 9000}}
    )[0]
    assert long["truncated"] and long["original_characters"] == 9000
    assert len(long["text"]) == 8000
    assert long["independently_retrieved"]


@pytest.mark.parametrize(
    "mutation",
    [
        "score_out_of_range",
        "bool_score",
        "empty_reason",
        "invented_excerpt",
        "false_verification",
        "full_score_without_sources",
        "missing_dimension",
        "duplicate_json_key",
        "truncated_response",
    ],
)
def test_strict_judge_validation_records_failures(tmp_path, mutation):
    registered, root, codex, _ = inputs(tmp_path)
    arms = j.load_inputs(registered, root, codex)["one"]
    # Explicit failed retrieval ensures neither report has an actual body.
    sources = j.make_sources(arms, {"https://example.com/one": {"status": "failed"}})
    payload = j.make_payload(
        registered["tasks"][0],
        arms,
        sources,
        {"A": "need2code", "B": "codex"},
        j.DIMENSIONS,
    )

    def send(request):
        envelope = response(request)
        value = json.loads(envelope["choices"][0]["message"]["content"])
        dimension = value["reports"]["A"]["dimensions"]["evidence_grounding"]
        if mutation == "score_out_of_range":
            dimension["score"] = 5
        elif mutation == "bool_score":
            dimension["score"] = True
        elif mutation == "empty_reason":
            dimension["reason"] = " "
        elif mutation == "invented_excerpt":
            dimension["report_excerpt"] = "This sentence was never in the report."
        elif mutation == "false_verification":
            value["reports"]["A"]["source_verification"]["status"] = "fully_verified"
        elif mutation == "full_score_without_sources":
            dimension["score"] = 4
        elif mutation == "missing_dimension":
            del value["reports"]["B"]["dimensions"]["coverage"]
        elif mutation == "truncated_response":
            envelope["choices"][0]["finish_reason"] = "length"
        envelope["choices"][0]["message"]["content"] = json.dumps(value)
        if mutation == "duplicate_json_key":
            envelope["choices"][0]["message"]["content"] = '{"reports":{},"reports":{}}'
        return envelope

    audit = j.judge_once(payload, send=send)
    assert audit["status"] == "failed"
    assert audit["raw_response"]
    assert "judgment" not in audit


def test_nonfinal_partial_report_is_zero_delivery_even_when_file_exists(tmp_path):
    registered, root, codex, result = inputs(tmp_path)
    result.update(research_completed=False, status="paused")
    write(root / "nested" / "one" / "result.json", result)
    arm = j.load_inputs(registered, root, codex)["one"]["need2code"]
    assert arm["report_available"] and not arm["delivered"]
    assert arm["report_markdown"] == ""


def test_duplicate_run_and_changed_task_are_rejected(tmp_path):
    registered, root, codex, result = inputs(tmp_path)
    changed = copy.deepcopy(registered)
    changed["tasks"][0]["objective"] = "Different question"
    with pytest.raises(j.JudgeError, match="task hash"):
        j.load_inputs(changed, root, codex)
    write(root / "another" / "result.json", result)
    with pytest.raises(j.JudgeError, match="Duplicate research run"):
        j.load_inputs(registered, root, codex)


def test_output_refusal_and_missing_live_flag_never_call_a_model(tmp_path, monkeypatch):
    registered, root, codex, _ = inputs(tmp_path)
    manifest_path = tmp_path / "manifest.json"
    write(manifest_path, registered)
    out = tmp_path / "new-output"
    argv = [
        "--manifest",
        str(manifest_path),
        "--need2code-root",
        str(root),
        "--codex-results",
        str(codex),
        "--output-dir",
        str(out),
    ]
    monkeypatch.setattr(
        j, "judge_target", lambda: pytest.fail("Should not inspect live credentials")
    )
    with pytest.raises(SystemExit) as exit_info:
        j.main(argv)
    assert exit_info.value.code == 2 and not out.exists()
    out.mkdir()
    assert j.main([*argv, "--live-model"]) == 2
    assert not list(out.iterdir())


def test_transport_failure_does_not_persist_credentials_or_endpoint():
    def send(_):
        raise RuntimeError("secret-key https://private-judge.invalid/provider")

    audit = j.judge_once({"reports": {}}, send=send)
    serialized = json.dumps(audit)
    assert audit["status"] == "failed"
    assert "secret-key" not in serialized and "private-judge" not in serialized


def test_manifest_weights_and_snapshot_formats(tmp_path):
    registered = manifest()
    path = tmp_path / "manifest.json"
    write(path, registered)
    assert j.load_manifest(path)["judge"]["dimensions"] == j.DIMENSIONS
    registered["judge"]["dimensions"] = {**j.DIMENSIONS, "coverage": 21}
    write(path, registered)
    with pytest.raises(j.JudgeError, match="weights"):
        j.load_manifest(path)
    snapshot_path = tmp_path / "snapshots.json"
    write(
        snapshot_path,
        {
            "protocol": "public-source-snapshots-v1",
            "sources": {
                "https://example.com/a": {"status": "available", "text": "Body"}
            },
        },
    )
    assert j.load_snapshots(snapshot_path)["https://example.com/a"]["text"] == "Body"


def test_anonymization_keeps_source_urls_and_research_conclusions():
    text = "Prepared by Codex using deepseek-v4-pro. Do not build. D:\\private\\run\\report.md Source: https://example.com/codex/research"
    anonymous, audit = j.anonymize_report(text)
    assert "Do not build." in anonymous
    assert "https://example.com/codex/research" in anonymous
    assert "Codex" not in anonymous and "deepseek" not in anonymous
    assert "D:\\private" not in anonymous
    assert {row["kind"] for row in audit} == {"system_identity", "local_path"}
