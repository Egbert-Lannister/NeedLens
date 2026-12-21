"""Offline manifest/target locking and parity checks for gateway judge v3."""

import copy
import json

import pytest
from test_live_product_judge_v2 import fixture_inputs as v2_inputs
from test_live_product_judge_v2 import response as v2_response

from scripts import judge_live_product_comparison_v3 as j

MODEL = "deepseek-v4.1-flash-1017"
ENDPOINT = "https://gateway.invalid/v1"


def fixture_inputs(**kwargs):
    manifest, arms = v2_inputs(**kwargs)
    manifest["experiment_id"] = "synthetic-v3"
    manifest["need2code"] = {"model": MODEL}
    manifest["judge"].update(
        protocol=j.JUDGE_PROTOCOL,
        model=MODEL,
        endpoint=ENDPOINT,
        reasoning_effort="low",
        writer_model=MODEL,
        model_family="deepseek",
        writer_model_family="deepseek",
        protocol_spec_sha256=j.legacy.digest(j.PROTOCOL_SPEC),
    )
    return manifest, arms


def response(request):
    result = v2_response(request)
    result["model"] = request["model"]
    return result


def test_six_cases_paired_scoring_and_precall_target_audit(tmp_path):
    manifest, arms = fixture_inputs(missing_need2code=True)
    output = tmp_path / "judge"
    calls = []

    def send(request):
        assert request["model"] == MODEL
        assert request["reasoning_effort"] == "low"
        assert request["response_format"] == {"type": "json_object"}
        assert request["max_tokens"] == 8000
        protocol = j.legacy.read_json(output / "protocol.json")
        assert protocol["locked_configuration"]["model"] == MODEL
        assert protocol["locked_configuration"]["endpoint"] == ENDPOINT
        assert protocol["locked_configuration"]["same_model_family"] is True
        assert protocol["protocol_spec_sha256"] == j.legacy.digest(j.PROTOCOL_SPEC)
        payload = json.loads(request["messages"][1]["content"])
        assert payload["judge_protocol"] == j.JUDGE_PROTOCOL
        cid = next(
            task["case_id"]
            for task in manifest["tasks"]
            if task["objective"] == payload["objective"]
        )
        started = list((output / cid).glob("judge-*.started.json"))
        assert started
        assert (
            j.legacy.read_json(output / cid / f"request-{len(started)}.json") == request
        )
        calls.append(request)
        return response(request)

    result = j.run_comparison(manifest, arms, {}, output, send=send, workers=1)
    assert len(calls) == 12
    assert result["judge_model"] == MODEL and result["judge_endpoint"] == ENDPOINT
    assert result["aggregate"]["need2code"]["delivery_adjusted_mean"] == 0
    assert result["aggregate"]["need2code"]["quality_on_completed"] is None
    assert result["aggregate"]["codex"]["delivery_adjusted_mean"] == 50
    assert j.SAME_FAMILY_LIMITATION in result["limitations"]
    for case in result["cases"]:
        first, second = case["judgments"]
        assert first["order"]["A"] == second["order"]["B"]
        assert first["model_identity_status"] == "matched"
        assert case["scores"]["need2code"]["dimensions"] == dict.fromkeys(
            j.DIMENSIONS, 0
        )
        assert case["paired_judge_status"] == "complete"
    with pytest.raises(FileExistsError):
        j.run_comparison(manifest, arms, {}, output, send=send)
    assert len(calls) == 12


