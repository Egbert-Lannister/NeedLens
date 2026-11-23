"""Actual preregistration and enforcement; fixtures are not provider measurements."""

import json
from copy import deepcopy

import pytest
from django.db import transaction
from pydantic import ValidationError
from test_agent_actions import add_material
from test_question_investigation import question_run

from need2code.core.models import (
    AgentStep,
    ResearchEvidence,
    ResearchMemoryOperation,
    ResearchPlan,
    User,
)
from need2code.research import capability_eval as experiments
from need2code.research import (
    controlled_eval,
    embedding_config,
    model_client,
    quality_eval,
)
from need2code.research.identity import stringify, text_hash
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db

PROFILES = {
    "retrievalProfile": "lexical-v1",
    "planningProfile": "rules-v1",
    "collaborationProfile": "batches-v1",
    "contextProfile": "full-v1",
}
ALTERNATES = {
    "retrievalProfile": "hybrid-v1",
    "planningProfile": "paths-v1",
    "collaborationProfile": "missions-v1",
    "contextProfile": "projection-v1",
}


def pair(tmp_path, monkeypatch, *, factor="planningProfile"):
    left, _, _ = question_run(tasks=False)
    with monkeypatch.context() as patch:
        patch.setattr(User.objects, "create", lambda **kwargs: left.projectId.userId)
        right, _, _ = question_run(tasks=False)
    target = model_client.ModelTarget(
        "http://127.0.0.1:9/v1", "synthetic-chat", "fixture/chat", "synthetic"
    )
    monkeypatch.setattr(model_client, "configured_target", lambda _: target)
    embedding = (
        embedding_config.EmbeddingTarget("http://127.0.0.1:9/v1", "synthetic-embedding")
        if factor == "retrievalProfile"
        else None
    )
    monkeypatch.setattr(
        embedding_config, "configured_target", lambda *args, **kwargs: embedding
    )
    arms = {}
    for name, run in (("baseline", left), ("candidate", right)):
        state = json.loads(run.researchState)
        profiles = {
            **PROFILES,
            **({factor: ALTERNATES[factor]} if name == "candidate" else {}),
        }
        state["agentControl"].update(profiles)
        run.researchState = stringify(state)
        run.save(update_fields=["researchState"])
        original = add_material(run)
        arms[name] = {
            "cycle": True,
            "project_id": run.projectId_id,
            "run_id": run.pk,
            "revision": 1,
            "annotations_path": f"{name}-annotations.json",
            "evidence_map": {"original": original},
            "capability_profiles": profiles,
            "embedding_model_id": embedding.label if embedding else None,
        }
    text = json.loads(
        ResearchEvidence.objects.get(
            pk=arms["baseline"]["evidence_map"]["original"]
        ).data
    )["text"]
    manifest = {
        "protocol": experiments.PROTOCOL,
        "experiment_id": "capability-pair",
        "label_split": "holdout",
        "common": {
            "approved_plan_sha256": text_hash(
                ResearchPlan.objects.get(runId=left).data
            ),
            "model_id": target.label,
            "runtime": "tools",
            "budgets": json.loads(left.researchState)["agentControl"]["limits"],
            "parallelism": 4,
        },
        "case": {
            "id": "registered-question",
            "question": left.objective,
            "annotation": "Synthetic prospective fixture labels",
            "evidence": [
                {
                    "id": "original",
                    "text": text,
                    "independent_group": "one-source",
                    "authorized": True,
                    "direct_feedback": False,
                }
            ],
            "facts": [
                {
                    "id": "lost-notes",
                    "statement": "A source describes lost notes",
                    "evidence_ids": ["original"],
                    "support_quotes": {"original": "lost notes"},
                    "role": "context",
                    "critical": True,
                }
            ],
            "accepted_verdicts": ["insufficient"],
            "direct_feedback_sufficient": False,
        },
        **arms,
    }
    path = tmp_path / "registration.json"
    path.write_text(json.dumps(manifest), encoding="utf-8")
    return left.projectId.userId_id, path, manifest, (left, right), target


@pytest.mark.parametrize("factor", list(PROFILES))
def test_all_four_single_factors_register_real_frozen_runs(
    tmp_path, monkeypatch, factor
):
    owner, path, manifest, (left, right), target = pair(
        tmp_path, monkeypatch, factor=factor
    )
    result = experiments.register(owner, path)
    assert (
        result["status"] == "registered_not_started"
        and result["changed_factor"] == factor
    )
    for run in (left, right):
        run.refresh_from_db()
        state = json.loads(run.researchState)
        experiments.guard_call(
            run,
            state,
            "agent_decision",
            {"endpoint": target.endpoint, "model": target.model},
        )
        assert not AgentStep.objects.filter(runId=run).exists()
        assert "registered-question" not in stringify(state)
    saved = ResearchMemoryOperation.objects.get(pk=result["registration_id"])
    assert (
        json.loads(saved.result)["manifest"]["case"]
        == quality_eval.ResearchCase.model_validate(manifest["case"]).model_dump()
    )


