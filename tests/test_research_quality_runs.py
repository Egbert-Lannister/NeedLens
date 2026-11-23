"""Saved synthetic research exercises the real read/authorization/score bridge.

These fixtures create local database receipts, not measured provider executions.
"""

import json
from copy import deepcopy

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from test_investigation_evaluation import commit, enabled_fixture, seal

from need2code.compat import iso_milliseconds
from need2code.core import models as m
from need2code.research import analysis, approval, evaluation
from need2code.research import quality_eval as q
from need2code.research import quality_runs as runs
from need2code.research.identity import bound_hash, stringify, text_hash
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def receipt(run, context, raw, *, purpose="fixture_model", pending=False):
    sequence = (
        m.AgentStep.objects.filter(runId=run).order_by("-sequence").first().sequence
        if m.AgentStep.objects.filter(runId=run).exists()
        else 0
    ) + 1
    context = context or {"syntheticSequence": sequence}
    request = {
        "fixture": sequence,
        "headers": {"Authorization": "do-not-export-credential"},
    }
    target = {
        "endpoint": "https://secret-user:secret-pass@example.invalid?api_key=do-not-export",
        "model": "synthetic-fixture",
    }
    state = json.loads(run.researchState)
    identity = {
        "protocol": "python-foreground-v1",
        "runId": run.pk,
        "revision": 1,
        "stage": "evaluating",
        "round": state["round"],
        "planVersion": state["planVersion"],
        "input": context,
    }
    logical = bound_hash(identity)
    work = {
        "protocol": "python-foreground-v1",
        "identity": identity,
        "stage": "evaluating",
        "ownerId": run.projectId.userId_id,
        "runId": run.pk,
        "revision": 1,
        "logicalTaskKey": logical,
        "requestSha256": text_hash(stringify(request)),
        "request": request,
        "target": target,
        "targetLabel": "synthetic-provider/fixture",
        "purpose": purpose,
        "context": context,
    }
    step = m.AgentStep.objects.create(
        runId=run,
        sequence=sequence,
        stage="evaluating",
        tool="synthetic-provider-receipt",
        status="completed",
        input=stringify(work),
    )
    value = {
        "protocol": "persistent-model-attempts-v1",
        "runId": run.pk,
        "revision": 1,
        "logicalTaskKey": logical,
        "ordinal": 0,
        "purpose": purpose,
        "physicalAttempt": 1,
        "leaseTokenSha256": text_hash("not-exported"),
        "requestSha256": work["requestSha256"],
        "targetSha256": bound_hash(target),
        "status": "started" if pending else "response",
        "startedAt": iso_milliseconds(timezone.now()),
        "unknownOutcomePossible": pending,
    }
    if not pending:
        usage = m.ResearchUsage.objects.create(
            runId=run,
            revision=1,
            purpose=purpose,
            model="source/fixture"
            if purpose == "source_page"
            else "synthetic-provider/fixture",
            inputTokens=10 if purpose != "source_page" else None,
            outputTokens=5 if purpose != "source_page" else None,
            totalTokens=15 if purpose != "source_page" else None,
            durationMs=12,
            estimatedCostUsd=None,
            status="success",
        )
        response = {
            "content": stringify(raw),
            "finishReason": "stop",
            "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}
            if purpose != "source_page"
            else None,
        }
        value.update(
            usageId=usage.pk,
            response=response,
            responseSha256=bound_hash(response),
            finishedAt=iso_milliseconds(timezone.now()),
        )
    row = m.ResearchMemoryOperation.objects.create(
        userId=run.projectId.userId_id,
        scope=f"research-model:v1:{run.pk}:1:{logical}:0",
        key="1",
        requestHash=bound_hash(
            {key: value[key] for key in ("requestSha256", "targetSha256", "purpose")}
        ),
        result=stringify(value),
    )
    return row, step


