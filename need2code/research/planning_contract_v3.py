"""Planning-only response contract; approved scope remains server-owned.

This contract applies only to newly marked planning contexts. It does not alter
the manual Plan contract or reinterpret already frozen v1/v2 model responses.
"""

import ipaddress
import re
from copy import deepcopy
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    RootModel,
    ValidationError,
    model_validator,
)

from need2code.sources.catalog import accepts_url, source_catalog
from need2code.sources.transport import SourceError, parse_public_url, public_address

from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError
from .plans import Contract, DecisionFrame, DecisionOption, Hypothesis, Plan, Task, Text

PROTOCOL = "planning-response-v3"
REPAIR_PROTOCOL = "planning-response-v4"
REPAIR_DELIVERY = "research-delivery-v6"
ADAPTER_PROTOCOL = "planning-envelope-adapter-v1"
UNAVAILABLE_STATES = frozenset(
    {
        "unsupported",
        "needs_configuration",
        "needs_login",
        "access_denied",
        "permission_denied",
    }
)


class PlanningQuestion(Contract):
    id: Text
    question: Text
    reason: Text | None = None


class PlanningDecisionFrame(DecisionFrame):
    options: list[DecisionOption] = Field(min_length=2, max_length=5)

    @model_validator(mode="after")
    def hold_option(self):
        if not any(option.action == "hold" for option in self.options):
            raise ValueError("A hold option is required")
        return self


class PlanningTask(Contract):
    id: Text
    kind: Literal["discover", "extract"]
    sourceId: Text
    marketId: Text
    query: Text | None = None
    url: str | None = Field(default=None, min_length=1)
    urls: list[Annotated[str, Field(min_length=1)]] | None = Field(
        default=None, min_length=1, max_length=3
    )
    hypothesisIds: list[Text] = Field(min_length=1)
    rationale: Text
    intent: Literal["support", "challenge", "context"]
    gapId: str | None = Field(default=None, min_length=1)
    expectedInformation: str = Field(min_length=1)
    checkpointId: str | None = Field(default=None, min_length=1)

    @classmethod
    def __get_pydantic_json_schema__(cls, core_schema, handler):
        schema = super().__get_pydantic_json_schema__(core_schema, handler)
        schema["properties"]["query"].update(type="string", minLength=1)
        schema["properties"]["url"].update(type="string", minLength=1)
        schema["properties"]["urls"]["type"] = "array"
        schema["allOf"] = [
            {
                "if": {"properties": {"kind": {"const": "discover"}}},
                "then": {
                    "anyOf": [
                        {
                            "required": ["query"],
                            "properties": {"query": {"type": "string", "minLength": 1}},
                        },
                        {
                            "properties": {"sourceId": {"const": "rss"}},
                            "required": ["urls"],
                        },
                    ]
                },
            },
            {
                "if": {"properties": {"kind": {"const": "extract"}}},
                "then": {
                    "required": ["url"],
                    "properties": {"url": {"type": "string", "minLength": 1}},
                },
            },
            {
                "if": {"required": ["urls"]},
                "then": {
                    "properties": {
                        "kind": {"const": "discover"},
                        "sourceId": {"enum": ["rss", "discourse"]},
                    }
                },
            },
            {
                "if": {
                    "properties": {"sourceId": {"const": "discourse"}},
                    "required": ["urls"],
                },
                "then": {"properties": {"urls": {"maxItems": 1}}},
            },
            {
                "if": {
                    "properties": {
                        "kind": {"const": "discover"},
                        "sourceId": {
                            "enum": [
                                s["id"]
                                for s in source_catalog()
                                if s.get("discover") == "url_only"
                            ]
                        },
                    }
                },
                "then": {
                    "required": ["urls"],
                    "properties": {"urls": {"type": "array", "minItems": 1}},
                },
            },
        ]
        return schema

    @model_validator(mode="after")
    def canonical_task(self):
        # One task validator owns all structural conditions. Language is only a
        # temporary validation value; actual market fields are bound afterwards.
        value = self.model_dump(exclude_none=True)
        value.pop("marketId")
        try:
            Task.model_validate({**value, "language": "en"})
        except SourceError as error:
            raise ValueError("Invalid task URL") from error
        catalog = {source["id"]: source for source in source_catalog()}
        if self.sourceId not in catalog:
            raise ValueError("Unknown source")
        if (
            self.kind == "discover"
            and catalog[self.sourceId].get("discover") == "url_only"
            and not self.urls
        ):
            raise ValueError("This source requires supplied feed/forum URLs")
        return self


