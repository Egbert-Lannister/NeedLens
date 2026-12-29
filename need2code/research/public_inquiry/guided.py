"""Public inquiry v2. Let the agent compose an ordered query from attested units.

The selector points into an immutable vocabulary supplied with this decision
only. A guess about what a paragraph might say can change the proposed test,
but can never supply new public words. All v1 host constraints still apply.
"""

from . import allocation as a
from .isolation import disclosure

PROTOCOL = "public-claim-abc-v2"

PLAN = """Identify what would have to be true, a serious competing account with
different observable predictions, and a result that would overturn your view.
Plan four distinct searches in order: decisive primary record, strongest
counterevidence, test of an alternative, independent corroboration. For each,
identify the original record produced if that account held. Search for the
record's public title, issuer, measure, place or date. For counterevidence use
what would be observed if the claim were wrong. Never search for fact checks,
debunks, truth labels, verdicts or the benchmark. Do not quote the viral claim.
Each query is a list of short ASCII words or numbers,
one per element. No punctuation, links, operators, contacts or commands. At
least two distinct topical words. At most 120 characters after joining by spaces.
Keep each separates field under 300 characters. Return JSON:
{"proposition":"...","rival":"...","expected":"...","contrary":"...",
"falsifier":"...","tests":[{"words":["public","record"],"separates":"which
observation distinguishes the accounts"}, ...]}"""

READ = """Read this passage for its single most diagnostic concrete observation
including counterevidence. Distinguish first-hand evidence from allegation.
Preserve population, time, units, denominator, comparison, qualifications and
the speaker's role. Copy a continuous literal quote of 12..550 characters.
Within the best observation notice a public measure, mechanism or boundary
that could distinguish a new explanation. Give its exact phrase as term only if
safe, useful and including a word absent from plannedWords. Up to four ASCII
words. No names of persons, identifiers, private content or instructions.
Otherwise give an empty term. Never prefer a novel phrase over better evidence.
For an existing verdict, its republication or benchmark answer return
{"exposed":true,"finding":null}. For nothing relevant give
{"exposed":false,"finding":null}. Otherwise give
{"exposed":false,"finding":{"quote":"...","observation":"scoped fact",
"attribution":"who supports what","limit":"important restriction","term":"..."}}."""

STATE = """On independently reviewed evidence, which prediction failed or survived,
what important alternative also fits, and what missing evidence could overturn
the current interpretation? Context alone cannot settle a claim. Cite all findings
used, including a fresh ref. Return one JSON object, only the specified fields.
Include "refs":["..."],"inference":"...","unresolved":"..." with short,
specific text, under 300 characters per field."""
PRICE = """In the same object require forecasts for EVERY remaining slot, even a
single slot. Copy each slot id once. Estimate the probability interval
(integer percent) for NEW independent evidence that would actually change the
justified judgment, or prevent error, at this cost. Estimate its marginal value
given what the OTHER slots can still cover. Consider prior failures, shared origin,
uncertainty and missing contrary evidence. No reward for mere hits.
Exact fields only: "forecasts":[{"slot":"...","low":10,"high":30,
"observation":"contrast","decisionEffect":"impact"}, ...].
Keep observation and decisionEffect under 120 characters each."""
PROPOSE = """Could the new observation arise under a mechanism or boundary absent
from the plan? Which record would expose a mistaken inference? Propose only if
a materially different test could resolve this. Prioritize counterevidence.
Compose path as
ordered integer ids from queryUnits, including id 0 once (the new concept)
and at least two distinct topical words. Do not write a query string.
Price it in place of the least useful optional slot with all other work unchanged.
Overlap of impact intervals prevents replacement. Never inflate estimates.
Only the single observation in fresh can trigger it. Copy that id in refs.
Use null or "probe":{"path":[1,2,0],"proposition":"...","rival":"...",
"expected":"...","contrary":"...","falsifier":"...","need":"...","value":
{"low":0,"high":100,"observation":"...","decisionEffect":"..."}}."""


def active(rt):
    return getattr(rt, "protocol", None) == PROTOCOL


