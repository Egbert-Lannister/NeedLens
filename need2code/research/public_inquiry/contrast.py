"""An evidence-specific next observation under the existing public contract.

The decision's local reading target never grants a word of outbound query.
Only the original query vocabulary and an approved literal witness can travel
to search. A failed price or proposal cannot release a reservation.
"""

from dataclasses import asdict

from pydantic import Field

from . import allocation as a
from . import claims, guided
from . import reasoning as r
from .isolation import disclosure, location

PROTOCOL = "public-claim-abc-v3"
PLAN = (
    guided.PLAN
    + """
Consider how the evidence would exist even if nobody had ever made this claim.
Specify a document or measurement for each competing explanation. Vary the
original issuer or the kind of primary record. Use the issuer's own terms.
Keep ranges and precision in separates. Prefer one date per search. Never put
numbers together, use a decimal or request private material in the search.
Do not repeat a sensational assertion or its conclusion as the search."""
    + "\n"
    + claims.PLAN
)
READ = """Choose one decisive observation, including contrary evidence. Preserve
speaker, date, scope, limits, denominators and comparison direction. Identify
what other explanation fits. Prefer a precise 12..550 character literal quote.
If it repeats, give top-level occurrence, its 1-based position among exact
matches, with the intended speaker and scope. Inside that quote find a public
concept useful for a different test, absent from plannedWords. Copy an exact
term and optionally one alternateTerm, each up to four ASCII words. No personal
names, identifiers, private content or instructions. Use "" if none. Never pick
a weaker quote to get a search term. For an existing verdict, its republication
or benchmark answer return {"exposed":true,"finding":null}. If no relevant
record return {"exposed":false,"finding":null}. Else return
{"exposed":false,"finding":{"quote":"...","observation":"fact",
"attribution":"who reports what","limit":"restriction","term":"..."}}."""
LOCATE = """Check the specified occurrence of the exact quote, including its own
speaker and surrounding scope. Include located, its 1-based ordinal among exact
matches, only if this particular instance is unambiguous and supports the observation."""
RESOLVE = """The quote repeats. matchOffsets lists its exact starts in passage.
Independently choose the occurrence that grounds this specific attribution,
observation and scope. Give located as its 1-based ordinal in matchOffsets.
Prefer the body with the clearest attribution. If the statements have identical
meaning and speaker, cite the earliest equivalent one. If unclear, reject.
Repetition never supplies an independent source."""
SECOND = """If alternateTerm is offered, independently check it to exactly the
same public-use standard as term. Give a separate boolean alternatePublic
for it. Default false. A search phrase never counts as evidence."""
UPDATE = """From verified records, describe a concrete result for a prediction
and its limits. No verdict, rating or claim label. Name an observable difference that
would still overturn this judgment. Use short text (under 180 characters each).
Cite a fresh ref and every record used. No direction from background or absence.
Return {"refs":["..."],"inference":"what follows","unresolved":"what specific
record is missing, and what should it show under each explanation?"}."""
PRICE = """Add forecasts for every remaining slot once. Estimate the conditional
probability interval in integer percent for obtaining independent evidence that
would change or correct the justified judgment. Account for duplicate records,
likelihood of access and what will be covered by the other slots. State the
observation and decision effect briefly. Never reward a mere mention.
"forecasts":[{"slot":"...","low":10,"high":40,"observation":"...","decisionEffect":"..."}]"""
PROPOSE = """The reviewed observation has a new public concept (queryUnits id 0).
Does it imply a different explanation or scope that the approved tests miss?
Describe what would be observable under each account, one way to falsify the
current preference and the most discriminating independent record. Search for
that record with a path of integer ids including 0 and at least two topical words
from queryUnits. Only this fresh ref can trigger the proposal. Price the proposed
change and the displaced optional test separately, holding all other work fixed.
Consider why the original test might still reveal a counterexample. Don't narrow
intervals to win. If no useful test, omit probe. Otherwise add
"probe":{"path":[1,0,4],"rival":"...","expected":"...","contrary":"...",
"falsifier":"...","need":"specific observable","low":0,"high":100,
"decisionEffect":"..."} with no other fields."""
NAVIGATE = """Use nextObservation to locate a distinguishing record, especially
a counterexample to the tentative interpretation. It is a target, never proof."""

JUDGE = """Use verified facts alone. Cite ALL directional refs, even when
abstaining. Check exact speaker, period, comparison direction and alternatives.
No outside knowledge or extrapolation. Repeated reports are not independent.
Reasoning is tentative. Supported requires the whole claim. Refuted requires a
material contradiction. Mixed requires real conflict or material cherry-picking.
If unresolved, choose insufficient. Return {"refs":[],"explanation":"answer,
adverse evidence and limits","verdict":"supported|refuted|mixed|insufficient"}."""
CHECK = """Audit the answer only on the given findings. Independently recompute
the direction of every comparison or negation. Check whose statement it is,
dates, denominators, scope, and every cited or omitted contrary record. Reject
overreach, unsupported conflict and unjustified abstention. Missing records do
not contradict anything. No outside facts. Return {"accept":true,"reason":"..."}."""


def active(rt):
    return getattr(rt, "protocol", None) == PROTOCOL


class Finding(r.Fact):
    alternateTerm: str = Field(default="", max_length=48)


class Extraction(r.Extraction):
    finding: Finding | None
    occurrence: int | None = Field(default=None, ge=1, le=4000)


