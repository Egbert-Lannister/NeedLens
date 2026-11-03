"""Original gap-directed planner with explicit, scoped discovery URL authority."""

import copy
import json
from importlib.resources import files

from ada_url import URL

from ..identity import stringify
from ..persistence import ResearchError
from ..plans import task_key
from ..source_profile import profile
from . import analysis_scope, experiment_model, planning_model
from .common import region, require
from .experiment_model import project

CONTRACT = json.loads(
    files(__package__).joinpath("replanning_contract.json").read_text("utf-8")
)


def discovery(source):
    plan, records = source["plan"], source["evidence"]
    limit = source.get("limit", 24)
    require(type(limit) is int and 1 <= limit <= 96, "INVALID_DISCOVERY_WINDOW")
    done, seen, groups = set(source["completedTaskKeys"]), set(), []
    for record in records:
        if (
            analysis_scope.excluded(record)
            or record["sourceId"] not in plan["sourceIds"]
        ):
            continue
        material = profile(record)
        if (
            not material["discoveryOnly"]
            or record.get("metadata", {}).get("languageVerified") is False
        ):
            continue
        market = analysis_scope.market(record, plan)
        if market is None:
            continue
        group = []
        for lead in material["upstreamLeads"]:
            if lead["sourceId"] not in plan["sourceIds"]:
                continue
            key = task_key(
                {
                    "kind": "extract",
                    "sourceId": lead["sourceId"],
                    "url": lead["url"],
                    **project(market, "language region"),
                }
            )
            if key in done or key in seen:
                continue
            seen.add(key)
            group.append(
                {
                    "sourceEvidenceId": record["id"],
                    **({"sourceTitle": record["title"]} if "title" in record else {}),
                    "sourceId": lead["sourceId"],
                    "url": lead["url"],
                    **project(market, "language region"),
                    "context": lead["context"]["text"],
                    "verified": False,
                    "warning": "Unverified linked original. Aggregate context is not primary feedback or verdict evidence.",
                }
            )
        groups.append(group)
    total = sum(map(len, groups))
    selected: list[dict] = []
    while len(selected) < limit and any(groups):
        for group in groups:
            if len(selected) == limit:
                break
            if group:
                selected.append(group.pop(0))
    return {
        "policy": "unattempted-original-links-record-round-robin-v1",
        "selected": selected,
        "totalUnattempted": total,
        "omittedFromThisCall": total - len(selected),
        "windowLimit": limit,
        "scope": "Bounded planner-call context only; not a total research cap. All original links remain saved. Attempted tasks are omitted; an uncollected link is not a negative finding.",
    }


def known_urls(source):
    plan = source["plan"]
    return list(
        dict.fromkeys(
            [
                *[
                    e["url"]
                    for e in source["evidence"]
                    if not analysis_scope.excluded(e)
                    and e["sourceId"] in plan["sourceIds"]
                    and not profile(e)["discoveryOnly"]
                ],
                *[
                    url
                    for t in plan["tasks"]
                    if t["sourceId"] in plan["sourceIds"]
                    for url in [t.get("url"), *t.get("urls", [])]
                    if url
                ],
            ]
        )
    )


def evaluation_context(value):
    result = {
        **project(value, "sufficiency opportunity summary"),
        "hypotheses": [
            project(
                h,
                "hypothesisId status rationale gaps supportingEvidenceIds opposingEvidenceIds citations",
            )
            for h in value["hypotheses"]
        ],
        **project(
            value,
            "marketFindings conflicts unknowns nextActions needsUserEvidence needsPublicEvidence suggestedTasks",
        ),
    }
    if value.get("semanticReviewSummary"):
        result["semanticReviewSummary"] = project(
            value["semanticReviewSummary"],
            "reviewer protocolVersion totalCitationUnits reviewedCitationUnits pendingCitationUnits limitations quoteFidelity",
        )
    return result


def context(source):
    contract = copy.deepcopy(CONTRACT[source.get("textPolicy") or "unmarked"])
    payload = {
        "plan": source["plan"],
        **project(source, "gaps"),
        "evaluation": evaluation_context(source["evaluation"]),
        "knownUrls": known_urls(source),
        "upstreamDiscovery": discovery(source),
        "completedTaskKeys": source["completedTaskKeys"],
        **project(source, "sourceStatuses"),
    }
    return {**contract, "payload": payload, "policy": source.get("textPolicy")}