class PlanningDraft(Contract):
    targetUsers: Text
    decisionFrame: PlanningDecisionFrame
    hypotheses: list[Hypothesis] = Field(min_length=1, max_length=12)
    tasks: list[PlanningTask] = Field(max_length=8)
    assumptions: list[Text] = Field(max_length=20)


class _Envelope(BaseModel):
    # Unlike Plan fields, the clarification branch explicitly requires plan:null.
    model_config = ConfigDict(extra="forbid", strict=True)


class ClarificationResponse(_Envelope):
    questions: list[PlanningQuestion] = Field(min_length=1, max_length=3)
    plan: None


class RunnableResponse(_Envelope):
    questions: list[PlanningQuestion] = Field(max_length=0)
    plan: PlanningDraft


class PlanningResponse(RootModel[ClarificationResponse | RunnableResponse]):
    """The complete mutually exclusive wire envelope, including both branches."""


def response_contract(context):
    """Freeze the same structural schema plus this request's authorized IDs."""
    schema = PlanningResponse.model_json_schema()
    task = schema["$defs"]["PlanningTask"]["properties"]
    task["sourceId"]["enum"] = list(context["sourceIds"])
    task["marketId"]["enum"] = [
        market["marketId"] for market in context["approvedMarkets"]
    ]
    if initial_task_required(context):
        schema["$defs"]["PlanningDraft"]["properties"]["tasks"]["minItems"] = 1

    class FrozenResponseContract:
        @classmethod
        def model_json_schema(cls):
            return deepcopy(schema)

    return FrozenResponseContract


def initial_task_required(context):
    """Match planning._validate_v1's context-dependent initial-task rule."""
    statuses = {status["sourceId"]: status for status in context["sourceStatuses"]}
    return not all(
        statuses[source][capability] in UNAVAILABLE_STATES
        for source in context["sourceIds"]
        for capability in ("discovery", "detail")
    )


def task_target_guide(context):
    """Show the concrete query/URL fields for currently available sources."""
    definitions = {s["id"]: s for s in context["sourceDefinitions"]}
    forms = []
    for status in context["sourceStatuses"]:
        source = status["sourceId"]
        if status["discovery"] not in UNAVAILABLE_STATES:
            required = [] if source == "rss" else ["query"]
            if definitions[source].get("discover") == "url_only" or source == "rss":
                required.append("urls")
            forms.append(
                {
                    "kind": "discover",
                    "sourceId": source,
                    "requiredTargetFields": required,
                }
            )
        if status["detail"] not in UNAVAILABLE_STATES:
            forms.append(
                {"kind": "extract", "sourceId": source, "requiredTargetFields": ["url"]}
            )
    return {
        "approvedMarketIds": [
            market["marketId"] for market in context["approvedMarkets"]
        ],
        "taskForms": forms,
        "instruction": "For each task include its registered sourceId and marketId and the named target fields themselves. Write the actual search words in query. Use only authorized URLs for URL fields. A rationale or expectedInformation does not supply a search query.",
    }


def approved_markets(markets):
    return [
        {"marketId": f"market-{index}", **deepcopy(market)}
        for index, market in enumerate(markets, 1)
    ]


