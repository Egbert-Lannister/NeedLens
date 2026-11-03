"""Deterministic, lossless application of one validated bound evaluation task."""

import copy
from typing import Any

from ..identity import bound_hash, stringify
from . import (
    bound_tasks,
    bound_work,
    compile,
    failures,
    locators,
    qualifications,
    reviews,
)
from .common import require
from .experiment_model import project, utf8_size


def review_batches(statements, work):
    if not work.get("reviewContractPolicy"):
        return [statements[i : i + 6] for i in range(0, len(statements), 6)]
    require(
        work["reviewContractPolicy"] == "registered-review-coverage-v1"
        and work["reviewProtocol"] == "locator-v2",
        "BOUND_REVIEW_CONTRACT_POLICY",
    )
    batches: list[list[dict[str, Any]]] = []
    batch: list[dict[str, Any]] = []
    weight, size = 0, 0
    for statement in statements:
        unit = locators.register(statement, 0)
        added = 1 + len(unit["fragments"]) + len(unit.get("qualifications", []))
        amount = utf8_size(stringify(unit))
        if batch and (
            len(batch) >= 3 or weight + added > 12 or size + amount > 96 * 1024
        ):
            batches.append(batch)
            batch, weight, size = [], 0, 0
        batch.append(statement)
        weight += added
        size += amount
    if batch:
        batches.append(batch)
    return batches


def draft(work, task, ctx, response, usage, trace):
    scope = next(s for s in work["scopes"] if s["id"] == task["scopeId"])
    selections = ctx["payload"]["selections"]
    statements, mapping = [], []
    for index, incoming in enumerate(response["statements"]):
        value = copy.deepcopy(incoming)
        if work.get("qualificationDraftPolicy"):
            choices = value.pop("optionalQualifications")
            registry = qualifications.registry(
                [s for s in selections if s["ref"] in value["selectionRefs"]]
            )
            refs = []
            for j, choice in enumerate(choices):
                ref = next(
                    q["ref"]
                    for q in registry
                    if q["selectionRef"] == choice["selectionRef"]
                    and q["code"] == choice["code"]
                )
                refs.append(ref)
                mapping.append(
                    {
                        "statementIndex": index,
                        "choiceIndex": j,
                        **choice,
                        "qualificationRef": ref,
                    }
                )
            value["qualificationRefs"] = refs
        statement = {k: v for k, v in value.items() if k != "qualificationRefs"}
        bindings = [
            next(s for s in selections if s["ref"] == ref)
            for ref in statement["selectionRefs"]
        ]
        statement.update(
            id="bs-"
            + bound_hash([work["inputFingerprint"], task["id"], index, value])[:32],
            hypothesisId=scope["hypothesisId"],
            market=scope["market"],
            bindings=bindings,
        )
        if work.get("statementSemanticPolicy"):
            statement["qualifications"] = qualifications.materialize(
                bindings, value.get("qualificationRefs", [])
            )
        statements.append(statement)
    work["statements"].extend(statements)
    audit = {
        "taskId": task["id"],
        "inputHash": bound_hash(ctx["payload"]),
        "response": response,
        "statementIds": [s["id"] for s in statements],
        "usage": usage,
    }
    if work.get("qualificationDraftPolicy"):
        audit.update(
            qualificationMapping=mapping,
            **project(trace, "repairAudit validationTrace"),
        )
    work["draftAudits"].append(audit)
    tasks = [
        {
            "id": f"{task['id']}-review-{i}",
            "kind": "review",
            "scopeId": scope["id"],
            "statementIds": [s["id"] for s in batch],
            "status": "pending",
        }
        for i, batch in enumerate(review_batches(statements, work))
    ]
    position = work["tasks"].index(task) + 1
    work["tasks"][position:position] = tasks


def review_audit(ctx):
    payload, policy = ctx["payload"], ctx["reviewPolicy"]
    policy_hash = reviews.policy_hash(policy, payload["market"])
    return {
        "protocol": reviews.LOCATOR,
        "reviewer": "model",
        "humanReview": False,
        "scopeHash": bound_hash(
            {
                **project(payload, "hypothesis market objective targetUsers"),
                "policy": policy_hash,
            }
        ),
        "inputHash": bound_hash(payload),
        "reviewedStatementIds": [],
        "records": [],
        "usage": [],
    }, policy_hash