def refinements(value, path):
    issues = (
        planning_model.refinements(value, ["plan", *path])
        if len(path) == 2 and path[0] == "tasks"
        else []
    )
    return [{**issue, "path": issue["path"][1:]} for issue in issues]


def selected_tasks(source, raw):
    result: dict[str, dict] = {}
    for value in raw:
        try:
            task = planning_model.tasks([value], source["plan"])[0]
        except ValueError as error:
            raise ResearchError(str(error), 422) from None
        key = task_key(task)
        if key in source["completedTaskKeys"]:
            continue
        if key in result:
            result[key]["hypothesisIds"] = list(
                dict.fromkeys([*result[key]["hypothesisIds"], *task["hypothesisIds"]])
            )
        else:
            result[key] = task
    return list(result.values())


def finish(source, raw):
    tasks = selected_tasks(source, raw)
    window = discovery(source)

    def canonical(value):
        url = URL(value)
        url.hash = ""
        return url.href.removesuffix("/")

    known = {canonical(url) for url in known_urls(source)}
    seen = known | {canonical(lead["url"]) for lead in window["selected"]}
    for task in tasks:
        status: dict = next(
            (
                s
                for s in source.get("sourceStatuses", [])
                if s["sourceId"] == task["sourceId"]
            ),
            {},
        )
        available = status.get(
            "discovery" if task["kind"] == "discover" else "detail",
            status.get("status"),
        )
        require(
            available not in planning_model.UNAVAILABLE
            or task["kind"] == "discover"
            and task["sourceId"] in ("rss", "discourse")
            and task.get("urls")
            and available == "needs_configuration",
            f"Source capability is currently unavailable: {task['sourceId']}/{task['kind']}. Request configuration or choose another approved source.",
        )
        for url in ([task["url"]] if task.get("url") else []) + task.get("urls", []):
            key = canonical(url)
            require(
                key in seen,
                "Extraction URL was not supplied or discovered; schedule discovery first"
                if task["kind"] == "extract"
                else "Discovery URL was not supplied or discovered; do not invent a feed/forum URL",
            )
            require(
                key in known
                or any(
                    canonical(l["url"]) == key
                    and l["sourceId"] == task["sourceId"]
                    and l["language"] == task["language"]
                    and region(l.get("region")) == region(task.get("region"))
                    for l in window["selected"]
                ),
                "A linked discovery target is outside its registered source/language/region window",
            )
    output = []
    for task in tasks:
        gap = next(
            (
                g
                for g in source.get("gaps", [])
                if g["status"] != "answered"
                and g["hypothesisId"] in task["hypothesisIds"]
                and g["language"] == task["language"]
                and g.get("region", "") == task.get("region", "")
                and (
                    task.get("intent") != "challenge" or g["kind"] == "counterevidence"
                )
            ),
            None,
        )
        output.append(
            {
                **task,
                **({"gapId": gap["id"]} if gap else {}),
                "expectedInformation": task.get("expectedInformation")
                or (gap or {}).get("expectedInformation")
                or task["rationale"],
                "intent": task.get("intent")
                or (
                    "challenge"
                    if gap and gap["kind"] == "counterevidence"
                    else "context"
                ),
            }
        )
    return output


def sequence(work):
    from ..legacy_experiment_execution import InvalidResponse
    from ..persistence import ResearchError

    if work.get("tasks") is not None:
        return work["tasks"]
    ctx, request = work["context"], work["request"]
    for ordinal in range(2):
        result = yield {
            "purpose": ctx["purpose"],
            "request": request,
            "validation": {
                "schema": ctx["schema"],
                "strict_keys": True,
                "refine_node": refinements,
            },
        }
        if not isinstance(result, InvalidResponse):
            return finish(work["source"], result["tasks"])
        if result.diagnostic["finishReason"] == "content_filter":
            raise ResearchError("MODEL_CONTENT_FILTERED", 422)
        if ordinal:
            raise ResearchError(
                "MODEL_OUTPUT_TRUNCATED"
                if result.diagnostic["failureKind"] == "truncated"
                else "INVALID_MODEL_OUTPUT",
                422,
            )
        request = {
            **request,
            "messages": [
                request["messages"][0],
                {
                    "role": "user",
                    "content": stringify(
                        experiment_model.repair_input(
                            ctx["payload"], result.response, result.diagnostic
                        )
                    ),
                },
            ],
        }
