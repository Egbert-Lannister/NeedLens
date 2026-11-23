"""Prospective fixed-corpus capability experiments over real, approved runs.

Registration performs no model/source calls and never approves or starts a run.
Gold labels stay in the registration record, outside execution context/tools.
"""

import json
from pathlib import Path
from typing import Literal

from django.db import transaction
from django.utils import timezone
from pydantic import ValidationError

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    AgentStep,
    ResearchMemoryOperation,
    ResearchTask,
    ValidationRun,
)

from . import controlled_eval as comparisons
from . import evidence_corpus, inquiries
from . import quality_eval as q
from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError

PROTOCOL = "research-capability-preregistration-v1"
SCOPE = "research-capability-registration:v1"


class Registration(comparisons.RunPair):
    protocol: Literal["research-capability-preregistration-v1"]


def _binding_scope(run_id):
    return f"research-capability-run:v1:{run_id}"


def _require(value, code):
    if not value:
        raise ResearchError(code, 409)


def _configuration(state):
    from .agent_policy import RESEARCH_PROFILES
    from .policies import PYTHON_POLICIES

    control = state.get("agentControl", {})
    return {
        "revision": state["revision"],
        "planVersion": state["planVersion"],
        "cycle": bool(control.get("cycle")),
        "cycleProtocol": control.get("cycle"),
        "strategy": control.get("strategy"),
        "protocols": {
            key: state.get(key)
            for key in (
                *PYTHON_POLICIES,
                "foregroundProtocol",
                "planningProtocol",
                "orchestrationProtocol",
                "inquiryProtocol",
            )
        },
        "profile": control.get("policyProfile"),
        "runtime": control.get("runtime"),
        "parallelism": control.get("parallelism", 1),
        "budgets": control.get("limits"),
        "contextBytes": control.get("contextBudgetBytes"),
        "profiles": {key: control.get(key) for key in RESEARCH_PROFILES},
    }


def _fixed_inputs(run, state):
    """Inputs that cannot evolve in a task-free, fixed-pool investigation.

    Progress, findings, mission history and usage are deliberately excluded.
    Project/planning preferences are already represented by the approved plan;
    they are not read as new investigation inputs after registration.
    """
    from .planning import readiness

    return {
        "objective": run.objective,
        "state": {
            key: state.get(key)
            for key in (
                "inputKind",
                "sourceIds",
                "markets",
                "answers",
                "messages",
                "sourceStatuses",
                "memoryQuery",
            )
        },
        "corrections": state.get("corrections", []),
        "source_readiness": readiness(state["sourceIds"], run.projectId.userId_id),
    }


def _model_targets(owner_id):
    from . import embedding_config, model_client

    chat = model_client.configured_target(owner_id)
    embed = embedding_config.configured_target(owner_id, required=False)
    return {
        "chat": {"endpoint": chat.endpoint, "model": chat.model},
        "chat_label": chat.label,
        "embedding": embed.identity() if embed else None,
        "embedding_label": embed.label if embed else None,
        "embedding_configuration": embed.configuration() if embed else None,
    }


def _load(owner_id, registration_id):
    row = ResearchMemoryOperation.objects.filter(
        pk=registration_id, userId=owner_id, scope=SCOPE
    ).first()
    _require(row is not None, "CAPABILITY_REGISTRATION_MISSING")
    assert row is not None
    data = json.loads(row.result)
    _require(row.requestHash == bound_hash(data), "CAPABILITY_REGISTRATION_CHANGED")
    _require(not data.get("purged"), "CAPABILITY_REGISTRATION_PURGED")
    return row, data


def purge_run_content(owner_id, run_ids):
    """Erase both-arm labels/source text while retaining a blocking registration."""
    from django.db import connection

    _require(connection.in_atomic_block, "CAPABILITY_PURGE_REQUIRES_TRANSACTION")
    bindings = ResearchMemoryOperation.objects.filter(
        userId=owner_id,
        scope__in=[_binding_scope(key) for key in run_ids],
        key="binding",
    )
    identifiers = {json.loads(item.result)["registrationId"] for item in bindings}
    for row in ResearchMemoryOperation.objects.filter(
        userId=owner_id, scope=SCOPE, pk__in=identifiers
    ):
        tombstone = {
            "protocol": PROTOCOL,
            "purged": True,
            "purged_at": iso_milliseconds(timezone.now()),
            "reason": "An authorized source or project was permanently removed",
        }
        row.result, row.requestHash = stringify(tombstone), bound_hash(tombstone)
        row.save(update_fields=["result", "requestHash"])


