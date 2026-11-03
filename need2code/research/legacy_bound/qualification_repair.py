"""One registered failed qualification pair may change; every other leaf is fixed."""

import copy
import json
import re
from importlib.resources import files
from typing import Any

from ..identity import stringify, text_hash
from . import bound_tasks, experiment_model
from .experiment_model import project

CONTRACT = json.loads(
    files(__package__).joinpath("bound_repair_contract.json").read_text("utf-8")
)


def inspect(ctx, value):
    schema = copy.deepcopy(ctx["schema"])
    schema["fields"]["statements"]["item"]["fields"]["optionalQualifications"][
        "item"
    ] = {"type": "unknown"}
    response = {"content": stringify(value), "finishReason": "stop"}
    loose = experiment_model.inspect_response(
        response, None, schema=schema, include_candidate=True
    )
    if "failure" in loose:
        return {
            "issues": loose.get("repairCandidate", {}).get(
                "issues", loose["failure"].get("issues", [])
            ),
            "complete": False,
        }
    parsed = loose["data"]
    issues: list[dict[str, Any]] = []
    # Test non-choice binding constraints even when a child enum aborts Zod.
    clean = copy.deepcopy(parsed)
    for statement in clean["statements"]:
        statement["optionalQualifications"] = []
    # Duplicate identity includes choices, so assess it using the original below.
    issues.extend(
        i for i in bound_tasks.draft_refinements(ctx, clean) if len(i["path"]) != 2
    )
    seen = set()
    choice_schema = ctx["schema"]["fields"]["statements"]["item"]["fields"][
        "optionalQualifications"
    ]["item"]
    for i, statement in enumerate(parsed["statements"]):
        seen_choices = set()
        for j, choice in enumerate(statement["optionalQualifications"]):
            path = ["statements", i, "optionalQualifications", j]
            result = experiment_model.inspect_response(
                {"content": stringify(choice), "finishReason": "stop"},
                None,
                schema=choice_schema,
                include_candidate=True,
            )
            if "failure" in result:
                issues.extend(
                    {**issue, "path": [*path, *issue["path"]]}
                    for issue in result.get("repairCandidate", {}).get(
                        "issues", result["failure"].get("issues", [])
                    )
                )
                continue
            c = result["data"]
            if c["selectionRef"] not in statement["selectionRefs"] or not any(
                c["selectionRef"] == q["selectionRef"] and c["code"] == q["code"]
                for q in ctx["payload"]["optionalQualificationCatalog"]
            ):
                issues.append({"code": "custom", "path": path})
            key = stringify(c)
            if key in seen_choices:
                issues.append({"code": "custom", "path": path})
            seen_choices.add(key)
        key = stringify(statement)
        if key in seen:
            issues.append({"code": "custom", "path": ["statements", i]})
        seen.add(key)
    return {"issues": issues, "complete": True}


def safe_draft(value):
    if not isinstance(value, dict):
        return False
    stack, nodes = [(value, 0)], 0
    while stack:
        item, depth = stack.pop()
        nodes += 1
        if nodes > 10000 or depth > 32:
            return False
        if isinstance(item, dict):
            if {"__proto__", "constructor", "prototype"} & item.keys():
                return False
            stack.extend((v, depth + 1) for v in item.values())
        elif isinstance(item, list):
            stack.extend((v, depth + 1) for v in item)
    return True


