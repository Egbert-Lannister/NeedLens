"""Prioritize sources inside an approved, immutable discovery response."""

import re
from urllib.parse import urlsplit

from need2code.sources.search_priority import (
    _CHALLENGE,
    _DATA,
    _DOWNLOAD,
    _EXPERIENCE,
    _GENERIC,
    _GUIDE,
    _INDEX,
    _PERSONAL,
    _PROMOTION,
    _SOURCE,
    _STEP,
    _normal,
    _terms,
)

from . import scenario_fit, search_quality
from .publisher_discovery import _BROAD, _contains, _operation_seed, _owner

_FAILURE = re.compile(
    r"丢失|漏记|遗漏|过期|延迟|不一致|仍未|中断|卡住|超限|出错|误报|漏报|"
    r"\b(?:missed|missing|lost|expired|delayed|interrupted|errors?|didn't|failed)\b"
)


def replacement_facets(seed):
    """Only seek peer manuals for a gap about how the task is performed."""
    pivot = seed.get("searchPivot") or {}
    query = _normal(seed["query"])
    if (
        pivot.get("gapKind") != "alternatives"
        or not _operation_seed(seed)
        or seed.get("intent") == "support"
        or _DATA.search(query)
        or _PERSONAL.search(query)
    ):
        return []
    publisher = _normal(pivot.get("publisher", ""))
    focus = _normal(pivot.get("focus", ""))
    words = [
        w for w in _GENERIC.sub(" ", focus).split() if _terms(w) and w != publisher
    ]
    if len(words) < 2 or not _terms(words[0]).isdisjoint(_terms(words[1])):
        return []
    return words


def replacement_rank(row, facets):
    """Rank unopened leads, without inferring authorship or admissibility."""
    host, reference = search_quality._location(row)
    title = _normal(row.get("title", "")[:512])
    snippet = _normal(re.sub(r"https?://\S+", "", row.get("snippet", "")[:1800]))
    body = title + " " + snippet
    if (
        not host
        or _PROMOTION.search(body)
        or _INDEX.search(title)
        or _DOWNLOAD.search(title)
    ):
        return 0
    path = urlsplit(row["url"]).path.casefold()
    if re.search(r"/(?:login|signin|signup|register)(?:/|$)", path):
        return 0
    # A publisher can host a knowledge base under a blog subdomain. Only
    # consider explicit record paths there, never ordinary contributor posts.
    kb = re.match(r"^/(?:kb|knowledge-base)/[\w-]+", path)
    if not kb and not search_quality.issuer_page(row, title):
        return 0
    if not (kb or reference or path.startswith("/official/") or _GUIDE.search(title)):
        return 0
    best = 0
    for i in range(0, len(body), 140):
        line = body[i : i + 240]
        hits = [_contains(line, word) for word in facets]
        if any(hits[:2]) and sum(hits) >= 2:
            best = max(best, 3 if all(hits[:2]) else 2)
    procedure = _STEP.search(snippet) or search_quality._ACTION.search(snippet)
    if best and (procedure or reference and not kb):
        return best
    # A peer may document only the triggering event or only the affected
    # item. Require a distinctive heading repeated beside a concrete step.
    for word in facets[:2]:
        if _BROAD.search(word) or len(word) < (6 if word.isascii() else 3):
            continue
        if not _contains(title, word):
            continue
        for i in range(0, len(snippet), 100):
            line = snippet[i : i + 180]
            if _contains(line, word) and (
                _STEP.search(line) or search_quality._ACTION.search(line)
            ):
                return 1
    return 0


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


def _scene_score(row, words, challenge):
    host, reference = search_quality._location(row)
    title = _normal(row.get("title", "")[:512])
    text = row.get("snippet", "")[:1800]
    if (
        not host
        or _PROMOTION.search(title + " " + _normal(text))
        or _DOWNLOAD.search(title)
    ):
        return 0
    manual = search_quality.issuer_page(row, title) and (
        reference or _SOURCE.search(title) or _GUIDE.search(title)
    )
    event, subject = words[:2]
    action = _terms(event)
    obj = _terms(subject)
    others = [w for w in words if obj.isdisjoint(_terms(w))]
    best = 0
    # A restriction elsewhere on the page is not about this object. Do not
    # fuse titles with snippets or combine details across paragraphs.
    for paragraph in [title, *re.split(r"\n\s*\n", text)]:
        paragraph = _normal(re.sub(r"https?://\S+", "", paragraph))
        for offset in range(0, len(paragraph), 100):
            line = paragraph[offset : offset + 180]
            found = _terms(line)
            exact = obj <= found
            # Chinese compounds can be separated by qualifications. Only
            # relax to the final noun with a full event or both boundaries
            # of the compound and a second, independently matched facet.
            present = action <= found
            if not exact and not (
                re.fullmatch(r"[\u3400-\u9fff]{4,}", subject)
                and subject[-2:] in found
                and (present or subject[:2] in found)
            ):
                continue
            paired = any(_terms(w) <= found for w in others)
            if not challenge:
                if manual and exact and paired:
                    best = max(best, 4 if present else 3)
                elif present and scenario_fit.checks_open_work(line):
                    best = max(best, 2)
                continue
            failure = (
                _CHALLENGE.search(line)
                or _FAILURE.search(line)
                or search_quality._NEGATIVE.search(line)
            )
            if (
                paired
                and failure
                and (
                    search_quality._ACCOUNT.search(line)
                    or search_quality._STUDY.search(line)
                    and re.search(r"\d", line)
                )
            ):
                return 6
            if paired and failure:
                best = max(best, 5 if exact else 3)
            elif (
                manual
                and (failure or scenario_fit._BOUNDARY.search(line))
                and (
                    paired
                    or any(
                        re.fullmatch(r"[\u3400-\u9fff]{4,}", w) and w[-2:] in found
                        for w in others
                    )
                )
            ):
                best = max(best, 4)
    return best


