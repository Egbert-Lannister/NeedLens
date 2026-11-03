"""Two original review ordinals and definite-failure audit preservation."""

import copy
from typing import Any

from ..identity import bound_hash, stringify
from ..persistence import ResearchError
from . import experiment_model, failures, fidelity, fidelity_model, semantic_model


def sequence(work, model, purpose):
    from ..legacy_experiment_execution import InvalidResponse

    ctx, current = work["context"], work["request"]
    attempts = []
    for attempt in range(2):
        outcome = yield {
            "purpose": purpose,
            "request": current,
            "validation": {
                "schema": ctx["schema"],
                "strict_keys": True,
                "refine_node": lambda value, path: model.refinements(ctx, value, path),
            },
        }
        if not isinstance(outcome, InvalidResponse):
            return outcome
        attempts.append(outcome.diagnostic)
        if outcome.diagnostic["finishReason"] == "content_filter":
            raise ResearchError("MODEL_CONTENT_FILTERED", 422)
        if attempt == 1:
            code = (
                "MODEL_OUTPUT_TRUNCATED"
                if outcome.diagnostic["failureKind"] == "truncated"
                else "INVALID_MODEL_OUTPUT"
            )
            is_fidelity = purpose == "research_v3_quote_fidelity"
            try:
                failures.attempts(
                    attempts,
                    code,
                    fidelity.FIDELITY_PATHS if is_fidelity else (),
                    fidelity=is_fidelity,
                )
            except ResearchError:
                raise ResearchError(code, 422) from None
            if (
                not is_fidelity
                and work["reviewInput"].get("reviewFailurePolicy")
                != semantic_model.FAILURE_POLICY
            ):
                raise ResearchError(code, 422)
            return {"terminalFailure": {"errorCode": code, "attempts": attempts}}
        payload = experiment_model.repair_input(
            ctx["payload"], outcome.response, outcome.diagnostic
        )
        if any(issue.get("fidelity") for issue in outcome.diagnostic.get("issues", [])):
            instruction = next(iter(fidelity_model.CONTRACT.values()))[
                "quoteFidelityInstruction"
            ]
            # Property order is part of the original physical request identity.
            payload = {
                **{
                    key: value for key, value in payload.items() if key != "instruction"
                },
                "quoteFidelityInstruction": instruction,
                "instruction": payload["instruction"],
            }
        current = {
            **current,
            "messages": [
                current["messages"][0],
                {"role": "user", "content": stringify(payload)},
            ],
        }


def bind_failure(source, ctx, failure, now, is_fidelity):
    scope = source["reviewScope"]
    batch = ctx["batch"]
    bindings = [
        fidelity_model.binding(u)
        if is_fidelity
        else semantic_model.failure_binding(u, scope)
        for u in batch
    ]
    hashes = [b["fingerprint"] for b in bindings]
    payload_hash = bound_hash(ctx["payload"])
    batch_hash = bound_hash(
        {
            **(
                {"protocolVersion": 1}
                if is_fidelity
                else {"policyRevision": semantic_model.FAILURE_POLICY}
            ),
            **scope,
            "requestPayloadSha256": payload_hash,
            "batchUnitFingerprints": hashes,
        }
    )
    updated: dict[int, Any] = {}
    for i, unit in enumerate(batch):
        ci = unit["claimIndex"]
        claim = updated.get(ci, {**unit["claim"]})
        value = {
            "protocolVersion": 1,
            **(
                {} if is_fidelity else {"policyRevision": semantic_model.FAILURE_POLICY}
            ),
            "status": "check_failed",
            **scope,
            "claimId": unit["claim"]["id"],
            "citationIndex": unit["citationIndex"],
            **(
                {}
                if is_fidelity
                else {
                    "evidenceId": unit["record"]["id"],
                    "hypothesisId": unit["claim"]["hypothesisId"],
                }
            ),
            **bindings[i],
            "requestPayloadSha256": payload_hash,
            "batchFingerprint": batch_hash,
            "batchUnitFingerprints": list(hashes),
            "unitRef": f"u{i}",
            "errorCode": failure["errorCode"],
            "attempts": copy.deepcopy(failure["attempts"]),
            "failedAt": now,
        }
        key = "quoteFidelityFailures" if is_fidelity else "semanticReviewFailures"
        claim[key] = [*claim.get(key, []), value]
        updated[ci] = claim
    return [updated.get(i, claim) for i, claim in enumerate(source["claims"])]
