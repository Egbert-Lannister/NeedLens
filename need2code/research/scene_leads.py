"""Local relevance hints for approved web results. No query or evidence is produced."""

import re
from typing import NamedTuple

from need2code.sources.search_priority import (
    _CHALLENGE,
    _DATA,
    _DOWNLOAD,
    _GENERIC,
    _GUIDE,
    _INDEX,
    _PROMOTION,
    _STEP,
    _normal,
)

from . import contrast_search, process_evidence, scenario_fit, search_quality
from .publisher_discovery import _BROAD, _compatible, _contains, _owner
from .reading_priority import _terms


class _Fit(NamedTuple):
    observation: bool = False
    contrary: bool = False
    scoped_manual: bool = False
    scoped_step: bool = False
    manual: bool = False
    situated: bool = False
    paired: bool = False
    control: bool = False


def _facets(plan, seed, request):
    """Use only the assigned questions and compatible markets for local context."""
    ids = set(seed.get("hypothesisIds", ()))
    question = _terms(
        _normal(" ".join(h["question"] for h in plan["hypotheses"] if h["id"] in ids))
    )
    pivot = seed.get("searchPivot") or {}
    publisher = _normal(pivot.get("publisher", ""))
    focus = _normal(pivot.get("focus") or seed["query"])
    focus = re.sub(r"\b(?:filetype|site):\S+", "", focus)
    words = [
        word
        for word in dict.fromkeys(_GENERIC.sub(" ", focus).split())
        if word != publisher and not _BROAD.search(word) and _terms(word)
    ]
    # The focus may omit the setting. A product name, market or query
    # operator alone cannot establish that the right people are involved.
    peers = [seed, request]
    if ids and "language" in seed:
        peers.extend(t for t in plan.get("tasks", ()) if _compatible(seed, t))
    subject = _terms(_normal(plan.get("targetUsers", ""))) & question
    setting = scenario_fit.specific_actors(subject)
    # Require a complete approved term. Substrings of multi-word
    # operations are often shared with a different industry.
    context = {
        w
        for task in peers
        for w in _normal(task.get("query", "")).split()
        if w.isalpha() and _terms(w) and _terms(w) <= setting
    }
    actions = _terms(
        _normal(" ".join((t.get("searchPivot") or {}).get("focus", "") for t in peers))
    )
    excluded = _terms(_normal(seed.get("region") or "")) | _terms(publisher)
    setting = {
        w
        for w in context
        if not _terms(w) & excluded and (len(context) == 1 or _terms(w) - actions)
    }
    relevant = {w for w in words if _terms(w) <= question and w not in setting}
    return words, setting, relevant


def _lines(title, snippet):
    # Do not let unrelated navigation, URLs or another paragraph supply
    # an observation or a limitation. Titles are scored separately.
    for part in (title, *snippet.splitlines()):
        part = _normal(re.sub(r"https?://\S+", "", part))
        for start in range(0, len(part), 120):
            yield part[start : start + 220]


def _fit(row, words, setting, relevant, challenge):
    host, _ = search_quality._location(row)
    title = _normal(row.get("title", "")[:512])
    snippet = row.get("snippet", "")[:1800]
    if (
        not host
        or _DOWNLOAD.search(title)
        or _INDEX.search(title)
        or _PROMOTION.search(title + " " + _normal(snippet))
    ):
        return _Fit()
    manual = process_evidence.manual_route(row, title) or (
        search_quality.issuer_page(row, title) and bool(_GUIDE.search(title))
    )
    best = _Fit()
    for line in _lines(title, snippet):
        matched = {w for w in words if _contains(line, w)}
        if not matched or (relevant and not matched & relevant):
            continue
        hits = [_terms(w) for w in matched]
        paired = any(a.isdisjoint(b) for a in hits for b in hits)
        # Only a *different* facet can ground a step in a setting.
        local = _terms(" ".join(w for w in setting if _contains(line, w)))
        situated = any(local - hit for hit in hits)
        control = bool(
            _STEP.search(line)
            or scenario_fit._INSTRUCTION.search(line)
            or scenario_fit._BOUNDARY.search(line)
            or scenario_fit.checks_open_work(line)
            or process_evidence.record_boundaries(line)
        )
        signal = paired or situated or len(words) == 1
        # A manual on a single stage may still cover a missing boundary.
        # Require the same specific operation in the heading and passage,
        # not just a common word or generic instructions.
        specific = any(
            len(word) >= (6 if word.isascii() else 3) and _contains(title, word)
            for word in matched
        )
        record = manual and control and (signal or specific)
        if not signal and not record:
            continue
        observed = signal and bool(
            search_quality._ACCOUNT.search(line)
            or search_quality._STUDY.search(line)
            or (_DATA.search(line) and re.search(r"\d", line))
            or "paired" in contrast_search._markers(line)
        )
        contrary = (
            observed
            and challenge
            and bool(
                _CHALLENGE.search(line)
                or search_quality._NEGATIVE.search(line)
                or contrast_search._RIVAL.search(line)
            )
        )
        best = max(
            best,
            _Fit(
                observed,
                contrary,
                record and signal,
                situated and control,
                record,
                situated,
                paired,
                control,
            ),
        )
    return best