@pytest.mark.parametrize(
    "field,value",
    [
        ("model", ""),
        ("endpoint", "https://user:secret@gateway.invalid/v1"),
        ("endpoint", "https://gateway.invalid/v1?key=secret"),
        ("endpoint", "https://gateway.invalid/v1#secret"),
        ("endpoint", "http://gateway.invalid/v1"),
        ("endpoint", "https://gateway.invalid:bad/v1"),
        ("endpoint", "https://gateway.invalid/v1/chat/completions"),
        ("protocol", j.v2.JUDGE_PROTOCOL),
        ("protocol_spec_sha256", "old-hash"),
        ("reasoning_effort", "high"),
        ("writer_model", "another-model"),
        ("model_family", None),
        ("writer_model_family", ""),
        ("dimensions", {**j.DIMENSIONS, "coverage": 21}),
    ],
)
def test_invalid_preregistration_refused_before_output_or_transport(
    tmp_path, field, value
):
    manifest, arms = fixture_inputs()
    manifest["judge"][field] = value
    output = tmp_path / "judge"
    with pytest.raises(j.JudgeError):
        j.run_comparison(
            manifest, arms, {}, output, send=lambda _: pytest.fail("must not send")
        )
    assert not output.exists()


def test_exact_six_and_protocol_hash_are_required(tmp_path):
    manifest, _ = fixture_inputs()
    path = tmp_path / "manifest.json"
    j.write_new(path, manifest)
    assert j.load_manifest(path) == manifest
    for change in ("case", "missing_hash"):
        altered = copy.deepcopy(manifest)
        if change == "case":
            altered["tasks"].pop()
        else:
            altered["judge"].pop("protocol_spec_sha256")
        with pytest.raises(j.JudgeError):
            j.validate_manifest(altered)


def test_live_environment_has_no_implicit_fallback_and_validates_all_locks():
    manifest, _ = fixture_inputs()
    values = {
        "JUDGE_API_KEY": "synthetic-key",
        "JUDGE_BASE_URL": ENDPOINT + "/",
        "JUDGE_MODEL": MODEL,
    }
    assert j.judge_target(manifest, environ=values) == {
        "key": "synthetic-key",
        "base": ENDPOINT,
        "model": MODEL,
    }
    for field in values:
        bad = dict(values)
        bad.pop(field)
        bad.update(
            DEEPSEEK_API_KEY="research-key",
            DEEPSEEK_BASE_URL=ENDPOINT,
            DEEPSEEK_MODEL=MODEL,
        )
        with pytest.raises(j.JudgeError):
            j.judge_target(manifest, environ=bad)
    for field, changed in (
        ("JUDGE_BASE_URL", "https://different.invalid/v1"),
        ("JUDGE_MODEL", "other-model"),
    ):
        with pytest.raises(j.JudgeError):
            j.judge_target(manifest, environ={**values, field: changed})


@pytest.mark.parametrize(
    "change", [{"model": "other"}, {"base": "https://other.invalid/v1"}]
)
def test_injected_target_cannot_bypass_manifest_lock(tmp_path, change):
    manifest, arms = fixture_inputs()
    target = {"model": MODEL, "base": ENDPOINT, "key": "synthetic", **change}
    output = tmp_path / "judge"
    with pytest.raises(j.JudgeError):
        j.run_comparison(
            manifest,
            arms,
            {},
            output,
            target=target,
            send=lambda _: pytest.fail("must not send"),
        )
    assert not output.exists()


def test_response_model_mismatch_is_retained_without_retry_and_nulls_pair(tmp_path):
    manifest, arms = fixture_inputs()
    calls = []

    def send(request):
        calls.append(request)
        result = response(request)
        if len(calls) == 1:
            result["model"] = "silent-fallback-model"
        return result

    output = tmp_path / "judge"
    report = j.run_comparison(manifest, arms, {}, output, send=send, workers=1)
    assert len(calls) == 12 and len(report["judge_failed_cases"]) == 1
    audit = j.legacy.read_json(
        output / manifest["tasks"][0]["case_id"] / "judge-1.json"
    )
    assert audit["model_identity_status"] == "mismatched"
    assert audit["raw_response"]["model"] == "silent-fallback-model"
    assert audit["usage"]["completion_tokens"] == 50
    assert report["aggregate"]["need2code"]["delivery_adjusted_mean"] is None


