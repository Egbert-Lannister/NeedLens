"""Original v3 planner inputs, schema diagnostics and semantic repair contract."""

import copy
import json
import re
from importlib.resources import files

from ada_url import URL

from need2code.compat import js_trim
from need2code.research.identity import UNDEFINED, bound_hash, stringify
from need2code.research.persistence import ResearchError
from need2code.research.plans import normalized, task_key
from need2code.sources.catalog import accepts_url

from . import experiment_model

CONTRACT = json.loads(
    files(__package__).joinpath("planning_model_contract.json").read_text("utf-8")
)
UNAVAILABLE = {
    "needs_configuration",
    "needs_login",
    "access_denied",
    "permission_denied",
    "unsupported",
}


def request(model, saved_input, repair=UNDEFINED, invalid=UNDEFINED):
    inputs = copy.deepcopy(saved_input)
    inputs["sourceDefinitions"] = copy.deepcopy(CONTRACT["definitions"])
    inputs["history"] = [*inputs.get("history", []), CONTRACT["counterInstruction"]]
    markets = inputs["markets"] or [
        {"language": "zh", "priority": 1},
        {"language": "en", "priority": 1},
    ]
    allowed = [
        {
            "language": market["language"],
            **({"region": market["region"]} if market.get("region") else {}),
        }
        for market in markets
    ]
    system = CONTRACT["system"] + CONTRACT["marketTemplates"][
        "zh" if all(m["language"] == "zh" for m in markets) else "en"
    ].replace("{markets}", stringify(allowed))
    if inputs.get("decisionBriefEnabled"):
        system += CONTRACT["decisionInstruction"]
    payload = {
        **inputs,
        "userId": UNDEFINED,
        "objective": js_trim(inputs["objective"]),
        "markets": markets,
        "allowedTaskMarkets": allowed,
        "planningLimits": CONTRACT["limits"],
        "sourceDefinitions": [
            source
            for source in inputs["sourceDefinitions"]
            if source["id"] in inputs["sourceIds"]
        ],
        "repair": repair,
        "previousInvalidOutput": invalid,
    }
    return experiment_model.request(
        model, payload, inputs.get("textPolicy"), system=system
    )


def refinements(value, path):
    errors = []

    def issue(condition, suffix=()):
        if condition:
            errors.append({"code": "custom", "path": [*path, *suffix]})

    if len(path) == 3 and path[:2] == ["plan", "tasks"]:
        issue(
            value["kind"] == "discover"
            and not value.get("query")
            and not (value["sourceId"] == "rss" and value.get("urls"))
        )
        issue(value["kind"] == "extract" and not value.get("url"))
        issue(
            value.get("url")
            and not re.match(r"^https?://", value["url"], re.IGNORECASE)
        )
        issue(
            "urls" in value
            and (
                value["kind"] != "discover"
                or value["sourceId"] not in ("rss", "discourse")
            )
        )
        issue(
            value["sourceId"] == "discourse"
            and "urls" in value
            and len(value["urls"]) != 1
        )
    elif path == ["plan", "decisionFrame"]:
        issue(
            len({item["id"] for item in value["options"]}) != len(value["options"]),
            ("options",),
        )
    elif path == ["plan"]:
        issue(
            len({item["id"] for item in value["hypotheses"]})
            != len(value["hypotheses"]),
            ("hypotheses",),
        )
        issue(
            not any(item["importance"] == "core" for item in value["hypotheses"]),
            ("hypotheses",),
        )
        issue(
            len(
                {
                    (item["language"], js_trim(item.get("region", "")).lower())
                    for item in value["markets"]
                }
            )
            != len(value["markets"]),
            ("markets",),
        )
        issue(len(set(value["sourceIds"])) != len(value["sourceIds"]), ("sourceIds",))
    return errors


def inspect(response, policy):
    return experiment_model.inspect_response(
        response,
        policy,
        schema=CONTRACT["schemas"][experiment_model.policy_name(policy)],
        refine_node=refinements,
    )


def market_key(value):
    return value["language"] + ":" + normalized(value.get("region", ""))


def require(condition, message):
    if not condition:
        raise ValueError(message)


def safe_url(raw):
    try:
        url = URL(js_trim(raw))
    except ValueError:
        raise ValueError("Invalid URL") from None
    require(url.protocol in ("http:", "https:"), "Only http(s) URLs can be fetched")
    host = url.hostname.lower().strip("[]")
    parts = host.split(".")
    private = False
    if len(parts) == 4 and all(
        part.isdigit() and 0 <= int(part) <= 255 for part in parts
    ):
        a, b, *_ = map(int, parts)
        private = (
            a in (10, 127)
            or a == 169
            and b == 254
            or a == 172
            and 16 <= b <= 31
            or a == 192
            and b == 168
        )
    require(
        not (
            private
            or host
            in ("localhost", "127.0.0.1", "0.0.0.0", "::1", "metadata.google.internal")
            or host.endswith((".local", ".internal", ".localhost"))
            or ":" in host
        ),
        "Refusing to fetch private or local network address",
    )
    require(
        not url.username and not url.password,
        "Credentials in research task URLs are not allowed",
    )


