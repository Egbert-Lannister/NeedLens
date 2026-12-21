"""Offline v2 checks: immutable audit, paired scores, real anchors and no retry."""

import copy
import json
import threading

import pytest

from scripts import judge_live_product_comparison_v2 as j


def fixture_inputs(*, missing_need2code=False, missing_both=False):
    manifest = {
        "protocol": j.legacy.PROTOCOL,
        "experiment_id": "synthetic-v2",
        "tasks": [
            {"case_id": cid, "objective": f"Assess {cid}."}
            for cid in sorted(j.CASE_IDS)
        ],
        "judge": {"model": j.MODEL, "orders": ["AB", "BA"], "dimensions": j.DIMENSIONS},
    }
    arms = {}
    for task in manifest["tasks"]:
        arms[task["case_id"]] = {}
        for arm in j.ARMS:
            present = not missing_both and not (
                missing_need2code and arm == "need2code"
            )
            text = (
                (
                    "# Need2Code\n\nStrong evidence.\nNext: test users."
                    if arm == "need2code"
                    else "# Codex\n\nLimited evidence.\nNext: collect feedback."
                )
                if present
                else ""
            )
            arms[task["case_id"]][arm] = j.legacy._arm(
                {},
                text,
                [],
                completed=present,
                status="completed" if present else "failed",
            )
    return manifest, arms


def response(request):
    payload = json.loads(request["messages"][1]["content"])
    reports = {}
    scores = {}
    for label, report in payload["reports"].items():
        if not report["final_report_present"]:
            reports[label] = None
            scores[label] = 0
            continue
        text = "\n".join(row["text"] for row in report["report_lines"])
        score = 3 if "Strong evidence" in text else 2
        anchor = next(
            row["id"] for row in report["report_lines"] if "evidence" in row["text"]
        )
        reports[label] = {
            "dimensions": {
                name: {
                    "score": score,
                    "reason": "Evidence remains limited.",
                    "report_line_ids": [anchor],
                }
                for name in j.DIMENSIONS
            },
            "source_verification": {
                "status": "unverifiable",
                "reason": "No retrieved source body.",
            },
            "uncertainties": ["Representativeness remains unknown."],
        }
        scores[label] = score
    judgment = {
        "reports": reports,
        "preference": max(scores, key=scores.get)
        if scores["A"] != scores["B"]
        else "tie",
        "preference_reason": "Stronger supported decision.",
        "uncertainty": "Small evidence set.",
    }
    return {
        "choices": [
            {"message": {"content": json.dumps(judgment)}, "finish_reason": "stop"}
        ],
        "usage": {"prompt_tokens": 100, "completion_tokens": 50},
    }


def payload_and_value():
    manifest, arms = fixture_inputs()
    task = manifest["tasks"][0]
    payload = j.make_payload(
        task, arms[task["case_id"]], [], {"A": "need2code", "B": "codex"}, j.DIMENSIONS
    )
    value = json.loads(
        response(j.make_request(payload))["choices"][0]["message"]["content"]
    )
    return payload, value


