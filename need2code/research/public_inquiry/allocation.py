"""Decide only between not-yet-dispatched search + read + double-review bundles.

No content can mint capacity. The host, not a model, owns public scope, protected
work, and the transition from a reserved ticket to a spent search. A forecast is
a comparison with an existing option, not evidence and not a measured probability.
"""

from dataclasses import asdict, dataclass
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..decision_value import Estimate
from ..plans import public_search_phrase
from ..search_terms import _UNSAFE

SLOTS = ("primary", "challenge", "alternative", "corroboration")
PROTECTED = frozenset(SLOTS[:2])
UNIT = {"searches": 1, "fetches": 2, "windows": 1, "model_calls": 4, "actions": 7}
FINAL = {"model_calls": 2, "actions": 2}


class Record(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", str_strip_whitespace=True)


class Test(Record):
    query: str = Field(min_length=4, max_length=120)
    separates: str = Field(min_length=4, max_length=380)


class Hypotheses(Record):
    proposition: str
    rival: str
    expected: str
    contrary: str
    falsifier: str


class Plan(Hypotheses):
    tests: list[Test] = Field(min_length=4, max_length=4)


class Probe(Hypotheses):
    trigger: str
    query: str
    need: str
    value: Estimate


class Forecast(Estimate):
    slot: str


class Update(Record):
    refs: list[str] = Field(min_length=1, max_length=4)
    inference: str = Field(min_length=3, max_length=1200)
    unresolved: str = Field(min_length=1, max_length=900)
    forecasts: list[Forecast] = Field(default_factory=list, max_length=3)
    probe: Probe | None = None


@dataclass(frozen=True)
class Ticket:
    slot: str
    query: str
    separates: str
    origin: str = "plan"
    trigger: str | None = None

    @property
    def protected(self):
        return self.slot in PROTECTED


@dataclass(frozen=True)
class Schedule:
    queue: tuple[Ticket, ...]
    reason: str
    transfer: dict | None = None


def words(value):
    return set(value.lower().replace("-", " ").split())


def safe_phrase(value):
    if (
        not value
        or len(value) > 120
        or not value.isascii()
        or _UNSAFE.search(value.lower())
    ):
        return False
    try:
        public_search_phrase(value)
    except ValueError:
        return False
    return True


def tickets(plan):
    result = tuple(
        Ticket(s, t.query, t.separates) for s, t in zip(SLOTS, plan.tests, strict=True)
    )
    if len({frozenset(words(t.query)) for t in result}) != len(result) or any(
        not safe_phrase(t.query) for t in result
    ):
        raise ValueError("Invalid or duplicate public search")
    return result


def room(left, queue):
    """Outstanding actions include a later decision only if it could change a slot."""
    n = len(queue)
    reserve = {
        key: n * unit + FINAL.get(key, 0) + (max(0, n - 1) if key in FINAL else 0)
        for key, unit in UNIT.items()
    }
    return {
        "remaining": left,
        "committed": reserve,
        "fits": all(left[k] >= count for k, count in reserve.items()),
    }


def permitted(probe, plan, fresh, prior_queries):
    """A phrase needs two public-use approvals and an exact current body witness."""
    witness = next((f for f in fresh if f["ref"] == probe.trigger), None)
    if not witness or not witness["term"] or not safe_phrase(probe.query):
        return False
    term = witness["term"]
    if (
        not safe_phrase(term)
        or len(term) > 48
        or len(term.split()) > 4
        or term not in witness["quote"]
        or term.casefold() not in probe.query.casefold()
        or _UNSAFE.search(witness["quote"].lower())
    ):
        return False
    original = set().union(*(words(t.query) for t in plan.tests))
    tokens = words(probe.query)
    extra = tokens - original
    anchors = {w for w in tokens & original if len(w) > 2 and not w.isdigit()}
    return bool(
        extra
        and extra <= words(term)
        and len(anchors - words(term)) >= 2
        and not any(tokens == words(q) for q in prior_queries)
        and probe.rival.casefold() != plan.rival.casefold()
        and all(
            s.strip()
            for s in (
                probe.proposition,
                probe.expected,
                probe.contrary,
                probe.falsifier,
                probe.need,
            )
        )
    )


def decide(
    arm: Literal["A", "B", "C"], queue, update, *, plan, fresh, findings, used, left
):
    if arm not in ("A", "B", "C") or not queue:
        raise ValueError("Unknown arm or no outstanding work")
    if not room(left, queue)["fits"]:
        raise ValueError("Insufficient protected capacity")
    fixed = Schedule(queue, "fixed")
    if arm == "A" or not update:
        return fixed
    refs = {f["ref"] for f in findings}
    current = {f["ref"] for f in fresh}
    if not set(update.refs) <= refs or not current.intersection(update.refs):
        return Schedule(queue, "no_verified_trigger")
    prices = {v.slot: v for v in update.forecasts}
    if len(prices) != len(update.forecasts) or prices.keys() != {t.slot for t in queue}:
        return Schedule(queue, "incomplete_forecast")

    def rank(t):
        prediction = prices[t.slot]
        return prediction.low, prediction.high

    base = tuple(sorted(queue, key=rank, reverse=True))
    default = Schedule(base, "reorder" if base != queue else "retain")
    if arm == "B" or update.probe is None:
        return default
    probe = update.probe
    if (
        probe.trigger not in update.refs
        or probe.trigger not in refs
        or not permitted(probe, plan, fresh, [*used, *(t.query for t in queue)])
    ):
        return Schedule(base, "proposal_only")
    optional = [t for t in queue if not t.protected and t.origin == "plan"]
    if not optional:
        return Schedule(base, "protected")
    donor = min(optional, key=lambda t: (prices[t.slot].high, prices[t.slot].low))
    # Costs are identical by construction. If the intervals overlap keep the old work.
    if probe.value.low <= prices[donor.slot].high:
        return Schedule(base, "uncertain_gain")
    recipient = Ticket(donor.slot, probe.query, probe.need, "probe", probe.trigger)
    prices[donor.slot] = probe.value
    selected = tuple(
        sorted((recipient if t == donor else t for t in queue), key=rank, reverse=True)
    )
    return Schedule(
        selected,
        "transfer",
        {
            "from": asdict(donor),
            "to": asdict(recipient),
            "capacity": UNIT.copy(),
            "displaced": next(
                v.model_dump() for v in update.forecasts if v.slot == donor.slot
            ),
            "proposal": probe.model_dump(),
        },
    )


def parse(schema, value):
    try:
        return schema.model_validate(value)
    except ValidationError:
        return None
