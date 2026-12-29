"""Compare a proposed test to each protected, server-offered alternative.

Forecasts are judgments, never evidence or measured probabilities. The host
owns the costs. A wide forecast that cannot justify giving up a slot abstains.
"""

from fractions import Fraction
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .identity import bound_hash
from .review_decision import Decision, Text

Percent = Annotated[int, Field(ge=0, le=100)]
RETAINED = {"source_pages": 1, "actions": 4, "model_calls": 3}


class Estimate(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    low: Percent
    high: Percent
    observation: Text
    decisionEffect: Text

    @model_validator(mode="after")
    def ordered(self):
        if self.low > self.high:
            raise ValueError("Unordered forecast")
        return self


class Retained(Estimate):
    task: Text


class Comparison(Decision):
    proposedValue: Estimate | None = None
    retainedValues: list[Retained] | None = Field(None, max_length=12)


def costs(room, extracts):
    """Use a full reading and both reviews for each possible successful fetch."""
    return {
        "available": {k: room[k] for k in ("actions", "source_pages", "model_calls")},
        "proposed": {
            "source_pages": 1 + extracts,
            "actions": 1 + 4 * extracts,
            "model_calls": 3 * extracts,
        },
        "retained": dict(RETAINED),
    }


def _share(required, room):
    return max(Fraction(n, room[k]) for k, n in required.items())


def assess(data, choice):
    """Return a binding and decision only. Neither abstention nor a score is a label."""
    candidates = {
        d["task"]: d for d in data["releasable"] if d["trigger"] == choice["trigger"]
    }
    old = choice.get("retainedValues") or []
    new = choice.get("proposedValue")
    proposed = choice.get("releaseTask")
    if not proposed:
        return None
    if (
        not new
        or proposed not in candidates
        or len(old) != len(candidates)
        or {o["task"] for o in old} != candidates.keys()
    ):
        return "incomplete_comparison"
    costs = data["costs"]
    room = costs["available"]
    if any(room[k] < cost for k, cost in costs["proposed"].items()):
        return "reserve"
    # A higher upper bound on the displaced task is grounds to keep it.
    lost = min(old, key=lambda o: (o["high"], o["low"], o["task"]))
    if proposed != lost["task"]:
        return "protect_more_valuable_task"
    if new["low"] * _share(costs["retained"], room) <= lost["high"] * _share(
        costs["proposed"], room
    ):
        return "uncertain_gain"
    choice["releaseHash"] = bound_hash(candidates[proposed])
    return None