def _registered(run, state):
    binding = ResearchMemoryOperation.objects.filter(
        userId=run.projectId.userId_id, scope=_binding_scope(run.pk), key="binding"
    ).first()
    if binding is None:
        _require(
            not state.get("capabilityExperiment"), "CAPABILITY_REGISTRATION_MISSING"
        )
        return None
    marker = json.loads(binding.result)
    _require(
        binding.requestHash == bound_hash(marker)
        and state.get("capabilityExperiment") == marker,
        "CAPABILITY_REGISTRATION_CHANGED",
    )
    row, record = _load(run.projectId.userId_id, marker["registrationId"])
    _require(
        record["arms"][marker["arm"]]["run_id"] == run.pk
        and marker.get("fixedInputsHash")
        == bound_hash(record["arms"][marker["arm"]].get("fixed_inputs")),
        "CAPABILITY_REGISTRATION_CHANGED",
    )
    return row, record, marker["arm"]


def _check(run, state, record, name):
    saved = record["arms"][name]
    _require(
        run.objective == record["manifest"]["case"]["question"],
        "CAPABILITY_OBJECTIVE_CHANGED",
    )
    _require(
        _fixed_inputs(run, state) == saved.get("fixed_inputs"),
        "CAPABILITY_INITIAL_INPUT_CHANGED",
    )
    _require(
        _configuration(state) == saved["configuration"],
        "CAPABILITY_CONFIGURATION_CHANGED",
    )
    authority = inquiries.approved_scope(run, state)
    _require(
        bound_hash(authority) == saved["authority_hash"], "CAPABILITY_APPROVAL_CHANGED"
    )
    current = evidence_corpus.scan(run, state)
    _require(current == saved["corpus"], "CAPABILITY_CORPUS_CHANGED")
    _require(
        not ResearchTask.objects.filter(runId=run, revision=state["revision"]).exists(),
        "CAPABILITY_FIXED_POOL_REQUIRES_NO_SOURCE_TASKS",
    )
    _require(
        _model_targets(run.projectId.userId_id) == record["targets"],
        "CAPABILITY_MODEL_TARGET_CHANGED",
    )


def guard_call(run, state, purpose, target):
    """Ledger hook, including replay: registration survives missing state markers."""
    registered = _registered(run, state)
    if registered is None:
        return
    _, record, name = registered
    _check(run, state, record, name)
    _require(purpose != "source_page", "CAPABILITY_SOURCE_COLLECTION_FORBIDDEN")
    expected = record["targets"][
        "embedding" if purpose.startswith("embedding_") else "chat"
    ]
    _require(
        expected is not None and target == expected, "CAPABILITY_MODEL_TARGET_CHANGED"
    )


def guard_query(run, state):
    if _registered(run, state) is not None:
        raise ResearchError("CAPABILITY_SOURCE_COLLECTION_FORBIDDEN", 409)


def fixed_corpus(run, state):
    registered = _registered(run, state)
    if registered is None:
        return False
    _, record, name = registered
    _check(run, state, record, name)
    return True