_SEQUENCE = re.compile(
    r"(?:首先|先|第一步)[^。！？]{1,42}(?:再|然后|第二步)[^。！？]{1,42}(?:最后|第三步)"
    r"|\bfirst\b[^.?!]{1,80}\b(?:then|next)\b[^.?!]{1,80}\bfinally\b"
)


def _stage_tiebreak(request, result, ordered, words):
    """Within one issuer only, favor a heading for the requested step.

    This is a tie breaker when no document has a strong fit. It cannot
    confer issuer status, a second extraction slot, or evidence.
    """
    query = _normal(request["query"]).split()
    if len(query) < 2 or not query[0].startswith("site:"):
        return ordered
    host = query[0][5:]
    terms = [w for w in words if w in query[1:] and len(w) >= (5 if w.isascii() else 3)]
    if not terms:
        return ordered
    leads = {c["url"]: c for c in result["candidates"] if c.get("sourceId") == "web"}
    if not host or any(
        s["url"] not in leads or search_quality._location(leads[s["url"]])[0] != host
        for s in ordered
    ):
        return ordered

    def concrete(item):
        row = leads[item["url"]]
        title = _normal(row.get("title", "")[:512])
        snippet = row.get("snippet", "")[:1800]
        if (
            not any(_contains(title, w) for w in terms)
            or _DOWNLOAD.search(title)
            or _INDEX.search(title)
            or _PROMOTION.search(title + " " + _normal(snippet))
        ):
            return False
        return any(
            any(_contains(line, w) for w in words)
            and (
                scenario_fit._INSTRUCTION.search(line)
                or scenario_fit._BOUNDARY.search(line)
                or search_quality._ACTION.search(line)
                or _SEQUENCE.search(line)
                or _STEP.search(line)
            )
            is not None
            for line in _lines("", snippet)
        )

    return sorted(ordered, key=concrete, reverse=True)


def rank(
    plan,
    seed,
    request,
    result,
    ordered,
    strong,
    *,
    diversify=False,
    prior=(),
    match_stage=False,
):
    """Keep one exploratory read. Spend a second slot on another record.

    The previous ranking remains the stable tie breaker. Registered comparison
    targets have their own policy for choosing a discriminating second record.
    """
    pivot = seed.get("searchPivot") or {}
    if pivot.get("target"):
        return ordered, strong
    words, setting, relevant = _facets(plan, seed, request)
    ranked, complementary = _rank_matches(
        seed,
        result,
        ordered,
        strong,
        words,
        setting,
        relevant,
        prior=prior if diversify else None,
        stage_request=request if match_stage and (setting or relevant) else None,
    )
    # Without a question or setting anchor a generic snippet cannot displace
    # the first original. Preserve the existing admission limit as well.
    if not setting and not relevant and ranked[:1] != ordered[:1]:
        if complementary is not None and not any(
            item["url"] in complementary for item in ranked[1:]
        ):
            return ordered, set()
        return ordered, strong
    return ranked, complementary


_HEADING = re.compile(r"^(?:#{1,6}\s*|(?:\d+\.)*\d+[.)、 ]\s*|\*{2}|[-+]\s+\*{2})")