@pytest.mark.parametrize(
    "change",
    [
        "source",
        "new_material",
        "changed_material",
        "profiles",
        "missing_marker",
        "target",
        "derived_query",
        "objective",
        "corrections",
        "sourceStatuses",
        "answers",
        "messages",
        "sourceIds",
        "markets",
        "memoryQuery",
        "cycleProtocol",
        "strategy",
        "executionPolicyBundle",
    ],
)
def test_registration_guard_blocks_drift_before_physical_call(
    tmp_path, monkeypatch, change
):
    owner, path, _, (run, _), target = pair(tmp_path, monkeypatch)
    experiments.register(owner, path)
    run.refresh_from_db()
    state = json.loads(run.researchState)
    purpose, identity = (
        "agent_decision",
        {"endpoint": target.endpoint, "model": target.model},
    )
    if change == "source":
        purpose = "source_page"
    elif change in {"new_material", "changed_material"}:
        original = ResearchEvidence.objects.get(runId=run)
        value = json.loads(original.data)
        if change == "changed_material":
            value["text"] += " changed"
            original.data = stringify(value)
            original.save(update_fields=["data"])
        else:
            from need2code.research import evidence

            value.update(
                id="new", url="manual://another", text="An additional original"
            )
            evidence.store(run, 1, [value], ["h1"])
    elif change == "profiles":
        state["agentControl"]["planningProfile"] = "paths-v1"
    elif change == "missing_marker":
        state.pop("capabilityExperiment")
    elif change == "target":
        identity["model"] = "other-model"
    elif change == "objective":
        run.objective = "Investigate an unrelated question"
    elif change == "cycleProtocol":
        # Both values are truthy: a boolean projection must not hide drift.
        state["agentControl"]["cycle"] = "unregistered-cycle"
    elif change == "strategy":
        state["agentControl"]["strategy"] = "unregistered-strategy"
    elif change in {
        "corrections",
        "sourceStatuses",
        "messages",
        "markets",
        "sourceIds",
    }:
        state[change] = ["unregistered input"]
    elif change in {"answers", "memoryQuery"}:
        state[change] = {"injected": "unregistered input"}
    elif change == "executionPolicyBundle":
        state[change] = "unregistered-policy"
    with pytest.raises(ResearchError):
        if change == "derived_query":
            experiments.guard_query(run, state)
        else:
            experiments.guard_call(run, state, purpose, identity)


@pytest.mark.parametrize("change", ["candidate", "both", "manifest", "approved_plan"])
def test_registration_rejects_objectives_outside_preregistered_question(
    tmp_path, monkeypatch, change
):
    owner, path, manifest, runs, _ = pair(tmp_path, monkeypatch)
    if change in {"manifest", "approved_plan"}:
        manifest["case"]["question"] = "A different registered question"
        path.write_text(json.dumps(manifest), encoding="utf-8")
        if change == "approved_plan":
            for run in runs:
                run.objective = manifest["case"]["question"]
                run.save(update_fields=["objective"])
    else:
        for run in runs if change == "both" else runs[1:]:
            run.objective = "A different research objective"
            run.save(update_fields=["objective"])
    with pytest.raises(ResearchError, match="CAPABILITY_OBJECTIVE_CHANGED"):
        experiments.register(owner, path)
    assert not ResearchMemoryOperation.objects.filter(scope=experiments.SCOPE).exists()


@pytest.mark.parametrize(
    "key,value",
    [
        ("corrections", [{"statement": "Unregistered preferred conclusion"}]),
        ("sourceStatuses", [{"sourceId": "hackernews", "status": "access_denied"}]),
        ("answers", {"audience": "Different intended users"}),
        ("messages", [{"role": "user", "content": "Different instructions"}]),
        ("markets", [{"language": "zh", "priority": 1}]),
        ("sourceIds", ["youtube"]),
    ],
)
def test_registration_rejects_different_fixed_initial_context(
    tmp_path, monkeypatch, key, value
):
    owner, path, _, (_, candidate), _ = pair(tmp_path, monkeypatch)
    state = json.loads(candidate.researchState)
    state[key] = value
    candidate.researchState = stringify(state)
    candidate.save(update_fields=["researchState"])
    with pytest.raises(ResearchError, match="CAPABILITY_INITIAL_INPUT_CHANGED"):
        experiments.register(owner, path)