def _process_match(row, words):
    """A source covering just one stage can document a crucial control."""
    from .process_evidence import manual_route, record_boundaries

    title = _normal(row.get("title", "")[:512])
    snippet = re.sub(r"https?://\S+", "", row.get("snippet", "")[:1800])
    if not manual_route(row, title) or (
        _INDEX.search(title)
        or _PROMOTION.search(title + " " + _normal(snippet))
        or _DOWNLOAD.search(title)
    ):
        return False
    for word in words[:2]:
        if _BROAD.search(word) or len(word) < (6 if word.isascii() else 3):
            continue
        for line in snippet.splitlines():
            line = _normal(line)
            if not _contains(line, word):
                continue
            if (
                _contains(title, word)
                and (search_quality._ACTION.search(line) or _STEP.search(line))
                or record_boundaries(line)
                or scenario_fit._INSTRUCTION.search(line)
                and scenario_fit._TRANSITION.search(line)
            ):
                return True
    return False


def by_record(
    request,
    specs,
    result,
    *,
    scene_records=False,
    seed=None,
    process_context=False,
    scene_plan=None,
    diversify=False,
    match_stage=False,
    prior=(),
):
    """Use the original approved pivot when the follow-up has only a query."""
    ordered, strong = _scene_order(
        request, specs, result, scene_records, seed, process_context
    )
    if scene_plan is not None and len(ordered) > 1:
        from . import scene_leads

        return scene_leads.rank(
            scene_plan,
            seed or request,
            request,
            result,
            ordered,
            strong,
            diversify=diversify,
            match_stage=match_stage,
            prior=prior,
        )
    return ordered, strong


def _scene_order(request, specs, result, scene_records, seed, process_context):
    ordered, strong = _by_record(request, specs, result)
    if not scene_records or len(ordered) < 2:
        return ordered, strong
    seed = seed or request
    pivot = seed.get("searchPivot") or {}
    focus = _normal(pivot.get("focus", ""))
    query = _normal(seed["query"])
    words = _GENERIC.sub(" ", focus).split()
    if len(words) < 2:
        # Use complete approved terms only and preserve the pivot's order.
        words = sorted([w for w in query.split() if w in focus], key=focus.index)
        if words and not focus.startswith(words[0]):
            return ordered, strong
    words = [w for w in dict.fromkeys(words) if _terms(w)]
    if len(words) < 2 or not _terms(words[0]).isdisjoint(_terms(words[1])):
        return ordered, strong
    challenge = (
        seed.get("intent") == "challenge" or pivot.get("gapKind") == "counterevidence"
    )
    empirical = any(
        pattern.search(query)
        for pattern in (
            _EXPERIENCE,
            _PERSONAL,
            _DATA,
            search_quality._OUTCOME,
            search_quality._STUDY,
        )
    )
    if not challenge and (
        empirical
        or seed.get("intent") == "support"
        or pivot.get("gapKind") != "alternatives"
    ):
        return ordered, strong
    leads = {c["url"]: c for c in result["candidates"] if c.get("sourceId") == "web"}
    if any(s["url"] not in leads for s in ordered):
        return ordered, strong
    scores = {
        s["url"]: _scene_score(leads[s["url"]], words, challenge) for s in ordered
    }
    if process_context and not challenge and seed.get("intent") == "context":
        # Stay within the exact approved candidates and admission budget.
        # Equal to a paired action, below a manual covering both facets.
        for url, score in scores.items():
            if score < 3 and _process_match(leads[url], words):
                scores[url] = 3
    if empirical:
        # A manual cannot displace a study in an effects or experience search.
        scores = {url: int(score == 6) for url, score in scores.items()}
    if not any(scores.values()):
        return ordered, strong
    ranked = sorted(ordered, key=lambda s: -scores[s["url"]])
    top = _owner(search_quality._location(ranked[0])[0])
    for i, s in enumerate(ranked[1:], 1):
        if not scores[s["url"]] or scores[s["url"]] < scores[ranked[1]["url"]] == 6:
            break
        if _owner(search_quality._location(s)[0]) != top:
            ranked.insert(1, ranked.pop(i))
            if strong is not None:
                strong.add(s["url"])
            break
    return ranked, strong


def _by_record(request, specs, result):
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