def _section_step(row, anchors):
    """Identify a specific step under a generic documentation page title.

    A heading may supply the object of the instruction immediately below it.
    Never borrow a control from another heading, navigation list or URL.
    """
    title = _normal(row.get("title", "")[:512])
    snippet = row.get("snippet", "")[:1800]
    if (
        not process_evidence.manual_route(row, title)
        or _DOWNLOAD.search(title)
        or _INDEX.search(title)
        or _PROMOTION.search(title + " " + _normal(snippet))
    ):
        return False
    distinctive = {w for w in anchors if len(w) >= (6 if w.isascii() else 3)}
    heading = False
    for raw in snippet.splitlines():
        line = _normal(re.sub(r"https?://\S+", "", raw))
        is_heading = bool(_HEADING.match(line))
        if (
            not is_heading
            and heading
            and (
                _STEP.search(line[:160])
                or scenario_fit._INSTRUCTION.search(line[:160])
                or scenario_fit._BOUNDARY.search(line[:160])
            )
        ):
            return True
        heading = (
            is_heading
            and len(line) <= 96
            and any(_contains(line, w) for w in distinctive)
        )
    return False


def _earlier_owners(seed, prior):
    if not seed.get("hypothesisIds") or not seed.get("language"):
        return set()
    return {
        _owner(host)
        for item in prior
        if item.get("kind") == "extract"
        and item.get("sourceId") == "web"
        and _compatible(seed, {**item, "kind": "discover"})
        and (host := search_quality._location(item)[0])
    }


def _reader_choices(seed, ordered, leads, scores, relevant, prior):
    """Keep one exploratory read. Prefer a new issuer among comparable records."""
    known = _earlier_owners(seed, prior)
    owner = {u: _owner(search_quality._location(leads[u])[0]) for u in scores}
    manuals = {
        u
        for u, fit in scores.items()
        if (
            fit.manual
            and process_evidence.manual_route(
                leads[u], _normal(leads[u].get("title", "")[:512])
            )
        )
        or _section_step(leads[u], relevant)
    }
    if not manuals:
        return None

    def priority(spec):
        url = spec["url"]
        fit = scores[url]
        # A new owner by itself cannot displace a more relevant observation.
        return (
            fit.observation,
            url in manuals,
            fit.scoped_manual,
            fit.situated,
            fit.paired,
            owner[url] not in known,
            fit,
        )

    ranked = sorted(ordered, key=priority, reverse=True)
    seen = set()
    owners = set()
    complementary = set()
    for spec in ranked:
        url = spec["url"]
        # Exact syndicated text under a different hostname is not independent.
        # Keep the URL in the result for normal deferral and replacement.
        excerpt = _normal(leads[url].get("snippet", "")[:1800])
        body = re.sub(r"\W", "", re.sub(r"https?://\S+", "", excerpt))
        copy = len(body) >= 32 and body in seen
        if not copy and (
            scores[url].observation or (url in manuals and owner[url] not in owners)
        ):
            complementary.add(url)
            owners.add(owner[url])
            seen.add(body)
    return ranked, complementary


def _rank_matches(
    seed,
    result,
    ordered,
    strong,
    words,
    setting,
    relevant,
    *,
    prior=None,
    stage_request=None,
):
    pivot = seed.get("searchPivot") or {}
    leads = {c["url"]: c for c in result["candidates"] if c.get("sourceId") == "web"}
    if not words or any(s["url"] not in leads for s in ordered):
        return ordered, strong
    # A named help entry may expose only its title. Do not displace an
    # approved issuer with a generic topic match in another bare title.
    if pivot.get("publisher") and not any(
        leads[s["url"]].get("snippet") for s in ordered
    ):
        return ordered, strong
    challenge = (
        seed.get("intent") == "challenge" or pivot.get("gapKind") == "counterevidence"
    )
    scores = {
        s["url"]: _fit(leads[s["url"]], words, setting, relevant, challenge)
        for s in ordered
    }
    if (
        prior is not None
        and not challenge
        and seed.get("intent") == "context"
        and pivot.get("gapKind") == "alternatives"
        and (setting or relevant)
    ):
        selected = _reader_choices(seed, ordered, leads, scores, relevant, prior)
        if selected is not None:
            return selected
        if stage_request and not any(any(fit) for fit in scores.values()):
            ordered = _stage_tiebreak(stage_request, result, ordered, words)
    ranked = sorted(ordered, key=lambda s: scores[s["url"]], reverse=True)
    complementary = set()
    owners = set()
    for spec in ranked:
        url = spec["url"]
        fit = scores[url]
        owner = _owner(search_quality._location(spec)[0])
        if fit.observation or (fit.scoped_manual and owner not in owners):
            complementary.add(url)
        owners.add(owner)
    return ranked, complementary