def review(work, ctx, response, usage):
    audit, policy_hash = review_audit(ctx)
    checks = {c["statementRef"]: c for c in response["checks"]}
    records = []
    for statement, unit in zip(ctx["statements"], ctx["units"], strict=True):
        locator_check = checks[unit["statementRef"]]
        check = locators.normalize(statement, unit, locator_check)
        record = {
            **locators.identity(statement),
            **project(work, "textPolicy"),
            "protocol": reviews.LOCATOR,
            "policyHash": policy_hash,
            "locatorUnit": unit,
            "locatorCheck": locator_check,
            "check": check,
            "status": reviews.disposition(statement, check, ctx["reviewPolicy"]),
            "reason": check["reason"],
            "limitations": list(check["limitations"]),
        }
        reviews.verify(statement, record, ctx["reviewPolicy"])
        records.append(record)
    work["reviews"].extend(records)
    work["reviewAudits"].append(
        {
            **audit,
            "reviewedStatementIds": [r["statementId"] for r in records],
            "records": records,
            "usage": usage,
            "complete": True,
            "rawResponse": response,
        }
    )


def failed(source, checkpoint, error):
    ctx = bound_tasks.context(source, checkpoint)
    require(ctx is not None, "BOUND_EVALUATION_UNEXPECTED_FAILURE")
    work = copy.deepcopy(checkpoint)
    task = next(t for t in work["tasks"] if t["status"] == "pending")
    if task["kind"] == "review":
        from ..persistence import ResearchError

        diagnostics = error["diagnostics"]["attempts"]
        if error["code"] not in ("INVALID_MODEL_OUTPUT", "MODEL_OUTPUT_TRUNCATED"):
            raise ResearchError(error["code"], 422)
        isolated = work.get("reviewFailurePolicy") == "isolated-check-failures-v1"
        if isolated:
            try:
                failures.attempts(diagnostics, error["code"], failures.BOUND_PATHS)
            except ResearchError:
                raise ResearchError(error["code"], 422) from None
        audit, policy_hash = review_audit(ctx)
        policy = {
            "reviewProtocol": work.get("reviewProtocol", "legacy-v1"),
            **project(
                work,
                "audiencePolicy textPolicy reviewFailurePolicy counterevidencePolicy statementSemanticPolicy reviewContractPolicy",
            ),
            "hypothesis": ctx["reviewPolicy"]["hypothesis"],
        }
        # definiteReviewFailure parses the attempts before sealing this receipt.
        body = {
            "protocol": "bound-review-check-failure-v1",
            "policyRevision": "isolated-check-failures-v1",
            "execution": {
                **source["reviewScope"],
                "inputFingerprint": work["inputFingerprint"],
                "taskId": task["id"],
            },
            "ownerHash": bound_hash(source["userId"]),
            "scopeHash": audit["scopeHash"],
            "policyHash": bound_hash(policy),
            "requestPayloadSha256": bound_hash(ctx["payload"]),
            "statementIdentities": [locators.identity(s) for s in ctx["statements"]],
            "errorCode": error["code"],
            "attempts": failures.ordered_attempts(diagnostics),
        }
        proof = {**body, "receiptHash": bound_hash(body)}
        failure_code = (
            "model_output_truncated"
            if error["code"] == "MODEL_OUTPUT_TRUNCATED"
            else "invalid_model_output"
        )
        records = [
            {
                **locators.identity(s),
                **project(work, "textPolicy"),
                "protocol": reviews.LOCATOR,
                "policyHash": policy_hash,
                "status": "failed",
                "reason": "The complete registered locator review could not be validated; original statements and references remain unchanged.",
                "limitations": [
                    "Technical failure is not evidence, absence or human acceptance. An explicit correction or new revision is required."
                ],
                "failureCode": failure_code,
                **({"technicalFailure": proof} if isolated else {}),
            }
            for s in ctx["statements"]
        ]
        failure_error = {
            "code": failure_code,
            "message": "Registered locator coverage failed; provider diagnostics are not copied here.",
        }
        work["reviewAudits"].append(
            {
                **audit,
                "records": records,
                "usage": [],
                "complete": False,
                **({"technicalFailure": proof} if isolated else {}),
                "error": failure_error,
            }
        )
        if isolated:
            for statement, record in zip(ctx["statements"], records, strict=True):
                reviews.verify(
                    statement,
                    record,
                    {
                        **ctx["reviewPolicy"],
                        "inputFingerprint": work["inputFingerprint"],
                    },
                )
            work["reviews"].extend(records)
            return {"work": bound_work.completed(work, task["id"])}
        error = {"code": "BOUND_REVIEW_INCOMPLETE", "diagnostics": failure_error}
    task["status"] = "blocked"
    work["status"] = "blocked"
    work["sequence"] += 1
    work["error"] = {
        "code": error["code"],
        "message": "A complete structured evaluation task could not be validated. The draft and completed work remain preserved; correct inputs or create an explicit new revision before retrying this content task.",
        "taskId": task["id"],
        "diagnostics": error["diagnostics"],
    }
    return {"work": bound_work.seal(work)}