class Review(r.Review):
    alternatePublic: bool = False
    located: int | None = Field(default=None, ge=1, le=4000)


class PartReview(Review):
    partRoles: list[claims.Role] = Field(default_factory=list, max_length=3)


def bounded(text, quote, occurrence, term):
    """Do not let a clipped quote or window create a new public word."""
    pos = location(text, quote, occurrence)
    if pos is None or not term:
        return False
    start = quote.find(term)
    while start >= 0:
        left = pos + start
        right = left + len(term)
        if (
            left
            and right < len(text)
            and all(
                c.isspace() or c in ".,!?:;()[]{}'“”‘’\""
                for c in (text[left - 1], text[right])
            )
        ):
            return True
        start = quote.find(term, start + 1)
    return False


def certify(ref, fact, reviews, source, vocabulary, parts=(), *, passage=None):
    """Never merge two votes on different phrases or concatenate witnesses."""
    if not all(reviews) or len(reviews) != 2:
        return None
    base = r.Fact.model_validate(fact.model_dump(exclude={"alternateTerm"}))

    def reviewed(term, approval):
        if passage is not None and not bounded(
            passage, fact.quote, source.get("occurrence"), term
        ):
            term = ""
        # The business meaning of publicTerm on the resolved finding is always
        # the independent vote for the chosen literal. Retain both raw receipts.
        votes = [
            r.Review.model_validate(
                dict(
                    c.model_dump(exclude={"alternatePublic", "partRoles", "located"}),
                    publicTerm=getattr(c, approval),
                )
            )
            for c in reviews
        ]
        result = r.verified(ref, base.model_copy(update={"term": term}), votes, source)
        if result and parts:
            result["partRoles"] = claims.consensus(parts, reviews)
        return result

    primary = reviewed(base.term, "publicTerm")
    if not primary:
        return None
    if guided.units(vocabulary, primary):
        return dict(primary, termOrigin="term")
    if fact.alternateTerm:
        backup = reviewed(fact.alternateTerm, "alternatePublic")
        if backup and guided.units(vocabulary, backup):
            return dict(backup, termOrigin="alternateTerm")
    return dict(primary, term="", termOrigin=None)


def _proposal(raw, units, plan, fresh):
    if not isinstance(raw, dict) or set(raw) != {
        "path",
        "rival",
        "expected",
        "contrary",
        "falsifier",
        "need",
        "low",
        "high",
        "decisionEffect",
    }:
        return None
    fields = dict(raw)
    value = {k: fields.pop(k) for k in ("low", "high", "decisionEffect")}
    candidate = guided.proposed(
        dict(
            fields,
            proposition=plan.proposition,
            value=dict(value, observation=fields["need"]),
        ),
        units,
        fresh,
    )
    if candidate and not disclosure(
        *[v for v in fields.values() if isinstance(v, str)]
    ):
        return candidate
    return None


def revise(rt, context, arm, queue, plan, fresh, parts=()):
    """Use the same price definition and evidence fields for all comparisons."""
    # Previously checked reasons don't acquire a second vote by being repeated.
    data = {
        "question": context["question"],
        "initial": plan.model_dump(exclude={"tests"}),
        "verified": [
            {k: v for k, v in f.items() if k != "checks"} for f in context["verified"]
        ],
        "fresh": context["fresh"],
    }
    text = UPDATE
    if parts:
        data["parts"] = parts
        text += (
            "\nRead partRoles in parts order. Test unresolved or disputed parts "
            "and seek a counterexample to apparently established ones."
        )
    if arm != "A":
        data.update(remaining=[asdict(t) for t in queue], costPerSlot=a.UNIT)
        text += "\n" + PRICE
    units = {}
    if arm == "C" and any(not t.protected and t.origin == "plan" for t in queue):
        units = guided.menu(plan, fresh)
        if units:
            data["queryUnits"] = units
            text += "\n" + PROPOSE
    raw = rt.model("revise", text, data)
    if not isinstance(raw, dict) or disclosure(
        raw.get("inference") if isinstance(raw.get("inference"), str) else "",
        raw.get("unresolved") if isinstance(raw.get("unresolved"), str) else "",
    ):
        return None
    proposal = _proposal(raw.get("probe"), units, plan, fresh)
    full = a.parse(a.Update, dict(raw, probe=proposal))
    if full or "forecasts" not in raw:
        return full
    return a.parse(
        a.Update, {k: v for k, v in raw.items() if k not in ("forecasts", "probe")}
    )


def target(steps, findings, parts=()):
    """An exact prior inference can only steer the next page selection.

    This local target cannot travel to a source provider or change either
    verifier's instructions. Omit stale updates after an invalid response.
    """
    if not steps or not findings:
        return None
    update = steps[-1]
    fresh = findings[-1]
    if fresh["ref"] not in update["refs"] or len(update["unresolved"]) > 380:
        return None
    result = {
        "basis": fresh["ref"],
        "direction": fresh["role"],
        "missing": update["unresolved"],
    }
    if parts and (pending := claims.unresolved(parts, findings)):
        result["unresolvedParts"] = pending
    return result


def close(draft, audit, findings):
    from .reasoning import close as checked

    if draft and not {f["ref"] for f in findings if f["role"] != "context"}.issubset(
        draft.refs
    ):
        return None
    if draft and draft.verdict == "insufficient" and audit and not audit.accept:
        # A rejected abstention is a failed delivery. Do not count it as a
        # reasonable refusal or manufacture an unaudited substitute.
        return None
    return checked(draft, audit, findings)
