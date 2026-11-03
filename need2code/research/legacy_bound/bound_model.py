"""Original two-ordinal bound tasks, including registered-only choice repairs."""

import copy
import re
from typing import Any

from ..identity import stringify, text_hash
from . import bound_tasks, experiment_model, qualification_repair


def inspect(response, ctx, repair=None):
    if repair is None:
        return experiment_model.inspect_response(
            response,
            ctx["policy"],
            schema=ctx["schema"],
            strict_keys=True,
            refine_node=lambda value, path: bound_tasks.refinements(ctx, value, path),
            candidate_validator=(lambda value: qualification_repair.inspect(ctx, value))
            if ctx.get("registeredOnly")
            else None,
            include_candidate=bool(ctx.get("registeredOnly")),
        )
    schema, action = qualification_repair.patch_schema(repair, response)

    def refine(value, path):
        if path == ["action"]:
            return []
        if len(path) == 2 and path[0] == "replacements":
            i = int(path[1][1:])
            issues = []
            if not re.fullmatch(r"b(?:0|[1-9][0-9]*)", value["selectionRef"]):
                issues.append(
                    {"code": "invalid_string", "path": [*path, "selectionRef"]}
                )
            if value not in repair["entries"][i]["allowedChoices"]:
                issues.append({"code": "custom", "path": path})
            return issues
        return (
            [{"code": "custom", "path": []}] if not path and action == "decline" else []
        )

    parsed = experiment_model.inspect_response(
        response, ctx["policy"], schema=schema, strict_keys=True, refine_node=refine
    )
    if action not in ("replace", "decline") and (
        "data" in parsed or parsed["failure"]["failureKind"] == "schema"
    ):
        # Zod's discriminated union does not inspect any branch for an invalid tag.
        probe = experiment_model.inspect_response(
            response,
            ctx["policy"],
            schema={"type": "object", "strict": False, "fields": {}},
            strict_keys=True,
            refine=lambda _: [
                {"code": "invalid_union_discriminator", "path": ["action"]}
            ],
        )
        return probe
    if "failure" in parsed:
        return parsed
    merged = copy.deepcopy(repair["draft"])
    for i, entry in enumerate(repair["entries"]):
        path = entry["path"]
        merged["statements"][path[1]]["optionalQualifications"][path[3]] = parsed[
            "data"
        ]["replacements"][f"f{i}"]
    result = inspect({**response, "content": stringify(merged)}, ctx)
    repair["audit"].update(
        mergedSha256=text_hash(stringify(merged)),
        mergedValidation="failed" if "failure" in result else "passed",
    )
    if "failure" in result:
        # Transform failures belong to this physical patch response, not a phantom call.
        return experiment_model.inspect_response(
            response,
            ctx["policy"],
            schema={"type": "object", "strict": False, "fields": {}},
            strict_keys=True,
            refine=lambda _: result["repairCandidate"]["issues"],
        )
    return {"data": result["data"]}


def validate(response, work, descriptor):
    from ..legacy_experiment_execution import InvalidResponse

    result = inspect(response, work["context"], descriptor.get("repair"))
    if "failure" in result:
        error = InvalidResponse(response, result["failure"])
        error.inspection = result
        raise error
    return {"data": result["data"], "response": response}


def sequence(work):
    from ..legacy_experiment_execution import InvalidResponse

    ctx = work["context"]
    if ctx is None:
        return {"data": None}
    current, repair = work["request"], None
    diagnostics: list[dict[str, Any]] = []
    trace: dict[str, Any] | None = (
        {
            "protocol": "candidate-before-accounting-v1",
            "repairPolicy": "bound-qualification-choice-v1",
            "calls": [],
            "failures": diagnostics,
        }
        if ctx.get("registeredOnly")
        else None
    )
    for ordinal in range(2):
        outcome = yield {
            "purpose": ctx["purpose"],
            "request": current,
            **({"repair": repair} if repair else {}),
        }
        invalid = isinstance(outcome, InvalidResponse)
        response = outcome.response if invalid else outcome["response"]
        if trace is not None:
            if repair is not None:
                repair["audit"]["patchSha256"] = text_hash(response["content"])
            trace["calls"].append(
                {
                    "status": "failed" if invalid else "success",
                    "responseSha256": text_hash(response["content"]),
                }
            )
        if not invalid:
            return {
                "data": outcome["data"],
                **({"validationTrace": trace} if trace is not None else {}),
                **(
                    {"repairMode": "registered_fields", "repairAudit": repair["audit"]}
                    if repair is not None
                    else {}
                ),
            }
        diagnostics.append(outcome.diagnostic)
        code = (
            "MODEL_CONTENT_FILTERED"
            if outcome.diagnostic["finishReason"] == "content_filter"
            else "MODEL_OUTPUT_TRUNCATED"
            if outcome.diagnostic["failureKind"] == "truncated" and ordinal
            else "INVALID_MODEL_OUTPUT"
        )
        if ordinal == 1 or code == "MODEL_CONTENT_FILTERED":
            return failure(code, diagnostics, trace, repair)
        if ctx.get("registeredOnly"):
            assert trace is not None
            repair = qualification_repair.build(ctx, outcome.inspection)
            if repair is None:
                return failure("INVALID_MODEL_OUTPUT", diagnostics, trace, repair)
            trace["repairAudit"] = repair["audit"]
            current = experiment_model.request(
                work["target"]["model"],
                qualification_repair.payload(ctx, repair, outcome.diagnostic),
                ctx["policy"],
                system=ctx["system"] + qualification_repair.CONTRACT["systemSuffix"],
            )
        else:
            payload = experiment_model.repair_input(
                ctx["payload"], response, outcome.diagnostic
            )
            current = {
                **current,
                "messages": [
                    current["messages"][0],
                    {"role": "user", "content": stringify(payload)},
                ],
            }


def failure(code, diagnostics, trace, repair):
    return {
        "terminalFailure": {
            "code": code,
            "diagnostics": {
                "attempts": diagnostics,
                **({"repairAudit": repair["audit"]} if repair is not None else {}),
                **({"validationTrace": trace} if trace is not None else {}),
            },
        }
    }