def test_paired_scores_and_immutable_precall_artifacts(tmp_path):
    manifest, arms = fixture_inputs(missing_need2code=True)
    output = tmp_path / "judge"
    calls = []

    def send(request):
        payload = json.loads(request["messages"][1]["content"])
        assert "Need2Code" not in request["messages"][1]["content"]
        assert "Codex" not in request["messages"][1]["content"]
        assert (
            request["model"] == "deepseek-v4-pro"
            and request["reasoning_effort"] == "low"
        )
        cid = next(
            task["case_id"]
            for task in manifest["tasks"]
            if task["objective"] == payload["objective"]
        )
        existing = list((output / cid).glob("judge-*.started.json"))
        assert existing
        index = len(existing)
        assert j.legacy.read_json(output / cid / f"request-{index}.json") == request
        assert j.legacy.read_json(output / cid / f"payload-{index}.json") == payload
        assert not (output / cid / f"judge-{index}.json").exists()
        assert j.legacy.read_json(output / "protocol.json")["expected_cases"] == 6
        calls.append(request)
        return response(request)

    result = j.run_comparison(manifest, arms, {}, output, send=send, workers=1)
    assert len(calls) == 12
    assert result["expected_cases"] == 6
    assert result["aggregate"]["need2code"]["delivery_adjusted_mean"] == 0
    assert result["aggregate"]["need2code"]["quality_on_completed"] is None
    assert result["aggregate"]["codex"]["delivery_adjusted_mean"] == 50
    for case in result["cases"]:
        first, second = case["judgments"]
        assert first["order"]["A"] == second["order"]["B"]
        assert first["payload_sha256"] != second["payload_sha256"]
        assert case["scores"]["need2code"]["dimensions"] == dict.fromkeys(
            j.DIMENSIONS, 0
        )
        for index in (1, 2):
            directory = output / case["case_id"]
            assert (
                j.legacy.read_json(directory / f"judge-{index}.started.json")["status"]
                == "started"
            )
            saved = j.legacy.read_json(directory / f"judge-{index}.json")
            assert saved["raw_response"]["usage"] == saved["usage"]
            assert saved["raw_response_text"]
            assert (
                j.legacy.read_json(directory / f"response-{index}.json")["usage"][
                    "completion_tokens"
                ]
                == 50
            )
    with pytest.raises(FileExistsError):
        j.run_comparison(manifest, arms, {}, output, send=send)
    assert len(calls) == 12


@pytest.mark.parametrize("anchor", ["A:L999999", "B:L000003", "A:L000002", "", 3])
def test_rejects_nonexistent_cross_report_blank_or_invalid_line_anchors(anchor):
    payload, value = payload_and_value()
    value["reports"]["A"]["dimensions"]["coverage"]["report_line_ids"] = [anchor]
    with pytest.raises(j.JudgeError, match="anchor"):
        j.validate_judgment(value, payload)


@pytest.mark.parametrize(
    "field,bad",
    [("score", True), ("score", 5), ("reason", " "), ("report_line_ids", [])],
)
def test_scores_require_real_integer_reason_and_anchors(field, bad):
    payload, value = payload_and_value()
    value["reports"]["A"]["dimensions"]["coverage"][field] = bad
    with pytest.raises(j.JudgeError):
        j.validate_judgment(value, payload)


def test_source_absence_and_truncation_cannot_be_fully_verified():
    payload, value = payload_and_value()
    value["reports"]["A"]["source_verification"]["status"] = "fully_verified"
    with pytest.raises(j.JudgeError, match="Incomplete snapshots"):
        j.validate_judgment(value, payload)
    payload["reports"]["A"]["source_urls"] = ["https://example.com"]
    payload["source_snapshots"] = [
        {
            "url": "https://example.com",
            "text": "partial",
            "status": "available_snapshot",
            "independently_retrieved": True,
            "truncated": True,
        }
    ]
    with pytest.raises(j.JudgeError, match="Incomplete snapshots"):
        j.validate_judgment(value, payload)
    payload["source_snapshots"][0]["truncated"] = False
    assert j.validate_judgment(value, payload) is value


def test_one_invalid_order_is_retained_not_retried_and_nulls_aggregate(tmp_path):
    manifest, arms = fixture_inputs()
    calls = []

    def send(request):
        calls.append(request)
        if len(calls) == 1:
            return {
                "choices": [
                    {"message": {"content": "not JSON"}, "finish_reason": "stop"}
                ],
                "usage": {"total_tokens": 77},
            }
        return response(request)

    output = tmp_path / "judge"
    result = j.run_comparison(manifest, arms, {}, output, send=send, workers=1)
    assert len(calls) == 12
    assert len(result["judge_failed_cases"]) == 1
    for arm in j.ARMS:
        assert result["aggregate"][arm]["delivery_adjusted_mean"] is None
        assert result["aggregate"][arm]["quality_on_completed"] is None
        assert result["aggregate"][arm]["quality_measured_cases"] == 5
        assert result["cases"][0]["scores"][arm]["quality_on_completed"] is None
    saved = j.legacy.read_json(
        output / manifest["tasks"][0]["case_id"] / "judge-1.json"
    )
    assert saved["status"] == "failed" and saved["usage"]["total_tokens"] == 77
    assert saved["raw_response"]["choices"][0]["message"]["content"] == "not JSON"