def add_receipts(run, value):
    source = value["inputSnapshot"]
    for entry in value["reviews"]["scopes"]:
        scope = entry["scope"]

        def in_scope(item, scope=scope):
            return (
                item["hypothesisId"] == scope["hypothesis"]["id"]
                and item["language"] == scope["market"]["language"]
                and analysis.region(item.get("region"))
                == analysis.region(scope["market"].get("region"))
            )

        for phase in ("draft", "review"):
            receipt(
                run,
                {
                    "protocol": evaluation.PROTOCOL,
                    "inputs": source,
                    "inputHash": value["inputHash"],
                    "scope": entry["scope"],
                    "available": [
                        item for item in source["observations"] if in_scope(item)
                    ],
                    "gaps": [
                        item for item in approval.gaps(source["plan"]) if in_scope(item)
                    ],
                    "phase": phase,
                    "key": entry["key"],
                    "draft": entry["draft"] if phase == "review" else None,
                },
                entry[phase],
            )
    for claim in value["inputSnapshot"]["claims"]:
        for phase, key in (
            ("semantic", "semanticReview"),
            ("fidelity", "quoteFidelity"),
        ):
            raw = {
                key: item
                for key, item in claim["data"][key].items()
                if key not in ("protocol", "inputHash", "reviewedAt")
            }
            before = {
                name: item
                for name, item in claim["data"].items()
                if name
                not in (
                    ("semanticReview", "quoteFidelity")
                    if phase == "semantic"
                    else ("quoteFidelity",)
                )
            }
            receipt(
                run,
                {
                    "protocol": analysis.PROTOCOL,
                    "plan": source["plan"],
                    "corrections": source["corrections"],
                    "phase": phase,
                    "claimId": claim["id"],
                    "claim": before,
                    "materials": [
                        item
                        for item in source["evidence"]
                        if item["id"] in claim["data"]["evidenceIds"]
                    ],
                },
                raw,
            )


@pytest.fixture
def saved_run():
    run, state, _, _ = enabled_fixture(direct=True)
    row = commit(run, state, seal(run, state, answered={"audience", "counterevidence"}))
    add_receipts(run, json.loads(row.data))
    return run


def args(run):
    return run.projectId.userId_id, run.projectId_id, run.pk, 1


def annotations(bundle):
    facts, mappings = [], []
    for index, row in enumerate(bundle["observations"]):
        item = row["data"]
        fact = f"fact-{index}"
        facts.append(
            {
                "id": fact,
                "statement": item["statement"],
                "evidence_ids": [item["citation"]["evidenceId"]],
                "support_quotes": {
                    item["citation"]["evidenceId"]: item["citation"]["quote"]
                },
                "role": item["role"],
                "critical": True,
            }
        )
        mappings.append(
            {
                "observation_ref": row["ref"],
                "observation_sha256": row["sha256"],
                "fact_id": fact,
                "rationale": "Synthetic test labels explicitly map the saved statement without editing citations.",
            }
        )
    return {
        "protocol": runs.ANNOTATIONS,
        "bundle_sha256": bundle["bundle_sha256"],
        "reviewer_id": "synthetic-test-author-not-human-review",
        "label_split": "development",
        "annotation_note": "Synthetic contract fixture; never provider quality evidence.",
        "case": {
            "id": "synthetic-recorded-case",
            "question": bundle["run"]["objective"],
            "annotation": "Synthetic local fixture",
            "evidence": [
                {
                    "id": item["id"],
                    "text": item["text"],
                    "independent_group": item["recorded_independent_key"],
                    "authorized": True,
                    "direct_feedback": False,
                }
                for item in bundle["materials"]
            ],
            "facts": facts,
            "accepted_verdicts": ["insufficient"],
            "direct_feedback_sufficient": False,
        },
        "mappings": mappings,
    }


def save_annotations(tmp_path, value):
    path = tmp_path / "labels.json"
    path.write_text(json.dumps(value), encoding="utf-8")
    return path


