"""Frozen v3 manual-plan contract and content-based task identities."""

import ipaddress
from typing import Annotated, Literal

from ada_url import URL
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    ValidationError,
    field_validator,
    model_validator,
)

from need2code.compat import JS_SPACE_PATTERN, js_trim, utf16_length
from need2code.sources.catalog import accepts_url, source_catalog
from need2code.sources.transport import SourceError, parse_public_url, public_address

from .identity import stringify
from .persistence import ResearchError
from .urls import canonical_url


def nonempty(value):
    value = js_trim(value)
    if not value:
        raise ValueError("Text must not be empty")
    return value


Text = Annotated[str, AfterValidator(nonempty)]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    @classmethod
    def __get_pydantic_json_schema__(cls, core_schema, handler):
        schema = handler(core_schema)
        if handler.mode != "validation":
            return schema
        schema = handler.resolve_ref_schema(schema)
        # None defaults mean omission, not an allowed explicit JSON null. Apply
        # this to each Contract's own properties so nested Contract definitions
        # agree with no_explicit_null without changing unrelated model schemas.
        for field in schema.get("properties", {}).values():
            if field.get("default", ...) is None:
                field.pop("default")
            if "anyOf" in field:
                choices = [item for item in field["anyOf"] if item != {"type": "null"}]
                if not choices:
                    field.pop("anyOf")
                    field["not"] = {}
                elif len(choices) == 1:
                    field.pop("anyOf")
                    field.update(choices[0])
                else:
                    field["anyOf"] = choices
            elif isinstance(field.get("type"), list):
                kinds = [item for item in field["type"] if item != "null"]
                if kinds:
                    field["type"] = kinds
                else:
                    field.pop("type")
                    field["not"] = {}
            elif field.get("type") == "null":
                field["not"] = {}
            elif "type" not in field and "$ref" not in field:
                # An unconstrained/Any field still obeys the shared validator.
                field["not"] = {"type": "null"}
        return schema

    @model_validator(mode="before")
    @classmethod
    def no_explicit_null(cls, data):
        if isinstance(data, dict) and any(value is None for value in data.values()):
            raise ValueError("Optional fields must be omitted, not null")
        return data


class Market(Contract):
    language: Literal["zh", "en"]
    region: Text | None = None
    priority: int = Field(ge=0, le=100)

    @field_validator("priority", mode="before")
    @classmethod
    def js_integer(cls, value):
        return int(value) if isinstance(value, float) and value.is_integer() else value


class Hypothesis(Contract):
    id: Text
    question: Text
    importance: Literal["core", "supporting"]
    requiresDirectFeedback: bool


class DecisionOption(Contract):
    id: Text
    label: Text
    action: Literal["public_research", "user_validation", "prototype", "build", "hold"]


class DecisionFrame(Contract):
    protocol: Literal["decision-frame-v1"]
    question: Text
    stage: Literal["explore", "validate", "prototype", "build"]
    scope: Text
    investmentLimit: Text
    options: list[DecisionOption] = Field(min_length=2, max_length=6)

    @model_validator(mode="after")
    def limits(self):
        if len({option.id for option in self.options}) != len(self.options):
            raise ValueError("Decision option IDs must be unique")
        if any(
            utf16_length(value) > 2400
            for value in (self.question, self.scope, self.investmentLimit)
        ):
            raise ValueError("Decision frame text exceeds 2400 UTF-16 units")
        if any(
            utf16_length(option.id) > 160 or utf16_length(option.label) > 2400
            for option in self.options
        ):
            raise ValueError("Decision option exceeds its text limit")
        return self


class Task(Contract):
    id: Text
    kind: Literal["discover", "extract"]
    sourceId: Text
    query: Text | None = None
    url: str | None = None
    urls: list[str] | None = Field(default=None, min_length=1, max_length=3)
    language: Literal["zh", "en"]
    region: Text | None = None
    hypothesisIds: list[Text] = Field(min_length=1)
    rationale: Text
    intent: Literal["support", "challenge", "context"] | None = None
    gapId: str | None = Field(default=None, min_length=1)
    expectedInformation: str | None = Field(default=None, min_length=1)
    checkpointId: str | None = Field(default=None, min_length=1)

    @model_validator(mode="after")
    def targets(self):
        if (
            self.kind == "discover"
            and not self.query
            and not (self.sourceId == "rss" and self.urls)
        ):
            raise ValueError("Discovery requires a query")
        if self.kind == "extract" and not self.url:
            raise ValueError("Extraction requires a URL")
        if self.urls and (
            self.kind != "discover" or self.sourceId not in ("rss", "discourse")
        ):
            raise ValueError("Discovery URLs require RSS or Discourse")
        if self.sourceId == "discourse" and self.urls and len(self.urls) != 1:
            raise ValueError("Discourse uses one forum URL")
        for raw in ([self.url] if self.url else []) + (self.urls or []):
            url = parse_public_url(raw)
            try:
                address = ipaddress.ip_address(url.host)
            except ValueError:
                continue
            if not public_address(str(address)):
                raise ValueError("Private task URL is not allowed")
        return self


