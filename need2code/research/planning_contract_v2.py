"""Planning-only response contract; approved scope remains server-owned.

This contract applies only to newly marked planning contexts. It does not alter
the manual Plan contract or reinterpret already frozen v1 model responses.
"""

from copy import deepcopy
from typing import Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    RootModel,
    ValidationError,
    model_validator,
)

from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError
from .plans import Contract, DecisionFrame, DecisionOption, Hypothesis, Text

PROTOCOL = "planning-response-v2"
ADAPTER_PROTOCOL = "planning-envelope-adapter-v1"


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
    url: str | None = None
    urls: list[str] | None = Field(default=None, min_length=1, max_length=3)
    hypothesisIds: list[Text] = Field(min_length=1)
    rationale: Text
    intent: Literal["support", "challenge", "context"]
    gapId: str | None = Field(default=None, min_length=1)
    expectedInformation: str = Field(min_length=1)
    checkpointId: str | None = Field(default=None, min_length=1)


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


def bind_response(value, context, *, raw):
    """Validate a v2 draft, then bind scope; retain exact adaptation receipts.

    Only two deterministic representation changes are allowed: wrapping a bare
    draft, and replacing questions:null with [] when a plan object is present.
    Neither changes plan content, accepts legacy scope fields, or fixes strings.
    """
    if context.get("responseProtocol") != PROTOCOL:
        raise ResearchError("PLANNING_RESPONSE_PROTOCOL_NOT_VERIFIED")
    expected_markets = approved_markets(context["markets"])
    if context.get("approvedMarkets") != expected_markets:
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    _reject_scope_fields(value, context)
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
        "responseProtocol": PROTOCOL,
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
    return {"questions": [], "plan": plan}, audit