def register(owner_id, manifest_path, output_dir=None):
    try:
        manifest = Registration.model_validate(q._read(manifest_path))
    except ValidationError as error:
        raise q.QualityError("Invalid capability preregistration manifest") from error
    _require(
        manifest.common.runtime == "tools"
        and manifest.baseline.capability_profiles is not None
        and manifest.candidate.capability_profiles is not None,
        "CAPABILITY_PROFILES_REQUIRED",
    )
    _require(
        comparisons._changed_factor(manifest.baseline, manifest.candidate)
        in {
            "retrievalProfile",
            "planningProfile",
            "collaborationProfile",
            "contextProfile",
        },
        "CAPABILITY_SINGLE_FACTOR_REQUIRED",
    )
    if output_dir is not None and Path(output_dir).exists():
        raise FileExistsError("Registration output directory already exists")
    with transaction.atomic():
        _require(
            not ResearchMemoryOperation.objects.filter(
                userId=owner_id, scope=SCOPE, key=manifest.experiment_id
            ).exists(),
            "CAPABILITY_EXPERIMENT_ALREADY_REGISTERED",
        )
        targets = _model_targets(owner_id)
        _require(
            targets["chat_label"] == manifest.common.model_id,
            "CAPABILITY_MODEL_TARGET_CHANGED",
        )
        arms = {}
        selected = {}
        for name in ("baseline", "candidate"):
            arm = getattr(manifest, name)
            run = (
                ValidationRun.objects.select_for_update()
                .select_related("projectId")
                .filter(
                    pk=arm.run_id,
                    projectId_id=arm.project_id,
                    projectId__userId_id=owner_id,
                )
                .first()
            )
            _require(run is not None, "CAPABILITY_RUN_NOT_FOUND")
            assert run is not None
            state = json.loads(run.researchState)
            _require(
                run.status in {"running", "paused"}
                and run.currentStage == "executing"
                and not state.get("foregroundWork")
                and not state.get("memoryQuery")
                and not run.leaseToken,
                "CAPABILITY_RUN_NOT_READY",
            )
            _require(
                not ResearchMemoryOperation.objects.filter(
                    userId=owner_id, scope=_binding_scope(run.pk)
                ).exists(),
                "CAPABILITY_RUN_ALREADY_REGISTERED",
            )
            authority = inquiries.approved_scope(run, state)
            from .collection import plan_row

            _require(
                run.objective
                == manifest.case.question
                == json.loads(plan_row(run, state).data)["objective"],
                "CAPABILITY_OBJECTIVE_CHANGED",
            )
            config = _configuration(state)
            _require(
                config["revision"] == arm.revision
                and config["profiles"] == arm.capability_profiles
                and config["runtime"] == manifest.common.runtime
                and config["parallelism"] == manifest.common.parallelism
                and config["budgets"] == manifest.common.budgets.model_dump()
                and config["cycle"] == arm.cycle
                and config["profile"] == arm.profile
                and authority["planHash"] == manifest.common.approved_plan_sha256,
                "CAPABILITY_CONFIGURATION_CHANGED",
            )
            _require(
                not ResearchTask.objects.filter(runId=run).exists(),
                "CAPABILITY_FIXED_POOL_REQUIRES_NO_SOURCE_TASKS",
            )
            _require(
                not AgentStep.objects.filter(runId=run)
                .exclude(stage__in=["planning", "intake"])
                .exists()
                and inquiries.segment_count(run) == 0,
                "CAPABILITY_REGISTRATION_TOO_LATE",
            )
            prior = list(
                ResearchMemoryOperation.objects.filter(
                    userId=owner_id, scope__startswith=f"research-model:v1:{run.pk}:"
                ).order_by("id")
            )
            _require(
                all(
                    json.loads(row.result).get("purpose") == "research_planning"
                    and json.loads(row.result).get("status") == "response"
                    for row in prior
                ),
                "CAPABILITY_REGISTRATION_TOO_LATE",
            )
            _require(
                arm.embedding_model_id == targets["embedding_label"],
                "CAPABILITY_EMBEDDING_MODEL_CHANGED",
            )
            if arm.capability_profiles["retrievalProfile"] == "hybrid-v1":
                _require(
                    targets["embedding"] is not None,
                    "CAPABILITY_EMBEDDING_NOT_CONFIGURED",
                )
            corpus = evidence_corpus.scan(run, state)
            originals = {
                item["id"]: item
                for batch in evidence_corpus.iter_authorized_batches(run, state)
                for item in batch
            }
            _require(
                set(arm.evidence_map.values()) == set(originals)
                and corpus["oversized_count"] == 0,
                "CAPABILITY_CORPUS_CHANGED",
            )
            for fact_source in manifest.case.evidence:
                item = originals[arm.evidence_map[fact_source.id]]
                _require(
                    fact_source.authorized and fact_source.text == item["text"],
                    "CAPABILITY_LABEL_POOL_CHANGED",
                )
            arms[name] = {
                "run_id": run.pk,
                "project_id": run.projectId_id,
                "configuration": config,
                "fixed_inputs": _fixed_inputs(run, state),
                "authority_hash": bound_hash(authority),
                "corpus": corpus,
                "pool_fingerprints": {
                    canonical: bound_hash(
                        {
                            key: value
                            for key, value in originals[actual].items()
                            if key
                            not in {
                                "id",
                                "runId",
                                "revision",
                                "createdAt",
                                "retrievedAt",
                                "updatedAt",
                            }
                        }
                    )
                    for canonical, actual in arm.evidence_map.items()
                },
                "planning_attempts": [
                    {"id": row.pk, "hash": text_hash(row.result)} for row in prior
                ],
            }
            selected[name] = (run, state)
        _require(
            arms["baseline"]["configuration"]["contextBytes"]
            == arms["candidate"]["configuration"]["contextBytes"],
            "CAPABILITY_CONTEXT_BUDGET_CHANGED",
        )
        _require(
            all(
                arms["baseline"]["configuration"][key]
                == arms["candidate"]["configuration"][key]
                for key in ("cycleProtocol", "strategy", "protocols")
            ),
            "CAPABILITY_CONFIGURATION_CHANGED",
        )
        _require(
            arms["baseline"]["fixed_inputs"] == arms["candidate"]["fixed_inputs"],
            "CAPABILITY_INITIAL_INPUT_CHANGED",
        )
        _require(
            arms["baseline"]["pool_fingerprints"]
            == arms["candidate"]["pool_fingerprints"],
            "CAPABILITY_LABEL_POOL_CHANGED",
        )
        record = {
            "protocol": PROTOCOL,
            "manifest": manifest.model_dump(),
            "targets": targets,
            "arms": arms,
            "registered_at": iso_milliseconds(timezone.now()),
            "assignment": "explicit_paired_nonrandomized",
            "labels_hidden_from_execution": True,
        }
        operation = ResearchMemoryOperation.objects.create(
            userId=owner_id,
            scope=SCOPE,
            key=manifest.experiment_id,
            requestHash=bound_hash(record),
            result=stringify(record),
        )
        for name, (run, state) in selected.items():
            marker = {
                "registrationId": operation.pk,
                "arm": name,
                "fixedInputsHash": bound_hash(arms[name]["fixed_inputs"]),
            }
            state["capabilityExperiment"] = marker
            ResearchMemoryOperation.objects.create(
                userId=owner_id,
                scope=_binding_scope(run.pk),
                key="binding",
                requestHash=bound_hash(marker),
                result=stringify(marker),
            )
            run.researchState = stringify(state)
            run.save(update_fields=["researchState"])
    result = {
        "protocol": PROTOCOL,
        "registration_id": operation.pk,
        "registration_sha256": operation.requestHash,
        "status": "registered_not_started",
        "changed_factor": comparisons._changed_factor(
            manifest.baseline, manifest.candidate
        ),
        "next": "Run the existing approved workers; export and annotate each completed run, then compare-capability-runs.",
    }
    if output_dir is not None:
        comparisons._write(
            output_dir,
            {
                "registration.json": result,
                "preregistration-manifest.json": manifest.model_dump(),
                "preregistration-schema.json": Registration.model_json_schema(),
            },
        )
    return result