def test_no_report_cases_stay_in_fixed_denominator_without_calls(tmp_path):
    manifest, arms = fixture_inputs(missing_both=True)

    def send(_request):
        pytest.fail("No paid call is needed for two absent reports")

    result = j.run_comparison(manifest, arms, {}, tmp_path / "judge", send=send)
    assert len(result["cases"]) == 6
    for arm in j.ARMS:
        assert result["aggregate"][arm]["delivery_adjusted_mean"] == 0
        assert result["aggregate"][arm]["expected_cases"] == 6


def test_max_three_parallel_cases_with_sequential_orders(tmp_path):
    manifest, arms = fixture_inputs()
    gate = threading.Barrier(3)
    lock = threading.Lock()
    active = set()
    peak = 0
    count = 0

    def send(request):
        nonlocal peak, count
        objective = json.loads(request["messages"][1]["content"])["objective"]
        with lock:
            assert objective not in active
            active.add(objective)
            peak = max(peak, len(active))
            count += 1
        gate.wait(timeout=5)
        result = response(request)
        with lock:
            active.remove(objective)
        return result

    result = j.run_comparison(
        manifest, arms, {}, tmp_path / "judge", send=send, workers=3
    )
    assert peak == 3 and count == 12
    assert not result["judge_failed_cases"]
    assert result["aggregate"]["need2code"]["delivery_adjusted_mean"] == 75


def test_manifest_requires_exact_six_cases_and_fixed_weights(tmp_path):
    manifest, _ = fixture_inputs()
    path = tmp_path / "manifest.json"
    j.write_new(path, manifest)
    assert j.load_manifest(path) == manifest
    wrong = copy.deepcopy(manifest)
    wrong["tasks"].pop()
    other = tmp_path / "wrong.json"
    j.write_new(other, wrong)
    with pytest.raises(j.JudgeError, match="six"):
        j.load_manifest(other)


def test_non_json_http_error_body_saved_before_validation(monkeypatch):
    import httpx

    class Response:
        status_code = 503
        text = "service unavailable"

        def json(self):
            raise ValueError("not JSON")

    class Client:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            pass

        def post(self, *_args, **_kwargs):
            return Response()

    monkeypatch.setattr(httpx, "Client", Client)
    payload, _ = payload_and_value()
    saved = []
    result = j.judge_once(
        payload,
        j.make_request(payload),
        {"base": "https://example.com", "key": "synthetic"},
        save_response=saved.append,
    )
    assert result["status"] == "failed"
    assert result["http_status"] == 503
    assert saved[0]["raw_response_text"] == "service unavailable"
    assert result["usage"] is None


def test_transport_failure_has_no_retry_and_sanitized_failure():
    payload, _ = payload_and_value()
    calls = []

    def send(request):
        calls.append(request)
        raise RuntimeError("secret must not appear in diagnostics")

    result = j.judge_once(
        payload, j.make_request(payload), send=send, save_response=lambda _value: None
    )
    assert len(calls) == 1 and result["status"] == "failed"
    assert "secret" not in json.dumps(result)
    assert result["raw_response"] is None and result["usage"] is None