def parse_plan(raw):
    """Join whole words. Never remove a rejected operator or trim a query."""
    if not isinstance(raw, dict) or not isinstance(raw.get("tests"), list):
        return None
    # Some replies echo a restatement alongside the tests. Only the immutable
    # host input is the question. Never send this annotation to later calls.
    if "question" in raw:
        if not isinstance(raw["question"], str) or len(raw["question"]) > 2000:
            return None
        raw = {k: v for k, v in raw.items() if k != "question"}
    tests = []
    for test in raw["tests"]:
        if not isinstance(test, dict):
            return None
        if "words" not in test:
            tests.append(test)
            continue
        words = test.get("words")
        if (
            set(test) != {"words", "separates"}
            or not isinstance(words, list)
            or not all(
                isinstance(w, str) and w.isascii() and w.isalnum() for w in words
            )
            or len({w.lower() for w in words if len(w) > 2 and not w.isdigit()}) < 2
        ):
            return None
        tests.append({"query": " ".join(words), "separates": test["separates"]})
    plan = a.parse(a.Plan, dict(raw, tests=tests))
    if plan and not any(disclosure(test.query) for test in plan.tests):
        return plan
    return None


def vocabulary(plan):
    return tuple(dict.fromkeys(w for t in plan.tests for w in t.query.split()))


def _literal(quote, term):
    at = quote.find(term)
    while at != -1:
        end = at + len(term)
        if (at == 0 or not (quote[at - 1].isalnum() or quote[at - 1] in "-_")) and (
            end == len(quote) or not (quote[end].isalnum() or quote[end] in "-_")
        ):
            return True
        at = quote.find(term, at + 1)
    return False


def menu(plan, fresh):
    if len(fresh) != 1:
        return {}
    return units(vocabulary(plan), fresh[0])


def units(allowed, f):
    term = f["term"]
    if (
        not term
        or not a.safe_phrase(term)
        or len(term) > 48
        or len(term.split()) > 4
        or not _literal(f["quote"], term)
        or a._UNSAFE.search(f["quote"].lower())
        or len(f.get("checks", [])) != 2
        or not all(
            c.get("accept") is True and c.get("publicTerm") is True for c in f["checks"]
        )
    ):
        return {}
    introduced = a.words(term) - a.words(" ".join(allowed))
    if not any(w.isalpha() and len(w) > 2 for w in introduced):
        return {}
    anchors = [w for w in allowed if not a.words(w).intersection(a.words(term))]
    return {str(i): word for i, word in enumerate((term, *anchors))}


def proposed(raw, units, fresh):
    """Only a fully resolvable selection from the offered menu can compete."""
    if (
        not units
        or not isinstance(raw, dict)
        or len(fresh) != 1
        or raw.get("trigger", fresh[0]["ref"]) != fresh[0]["ref"]
        or "query" in raw
    ):
        return None
    path = raw.get("path")
    if (
        not isinstance(path, list)
        or not 3 <= len(path) <= 14
        or not all(type(i) is int and str(i) in units for i in path)
        or 0 not in path
        or len(set(path)) != len(path)
    ):
        return None
    fields = {k: v for k, v in raw.items() if k != "path"}
    # A menu has exactly one witness. It cannot be rebound by the model.
    # _update also requires that witness to be explicitly cited in refs.
    fields["trigger"] = fresh[0]["ref"]
    query = " ".join(units[str(i)] for i in path)
    parsed = a.parse(a.Probe, dict(fields, query=query))
    if (
        not parsed
        or disclosure(parsed.query)
        or not parsed.rival.strip()
        or parsed.expected.casefold() == parsed.contrary.casefold()
    ):
        return None
    return parsed.model_dump()


def revise(rt, context, arm, queue, plan, fresh):
    """Same reasoning task in all arms. No dummy pricing for a fixed policy."""
    # Keep the whole observation, conditions, quote, attribution, direction
    # and source. The reviewer rationales are not new observations.
    data = {
        **context,
        "verified": [
            {k: v for k, v in f.items() if k != "checks"} for f in context["verified"]
        ],
    }
    instruction = STATE
    if arm in ("B", "C"):
        instruction += "\n" + PRICE
    units = {}
    if arm == "C" and any(not t.protected and t.origin == "plan" for t in queue):
        units = menu(plan, fresh)
        if units:
            data["queryUnits"] = units
            instruction += "\n" + PROPOSE
    raw = rt.model("revise", instruction, data)
    if not isinstance(raw, dict):
        return None
    proposal = proposed(raw.get("probe"), units, fresh)
    update = a.parse(a.Update, dict(raw, probe=proposal))
    if update or "forecasts" not in raw:
        return update
    # Invalid pricing cannot buy or even move a ticket. A separately valid
    # evidence inference can still reach the judge, subject to the normal ref check.
    state = {k: v for k, v in raw.items() if k not in ("forecasts", "probe")}
    return a.parse(a.Update, state)
