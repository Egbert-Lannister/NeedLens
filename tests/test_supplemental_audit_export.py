"""Supplemental artifacts never masquerade as canonical receipt verification."""

import importlib.util
import json
import os
from pathlib import Path

import pytest
from django.utils import timezone
from test_research_quality_runs import args, receipt
from test_research_quality_runs import saved_run as _saved_run

from need2code.core import models as m
from need2code.research import quality_runs as quality
from need2code.research.identity import stringify, text_hash
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db
saved_run = _saved_run


@pytest.fixture(scope="module")
def build_supplemental():
    """Use only a trusted exporter explicitly provided by the test operator."""
    location = os.getenv("NEED2CODE_SUPPLEMENTAL_AUDIT_SCRIPT")
    if not location:
        pytest.skip("Optional supplemental audit exporter not configured")
    script = Path(location)
    if not script.is_absolute() or not script.is_file() or script.suffix != ".py":
        pytest.fail(
            "NEED2CODE_SUPPLEMENTAL_AUDIT_SCRIPT must be an absolute Python file"
        )
    spec = importlib.util.spec_from_file_location("supplemental_export", script)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.build_supplemental


@pytest.fixture
def large_history(saved_run, monkeypatch):
    monkeypatch.setattr(quality, "MAX_BYTES", 1_000_000)
    extra = []
    for sequence in (9000, 9001):
        extra.append(
            m.AgentStep.objects.create(
                runId=saved_run,
                sequence=sequence,
                stage="analyzing",
                tool="synthetic-large",
                input=stringify({"large": "x" * 600_000}),
            )
        )
    return extra


def test_canonical_limit_remains_for_large_aggregate_history(saved_run, large_history):
    with pytest.raises(ResearchError, match="QUALITY_EXPORT_LIMIT"):
        quality.read_run(*args(saved_run))


def test_large_aggregate_history_streams(build_supplemental, saved_run, large_history):
    artifacts = build_supplemental(*args(saved_run))
    result = json.loads(artifacts["supplemental-audit.json"])
    assert (
        result["classification"] == "Supplemental audit; not a canonical review bundle"
    )
    assert result["coverage"]["step_raw_input_output_bytes"] > quality.MAX_BYTES
    exported = {
        row["id"]: row
        for row in map(json.loads, artifacts["step-hashes.jsonl"].splitlines())
    }
    assert len(exported) == m.AgentStep.objects.filter(runId=saved_run).count()
    assert all(
        exported[row.pk]["input_sha256"] == text_hash(row.input)
        for row in large_history
    )
    usage = json.loads(artifacts["usage-records.json"])
    assert (
        len(usage)
        == m.ResearchUsage.objects.filter(runId=saved_run, revision=1).count()
    )
    assert result["usage_summary"]["model"]["totalTokens"]["total"] == sum(
        row["totalTokens"] for row in usage
    )
    assert all(
        row["exact_work_request_binding"] == "not_replayed_in_supplemental_audit"
        for row in json.loads(artifacts["ledger-records.json"])
    )


def test_oversized_single_step_rejected_before_hydration(
    build_supplemental, saved_run, monkeypatch
):
    monkeypatch.setattr(quality, "MAX_BYTES", 1_000_000)
    m.AgentStep.objects.create(
        runId=saved_run,
        sequence=9000,
        stage="analyzing",
        tool="too-large",
        input=stringify({"large": "x" * 1_000_001}),
    )
    monkeypatch.setattr(
        m.AgentStep,
        "from_db",
        lambda *args, **kwargs: pytest.fail("Oversized history hydrated"),
    )
    with pytest.raises(ResearchError, match="QUALITY_EXPORT_LIMIT"):
        build_supplemental(*args(saved_run))


def test_current_revocation_blocks_supplemental_content(build_supplemental, saved_run):
    m.ResearchDocument.objects.filter(originProjectId=saved_run.projectId_id).update(
        deletedAt=timezone.now()
    )
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        build_supplemental(*args(saved_run))


def test_rejected_private_candidate_in_last_large_step_still_blocks(
    build_supplemental, saved_run, monkeypatch
):
    monkeypatch.setattr(quality, "MAX_BYTES", 1_000_000)
    owner, *_ = args(saved_run)
    foreign = m.Project.objects.create(userId_id=owner, title="Private history")
    document = m.ResearchDocument.objects.create(
        userId=owner,
        originProjectId=foreign.pk,
        originKey="historical",
        sourceUrl="",
        kind="evidence",
        visibility="private",
    )
    version = m.ResearchDocumentVersion.objects.create(
        documentId=document,
        contentHash="synthetic",
        data='{"text":"rejected private memory"}',
    )
    for sequence in (9000, 9001):
        value = {"large": "x" * 600_000}
        if sequence == 9001:
            value["candidates"] = [{"versionId": version.pk}]
        m.AgentStep.objects.create(
            runId=saved_run,
            sequence=sequence,
            stage="memory",
            tool="memory_applicability",
            input=stringify(value),
        )
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        build_supplemental(*args(saved_run))


def test_unknown_source_tokens_do_not_erase_recorded_model_tokens(
    build_supplemental, saved_run
):
    receipt(saved_run, None, {"source": "synthetic"}, purpose="source_page")
    summary = json.loads(
        build_supplemental(*args(saved_run))["supplemental-audit.json"]
    )["usage_summary"]
    assert summary["model"]["totalTokens"]["availability"] == "recorded"
    assert summary["model"]["totalTokens"]["total"] > 0
    assert summary["source"]["totalTokens"]["availability"] == "unknown"
    assert summary["source"]["totalTokens"]["total"] is None


def test_usage_mismatch_is_not_exported_as_valid_cost(build_supplemental, saved_run):
    usage = m.ResearchUsage.objects.filter(runId=saved_run).first()
    usage.totalTokens += 1
    usage.save(update_fields=["totalTokens"])
    with pytest.raises(ResearchError, match="QUALITY_USAGE_BINDING_INVALID"):
        build_supplemental(*args(saved_run))


def test_saved_report_is_exact_and_approval_is_not_granted(
    build_supplemental, saved_run
):
    row = m.ResearchEvaluation.objects.get(runId=saved_run)
    value = json.loads(row.data)
    report = "# Explicit synthetic fixture\n\nInsufficient evidence.\n"
    m.ResearchSnapshot.objects.create(
        runId=saved_run,
        revision=1,
        plan=stringify(value["inputSnapshot"]["plan"]),
        evidence=stringify(value["inputSnapshot"]["evidence"]),
        evaluation=row.data,
        report=report,
    )
    artifacts = build_supplemental(*args(saved_run))
    assert artifacts["snapshot-r1.report.md"] == report
    summary = json.loads(artifacts["supplemental-audit.json"])
    assert summary["reports"][0]["report_sha256"] == text_hash(report)
    assert summary["reports"][0]["approved"] is False
    assert json.loads(artifacts["verified-evaluations.json"])[0]["evaluation"] == value