def test_evidence_id_mapping_filters_uncited_materials_and_preserves_missing_ids():
    manifest, arms = fixture_inputs()
    cid = manifest["tasks"][0]["case_id"]
    materials = [
        {"id": "e1", "url": "https://example.com/source", "text": "one"},
        {"id": "e2", "url": "https://example.com/source", "text": "two"},
        {"id": "unusable", "url": None, "text": "No public URL"},
        {"id": "direct", "url": "https://example.com/direct", "text": "direct"},
        *[
            {
                "id": f"unused{i}",
                "url": f"https://example.com/unused/{i}",
                "text": "unused",
            }
            for i in range(120)
        ],
    ]
    report = "Claim [evidence:e1] [evidence:e1] [evidence:e2] [evidence:missing] [evidence:unusable]. See https://example.com/direct"
    arms[cid]["need2code"] = j.legacy._arm(
        {}, report, j.legacy.source_rows(materials), completed=True, status="completed"
    )
    arms[cid]["codex"] = j.legacy._arm(
        {},
        "Baseline",
        [{"url": "https://example.com/baseline"}],
        completed=True,
        status="completed",
    )
    prepared = j.prepare_case_arms(arms[cid], materials)
    record = prepared["need2code"]
    assert record["citation_index"] == {
        "e1": "https://example.com/source",
        "e2": "https://example.com/source",
        "missing": None,
        "unusable": None,
    }
    assert record["missing_evidence_ids"] == ["missing"]
    assert record["citation_material_audit"]["unresolvable_evidence_ids"] == [
        "unusable"
    ]
    assert record["citation_material_audit"]["unreferenced_materials"] == 120
    assert record["citation_material_audit"]["referenced_materials"] == 4
    assert record["citation_material_audit"]["included_public_materials"] == 3
    assert record["report_markdown"] == arms[cid]["need2code"]["report_markdown"]
    assert len(arms[cid]["need2code"]["sources"]) == 123  # Input was not mutated.
    assert j.prepare_case_arms(prepared) == prepared  # Idempotent counts.
    assert j.gather_source_urls({cid: prepared}) == [
        "https://example.com/baseline",
        "https://example.com/direct",
        "https://example.com/source",
    ]
    sources = j.legacy.make_sources(prepared, {})
    assert len(sources) == 3  # 120 irrelevant materials never hit the 100-source cap.
    payload = j.make_payload(
        manifest["tasks"][0],
        prepared,
        sources,
        {"A": "need2code", "B": "codex"},
        j.DIMENSIONS,
    )
    assert payload["reports"]["A"]["citation_index"] == record["citation_index"]


def test_unresolved_evidence_id_prevents_full_verification():
    payload, value = payload_and_value()
    payload["reports"]["A"].update(
        source_urls=["https://example.com"],
        citation_index={"missing": None},
        missing_evidence_ids=["missing"],
    )
    payload["source_snapshots"] = [
        {
            "url": "https://example.com",
            "text": "full",
            "status": "available_snapshot",
            "independently_retrieved": True,
            "truncated": False,
        }
    ]
    value["reports"]["A"]["source_verification"]["status"] = "fully_verified"
    with pytest.raises(j.JudgeError, match="Incomplete snapshots"):
        j.validate_judgment(value, payload)


def test_load_inputs_keeps_cited_id_even_without_exported_public_url(tmp_path):
    manifest, _ = fixture_inputs()
    task = manifest["tasks"][0]
    root = tmp_path / "need2code"
    directory = root / task["case_id"]
    directory.mkdir(parents=True)
    j.write_new(
        directory / "result.json",
        {
            "protocol": j.legacy.PROTOCOL,
            "case_id": task["case_id"],
            "task_sha256": j.legacy.digest(task),
            "report_available": True,
            "research_completed": True,
            "status": "completed",
        },
    )
    (directory / "final_report.md").write_text(
        "Claim [evidence:private-source]", encoding="utf-8"
    )
    j.write_new(
        directory / "materials.json",
        [
            {
                "id": "private-source",
                "url": None,
                "text": "Material without a public citation URL",
            }
        ],
    )
    codex = tmp_path / "codex.json"
    j.write_new(codex, {"protocol": "open-web-research-results-v1", "cases": []})
    loaded = j.load_inputs(manifest, root, codex)
    record = loaded[task["case_id"]]["need2code"]
    assert record["citation_index"] == {"private-source": None}
    assert record["missing_evidence_ids"] == []
    assert record["citation_material_audit"]["unresolvable_evidence_ids"] == [
        "private-source"
    ]
    assert record["citation_material_audit"]["unreferenced_materials"] == 0
    assert j.gather_source_urls(loaded) == []