def tasks(raw, plan):
    catalog = {source["id"]: source for source in CONTRACT["definitions"]}
    result: dict[str, dict] = {}
    ids = set()
    for original in raw:
        task = copy.deepcopy(original)
        source = catalog.get(task["sourceId"])
        require(
            task["sourceId"] in plan["sourceIds"],
            f"Task source is outside approved scope: {task['sourceId']}",
        )
        require(
            not (
                source
                and source["discover"] == "url_only"
                and task["kind"] == "discover"
                and not task.get("urls")
            ),
            f"Source {task['sourceId']} requires actual feed URLs, not keyword discovery alone",
        )
        for url in ([task["url"]] if task.get("url") else []) + task.get("urls", []):
            safe_url(url)
        require(
            not (
                source
                and task["kind"] == "extract"
                and task.get("url")
                and not accepts_url(task["sourceId"], task["url"])
            ),
            f"Extraction URL does not belong to source {task['sourceId']}",
        )
        require(
            any(market_key(market) == market_key(task) for market in plan["markets"]),
            f"Task market is outside approved scope: {task['language']}/{task.get('region', '')}",
        )
        require(
            all(
                any(h["id"] == key for h in plan["hypotheses"])
                for key in task["hypothesisIds"]
            ),
            "Task references an unknown hypothesis",
        )
        key = task_key(task)
        if key in result:
            prior = result[key]
            prior["hypothesisIds"] = list(
                dict.fromkeys([*prior["hypothesisIds"], *task["hypothesisIds"]])
            )
            if prior["rationale"] != task["rationale"]:
                prior["rationale"] += "\nAlso answers: " + task["rationale"]
            continue
        require(task["id"] not in ids, f"Duplicate task ID: {task['id']}")
        ids.add(task["id"])
        result[key] = task
    return list(result.values())


def semantic(value, inputs):
    value = copy.deepcopy(value)
    questions, plan = value["questions"], value["plan"]
    require(not (questions and plan), "Choose clarification or a plan, not both")
    require(
        not any(q["id"] in inputs["answers"] for q in questions),
        "Do not repeat an answered clarification, including unknown answers; proceed using assumptions",
    )
    if plan is None:
        require(bool(questions), "A plan or material clarification is required")
        require(
            len({q["id"] for q in questions}) == len(questions),
            "Clarification IDs must be unique",
        )
        return value
    require(
        not inputs.get("decisionBriefEnabled") or plan.get("decisionFrame"),
        "Include the proposed decisionFrame for plan approval; never substitute a generic product opportunity score.",
    )
    require(
        plan["objective"] == js_trim(inputs["objective"]),
        "Do not change the requested objective",
    )
    require(
        all(key in inputs["sourceIds"] for key in plan["sourceIds"]),
        "Plan introduced an unavailable source",
    )
    markets = inputs["markets"] or [
        {"language": "zh", "priority": 1},
        {"language": "en", "priority": 1},
    ]
    require(
        len(plan["markets"]) == len(markets)
        and len({market_key(m) for m in plan["markets"]}) == len(markets)
        and all(
            any(
                market_key(m) == market_key(allowed)
                and m["priority"] == allowed["priority"]
                for allowed in markets
            )
            for m in plan["markets"]
        ),
        "Do not change approved markets or priorities",
    )
    require(
        len({h["id"] for h in plan["hypotheses"]}) == len(plan["hypotheses"]),
        "Hypothesis IDs must be unique",
    )
    require(
        any(h["importance"] == "core" for h in plan["hypotheses"]),
        "At least one core research hypothesis is required",
    )
    plan["tasks"] = tasks(plan["tasks"], plan)
    statuses = inputs.get("sourceStatuses", [])

    def capability(source_id, kind):
        status: dict = next(
            (item for item in statuses if item["sourceId"] == source_id), {}
        )
        return status.get(
            "discovery" if kind == "discover" else "detail", status.get("status")
        )

    for task in plan["tasks"]:
        state = capability(task["sourceId"], task["kind"])
        missing_url = (
            task["kind"] == "discover"
            and task["sourceId"] in ("rss", "discourse")
            and task.get("urls")
            and state == "needs_configuration"
        )
        require(
            missing_url or state not in UNAVAILABLE,
            f"Source capability is currently unavailable: {task['sourceId']}/{task['kind']}. Request configuration or choose another approved source.",
        )
    context = {
        key: inputs.get(key, UNDEFINED)
        for key in ("project", "objective", "answers", "history")
    }
    context["history"] = [*inputs.get("history", []), CONTRACT["counterInstruction"]]

    def canonical(raw):
        url = URL(raw)
        url.hash = ""
        return url.href.removesuffix("/")

    known = set()
    for raw in re.findall(r"https?://[^\s\"'<>\\]+", stringify(context)):
        try:
            known.add(canonical(raw))
        except ValueError:
            pass
    for task in plan["tasks"]:
        require(
            not (
                task["kind"] == "extract"
                and task.get("url")
                and canonical(task["url"]) not in known
            ),
            "Extraction URL was not supplied or discovered; schedule discovery first",
        )
        require(
            all(canonical(url) in known for url in task.get("urls", [])),
            "Discovery URL was not supplied or discovered; do not invent a feed/forum URL",
        )
    unavailable = statuses and all(
        capability(source, "discover") in UNAVAILABLE
        and capability(source, "extract") in UNAVAILABLE
        for source in plan["sourceIds"]
    )
    require(
        plan["tasks"] or unavailable, "The initial plan needs a relevant research task"
    )
    return {"questions": [], "plan": plan}


