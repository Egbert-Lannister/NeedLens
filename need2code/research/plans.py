"""Frozen v3 manual-plan contract and content-based task identities."""

import ipaddress
import re
import unicodedata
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

from .evidence_needs import SCOPED_PIVOTS, Profile, kinds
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


ProposalText = Annotated[Text, Field(min_length=1, max_length=300)]


class ValidationProposal(Contract):
    """A proposed method for a core question, never a source or an action."""

    hypothesisId: ProposalText
    procedure: ProposalText
    metric: ProposalText
    records: ProposalText
    decisionRule: ProposalText

    @field_validator("*")
    @classmethod
    def plain_text(cls, value):
        if re.search(r"[\r\n<>\x00-\x1f]|://|www\.|\]\(", value, re.IGNORECASE):
            raise ValueError("Proposals must be single-line text without links")
        return value


class ProposedDecisionFrame(DecisionFrame):
    validationProposal: ValidationProposal | None = None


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


def public_search_phrase(value):
    """Short public nouns only. This does not authorize a source or a URL."""
    text = unicodedata.normalize("NFKC", value)
    if text and (
        not re.fullmatch(r"[^\W_]+(?:[ -][^\W_]+)*", text)
        or re.search(r"\b(?:OR|AND|NOT)\b|(?:\d[ -]?){7}|[a-zA-Z0-9]{24,}", text)
        or re.search(r"\b(?:sk-|ghp-|bearer |api key |password )", text, re.IGNORECASE)
    ):
        raise ValueError(
            "Use short public words without links, operators or identifiers"
        )
    return value


class SearchPivot(Contract):
    """Approved terms for a possible later search, never an executable task."""

    focus: str = Field(min_length=1, max_length=60)
    publisher: str = Field(max_length=60)
    alternative: str = Field(max_length=120)
    gapKind: str

    @field_validator("focus", "publisher", "alternative")
    @classmethod
    def terms(cls, value):
        return public_search_phrase(value)

    @field_validator("gapKind")
    @classmethod
    def supported_gap(cls, value):
        from .approval import GAP_KINDS

        if value not in GAP_KINDS:
            raise ValueError("Unknown question gap")
        return value


class SearchTask(Task):
    # A discovered original inherits its approved parent's fields. Only the
    # planning wire contract restricts this to initial discover tasks.
    searchPivot: SearchPivot | None = None

    @model_validator(mode="after")
    def web_only(self):
        if self.searchPivot and self.sourceId != "web":
            raise ValueError("Search pivots are limited to web discovery")
        return self


class ResearchAutonomy(Contract):
    protocol: Literal["research-autonomy-v1"] = "research-autonomy-v1"
    maxDerivedQueries: int = Field(default=24, ge=0, le=48)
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
    sourceIds: list[Text]
    projectMaterialsOnly: Literal[True] | None = None
    tasks: list[Task] = Field(max_length=48)
    assumptions: list[Text] = Field(max_length=20)

    @model_validator(mode="after")
    def scope(self):
        if self.projectMaterialsOnly:
            if self.sourceIds or self.tasks:
                raise ValueError(
                    "Project material research cannot authorize external sources"
                )
        elif not self.sourceIds:
            raise ValueError("A source is required for external research")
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


class ProposedPlan(Plan):
    """Extend only the opt-in draft. Existing response schemas stay frozen."""

    decisionFrame: ProposedDecisionFrame | None = None
    # Narrow the immutable wire list without widening v1's strict list schema.
    tasks: list[SearchTask] = Field(max_length=48)  # type: ignore[assignment]

    @model_validator(mode="after")
    def proposal_scope(self):
        proposal = self.decisionFrame and self.decisionFrame.validationProposal
        if proposal and not any(
            h.id == proposal.hypothesisId and h.importance == "core"
            for h in self.hypotheses
        ):
            raise ValueError("A proposal must reference a core hypothesis")
        return self


class EvidenceTest(Contract):
    """Competing predictions proposed for approval. Neither is an observation."""

    rival: Text = Field(max_length=96)
    expected: Text = Field(max_length=96)
    contrary: Text = Field(max_length=96)

    @model_validator(mode="after")
    def distinct(self):
        values = [
            normalized(v).casefold() for v in (self.rival, self.expected, self.contrary)
        ]
        if len(set(values)) != 3:
            raise ValueError("A rival and two distinct predictions are required")
        return self


class SharedPrediction(EvidenceTest):
    """Keep an intact triple inside the original aggregate text allowance."""

    v: Literal["2"]
    rival: Text
    expected: Text
    contrary: Text

    @model_validator(mode="after")
    def fits(self):
        lengths = [len(self.rival), len(self.expected), len(self.contrary)]
        # Include the serialized version marker in the original 3 x 96 envelope.
        if max(lengths) <= 96 or sum(lengths) + len(',"v":"2"') > 3 * 96:
            raise ValueError("Invalid shared prediction budget")
        return self


class ScopedHypothesis(Hypothesis):
    evidenceProfile: Profile | None = None
    evidenceTest: EvidenceTest | SharedPrediction | None = None
    readingStrategy: Literal["thread-contrast-v1"] | None = None

    @model_validator(mode="after")
    def compatible_test(self):
        if self.evidenceTest and self.readingStrategy:
            raise ValueError("Choose one reading strategy")
        return self


class ScopedPivot(SearchPivot):
    """Only approved manual plans can name a profile-specific record."""

    target: str | None = None

    @field_validator("target")
    @classmethod
    def supported_target(cls, value):
        if value not in SCOPED_PIVOTS:
            raise ValueError("Unknown evidence target")
        return value


class ScopedTask(SearchTask):
    searchPivot: ScopedPivot | None = None


class ScopedPlan(ProposedPlan):
    """Opt-in only. Existing planner schemas keep their original hypotheses."""

    hypotheses: list[ScopedHypothesis] = Field(min_length=1, max_length=12)  # type: ignore[assignment]
    tasks: list[ScopedTask] = Field(max_length=48)  # type: ignore[assignment]

    @model_validator(mode="after")
    def check_pivots(self):
        for task in self.tasks:
            if not task.searchPivot or not task.searchPivot.target:
                continue
            target = task.searchPivot.target
            challenge = (
                task.intent == "challenge"
                or task.searchPivot.gapKind == "counterevidence"
            )
            if challenge != (target == "challenge_test"):
                raise ValueError("Evidence target conflicts with search intent")
            if task.gapId or not any(
                h.id in task.hypothesisIds
                and target in kinds(h.model_dump(exclude_none=True))
                for h in self.hypotheses
            ):
                raise ValueError("No approved hypothesis requires this record")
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
        plan = ScopedPlan.model_validate(raw).model_dump(exclude_none=True)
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
                target = task.get("searchPivot", {}).get("target")
                if target != tasks[key].get("searchPivot", {}).get("target"):
                    raise ValueError(
                        "Duplicate tasks have conflicting evidence targets"
                    )
                tasks[key]["hypothesisIds"] = list(
                    dict.fromkeys(tasks[key]["hypothesisIds"] + task["hypothesisIds"])
                )
            else:
                tasks[key] = task
        plan["tasks"] = list(tasks.values())
        return plan
    except (ValidationError, ValueError, SourceError):
        raise ResearchError("INVALID_PLAN", 400) from None