class ResearchAutonomy(Contract):
    protocol: Literal["research-autonomy-v1"] = "research-autonomy-v1"
    maxDerivedQueries: int = Field(default=12, ge=0, le=48)
    # Per run, not per mission or revision: identities cannot replenish quota.
    maxMissionSegments: int = Field(default=8, ge=0, le=100)
    maxEmbeddingCalls: int = Field(default=100, ge=0, le=10000)


class Plan(Contract):
    objective: Text
    targetUsers: Text
    markets: list[Market] = Field(min_length=1, max_length=8)
    decisionFrame: DecisionFrame | None = None
    autonomy: ResearchAutonomy | None = None
    hypotheses: list[Hypothesis] = Field(min_length=1, max_length=12)
    sourceIds: list[Text] = Field(min_length=1)
    tasks: list[Task] = Field(max_length=48)
    assumptions: list[Text] = Field(max_length=20)

    @model_validator(mode="after")
    def scope(self):
        if len({h.id for h in self.hypotheses}) != len(self.hypotheses):
            raise ValueError("Hypothesis IDs must be unique")
        if not any(h.importance == "core" for h in self.hypotheses):
            raise ValueError("A core hypothesis is required")
        if len(
            {(m.language, js_trim(m.region or "").lower()) for m in self.markets}
        ) != len(self.markets):
            raise ValueError("Markets must be unique")
        if len(set(self.sourceIds)) != len(self.sourceIds):
            raise ValueError("Source IDs must be unique")
        return self


def normalized(value):
    return JS_SPACE_PATTERN.sub(" ", js_trim(value)).lower()


def task_key(task):
    target = (
        canonical_url(task["url"])
        if task["kind"] == "extract"
        else normalized(task.get("query", ""))
    )
    key = [
        task["kind"],
        task["sourceId"],
        task["language"],
        normalized(task.get("region", "")),
        target,
    ]
    if task.get("urls"):
        urls = {
            URL(url).origin if task["sourceId"] == "discourse" else canonical_url(url)
            for url in task["urls"]
        }
        key.append(
            sorted(urls, key=lambda value: value.encode("utf-16-be", "surrogatepass"))
        )
    result = stringify(key)
    return (
        result + "|checkpoint:" + task["checkpointId"]
        if task.get("checkpointId")
        else result
    )


def parse_plan(raw):
    try:
        plan = Plan.model_validate(raw).model_dump(exclude_none=True)
        catalog = {source["id"]: source for source in source_catalog()}
        if any(source_id not in catalog for source_id in plan["sourceIds"]):
            raise ValueError("Unknown source in plan")
        markets = {
            (market["language"], normalized(market.get("region", "")))
            for market in plan["markets"]
        }
        hypotheses = {item["id"] for item in plan["hypotheses"]}
        tasks: dict[str, dict] = {}
        for task in plan["tasks"]:
            if task["sourceId"] not in plan["sourceIds"] or any(
                h not in hypotheses for h in task["hypothesisIds"]
            ):
                raise ValueError("Task exceeds approved source or hypothesis scope")
            if (task["language"], normalized(task.get("region", ""))) not in markets:
                raise ValueError("Task market is outside approved scope")
            if (
                task["kind"] == "discover"
                and catalog[task["sourceId"]].get("discover") == "url_only"
                and not task.get("urls")
            ):
                raise ValueError("This source needs actual feed URLs")
            if task["kind"] == "extract" and not accepts_url(
                task["sourceId"], task["url"]
            ):
                raise ValueError("Extraction URL does not belong to source")
            key = task_key(task)
            if key in tasks:
                tasks[key]["hypothesisIds"] = list(
                    dict.fromkeys(tasks[key]["hypothesisIds"] + task["hypothesisIds"])
                )
            else:
                tasks[key] = task
        plan["tasks"] = list(tasks.values())
        return plan
    except (ValidationError, ValueError, SourceError):
        raise ResearchError("INVALID_PLAN", 400) from None