def build(ctx, inspection):
    candidate, failure = inspection.get("repairCandidate"), inspection["failure"]
    if (
        not candidate
        or not candidate["repairSafe"]
        or failure["finishReason"] != "stop"
        or failure["outputCharacters"] > 64000
        or not safe_draft(candidate["value"])
    ):
        return None
    catalog = [
        project(q, "selectionRef code")
        for q in ctx["payload"]["optionalQualificationCatalog"]
    ]
    if not 1 <= len(catalog) <= 256 or len({stringify(c) for c in catalog}) != len(
        catalog
    ):
        return None
    if any(
        not re.fullmatch(r"b(?:0|[1-9][0-9]*)", c["selectionRef"])
        or c["code"]
        not in ("quote_lacks_target_observation", "quote_lacks_payment_observation")
        for c in catalog
    ):
        return None
    issues = candidate["issues"]
    if not 1 <= len(issues) <= 256:
        return None
    draft, slots = copy.deepcopy(candidate["value"]), {}
    for issue in issues:
        path = issue["path"]
        if (
            len(path) not in (4, 5)
            or path[0] != "statements"
            or path[2] != "optionalQualifications"
            or type(path[1]) is not int
            or type(path[3]) is not int
            or len(path) == 5
            and path[4] not in ("selectionRef", "code")
            or issue["code"] not in ("invalid_enum_value", "custom")
        ):
            return None
        i, j = path[1], path[3]
        if not 0 <= i < len(draft["statements"]):
            return None
        statement = draft["statements"][i]
        refs, choices = statement["selectionRefs"], statement["optionalQualifications"]
        if (
            not 0 <= j < len(choices)
            or len(refs) != len(set(refs))
            or any(not any(c["selectionRef"] == ref for c in catalog) for ref in refs)
        ):
            return None
        current = choices[j]
        if (
            not isinstance(current, dict)
            or set(current) != {"selectionRef", "code"}
            or any(not isinstance(v, str) for v in current.values())
        ):
            return None
        in_scope = [c for c in catalog if c["selectionRef"] in refs]
        if current in in_scope:
            return None
        stable = [c for c in choices if c in in_scope]
        allowed = [
            c
            for c in in_scope
            if (
                current["selectionRef"] not in refs
                or c["selectionRef"] == current["selectionRef"]
            )
            and (
                not any(a["code"] == current["code"] for a in catalog)
                or c["code"] == current["code"]
            )
            and c not in stable
        ]
        if not allowed:
            return None
        slots[i, j] = {
            "path": path[:4],
            "currentValue": current,
            "allowedChoices": allowed,
        }
    entries = [slots[k] for k in sorted(slots)]
    registered = [
        {
            "ref": f"f{i}",
            "field": "statements",
            "kind": "bound_qualification_choice",
            "path": entry["path"],
        }
        for i, entry in enumerate(entries)
    ]
    contexts = [
        {
            **registered[i],
            "currentValue": entry["currentValue"],
            "issueCount": sum(issue["path"][:4] == entry["path"] for issue in issues),
            "referenceConstraints": [],
            "qualificationConstraints": {"allowedChoices": entry["allowedChoices"]},
        }
        for i, entry in enumerate(entries)
    ]
    return {
        "draft": draft,
        "entries": entries,
        "registeredFields": registered,
        "fieldContexts": contexts,
        "audit": {
            "mode": "registered_fields",
            "draftSha256": text_hash(stringify(draft)),
            "registeredFields": registered,
        },
    }


def payload(ctx, repair, diagnostic):
    return {
        "mode": "registered_field_repair",
        "originalInput": ctx["payload"],
        "draft": repair["draft"],
        "registeredFields": repair["registeredFields"],
        "fieldContexts": repair["fieldContexts"],
        "protectedArrayItems": [],
        "validation": diagnostic,
        **project(
            CONTRACT,
            "qualificationChoiceInstruction fieldContextInstruction repairPolicy narrativeSlots instruction",
        ),
    }


def patch_schema(repair, response):
    """The discriminant selects a fixed schema; never execute a model JSON path."""
    try:
        value = json.loads(response["content"])
    except ValueError:
        value = None
    action = value.get("action") if isinstance(value, dict) else None
    choice = {
        "type": "object",
        "strict": True,
        "fields": {
            "selectionRef": {"type": "string", "checks": []},
            "code": {
                "type": "enum",
                "values": [
                    "quote_lacks_target_observation",
                    "quote_lacks_payment_observation",
                ],
            },
        },
    }
    fields = {
        "action": {
            "type": "literal",
            "value": action if action in ("decline", "replace") else "replace",
        }
    }
    if action != "decline":
        fields["replacements"] = {
            "type": "object",
            "strict": True,
            "fields": {f"f{i}": choice for i in range(len(repair["entries"]))},
        }
    return {"type": "object", "strict": True, "fields": fields}, action