@pytest.mark.parametrize("field", ["cycle", "strategy", "executionPolicyBundle"])
def test_registration_rejects_unregistered_protocol_factor(
    tmp_path, monkeypatch, field
):
    owner, path, _, (_, candidate), _ = pair(tmp_path, monkeypatch)
    state = json.loads(candidate.researchState)
    (state if field == "executionPolicyBundle" else state["agentControl"])[field] = (
        "different-protocol"
    )
    candidate.researchState = stringify(state)
    candidate.save(update_fields=["researchState"])
    with pytest.raises(ResearchError, match="CAPABILITY_CONFIGURATION_CHANGED"):
        experiments.register(owner, path)


def test_matching_initial_context_is_bound_without_freezing_run_progress(
    tmp_path, monkeypatch
):
    from need2code.research.identity import bound_hash

    owner, path, manifest, runs, target = pair(tmp_path, monkeypatch)
    for run in runs:
        state = json.loads(run.researchState)
        state["corrections"] = [{"statement": "The same human correction"}]
        run.researchState = stringify(state)
        run.save(update_fields=["researchState"])
    result = experiments.register(owner, path)
    registration = json.loads(
        ResearchMemoryOperation.objects.get(pk=result["registration_id"]).result
    )
    for name, run in zip(("baseline", "candidate"), runs, strict=True):
        run.refresh_from_db()
        state = json.loads(run.researchState)
        frozen = registration["arms"][name]["fixed_inputs"]
        assert frozen["objective"] == manifest["case"]["question"]
        assert state["capabilityExperiment"]["fixedInputsHash"] == bound_hash(frozen)
        state.update(round=2, noProgressRounds=1, investigationProgress={"new": True})
        state["agentControl"].update(actionsUsed=1, decisionSequence=1)
        experiments.guard_call(
            run,
            state,
            "agent_decision",
            {"endpoint": target.endpoint, "model": target.model},
        )


def test_registration_guard_rechecks_source_readiness_used_by_coordinator(
    tmp_path, monkeypatch
):
    from need2code.research import planning

    owner, path, _, (run, _), target = pair(tmp_path, monkeypatch)
    experiments.register(owner, path)
    run.refresh_from_db()
    monkeypatch.setattr(
        planning,
        "readiness",
        lambda *args: [{"sourceId": "hackernews", "status": "access_denied"}],
    )
    with pytest.raises(ResearchError, match="CAPABILITY_INITIAL_INPUT_CHANGED"):
        experiments.guard_call(
            run,
            json.loads(run.researchState),
            "agent_decision",
            {"endpoint": target.endpoint, "model": target.model},
        )


def test_registration_rejects_retrospective_runs_and_later_label_changes(
    tmp_path, monkeypatch
):
    owner, path, manifest, (run, _), _ = pair(tmp_path, monkeypatch)
    late = AgentStep.objects.create(
        runId=run, sequence=1, stage="analyzing", tool="already-executed", input="{}"
    )
    with pytest.raises(ResearchError, match="CAPABILITY_REGISTRATION_TOO_LATE"):
        experiments.register(owner, path)
    late.delete()
    registered = experiments.register(owner, path)
    changed = deepcopy(manifest)
    changed["protocol"] = controlled_eval.MATCH_PROTOCOL
    changed["case"]["facts"][0]["statement"] = "A favorable revised label"
    path.write_text(json.dumps(changed), encoding="utf-8")
    with pytest.raises(ResearchError, match="CAPABILITY_MANIFEST_CHANGED"):
        experiments.compare_registered(owner, registered["registration_id"], path)


def test_unregistered_runs_keep_original_call_path_without_loading_credentials(
    monkeypatch,
):
    run, state, _ = question_run()
    monkeypatch.setattr(
        experiments,
        "_model_targets",
        lambda _: pytest.fail("Unregistered call must not load targets"),
    )
    experiments.guard_call(run, state, "source_page", {})


def test_replay_cannot_claim_capability_changes_and_multiple_factors_are_rejected(
    tmp_path, monkeypatch
):
    owner, path, manifest, _, _ = pair(tmp_path, monkeypatch)
    manifest["candidate"]["capability_profiles"]["contextProfile"] = "projection-v1"
    path.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises((quality_eval.QualityError, ValidationError)):
        experiments.register(owner, path)
    with pytest.raises(ValidationError):
        controlled_eval.Arm.model_validate(
            {"cycle": True, "capability_profiles": PROFILES}
        )


