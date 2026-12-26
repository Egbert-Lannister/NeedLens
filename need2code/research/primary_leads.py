"""Prioritize sources inside an approved, immutable discovery response."""

import re
from urllib.parse import urlsplit

from need2code.sources.search_priority import (
    _DATA,
    _DOWNLOAD,
    _EXPERIENCE,
    _GENERIC,
    _GUIDE,
    _PERSONAL,
    _PROMOTION,
    _SOURCE,
    _STEP,
    _normal,
    _terms,
)

from . import search_quality


def _rank(candidate, anchors, publisher):
    host, reference = search_quality._location(candidate)
    if not host:
        return 0
    title = _normal(candidate.get("title", "")[:512])
    excerpt = _normal(candidate.get("snippet", "")[:1800])
    if title == _normal(candidate["url"]):
        title = ""
    body = title + " " + excerpt
    if _PROMOTION.search(body) or _DOWNLOAD.search(title):
        return 0
    # Require two distinct parts of the same task near one another. One long
    # brand name or a single technical term cannot stand in for the workflow.
    matched = 0
    for i in range(0, len(body), 160):
        terms = _terms(body[i : i + 280])
        local = [a for a in anchors if a <= terms]
        if any(a.isdisjoint(b) for a in local for b in local):
            matched = max(matched, len(local))
    if not matched:
        return 1
    path = urlsplit(candidate["url"]).path.casefold()
    named = search_quality._publisher_match(publisher, host, title)
    procedure = _STEP.search(body) or _GUIDE.search(body)
    knowledge_base = re.search(r"/(?:kb|faq|manual|docs?)/", path)
    if search_quality.issuer_page(candidate, title) or (
        knowledge_base and procedure and named
    ):
        if reference or _SOURCE.search(title) or knowledge_base:
            return 5 if procedure or _DATA.search(body) else 4
        if (named or _GUIDE.search(title)) and procedure:
            return 3
    return 2


def prioritize(request, specs, result):
    """Move first-hand candidates forward without inventing or dropping URLs."""
    if len(specs) < 2 or request.get("intent") == "challenge":
        return specs
    query = _normal(request["query"])
    if _EXPERIENCE.search(query) or _PERSONAL.search(query) or _DATA.search(query):
        return specs
    pivot = request.get("searchPivot") or {}
    publisher = _normal(pivot.get("publisher", ""))
    topic = re.sub(r"\bsite:\S+", "", _normal(pivot.get("focus") or query))
    anchors = [
        terms
        for word in _GENERIC.sub(" ", topic).split()
        if (terms := _terms(word) - _terms(publisher))
    ]
    leads = {c["url"]: c for c in result["candidates"] if c.get("sourceId") == "web"}
    if len(anchors) < 2 or any(s["url"] not in leads for s in specs):
        return specs
    ranks = {s["url"]: _rank(leads[s["url"]], anchors, publisher) for s in specs}
    # Keep provider order if there is no better original. Within the primary
    # tier, allow another issuer before a second copy from the same site.
    if max(ranks.values()) < 3:
        return specs
    ordered = sorted(specs, key=lambda s: -ranks[s["url"]])
    top = urlsplit(ordered[0]["url"]).hostname
    for i, spec in enumerate(ordered[1:], 1):
        if ranks[spec["url"]] < 3:
            break
        if urlsplit(spec["url"]).hostname != top:
            ordered.insert(1, ordered.pop(i))
            break
    return ordered


def by_record(request, specs, result):
    """Prefer a distinct, locally relevant record over a second weak result.

    All URLs still pass through normal admission. A deferred lead remains
    available to the replacement reader if the first extraction fails.
    """
    pivot = request.get("searchPivot") or {}
    query = _normal(request["query"])
    if (
        len(specs) < 2
        or request.get("intent") == "challenge"
        or pivot.get("gapKind", "alternatives") != "alternatives"
        or _EXPERIENCE.search(query)
        or _PERSONAL.search(query)
        or _DATA.search(query)
        or search_quality._OUTCOME.search(query)
        or search_quality._STUDY.search(query)
    ):
        return prioritize(request, specs, result), None
    publisher = _normal(pivot.get("publisher", ""))
    topic = re.sub(r"\bsite:\S+", "", _normal(pivot.get("focus") or query))
    anchors = [
        terms
        for word in _GENERIC.sub(" ", topic).split()
        if (terms := _terms(word) - _terms(publisher))
    ]
    leads = {c["url"]: c for c in result["candidates"] if c.get("sourceId") == "web"}
    if len(anchors) < 2 or any(s["url"] not in leads for s in specs):
        return specs, None
    scores = {}
    for spec in specs:
        url = spec["url"]
        row = leads[url]
        rank = _rank(row, anchors, publisher)
        title = _normal(row.get("title", "")[:512])
        snippet = _normal(row.get("snippet", "")[:1800])
        # Prefer the actual event (first focus term) over a document that
        # mentions two adjacent concepts but concerns an unrelated activity.
        body = title + " " + snippet
        matches = 0
        if rank:
            for i in range(0, len(body), 140):
                terms = _terms(body[i : i + 240])
                if anchors[0] <= terms:
                    matches = max(matches, sum(a <= terms for a in anchors))
        host, _ = search_quality._location(row)
        issuer = bool(host and search_quality.issuer_page(row, title))
        actionable = _STEP.search(body) or search_quality._ACTION.search(body)
        procedure = issuer and bool(_GUIDE.search(title) or actionable)
        scores[url] = (
            rank >= 3 and matches >= 2,
            matches >= 2,
            rank >= 3,
            procedure and matches > 0,
            matches,
            rank,
        )
    ordered = sorted(specs, key=lambda s: scores[s["url"]], reverse=True)
    strong = set()
    hosts = set()
    for spec in ordered:
        url = spec["url"]
        host = urlsplit(url).hostname
        main, paired, reference, practice, _, _ = scores[url]
        if (main or paired and practice or reference) and host not in hosts:
            strong.add(url)
        hosts.add(host)
    return ordered, strong