def test_export_is_read_only_bound_deterministic_and_omits_credentials(
    saved_run, tmp_path, monkeypatch
):
    import socket

    monkeypatch.setattr(
        socket, "socket", lambda *a, **k: pytest.fail("Unexpected network")
    )
    with CaptureQueriesContext(connection) as queries:
        first = runs.read_run(*args(saved_run))
        second = runs.read_run(*args(saved_run))
    assert first == second
    assert all(
        query["sql"].lstrip().split()[0] in {"SELECT", "SAVEPOINT", "RELEASE"}
        for query in queries
    )
    assert first["provenance"]["status"] == "database_receipts_verified"
    serialized = json.dumps(first)
    assert "do-not-export" not in serialized and "secret-pass" not in serialized
    assert "headers" not in serialized and "leaseToken" not in serialized
    report = runs.export_run(*args(saved_run), tmp_path / "bundle")
    assert report["quality_status"] == "not_measured"
    template = json.loads(
        (tmp_path / "bundle" / "annotation-template.json").read_text()
    )
    assert template["case"] is None and template["mappings"] == []
    with pytest.raises(FileExistsError):
        runs.export_run(*args(saved_run), tmp_path / "bundle")


def test_score_uses_saved_outputs_and_explicit_review_audit(saved_run, tmp_path):
    bundle = runs.read_run(*args(saved_run))
    labels = annotations(bundle)
    # A human equivalent-statement normalization is exposed, never silent.
    labels["case"]["facts"][0]["statement"] += " (canonical test label)"
    report = runs.score_run(
        *args(saved_run), save_annotations(tmp_path, labels), tmp_path / "score"
    )
    assert report["passed"]
    assert report["quality_status"] == "measured_on_annotated_case"
    assert (
        report["normalization_audit"][0]["original_statement"]
        != report["normalization_audit"][0]["normalized_statement"]
    )
    assert report["normalized_output"]["verdict"] == "insufficient"
    assert report["usage"]["model"]["estimated_cost_usd"]["total"] is None
    assert report["time_to_first_key_verification"]["status"] == "not_measured"


def test_in_memory_score_rechecks_db_and_matches_file_score(saved_run, tmp_path):
    labels = annotations(runs.read_run(*args(saved_run)))
    with CaptureQueriesContext(connection) as queries:
        report = runs.score_annotations(*args(saved_run), labels)
    assert all(
        query["sql"].lstrip().split()[0] in {"SELECT", "SAVEPOINT", "RELEASE"}
        for query in queries
    )
    assert report["case_sha256"] == q._hash(
        q.ResearchCase.model_validate(labels["case"]).model_dump()
    )
    assert report == runs.score_run(
        *args(saved_run), save_annotations(tmp_path, labels), tmp_path / "score"
    )
    saved_run.objective = "Changed after annotation"
    saved_run.save(update_fields=["objective"])
    with pytest.raises(ResearchError, match="QUALITY_RUN_CHANGED"):
        runs.score_annotations(*args(saved_run), labels)


def test_unmapped_observations_cannot_be_silently_omitted(saved_run, tmp_path):
    labels = annotations(runs.read_run(*args(saved_run)))
    labels["mappings"].pop()
    report = runs.score_run(
        *args(saved_run), save_annotations(tmp_path, labels), tmp_path / "score"
    )
    assert not report["passed"]
    assert len(report["normalized_output"]["findings"]) == len(labels["case"]["facts"])
    assert report["score"]["missing_critical_fact_ids"]