def _reject_scope_fields(value, context):
    if not isinstance(value, dict):
        return
    owned = {"objective", "markets", "sourceIds", "autonomy"}
    if owned & value.keys():
        raise ResearchError("PLAN_SCOPE_CHANGED", 422)
    draft = value.get("plan") if "plan" in value else value
    if not isinstance(draft, dict):
        return
    if owned & draft.keys():
        raise ResearchError("PLAN_SCOPE_CHANGED", 422)
    tasks = draft.get("tasks")
    if isinstance(tasks, list) and any(
        isinstance(task, dict)
        and {"language", "region", "priority", "markets", "autonomy"} & task.keys()
        for task in tasks
    ):
        raise ResearchError("PLAN_SCOPE_CHANGED", 422)
    market_ids = {market["marketId"] for market in context["approvedMarkets"]}
    for task in tasks if isinstance(tasks, list) else []:
        if not isinstance(task, dict):
            continue
        if isinstance(task.get("marketId"), str) and task["marketId"] not in market_ids:
            raise ResearchError("UNKNOWN_PLANNING_MARKET_ID", 422)
        if (
            isinstance(task.get("sourceId"), str)
            and task["sourceId"] not in context["sourceIds"]
        ):
            raise ResearchError("PLAN_SCOPE_CHANGED", 422)


def _reject_unapproved_targets(value, context):
    """Permission/scope failures take precedence over fixable shape errors."""
    if not isinstance(value, dict):
        return
    draft = value.get("plan") if "plan" in value else value
    if not isinstance(draft, dict) or not isinstance(draft.get("tasks"), list):
        return
    catalog = {source["id"]: source for source in source_catalog()}
    if any(source not in catalog for source in context["sourceIds"]):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    statuses = {status["sourceId"]: status for status in context["sourceStatuses"]}
    unavailable = {
        "unsupported",
        "needs_configuration",
        "needs_login",
        "access_denied",
        "permission_denied",
    }
    known_urls = set(
        re.findall(
            r'https?://[^\s"\x27<>\\]+',
            stringify({key: context[key] for key in ("project", "answers", "history")}),
        )
    )
    normalized_urls = {
        urlsplit(url)._replace(fragment="").geturl().rstrip("/") for url in known_urls
    }
    for task in draft["tasks"]:
        if not isinstance(task, dict):
            continue
        source = task.get("sourceId")
        if isinstance(source, str) and source not in catalog:
            raise ResearchError("PLAN_SCOPE_CHANGED", 422)
        kind = task.get("kind")
        if (
            isinstance(source, str)
            and source in context["sourceIds"]
            and kind in ("discover", "extract")
        ):
            capability = "discovery" if kind == "discover" else "detail"
            if source not in statuses or capability not in statuses[source]:
                raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
            if statuses[source][capability] in unavailable:
                raise ResearchError("SOURCE_CAPABILITY_UNAVAILABLE", 422)
        urls = [task["url"]] if isinstance(task.get("url"), str) else []
        if isinstance(task.get("urls"), list):
            urls += [url for url in task["urls"] if isinstance(url, str)]
        for raw_url in urls:
            # An empty required field is a content error, not a proposed target.
            if not raw_url.strip():
                continue
            try:
                url = parse_public_url(raw_url)
                try:
                    address = ipaddress.ip_address(url.host)
                except ValueError:
                    address = None
                if address is not None and not public_address(str(address)):
                    raise SourceError("blocked", "Private task URL")
            except SourceError:
                raise ResearchError("PLAN_SCOPE_CHANGED", 422) from None
            if (
                urlsplit(raw_url)._replace(fragment="").geturl().rstrip("/")
                not in normalized_urls
            ):
                raise ResearchError("PLANNER_INVENTED_URL", 422)
            if (
                kind == "extract"
                and isinstance(source, str)
                and source in catalog
                and not accepts_url(source, raw_url)
            ):
                raise ResearchError("PLAN_SCOPE_CHANGED", 422)