def apply(source, checkpoint, response=None, usage=None, trace=None):
    """No I/O: caller must persist returned work and usage under its lease fence."""
    ctx = bound_tasks.context(source, checkpoint)
    if checkpoint["status"] == "blocked":
        return {"work": copy.deepcopy(checkpoint)}
    if checkpoint["status"] == "completed":
        return {
            "work": copy.deepcopy(checkpoint),
            **compile.compile_evaluation(source, checkpoint),
        }
    require((ctx is None) == (response is None), "BOUND_EVALUATION_RESPONSE_REQUIRED")
    if ctx:
        from . import experiment_model

        parsed = experiment_model.inspect_response(
            {"content": stringify(response), "finishReason": "stop"},
            ctx["policy"],
            schema=ctx["schema"],
            strict_keys=True,
            refine_node=lambda value, path: bound_tasks.refinements(ctx, value, path),
        )
        require("data" in parsed, "BOUND_EVALUATION_INVALID_RESPONSE")
        response = parsed["data"]
    work = copy.deepcopy(checkpoint)
    task = next(t for t in work["tasks"] if t["status"] == "pending")
    kind = task["kind"]
    if kind == "draft":
        draft(work, task, ctx, response, usage or [], trace or {})
    elif kind == "review":
        review(work, ctx, response, usage or [])
    elif kind in ("assess_scope", "review_gaps"):
        scope = next(s for s in work["scopes"] if s["id"] == task["scopeId"])
        gaps = bound_tasks.scope_gaps(source, scope)
        if kind == "assess_scope":
            value = (
                response
                if ctx
                else {
                    "status": "insufficient",
                    "statementIds": [],
                    "gaps": [
                        {
                            "gapId": g["id"],
                            "status": "user_required"
                            if g["kind"] == "payment_behavior"
                            else "open",
                            "statementIds": [],
                        }
                        for g in gaps
                    ],
                }
            )
            work["scopeAssessments"].append({"scopeId": scope["id"], **value})
        else:
            value = (
                response
                if ctx
                else {
                    "hypothesisResolved": False,
                    "gaps": [{"gapId": g["id"], "resolved": False} for g in gaps],
                }
            )
            work["gapReviews"].append({"scopeId": scope["id"], **value})
        if ctx:
            work["scopeAudits"].append(
                {
                    "taskId": task["id"],
                    "inputHash": bound_hash(ctx["payload"]),
                    "response": response,
                    "usage": usage or [],
                }
            )
    else:
        require(kind == "aggregate", "BOUND_EVALUATION_TASK_KIND")
        work["aggregate"] = (
            response
            if ctx
            else {
                "sufficiency": "insufficient",
                "opportunity": "uncertain",
                "statementIds": [],
            }
        )
        if ctx:
            work["aggregateAudit"] = {"response": response, "usage": usage or []}
    work = bound_work.completed(work, task["id"])
    return {
        "work": work,
        **(compile.compile_evaluation(source, work) if kind == "aggregate" else {}),
    }