@pytest.mark.parametrize(
    "mutation",
    [
        "text",
        "coverage",
        "hash",
        "unknown_ref",
        "duplicate_mapping",
        "verdict_override",
        "citation_override",
    ],
)
def test_labels_cannot_replace_raw_originals_or_outputs(saved_run, tmp_path, mutation):
    labels = annotations(runs.read_run(*args(saved_run)))
    if mutation == "text":
        labels["case"]["evidence"][0]["text"] += " fabricated"
    elif mutation == "coverage":
        duplicate = deepcopy(labels["case"]["evidence"][0])
        duplicate["id"] = "another-document"
        labels["case"]["evidence"].append(duplicate)
    elif mutation == "hash":
        labels["mappings"][0]["observation_sha256"] = "0" * 64
    elif mutation == "unknown_ref":
        labels["mappings"][0]["observation_ref"] = "absent"
    elif mutation == "duplicate_mapping":
        labels["mappings"].append(labels["mappings"][0])
    elif mutation == "verdict_override":
        labels["verdict"] = "promising"
    else:
        labels["mappings"][0]["citations"] = []
    with pytest.raises((ResearchError, q.QualityError)):
        runs.score_run(
            *args(saved_run), save_annotations(tmp_path, labels), tmp_path / "score"
        )
    assert not (tmp_path / "score").exists()


def test_authentication_revision_purge_and_changed_run_fail_before_writes(
    saved_run, tmp_path
):
    owner, project, key, revision = args(saved_run)
    with pytest.raises(ResearchError, match="NOT_FOUND"):
        runs.export_run("other-owner", project, key, revision, tmp_path / "foreign")
    with pytest.raises(ResearchError, match="QUALITY_REVISION_INVALID"):
        runs.read_run(owner, project, key, 2)
    labels = annotations(runs.read_run(*args(saved_run)))
    m.AgentDecision.objects.create(
        runId=saved_run, decision="new", rationale="Run changed"
    )
    with pytest.raises(ResearchError, match="QUALITY_RUN_CHANGED"):
        runs.score_run(
            *args(saved_run), save_annotations(tmp_path, labels), tmp_path / "changed"
        )
    state = json.loads(saved_run.researchState)
    state["purged"] = True
    saved_run.researchState = stringify(state)
    saved_run.save()
    with pytest.raises(ResearchError, match="SOURCE_PURGED"):
        runs.export_run(*args(saved_run), tmp_path / "purged")
    assert not (tmp_path / "foreign").exists() and not (tmp_path / "purged").exists()


def test_rejected_historical_memory_candidate_is_still_an_authority_dependency(
    saved_run, tmp_path
):
    owner, *_ = args(saved_run)
    foreign_project = m.Project.objects.create(
        userId_id=owner, title="Other private project"
    )
    document = m.ResearchDocument.objects.create(
        userId=owner,
        originProjectId=foreign_project.pk,
        originKey="historical",
        sourceUrl="",
        kind="evidence",
        visibility="private",
    )
    version = m.ResearchDocumentVersion.objects.create(
        documentId=document,
        contentHash="hash",
        data='{"text":"private rejected memory"}',
    )
    m.AgentStep.objects.create(
        runId=saved_run,
        sequence=9999,
        stage="memory",
        tool="memory_applicability",
        input=stringify({"reference": {"candidates": [{"versionId": version.pk}]}}),
    )
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        runs.export_run(*args(saved_run), tmp_path / "no-leak")
    assert not (tmp_path / "no-leak").exists()