def bind_response(value, context, *, raw):
    """Validate a v3 draft, then bind scope; retain exact adaptation receipts.

    Only two deterministic representation changes are allowed: wrapping a bare
    draft, and replacing questions:null with [] when a plan object is present.
    Neither changes plan content, accepts legacy scope fields, or fixes strings.
    """
    if context.get("responseProtocol") != PROTOCOL and not (
        context.get("responseProtocol") == REPAIR_PROTOCOL
        and context.get("deliveryContract") == REPAIR_DELIVERY
    ):
        raise ResearchError("PLANNING_RESPONSE_PROTOCOL_NOT_VERIFIED")
    expected_markets = approved_markets(context["markets"])
    if context.get("approvedMarkets") != expected_markets:
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    _reject_scope_fields(value, context)
    _reject_unapproved_targets(value, context)
    adapted = deepcopy(value)
    adaptations = []
    if (
        isinstance(adapted, dict)
        and not {"questions", "plan"} & adapted.keys()
        and set(PlanningDraft.model_fields) <= adapted.keys()
    ):
        adapted = {"questions": [], "plan": adapted}
        adaptations.append({"operation": "wrap_bare_draft", "path": "$"})
    if (
        isinstance(adapted, dict)
        and set(adapted) == {"questions", "plan"}
        and adapted["questions"] is None
        and isinstance(adapted["plan"], dict)
    ):
        adapted["questions"] = []
        adaptations.append(
            {"operation": "null_questions_to_empty_array", "path": "$.questions"}
        )
    try:
        parsed = PlanningResponse.model_validate(adapted).root.model_dump(
            exclude_none=True
        )
    except ValidationError:
        raise ResearchError("INVALID_PLANNING_OUTPUT", 422) from None
    audit = {
        "protocol": ADAPTER_PROTOCOL,
        "responseProtocol": context["responseProtocol"],
        "rawResponseSha256": text_hash(raw),
        "adaptedResponseSha256": text_hash(stringify(adapted)),
        "adaptations": adaptations,
        "frozenScopeSha256": bound_hash(
            {
                key: context[key]
                for key in ("objective", "markets", "sourceIds", "autonomy")
                if key in context
            }
        ),
        "marketBindings": [],
    }
    draft = parsed.get("plan")
    if draft is None:
        return {"questions": parsed["questions"], "plan": None}, audit
    markets_by_id = {market["marketId"]: market for market in expected_markets}
    tasks = []
    for task in draft["tasks"]:
        market_id = task.pop("marketId")
        if market_id not in markets_by_id:
            raise ResearchError("UNKNOWN_PLANNING_MARKET_ID", 422)
        if task["sourceId"] not in context["sourceIds"]:
            raise ResearchError("PLAN_SCOPE_CHANGED", 422)
        market = markets_by_id[market_id]
        audit["marketBindings"].append({"taskId": task["id"], "marketId": market_id})
        task["language"] = market["language"]
        if "region" in market:
            task["region"] = market["region"]
        tasks.append(task)
    plan = {
        **draft,
        "tasks": tasks,
        "objective": context["objective"],
        "markets": deepcopy(context["markets"]),
        "sourceIds": list(context["sourceIds"]),
    }
    if context.get("inquiryProtocol") == "research-inquiries-v1":
        plan["autonomy"] = deepcopy(context["autonomy"])
    # All canonical content conditions are checked before legacy parsing wraps
    # them in INVALID_PLAN. Never catch that broad error: authorization failures
    # above retain their own non-repairable codes even when content is malformed.
    try:
        Plan.model_validate(plan)
        if not plan["tasks"] and initial_task_required(context):
            raise ValueError(
                "An initial task is required while a source capability is available"
            )
        hypothesis_ids = {hypothesis["id"] for hypothesis in plan["hypotheses"]}
        if any(
            h not in hypothesis_ids
            for task in plan["tasks"]
            for h in task["hypothesisIds"]
        ):
            raise ValueError("Task references an undefined draft hypothesis")
    except (ValidationError, ValueError):
        raise ResearchError("INVALID_PLANNING_OUTPUT", 422) from None
    return {"questions": [], "plan": plan}, audit