def test_source_purge_erases_labels_and_blocks_both_registered_arms(
    tmp_path, monkeypatch
):
    owner, path, _, (left, right), target = pair(tmp_path, monkeypatch)
    registered = experiments.register(owner, path)
    with transaction.atomic():
        experiments.purge_run_content(owner, [left.pk])
    saved = ResearchMemoryOperation.objects.get(pk=registered["registration_id"])
    assert json.loads(saved.result)["purged"] is True
    assert "lost notes" not in saved.result
    for run in (left, right):
        run.refresh_from_db()
        with pytest.raises(ResearchError, match="CAPABILITY_REGISTRATION_PURGED"):
            experiments.guard_call(
                run,
                json.loads(run.researchState),
                "agent_decision",
                {"endpoint": target.endpoint, "model": target.model},
            )


def test_registered_runs_are_rescored_through_actual_review_and_ledger_bridge(
    tmp_path, monkeypatch
):
    """Synthetic saved provider receipts test wiring, never claim model quality."""
    import test_research_quality_runs as recorded
    from test_investigation_evaluation import commit, seal
    from test_investigation_progress import finish_analysis
    from test_question_investigation import TARGET, path_choice

    from need2code.core.models import ResearchUsage
    from need2code.research import controller, quality_runs
    from need2code.research.identity import bound_hash

    owner, path, manifest, runs, target = pair(tmp_path, monkeypatch)
    registration = experiments.register(owner, path)
    original_receipt = recorded.receipt

    def receipt(run, context, raw, **kwargs):
        operation, step = original_receipt(run, context, raw, **kwargs)
        work, value = json.loads(step.input), json.loads(operation.result)
        work["target"] = {"endpoint": target.endpoint, "model": target.model}
        work["targetLabel"] = target.label
        step.input = stringify(work)
        step.save(update_fields=["input"])
        value["targetSha256"] = bound_hash(work["target"])
        operation.result = stringify(value)
        operation.requestHash = bound_hash(
            {key: value[key] for key in ("requestSha256", "targetSha256", "purpose")}
        )
        operation.save(update_fields=["result", "requestHash"])
        ResearchUsage.objects.filter(pk=value.get("usageId")).update(model=target.label)
        return operation, step

    monkeypatch.setattr(recorded, "receipt", receipt)
    for name, run in zip(("baseline", "candidate"), runs, strict=True):
        run.refresh_from_db()
        state = json.loads(run.researchState)
        if name == "candidate":
            prepared = controller.prepare(run, state, TARGET)
            value = path_choice(prepared)
            step = AgentStep.objects.create(
                runId=run,
                sequence=1,
                stage="executing",
                tool="synthetic-path-commit",
                input=stringify(prepared),
            )
            state["foregroundWork"] = {"stepId": step.pk}
            with transaction.atomic():
                controller.commit(run, state, value)
            state.pop("foregroundWork")
            state["agentControl"]["pendingAction"] = None
            receipt(run, prepared["context"], value, purpose="agent_decision")
        run.currentStage = "analyzing"
        finish_analysis(run, state, roles=("support", "oppose"))
        run.currentStage = "evaluating"
        saved = commit(
            run, state, seal(run, state, answered={"audience", "counterevidence"})
        )
        recorded.add_receipts(run, json.loads(saved.data))
        bundle = quality_runs.read_run(owner, run.projectId_id, run.pk, 1)
        case = deepcopy(manifest["case"])
        evidence_id = manifest[name]["evidence_map"]["original"]
        case["evidence"][0]["id"] = evidence_id
        case["facts"][0]["evidence_ids"] = [evidence_id]
        case["facts"][0]["support_quotes"] = {evidence_id: "lost notes"}
        labels = {
            "protocol": quality_runs.ANNOTATIONS,
            "bundle_sha256": bundle["bundle_sha256"],
            "reviewer_id": "synthetic-fixture",
            "label_split": "holdout",
            "annotation_note": "Synthetic DB bridge, not measured provider quality",
            "case": case,
            "mappings": [
                {
                    "observation_ref": item["ref"],
                    "observation_sha256": item["sha256"],
                    "fact_id": "lost-notes",
                    "rationale": "Synthetic fixed preregistered mapping",
                }
                for item in bundle["observations"]
            ],
        }
        (tmp_path / manifest[name]["annotations_path"]).write_text(
            json.dumps(labels), encoding="utf-8"
        )
    manifest["protocol"] = controlled_eval.MATCH_PROTOCOL
    path.write_text(json.dumps(manifest), encoding="utf-8")
    report = experiments.compare_registered(
        owner, registration["registration_id"], path
    )
    assert report["comparison_status"] == "controlled_preregistered_fixed_pool"
    assert report["changed_factor"] == "planningProfile"
    assert (
        report["arms"]["candidate"]["provenance"]["status"]
        == "database_receipts_verified"
    )
    assert (
        controlled_eval.compare_runs(owner, path)["comparison_status"]
        == "matched_observational"
    )
