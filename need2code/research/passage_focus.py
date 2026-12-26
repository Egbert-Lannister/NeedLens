"""Local reading hints over immutable, already authorized passage references."""

import re

from need2code.sources.search_priority import _GENERIC, _STEP

from . import scenario_fit
from .reading_priority import _URL, _normalize, _terms

# A single operation or a mention of a role is insufficient on its own.
MIN_DETAIL = 5

_RECORD = re.compile(
    r"登记|录入|签字|签收|签名|留痕|台账|凭证|备注|清单|记录表|"
    r"\b(?:record|log|sign|document|register|initial|timestamp|checklist)\b"
)
_RESPONSIBILITY = re.compile(
    r"双方|当事人|指定.{0,8}负责|责任人|负责人|责任.{0,4}转移|由.{1,10}负责|"
    r"\b(?:owner|assignee|responsible|both parties|assigned to|in charge)\b"
)
_TRANSFER = re.compile(
    r"转交|移交|交底|接手|签收|责任.{0,4}转移|指派|分派|"
    r"\b(?:hand over|assign|transfer|reassign|take over|escalate|delegate)\b"
)
_SENTENCE = re.compile(r"[。！？!?；;\n]|\.\s+")
_LINK = re.compile(r"\[[^\]\n]*\]\([^\n)]*\)")


def _score(line, terms, audience):
    """Require the action and its operational detail in the same sentence."""
    checks = bool(
        scenario_fit._CHECK.search(line) or scenario_fit._INSPECT.search(line)
    )
    transfer = bool(_TRANSFER.search(line))
    record = bool(_RECORD.search(line))
    if not (checks or transfer or record or _STEP.search(line)):
        return 0
    role = bool(_RESPONSIBILITY.search(line) or terms & audience)
    limit = bool(scenario_fit._BOUNDARY.search(line))
    pending = bool(scenario_fit._OPEN.search(line))
    if not (role or limit) or not (record or transfer or pending):
        return 0
    return 2 * checks + 3 * transfer + 2 * record + role + limit + pending


def _strength(quote, target, audience, groups):
    # Keep questions, answers, bullets and neighboring sections separate.
    # A short topic sentence can qualify the next instruction only if both
    # name the same subject. Never copy an action or constraint between them.
    text = _URL.sub(" ", _LINK.sub(" ", _normalize(quote)))
    best = 0
    for paragraph in text.splitlines():
        previous: set[str] = set()
        for line in _SENTENCE.split(paragraph):
            terms = _terms(line)
            hits = terms & target
            if hits and (
                len(hits) >= 2
                or any(g & hits and (g <= terms or g <= previous) for g in groups)
            ):
                best = max(best, _score(line, terms, audience))
            previous = terms
    return best


def ranked(plan, work):
    """Score only the original refs. A hint never changes the evidence scope."""
    h = work["hypothesis"]
    question = _normalize(h["question"])
    goal = _normalize(plan["objective"]).split("?", 1)[0]
    topic = _terms(_GENERIC.sub(" ", question + " " + goal))
    audience = scenario_fit.specific_actors(
        _terms(_normalize(plan.get("targetUsers", "")))
    )
    groups = [
        group
        for task in plan.get("tasks", [])
        if h["id"] in task.get("hypothesisIds", [])
        for word in _normalize((task.get("searchPivot") or {}).get("focus", "")).split()
        if (group := _terms(word)) and group & topic
    ]
    target = (topic - audience) | (set().union(*groups) & topic)
    return {
        p["ref"]: _strength(p["quote"], target, audience - target, groups)
        for p in work["passages"]
    }


def priority_refs(plan, pending) -> list[str]:
    """Prefer the most specific action while keeping all supplied refs available."""
    if len(pending["passages"]) < 2:
        return []
    scores = ranked(plan, pending)
    best = max(scores.values(), default=0)
    if best < MIN_DETAIL or len(set(scores.values())) < 2:
        return []
    return [ref for ref, score in scores.items() if score == best]