@pytest.mark.parametrize(
    "damage",
    [
        "usage_run",
        "usage_model",
        "usage_tokens",
        "response",
        "request_hash",
        "step_request",
        "missing_ledger",
    ],
)
def test_score_requires_matching_run_ledger_not_a_provenance_label(
    saved_run, tmp_path, damage
):
    row = (
        m.ResearchMemoryOperation.objects.filter(
            userId=saved_run.projectId.userId_id,
            scope__startswith=f"research-model:v1:{saved_run.pk}:1:",
        )
        .order_by("id")
        .first()
    )
    value = json.loads(row.result)
    if damage == "usage_run":
        other = m.ValidationRun.objects.create(projectId=saved_run.projectId)
        m.ResearchUsage.objects.filter(pk=value["usageId"]).update(runId=other)
    elif damage == "usage_model":
        m.ResearchUsage.objects.filter(pk=value["usageId"]).update(model="wrong/model")
    elif damage == "usage_tokens":
        m.ResearchUsage.objects.filter(pk=value["usageId"]).update(inputTokens=999)
    elif damage == "response":
        value["response"]["content"] = "{}"
        row.result = stringify(value)
        row.save()
    elif damage == "request_hash":
        row.requestHash = "0" * 64
        row.save()
    elif damage == "step_request":
        step = m.AgentStep.objects.get(input__contains=value["logicalTaskKey"])
        work = json.loads(step.input)
        work["request"]["changed"] = True
        step.input = stringify(work)
        step.save()
    else:
        row.delete()
    if damage in {
        "usage_run",
        "usage_model",
        "usage_tokens",
        "response",
        "request_hash",
    }:
        with pytest.raises(ResearchError):
            runs.read_run(*args(saved_run))
    else:
        bundle = runs.read_run(*args(saved_run))
        assert bundle["provenance"]["status"] == "incomplete"
        labels = annotations(bundle)
        with pytest.raises(ResearchError, match="QUALITY_MODEL_RECEIPTS_REQUIRED"):
            runs.score_run(
                *args(saved_run), save_annotations(tmp_path, labels), tmp_path / "score"
            )


def test_source_and_model_unknown_costs_remain_separate(saved_run):
    receipt(saved_run, {}, {}, purpose="source_page", pending=True)
    receipt(saved_run, {}, {}, purpose="fixture_model", pending=True)
    receipt(saved_run, {}, {"status": "empty"}, purpose="source_page")
    calls = runs.read_run(*args(saved_run))["calls"]
    for kind in ("source", "model"):
        assert calls["summary"][kind]["total_calls"] is None
        assert calls["summary"][kind]["unsettled_attempts"] == 1
        assert calls["summary"][kind]["duration_ms"]["total"] is None
        assert calls["summary"][kind]["estimated_cost_usd"]["total"] is None
    assert calls["summary"]["source"]["recorded_calls"] == 1
    assert all(
        item["raw_model_content"] is None
        for item in calls["attempts"]
        if item["kind"] == "source"
    )


def test_in_progress_export_has_no_fabricated_quality_or_gold(tmp_path):
    run, _, _, _ = enabled_fixture()
    report = runs.export_run(*args(run), tmp_path / "partial")
    assert report["quality_status"] == "not_measured"
    assert not report["coverage"]["evaluation_available"]
    assert report["provenance"]["status"] == "not_measured"


def test_custom_human_reviewed_suite_preserves_old_default_hash(tmp_path):
    suite, digest = q.load_suite()
    assert digest == "20d0b6d4164b44d566ec03a72737110f106499be354aafc9036ef4bf7703c165"
    custom = suite.model_dump()
    custom["provenance"] = "human_reviewed_annotations"
    custom["annotation_note"] = "Synthetic test of the claimed-review schema only."
    custom["policy_cases"] = []
    path = tmp_path / "cases.json"
    path.write_text(json.dumps(custom), encoding="utf-8")
    report = q.run(tmp_path / "custom", cases_path=path)
    assert report["model_quality"]["status"] == "not_measured"
    assert report["gates"]["synthetic_policy"] == "not_provided"
    assert report["provenance"] == "human_reviewed_annotations"


def test_unregistered_direct_feedback_gate_remains_unmeasured(tmp_path):
    run, state, _, _ = enabled_fixture(direct=False)
    row = commit(run, state, seal(run, state, answered={"audience", "counterevidence"}))
    add_receipts(run, json.loads(row.data))
    labels = annotations(runs.read_run(*args(run)))
    report = runs.score_run(
        *args(run), save_annotations(tmp_path, labels), tmp_path / "unmeasured"
    )
    assert report["normalized_output"]["direct_feedback_sufficient"] is None
    assert report["score"]["metrics"]["direct_feedback_accuracy"] is None
    assert report["direct_feedback_measurement"]["status"] == "not_measured"
    assert not report["passed"]