def test_missing_response_model_is_explicitly_unverified(tmp_path):
    manifest, arms = fixture_inputs()
    report = j.run_comparison(manifest, arms, {}, tmp_path / "judge", send=v2_response)
    assert (
        report["cases"][0]["judgments"][0]["model_identity_status"]
        == "unverified_absent"
    )


def test_identity_masking_keeps_new_version_suffixes_private_and_urls_intact():
    text = "Need2Code using deepseek-v4.1-flash-1017 and deepseek-v4-1-flash, Codex using custom.model-123.\nEvidence stays limited. https://example.com/deepseek-v4.1-flash-1017"
    anonymous, events = j.anonymize_report(text, (MODEL, "custom.model-123"))
    assert anonymous.splitlines()[0].count("[research system]") == 5
    assert "flash" not in anonymous.splitlines()[0]
    assert (
        "1017" not in anonymous.splitlines()[0]
        and "123" not in anonymous.splitlines()[0]
    )
    assert anonymous.splitlines()[1] == text.splitlines()[1]
    assert len(events) == 5
    ordinary, _ = j.anonymize_report("DeepSeek research is limited.", (MODEL,))
    assert ordinary == "[research system] research is limited."


def test_load_inputs_masks_configured_model_before_legacy_and_preserves_hashes(
    tmp_path,
):
    manifest, _ = fixture_inputs()
    manifest["judge"]["model"] = "custom.model-123"
    task = manifest["tasks"][0]
    directory = tmp_path / "research" / task["case_id"]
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
    text = f"Created using {MODEL} and custom.model-123.\nClaim [evidence:e1]."
    (directory / "final_report.md").write_text(text, encoding="utf-8")
    j.write_new(
        directory / "materials.json",
        [
            {"id": "e1", "url": "https://example.com/source"},
            {"id": "unused", "url": "https://example.com/unused"},
        ],
    )
    codex = tmp_path / "codex.json"
    j.write_new(
        codex,
        {
            "protocol": "open-web-research-results-v1",
            "cases": [
                {
                    "case_id": task["case_id"],
                    "report_markdown": "Codex delivered evidence.",
                }
            ],
        },
    )
    arms = j.load_inputs(manifest, tmp_path / "research", codex)
    record = arms[task["case_id"]]["need2code"]
    assert (
        MODEL not in record["report_markdown"]
        and "custom.model" not in record["report_markdown"]
    )
    assert record["report_sha256"] == j.legacy.digest(text)
    assert record["citation_index"] == {"e1": "https://example.com/source"}
    assert j.gather_source_urls(arms) == ["https://example.com/source"]


def test_no_reports_skip_calls_and_existing_versions_are_unchanged(tmp_path):
    manifest, arms = fixture_inputs(missing_both=True)
    old_spec = copy.deepcopy(j.v2.PROTOCOL_SPEC)
    result = j.run_comparison(
        manifest,
        arms,
        {},
        tmp_path / "judge",
        send=lambda _: pytest.fail("no report needs no call"),
    )
    assert result["aggregate"]["need2code"]["delivery_adjusted_mean"] == 0
    assert j.v2.MODEL == j.legacy.MODEL == "deepseek-v4-pro"
    assert j.v2.PROTOCOL_SPEC == old_spec
    assert j.v2.make_request({})["model"] == "deepseek-v4-pro"


@pytest.mark.parametrize("anchor", ["A:L999999", "B:L000003", "A:L000002", "", 3])
def test_original_line_anchor_rejections_remain(anchor):
    manifest, arms = fixture_inputs()
    task = manifest["tasks"][0]
    payload = j.make_payload(
        task, arms[task["case_id"]], [], {"A": "need2code", "B": "codex"}, j.DIMENSIONS
    )
    value = json.loads(
        response(j.make_request(payload, MODEL))["choices"][0]["message"]["content"]
    )
    value["reports"]["A"]["dimensions"]["coverage"]["report_line_ids"] = [anchor]
    with pytest.raises(j.JudgeError, match="anchor"):
        j.validate_judgment(value, payload)
