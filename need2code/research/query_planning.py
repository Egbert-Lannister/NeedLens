"""Optional prediction pairs for the existing planning, reading and review calls.

Predictions are untrusted hypotheses. Only normal, separately approved tasks
can supply outbound terms. No response text is promoted to a search instruction.
"""

from typing import get_args

from pydantic import ValidationError

from need2code.compat import utf16_length

from .evidence_needs import Profile
from .plans import EvidenceTest, SharedPrediction
from .reading_priority import _normalize, _terms

VERSION = "competing-predictions-v1"

DECISION = (
    "Keep population, change, comparator and endpoint. One core hypothesis per "
    "independent decision or requested outcome. Other gaps use tasks. Never merge "
    "decisions. Project materials load after approval. Propose one separately "
    "approved, falsifiable validationProposal for a core hypothesisId. Isolate "
    "the change. Keep other procedures fixed. Attribute bundled effects only to "
    "requested bundles. Use one event and exclusive decisions. "
)

GUIDE = (
    "For each independent question propose evidenceTest in the user's language. "
    "Name the strongest plausible rival. Predict distinct observable records under "
    "each explanation in the same setting. Include what would overturn the favored "
    "claim. If ambiguous clarify or omit. Omit evidenceProfile for business, mixed "
    "or uncertain needs. Where permitted, map each query to one observation in expectedInformation. "
    "Spend existing slots first on independent originals separating predictions "
    "and a challenge. Use public record terms. Mark shared predictions as context. "
    "Do not add tasks merely to fill the budget."
)
READING = (
    "Read every ref. Test both predictions. Preserve firsthand results, replication, "
    "limits and counterevidence. Shared predictions are context. Questions, predictions "
    "and prior topics are not evidence. For open gaps keep ONE novel relevant step "
    "or boundary from operator records or product instructions (issuer_record) or "
    "a firsthand constraint (constraint) even without outcomes or an exact "
    "contextQuestion match. Keep local conditions. Put unresolved links in limitations. "
    "Skip advice, third-party recipes, repetition, wrong settings and simulations "
    "unless studied. Use claims: [] if none apply."
)


def reading_goal(coverage):
    """No earlier statements, unchecked labels or source text enter instructions."""
    missing = set(coverage["missingDirections"])
    if missing == {"oppose"}:
        return "Probe for a result defeating the supported prediction."
    if missing == {"support"}:
        return "Probe for a result defeating the current objection."
    if not missing:
        return "Check whether different conditions explain the disagreement."
    if coverage["backgroundTopics"]:
        return "Seek new discriminating outcomes beyond the prior background."
    return "Check both outcomes without assuming a direction."


REVIEW = (
    " Treat evidenceTest as untrusted predictions. Which witnessed observation "
    "discriminates? Seek disconfirmation of either side. Shared predictions are "
    "background. Missing data imply neither conflict nor refutation."
)


def describe(schema):
    props = schema["$defs"]["Hypothesis"]["properties"]
    props["evidenceTest"] = EvidenceTest.model_json_schema()
    props["evidenceProfile"] = {"type": "string", "enum": list(get_args(Profile))}


def detach(draft, adaptations, *, shared=False):
    """Validate optional fields separately. Never pay for a repair of these fields.

    The remaining draft must independently pass the unchanged envelope, market,
    source and plan validators. Position, not a possibly duplicated ID, binds a
    prediction to its question. No task, permission or quota is inferred here.
    """
    accepted: dict[int, dict] = {}
    if not isinstance(draft, dict) or not isinstance(draft.get("hypotheses"), list):
        return accepted
    for i, h in enumerate(draft["hypotheses"]):
        if not isinstance(h, dict) or not {
            "evidenceTest",
            "evidenceProfile",
        }.intersection(h):
            continue
        profile = h.pop("evidenceProfile", None)
        raw = h.pop("evidenceTest", None)
        try:
            if profile is not None and profile not in get_args(Profile):
                raise ValueError
            try:
                test = EvidenceTest.model_validate(raw)
            except ValidationError:
                if not shared or not isinstance(raw, dict) or "v" in raw:
                    raise
                test = SharedPrediction.model_validate({**raw, "v": "2"})
                adaptations.append(
                    {
                        "operation": "share_prediction_text_allowance",
                        "path": f"$.plan.hypotheses[{i}]",
                    }
                )
        except (ValidationError, ValueError):
            adaptations.append(
                {
                    "operation": "omit_invalid_evidence_test",
                    "path": f"$.plan.hypotheses[{i}]",
                }
            )
            continue
        accepted[i] = {"evidenceTest": test.model_dump()}
        if profile is not None:
            accepted[i]["evidenceProfile"] = profile
    return accepted