@pytest.mark.parametrize("phase", ["draft", "review", "semantic", "fidelity"])
def test_matching_response_from_a_different_frozen_input_is_not_a_proof(
    saved_run, tmp_path, phase
):
    step = next(
        item
        for item in m.AgentStep.objects.filter(
            runId=saved_run, tool="synthetic-provider-receipt"
        )
        if json.loads(item.input)["context"].get("phase") == phase
    )
    work = json.loads(step.input)
    old_key = work["logicalTaskKey"]
    if phase in {"draft", "review"}:
        work["context"]["inputs"]["round"] += 1
        work["context"]["inputHash"] = bound_hash(work["context"]["inputs"])
    else:
        work["context"]["corrections"] = ["A different historical input"]
    work["identity"]["input"] = work["context"]
    work["logicalTaskKey"] = bound_hash(work["identity"])
    step.input = stringify(work)
    step.save()
    ledger = m.ResearchMemoryOperation.objects.get(
        scope=f"research-model:v1:{saved_run.pk}:1:{old_key}:0"
    )
    attempt = json.loads(ledger.result)
    attempt["logicalTaskKey"] = work["logicalTaskKey"]
    ledger.scope = f"research-model:v1:{saved_run.pk}:1:{work['logicalTaskKey']}:0"
    ledger.result = stringify(attempt)
    ledger.save()
    bundle = runs.read_run(*args(saved_run))
    assert bundle["provenance"]["status"] == "incomplete"
    assert any(item["phase"] == phase for item in bundle["provenance"]["missing"])
    with pytest.raises(ResearchError, match="QUALITY_MODEL_RECEIPTS_REQUIRED"):
        runs.score_run(
            *args(saved_run),
            save_annotations(tmp_path, annotations(bundle)),
            tmp_path / "no-proof",
        )


def test_detached_raw_model_content_is_withheld(saved_run):
    row, step = receipt(saved_run, {}, {"private_orphan_text": "unbound-raw-response"})
    step.delete()
    bundle = runs.read_run(*args(saved_run))
    exported = next(
        item for item in bundle["calls"]["attempts"] if item["id"] == row.pk
    )
    assert exported["raw_model_content"] is None and exported["raw_content_withheld"]
    assert "unbound-raw-response" not in json.dumps(bundle)


def test_domain_normalization_matches_saved_result_without_rewriting_raw_response():
    run, state, _, _ = enabled_fixture(direct=True)
    row = commit(run, state, seal(run, state, answered={"audience"}, suggest=True))
    add_receipts(run, json.loads(row.data))
    step = next(
        item
        for item in m.AgentStep.objects.filter(
            runId=run, tool="synthetic-provider-receipt"
        )
        if json.loads(item.input)["context"].get("phase") == "draft"
    )
    work = json.loads(step.input)
    ledger = m.ResearchMemoryOperation.objects.get(
        scope=f"research-model:v1:{run.pk}:1:{work['logicalTaskKey']}:0"
    )
    attempt = json.loads(ledger.result)
    response = json.loads(attempt["response"]["content"])
    task = response["suggestedTasks"][0]
    task["query"] = "  " + task["query"] + "  "
    attempt["response"]["content"] = stringify(response)
    attempt["responseSha256"] = bound_hash(attempt["response"])
    ledger.result = stringify(attempt)
    ledger.save()
    bundle = runs.read_run(*args(run))
    assert bundle["provenance"]["status"] == "database_receipts_verified"
    exported = next(
        item for item in bundle["calls"]["attempts"] if item["id"] == ledger.pk
    )
    assert (
        json.loads(exported["raw_model_content"])["suggestedTasks"][0]["query"]
        == task["query"]
    )


