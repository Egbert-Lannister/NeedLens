"""Validate imported exact-work quota mappings; never create replacement credit."""

import json

from need2code.core.models import ResearchMemoryAudit, ResearchMemoryOperation

from . import recovery_contracts
from .identity import bound_hash, stringify, text_hash
from .legacy_bound import inflight
from .legacy_bound.common import require


def context(run, state, source, claims):
    registration = state.get("inflightWork")
    if not registration:
        return
    inflight.owner(registration, run.projectId.userId_id, run.pk, state["revision"])
    require(registration["status"] == "ready", "INFLIGHT_WORK_NOT_READY_OR_CHANGED")
    current = inflight.context_hash(
        {
            "ownerId": run.projectId.userId_id,
            "runId": run.pk,
            "revision": state["revision"],
            "state": state,
            "plan": source["plan"],
            "evidence": source["evidence"],
            "claims": claims,
            "processedKeys": source["processedKeys"],
        }
    )
    require(current == registration["contextSha256"], "INFLIGHT_WORK_CONTEXT_CHANGED")


def keys(work):
    if work["kind"] == "analysis":
        return work["workKeys"]
    from .legacy_bound import fidelity_model

    return [
        stringify(
            [
                u["claim"]["id"],
                u["citationIndex"],
                fidelity_model.binding(u)["fingerprint"]
                if work["kind"] == "quote_fidelity"
                else u["fingerprint"],
            ]
        )
        for u in work["context"]["batch"]
    ]


def mapping(run, state, work):
    registration = state.get("inflightWork")
    if not registration:
        return
    code = "INFLIGHT_WORK_NOT_READY_OR_CHANGED"
    require(
        registration["status"] == "ready"
        and registration["kind"] == work["kind"]
        and registration["logicalTaskKey"] == work["logicalTaskKey"]
        and registration["taskKeys"] == keys(work)
        and work["request"] is not None
        and registration["requestSha256"] == text_hash(stringify(work["request"])),
        code,
    )
    source = registration["source"]
    transition = ResearchMemoryOperation.objects.filter(
        userId=run.projectId.userId_id,
        scope=f"research-model-transition:v1:{run.pk}:{state['revision']}",
        key=bound_hash(
            [
                source["sourceManifestSha256"],
                source["sourceExecution"],
                source["sourceCallNumber"],
            ]
        ),
    ).first()
    expected = {
        "protocol": "reviewed-source-transition-v2",
        "logicalTaskKey": work["logicalTaskKey"],
        "sourceRequestSha256": source["sourceRequestSha256"],
        "targetRequestSha256": registration["requestSha256"],
        "originalOutcome": "unknown",
        "responseReused": False,
    }
    require(
        transition is not None
        and transition.requestHash == registration["mappingSha256"]
        and json.loads(transition.result) == expected,
        "MODEL_RECOVERY_SOURCE_TRANSITION_PROOF",
    )
    rows = list(
        ResearchMemoryOperation.objects.filter(
            userId=run.projectId.userId_id,
            scope=f"research-model:v1:{run.pk}:{state['revision']}:{work['logicalTaskKey']}:0",
        ).order_by("key")
    )
    require(bool(rows), "MODEL_RECOVERY_SOURCE_TRANSITION_PROOF")
    prior = recovery_contracts.attempt(rows[0].result).get("predecessor")
    recovery_contracts.predecessor(prior)
    require(
        prior["protocol"] == expected["protocol"]
        and all(prior.get(k) == v for k, v in source.items())
        and prior["mappingSha256"] == registration["mappingSha256"]
        and prior["sourceTaskKeys"]
        == prior["successorTaskKeys"]
        == registration["taskKeys"]
        and len(rows) >= prior["priorPhysicalAttempts"],
        "MODEL_RECOVERY_SOURCE_TRANSITION_REGISTRATION_CHANGED",
    )
    for index, row in enumerate(rows[: prior["priorPhysicalAttempts"]], 1):
        attempt = recovery_contracts.attempt(row.result)
        require(
            row.key == str(index)
            and attempt.get("predecessor") == prior
            and attempt["physicalAttempt"] == index
            and attempt["status"] in ("inherited_retry", "inherited_unknown")
            and attempt["requestSha256"] == registration["requestSha256"]
            and attempt["targetSha256"] == bound_hash(work["target"])
            and attempt["runId"] == run.pk
            and attempt["revision"] == state["revision"]
            and attempt["logicalTaskKey"] == work["logicalTaskKey"]
            and attempt["ordinal"] == 0,
            "MODEL_RECOVERY_SOURCE_TRANSITION_REGISTRATION_CHANGED",
        )
        require(
            row.requestHash
            == bound_hash(
                {
                    key: attempt[key]
                    for key in ("requestSha256", "targetSha256", "purpose")
                }
            ),
            "MODEL_RECOVERY_SOURCE_TRANSITION_REGISTRATION_CHANGED",
        )


def complete(run, state, work):
    registration = state.get("inflightWork")
    if not registration:
        return
    require(
        registration["kind"] == work["kind"] and registration["taskKeys"] == keys(work),
        "INFLIGHT_WORK_COMMIT_CHANGED",
    )
    ResearchMemoryAudit.objects.create(
        userId=run.projectId.userId_id,
        action="research_inflight_work_committed",
        targetId=run.pk,
        data=stringify(
            {
                "protocol": inflight.PROTOCOL,
                "revision": state["revision"],
                "kind": work["kind"],
                "taskKeys": keys(work),
                "mappingSha256": registration["mappingSha256"],
                "originalOutcome": "unknown",
                "quotaHistoryPreserved": True,
            }
        ),
    )
    state.pop("inflightWork")
