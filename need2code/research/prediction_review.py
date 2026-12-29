"""An authored test and a provisional interpretation, never an evaluation label."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .decision_value import Comparison, Estimate, Retained
from .identity import bound_hash
from .review_decision import Text, _normalized


class Test(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    rival: Text
    expected: Text
    contrary: Text
    measurement: Text
    falsifier: Text


class Update(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    compared: Text
    effect: Literal["unresolved", "weakens_expected", "weakens_contrary", "conflict"]
    inference: Text
    boundary: Text
    missing: Text
    opposingRef: Text | None = None


class Reading(Estimate):
    id: Text


class Review(Comparison):
    update: Update
    pageValues: list[Retained] | None = Field(None, min_length=2, max_length=2)
    test: Test | None = None
    reading: list[Reading] | None = Field(None, min_length=2, max_length=6)


class BoundReview:
    """Narrow only the model's output menu. Keep the full validator at commit.

    Only host-generated citation ids enter this schema. All source text,
    predictions and queries stay in the untrusted user message.
    """

    def __init__(self, data):
        self.data = data

    def model_json_schema(self):
        data = self.data
        schema = Review.model_json_schema()
        fields, defs = schema["properties"], schema["$defs"]
        fields["trigger"] = {"type": "string", "enum": data["freshRefs"]}
        if data.get("searchUnavailable"):
            fields.pop("proposal")
            defs.pop("Proposal")
            fields["decision"]["enum"].remove("search")
        if not data["pending"]:
            fields.pop("task")
            fields["decision"]["enum"].remove("prefer")
        if not data["readingOptions"]:
            fields.pop("reading")
            defs.pop("Reading")
        if not data["releasable"]:
            for k in ("releaseTask", "retainedValues", "proposedValue"):
                fields.pop(k)
            defs.pop("Estimate")
        if sum(item.get("kind") == "extract" for item in data["pending"]) < 2:
            fields.pop("pageValues")
            if not data["releasable"]:
                defs.pop("Retained")
        from .delivery_policy import REVISIT_REVIEW

        if data.get("schedule") == REVISIT_REVIEW:
            from . import revisit_choice

            return revisit_choice.schema(data, schema)
        return schema


def prediction(choice):
    test = choice.get("proposal") or choice.get("test")
    return {k: test[k] for k in Test.model_fields} if test else None


def _direct(observation):
    return observation["hypothesisFit"] == "direct" and observation["audienceFit"] in (
        "match",
        "not_required",
    )


def check(value, data):
    """No preview, withdrawn trigger or incidental context can settle a test."""
    update = value.update
    if value.pageValues and value.decision != "prefer":
        raise ValueError
    if value.decision == "prefer":
        from .page_preference import bind

        bind(value.model_dump(exclude_none=True), data)
    observations = {o["ref"]: o for o in data["findings"]}
    trigger = observations.get(value.trigger)
    if not trigger or update.compared not in {
        "plan",
        *(p["trigger"] for p in data["priorTests"]),
    }:
        raise ValueError
    if update.effect != "unresolved" and not _direct(trigger):
        raise ValueError
    if update.effect == "conflict":
        other = observations.get(update.opposingRef)
        if (
            not other
            or not _direct(other)
            or {other["role"], trigger["role"]} != {"support", "oppose"}
        ):
            raise ValueError
    elif update.opposingRef:
        raise ValueError
    if (
        update.effect == "weakens_expected"
        and trigger["role"] != "oppose"
        or update.effect == "weakens_contrary"
        and trigger["role"] != "support"
    ):
        raise ValueError
    if value.reading:
        offered = {o["id"] for o in data["readingOptions"]}
        if (
            value.decision == "stop"
            or len(offered) != len(value.reading)
            or offered != {o.id for o in value.reading}
        ):
            raise ValueError
    if value.proposal and value.test:
        raise ValueError
    if (value.decision == "prefer" or value.reading) and not (
        value.test or value.proposal
    ):
        raise ValueError
    if value.test and _normalized(value.test.expected) == _normalized(
        value.test.contrary
    ):
        raise ValueError
    if value.decision == "stop" and value.test:
        raise ValueError
    if not value.releaseTask and (value.proposedValue or value.retainedValues):
        raise ValueError


def history(batches, scope):
    prior = []
    for b in batches:
        if b.get("scope") == list(scope) and prediction(b["choice"]):
            verify(b)
            prior.append(
                {
                    "trigger": b["choice"]["trigger"],
                    "test": prediction(b["choice"]),
                    "update": b["choice"]["update"],
                    "status": b["status"],
                }
            )
    return prior


def verify(batch):
    from .delivery_policy import TEST_LOOP
    from .persistence import ResearchError
    from .research_loop import _proof

    if batch["reviewHash"] != _proof(
        batch["bindingHash"],
        batch["scope"],
        batch["choice"],
        batch["outcomes"],
        TEST_LOOP,
    ):
        raise ResearchError("RESEARCH_REVIEW_CHANGED", 409)


def directive(batch):
    """Offer only pairs where the predicted benefit intervals do not overlap.

    Both plans cost one window and up to three model calls. Resource and
    eligibility checks on the actual pair still run at admission.
    """
    choice = batch["choice"]
    rows = choice.get("reading")
    focus_only = choice["decision"] == "continue" and bool(choice.get("test"))
    if not rows and not focus_only:
        return None
    verify(batch)
    marker = {
        "trigger": choice["trigger"],
        "reviewHash": batch["reviewHash"],
        "binding": batch["bindingHash"],
    }
    if not rows:
        return {**marker, "pick": None, "over": []}
    best = max(rows, key=lambda r: r["low"])
    # A tie in the lower estimate is insufficient to infer a preferred lead.
    if sum(r["low"] == best["low"] for r in rows) != 1:
        return None
    over = [r["id"] for r in rows if r["high"] < best["low"]]
    if not over:
        return None
    return {**marker, "pick": best["id"], "over": over}


def check_steps(state, manifest):
    """Only a sealed decision for the immediately preceding round may route."""
    from .delivery_policy import TEST_LOOP
    from .persistence import ResearchError

    policy = state["deliveryPolicy"]
    batches = policy.get("reviewBatches", [])
    enabled = policy["config"].get("reviewLoop") == TEST_LOOP
    for i, step in enumerate(manifest.get("checkpoints") or []):
        if not isinstance(step, dict):
            continue
        prior = batches[i - 1] if enabled and 0 < i <= len(batches) else None
        expected = directive(prior) if prior else None
        if step.get("readTest") != expected or ("readTest" in step and not expected):
            raise ResearchError("ANALYSIS_ADMISSION_CHANGED")


def attach(step, batch):
    if step is not None and batch:
        test = directive(batch)
        if test:
            step["readTest"] = test
    return step


def decision_digest(choice):
    return bound_hash([choice["update"], prediction(choice)])