@pytest.mark.parametrize("kind", ["steps", "version"])
def test_read_budget_rejects_large_history_before_hydrating_json(
    saved_run, tmp_path, monkeypatch, kind
):
    monkeypatch.setattr(runs, "MAX_BYTES", 1_000_000)
    if kind == "steps":
        for sequence in (9000, 9001):
            m.AgentStep.objects.create(
                runId=saved_run,
                sequence=sequence,
                stage="analyzing",
                tool="synthetic-large",
                input=json.dumps({"large": "x" * 600_000}),
            )
        model = m.AgentStep
    else:
        version = m.ResearchDocumentVersion.objects.get(
            documentId__originProjectId=saved_run.projectId_id,
        )
        version.data = json.dumps({"large": "x" * 1_000_000})
        version.save()
        model = m.ResearchDocumentVersion
    monkeypatch.setattr(
        model,
        "from_db",
        lambda *a, **k: pytest.fail(
            "Oversized rows were hydrated before checking the budget"
        ),
    )
    with pytest.raises(ResearchError, match="QUALITY_EXPORT_LIMIT"):
        runs.export_run(*args(saved_run), tmp_path / "too-large")
    assert not (tmp_path / "too-large").exists()


def test_material_revocation_after_export_blocks_scoring(saved_run, tmp_path):
    bundle = runs.read_run(*args(saved_run))
    labels = save_annotations(tmp_path, annotations(bundle))
    m.ResearchDocument.objects.filter(originProjectId=saved_run.projectId_id).update(
        deletedAt=timezone.now()
    )
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        runs.score_run(*args(saved_run), labels, tmp_path / "revoked-score")
    assert not (tmp_path / "revoked-score").exists()


def test_cli_exports_and_scores_saved_database_results(
    saved_run, tmp_path, monkeypatch, capsys
):
    import socket
    import sys

    from django.conf import settings

    from need2code.cli import main

    # pytest-django names its already-open in-memory connection with a SQLite
    # URI. The CLI's normal in-memory config uses the documented sentinel.
    monkeypatch.setitem(settings.DATABASES["default"], "NAME", ":memory:")

    monkeypatch.setattr(
        socket, "socket", lambda *a, **k: pytest.fail("Unexpected network")
    )
    owner, project, run_id, revision = args(saved_run)
    common = [
        "--owner-id",
        owner,
        "--project-id",
        project,
        "--run-id",
        run_id,
        "--revision",
        str(revision),
    ]
    exported = tmp_path / "cli-export"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "need2code",
            "export-research-quality",
            *common,
            "--output-dir",
            str(exported),
        ],
    )
    main()
    assert json.loads(capsys.readouterr().out)["quality_status"] == "not_measured"
    bundle = json.loads((exported / "review-bundle.json").read_text())
    labels = save_annotations(tmp_path, annotations(bundle))
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "need2code",
            "score-research-run",
            *common,
            "--annotations",
            str(labels),
            "--output-dir",
            str(tmp_path / "cli-score"),
        ],
    )
    main()
    report = json.loads(capsys.readouterr().out)
    assert (
        report["passed"]
        and report["provenance"]["status"] == "database_receipts_verified"
    )
    assert (tmp_path / "cli-score" / "run-report.json").exists()
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "need2code",
            "export-investigation-outcomes",
            *common,
            "--output-dir",
            str(tmp_path / "cli-outcomes"),
        ],
    )
    main()
    outcome = json.loads(capsys.readouterr().out)
    assert outcome["protocol"] == "research-investigation-outcomes-v1"
    assert outcome["coverage"] == "not_recorded"
    assert outcome["recorded_action_cost"]["physical_attempts"] is None
    assert outcome["revision_usage"] == report["usage"]
    assert (tmp_path / "cli-outcomes" / "investigation-outcomes.json").exists()
    assert "do-not-export" not in json.dumps(outcome)