def compare_registered(owner_id, registration_id, manifest_path, output_dir=None):
    """Labels/pool/config must match the preregistration, then real DB rescoring."""
    from . import quality_runs

    manifest = comparisons.MatchedRuns.model_validate(q._read(manifest_path))
    with transaction.atomic():
        row, record = _load(owner_id, registration_id)
        registered = Registration.model_validate(record["manifest"])
        before, after = registered.model_dump(), manifest.model_dump()
        before["protocol"] = after["protocol"]
        # Post-run observation mappings and output paths cannot be known before
        # execution. Their canonical facts/labels must remain exactly registered.
        for name in ("baseline", "candidate"):
            before[name]["annotations_path"] = after[name]["annotations_path"]
        _require(before == after, "CAPABILITY_MANIFEST_CHANGED")
        for name in ("baseline", "candidate"):
            arm = getattr(manifest, name)
            run = ValidationRun.objects.select_related("projectId").get(
                pk=arm.run_id,
                projectId_id=arm.project_id,
                projectId__userId_id=owner_id,
            )
            state = json.loads(run.researchState)
            binding = _registered(run, state)
            _require(
                binding is not None and binding[0].pk == row.pk,
                "CAPABILITY_REGISTRATION_CHANGED",
            )
            _check(run, state, record, name)
            bundle = quality_runs.read_run(
                owner_id, arm.project_id, arm.run_id, arm.revision
            )
            _require(
                bundle["provenance"]["status"] == "database_receipts_verified",
                "CAPABILITY_UNVERIFIED_RUN",
            )
            planning = {
                item["id"]: item["hash"]
                for item in record["arms"][name]["planning_attempts"]
            }
            operations = list(
                ResearchMemoryOperation.objects.filter(
                    userId=owner_id, scope__startswith=f"research-model:v1:{run.pk}:"
                )
            )
            _require(
                len(operations) <= 10000
                and planning.keys() <= {item.pk for item in operations},
                "CAPABILITY_RECEIPT_CHANGED",
            )
            for operation in operations:
                saved = json.loads(operation.result)
                if operation.pk in planning:
                    _require(
                        text_hash(operation.result) == planning[operation.pk],
                        "CAPABILITY_RECEIPT_CHANGED",
                    )
                    continue
                target = record["targets"][
                    "embedding" if saved["purpose"].startswith("embedding_") else "chat"
                ]
                _require(
                    saved["startedAt"] >= record["registered_at"]
                    and target is not None
                    and saved["targetSha256"] == bound_hash(target),
                    "CAPABILITY_RECEIPT_CHANGED",
                )
            for attempt in bundle["calls"]["attempts"]:
                _require(
                    attempt["kind"] != "source",
                    "CAPABILITY_SOURCE_COLLECTION_FORBIDDEN",
                )
            factor = comparisons._changed_factor(manifest.baseline, manifest.candidate)
            trace = bundle.get("capability_trace", {}).get("metrics", {})
            bound_steps = {
                key
                for attempt in bundle["calls"]["attempts"]
                if attempt["status"] == "response"
                for key in attempt["bound_step_ids"]
            }
            step_inputs = {
                step.pk: json.loads(step.input)
                for step in AgentStep.objects.filter(runId=run)
            }
            bindings = quality_runs._work_bindings(step_inputs)
            domains = [
                domain
                for entries in bindings.values()
                for step_id, _, domain in entries
                if step_id in bound_steps
            ]
            if (
                factor == "retrievalProfile"
                and arm.capability_profiles[factor] == "hybrid-v1"
            ):
                # Full semantic coverage is required to claim the hybrid treatment.
                receipts = ResearchMemoryOperation.objects.filter(
                    userId=owner_id,
                    scope=f"research-retrieval:v1:{run.pk}:{arm.revision}",
                )
                _require(receipts.count() <= 10000, "CAPABILITY_RECEIPT_LIMIT")
                observed = False
                for receipt in receipts:
                    value = json.loads(receipt.result)
                    _require(
                        receipt.requestHash == bound_hash(value),
                        "CAPABILITY_RECEIPT_CHANGED",
                    )
                    evidence_corpus.verify(
                        run,
                        state,
                        value["scope"]["evidence"],
                        value["scope"]["dependencies"],
                    )
                    observed |= (
                        value.get("mode") == "hybrid"
                        and value.get("index_complete") is True
                    )
                _require(
                    observed and trace.get("hybrid_searches", 0) > 0,
                    "CAPABILITY_TREATMENT_NOT_OBSERVED",
                )
            if (
                factor == "collaborationProfile"
                and arm.capability_profiles[factor] == "missions-v1"
            ):
                _require(
                    inquiries.segment_count(run) > 0
                    and any(
                        domain.get("context", {}).get("protocol")
                        == "research-mission-segment-v1"
                        for domain in domains
                    ),
                    "CAPABILITY_TREATMENT_NOT_OBSERVED",
                )
            if (
                factor == "contextProfile"
                and arm.capability_profiles[factor] == "projection-v1"
            ):
                _require(
                    trace.get("requests_with_history_omitted", 0) > 0,
                    "CAPABILITY_TREATMENT_NOT_OBSERVED",
                )
            if (
                factor == "planningProfile"
                and arm.capability_profiles[factor] == "paths-v1"
            ):
                _require(
                    bool(state.get("inquiryLastPath"))
                    and any(
                        domain.get("context", {})
                        .get("observation", {})
                        .get("observation_version")
                        == 4
                        for domain in domains
                    ),
                    "CAPABILITY_TREATMENT_NOT_OBSERVED",
                )
        report = comparisons.compare_runs(owner_id, manifest_path)
    report.update(
        protocol="research-capability-comparison-v1",
        registration_id=row.pk,
        registration_sha256=row.requestHash,
        provenance="database_preregistered_fixed_pool",
        comparison_status="controlled_preregistered_fixed_pool",
        assignment=record["assignment"],
    )
    report["limitations"] = [
        "Two actual runs were registered before investigation, against one fixed authorized corpus and labels, with one capability changed.",
        "This is an explicitly paired nonrandomized experiment; one pair does not estimate general performance or stochastic variance.",
        "Provider authenticity and human label correctness are not independently attested. Synthetic provider receipts remain synthetic.",
        "Physical usage includes preparation and embedding separately; causal timing to a verified fact is not inferred from summed latency.",
    ]
    report.pop("report_sha256", None)
    report["report_sha256"] = q._hash(report)
    if output_dir is not None:
        comparisons._write(output_dir, {"comparison-report.json": report})
    return report