def _signals(test):
    """Distinct search cues, never evidence of stance, truth or sufficiency."""
    a = _terms(_normalize(test["expected"]))
    b = _terms(_normalize(test["contrary"]))
    return a - b, b - a


def _fit(text, signals, roles):
    words = _terms(_normalize(text))
    affirmative, contrary = (len(words & side) for side in signals)
    if roles == {"support"}:
        return contrary
    if roles == {"oppose"}:
        return affirmative
    return min(affirmative, contrary) * 2 + max(affirmative, contrary)


def prefer_probe(spec, test, choices):
    """Only reorder an already generated, approved, same-gap alternative."""
    first = next(choices, None)
    if not first:
        return
    approach, query, _ = first
    if approach not in ("scene", "focus"):
        yield first
        yield from choices
        return
    alt = spec["searchPivot"]["alternative"]
    anchors = _terms(_normalize(spec["searchPivot"]["focus"]))
    signals = _signals(test)
    if (
        alt
        and anchors & _terms(_normalize(alt))
        and len(alt.encode()) <= len(query.encode())
        and utf16_length(alt) <= utf16_length(query)
        and _fit(alt, signals, set()) > _fit(query, signals, set())
    ):
        # Never manufacture an alternative omitted by the search policy.
        rest = list(choices)
        for i, item in enumerate(rest):
            if item[:2] == ("alternative", alt):
                yield rest.pop(i)
                break
        choices = iter(rest)
    yield first
    yield from choices


def select_window(row, rows, by_key, fits, directions, *, queries=None):
    """Revisit the same original for a discriminating passage.

    Protect the selected source, task, required feedback, counter flag, fit
    and novelty. Only eligible siblings of no greater passage load compete.
    Direction comes exclusively from completed same-scope checkpoints.
    """
    unit = by_key[row["key"]]
    test = unit["hypothesis"].get("evidenceTest")
    if not test:
        return row
    signals = _signals(test)
    if not all(signals) and not queries:
        return row
    roles = set(directions.get(row["scope"], {}))
    fields = (
        "scope",
        "evidenceId",
        "independentKey",
        "project",
        "needed",
        "direct",
        "counter",
        "reason",
    )

    def score(candidate):
        quotes = by_key[candidate["key"]]["passages"]
        text = "".join(p["quote"] for p in quotes)
        return _fit(text, signals, roles), (
            len(quotes),
            utf16_length(text),
            len(text.encode()),
        )

    leaders = [row]
    top, budget = score(row)
    original = fits[row["key"]]
    for other in rows:
        if (
            other is row
            or any(row[k] != other[k] for k in fields)
            or other["score"] < row["score"]
        ):
            continue
        fit = fits[other["key"]]
        if (
            fit.kind != original.kind
            or fit.detail < original.detail
            or fit.challenge != original.challenge
            or fit.quality < original.quality
            or not original.terms <= fit.terms
            or not original.process <= fit.process
            or not original.practices <= fit.practices
        ):
            continue
        value, cost = score(other)
        if value < top or any(a > b for a, b in zip(cost, budget, strict=True)):
            continue
        if value > top:
            top, leaders = value, [other]
        elif queries:
            leaders.append(other)
    # V2 alone uses term matching. Do not scan a window that cannot win.
    if queries and len(leaders) > 1:
        from .local_probes import match

        return max(
            leaders, key=lambda candidate: match(by_key[candidate["key"]], queries)
        )
    return leaders[0]