def semantic_repair(reason, inputs):
    markets = inputs["markets"] or [
        {"language": "zh", "priority": 1},
        {"language": "en", "priority": 1},
    ]
    allowed = [
        {
            "language": m["language"],
            **({"region": m["region"]} if m.get("region") else {}),
        }
        for m in markets
    ]
    return f"{reason}. Regenerate within the unchanged objective and exact allowedTaskMarkets={stringify(allowed)}. plan.tasks must contain at most 8 tasks in this first batch; prioritize and defer remaining authorized gaps to later rounds without dropping research scope. Website origin never authorizes a new language/region. If a task was outside scope, rewrite the research question/query and choose a pertinent source; merely changing its language label is not a valid repair."


def complete(value):
    value = copy.deepcopy(value)
    plan = value["plan"]
    if plan is None:
        return value
    for task in plan["tasks"]:
        task["gapId"] = bound_hash(
            [
                task["hypothesisIds"][0],
                "counterevidence"
                if task.get("intent") == "challenge"
                else "pain_intensity",
                task["language"],
                task.get("region") or "",
            ]
        )[:24]
        task["expectedInformation"] = (
            task.get("expectedInformation") or task["rationale"]
        )
        task["intent"] = task.get("intent") or "context"
    deferred = []
    for hypothesis in plan["hypotheses"]:
        if hypothesis["importance"] != "core":
            continue
        for market in plan["markets"]:
            if not any(
                t["intent"] == "challenge"
                and hypothesis["id"] in t["hypothesisIds"]
                and t["language"] == market["language"]
                and t.get("region") == market.get("region")
                for t in plan["tasks"]
            ):
                deferred.append(
                    hypothesis["id"]
                    + "/"
                    + market["language"]
                    + ("/" + market["region"] if market.get("region") else "")
                )
    if deferred:
        note = (
            "Counterevidence checks remain open beyond this first batch for "
            + ", ".join(deferred)
            + ". Revisit them in gap-driven rounds using approved available sources or record explicit access/user-evidence limitations; no query was mechanically expanded and no uncollected check counts as complete."
        )
        if len(plan["assumptions"]) < 20:
            plan["assumptions"].append(note)
        else:
            plan["assumptions"][19] += "\n" + note
    return value


def sequence(work):
    from need2code.research.legacy_experiment_execution import InvalidResponse

    repair, invalid = UNDEFINED, UNDEFINED
    for semantic_attempt in range(2):
        current = request(work["target"]["model"], work["input"], repair, invalid)
        original = json.loads(current["messages"][1]["content"])
        for schema_attempt in range(2):
            outcome = yield {
                "purpose": "research_planning",
                "request": current,
                "validation": {
                    "schema": CONTRACT["schemas"][
                        experiment_model.policy_name(work["policy"])
                    ],
                    "refine_node": refinements,
                },
            }
            if not isinstance(outcome, InvalidResponse):
                break
            if (
                schema_attempt == 1
                or outcome.diagnostic["finishReason"] == "content_filter"
            ):
                raise ResearchError("INVALID_LEGACY_PLANNING_OUTPUT", 422)
            current = {
                **current,
                "messages": [
                    current["messages"][0],
                    {
                        "role": "user",
                        "content": stringify(
                            experiment_model.repair_input(
                                original, outcome.response, outcome.diagnostic
                            )
                        ),
                    },
                ],
            }
        try:
            return complete(semantic(outcome, work["input"]))
        except ValueError as error:
            if semantic_attempt == 1:
                raise ResearchError("INVALID_LEGACY_PLANNING_OUTPUT", 422) from None
            repair, invalid = semantic_repair(str(error), work["input"]), outcome
