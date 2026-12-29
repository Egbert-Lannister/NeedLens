"""Follow missing steps on a record without copying untrusted text into queries.

A documentation index may have a generic title. Look within one registered
lead for evidence of the item and actual operations. A lead can change the
priority of a query, but it can never become an observation.
"""

import re

from need2code.sources.search_priority import _normal, _terms

from . import publisher_discovery as pub
from . import scenario_fit, search_quality, search_terms
from .plans import public_search_phrase
from .replacement_reads import restricted

_CONTROLS = re.compile(
    rf"{scenario_fit._INSTRUCTION.pattern}|{scenario_fit._BOUNDARY.pattern}|{search_quality._ACTION.pattern}"
)


def _steps(spec):
    pivot = spec.get("searchPivot") or {}
    if (
        spec.get("sourceId") != "web"
        or spec.get("kind") != "discover"
        or spec.get("language") not in ("zh", "en")
        or spec.get("intent") != "context"
        or pivot.get("target")
        or pivot.get("gapKind") != "alternatives"
        or not pub._operation_seed(spec)
    ):
        return []
    focus = pivot.get("focus", "")
    if any(
        pattern.search(_normal(focus)) for pattern in (pub._DATA, pub._LAW, pub._API)
    ):
        return []
    owner = _normal(pivot.get("publisher", ""))
    words = pub._words(spec["query"])
    return list(
        dict.fromkeys(
            w
            for w in pub._words(focus)
            if w in words
            and w not in owner
            and not pub._BROAD.search(w)
            and not search_terms._FIELD.fullmatch(w)
            and not pub._OPERATION.fullmatch(w)
        )
    )


def alternative(spec, used):
    """Prefer the approved manual for a missing link over rewording a failed site.

    One distinctive anchor must survive intact and the public alternative
    must supply a different record or issuer. Never infer a brand from prose.
    """
    pivot = spec.get("searchPivot") or {}
    phrase = pivot.get("alternative") or ""
    owner = _normal(pivot.get("publisher") or "")
    if (
        not owner
        or not phrase
        or not pub._contains(_normal(spec["query"]), owner)
        or pub._contains(_normal(phrase), owner)
        or not search_terms._MANUAL.search(_normal(phrase))
        or pub._independent(_normal(phrase))
        or any(p.search(_normal(phrase)) for p in (pub._API, pub._DATA, pub._LAW))
    ):
        return ""
    anchors = _steps(spec)
    words = {w for w in pub._words(phrase) if not pub._BROAD.search(w)}
    common = words.intersection(anchors)
    novel = words.difference(pub._words(spec["query"]))
    if (
        not common
        or not novel
        or not any(len(term) >= 3 for term in common)
        or any(words <= set(pub._words(query)) for query in used)
    ):
        return ""
    return phrase


def narrow_stage(spec, peers, used):
    """Look up the actual operation on its system without assuming the outcome.

    Some systems document a workflow under its menu name only. Require both
    the system class and the operation in one approved pivot or query.
    """
    anchors = _steps(spec)
    if len(anchors) < 2:
        return ""
    for seed in [spec, *peers]:
        if not pub._compatible(spec, seed) or not pub._operation_seed(seed):
            continue
        pivot = seed.get("searchPivot") or {}
        if pivot.get("target"):
            continue
        for phrase in (seed["query"], pivot.get("alternative", "")):
            words = pub._words(phrase)
            systems = [
                w
                for w in words
                if w not in anchors
                and re.fullmatch(
                    r"[\u3400-\u9fff]{2,12}(?:系统|软件|平台|终端)|[a-z]{3,15}(?:ware|desk|suite)",
                    w,
                )
            ]
            shared = [w for w in anchors if w in words]
            if (
                len(systems) != 1
                or not shared
                or shared[0] not in pub._words(seed["query"])
            ):
                continue
            focus = f"{systems[0]} {shared[0]}"
            query = focus + (
                " 帮助中心" if spec["language"] == "zh" else " help center"
            )
            if any(pub._key(query) <= pub._key(q) for q in used):
                continue
            try:
                public_search_phrase(query)
            except ValueError:
                continue
            return query
    return ""


def _covered(articles, terms, blocked):
    """Account for actions in the acquired body, not just the page title."""
    covered: set[str] = set()
    for row in articles:
        host, reference = search_quality._location(row)
        if (
            not host
            or not reference
            or restricted(row["url"], blocked)
            or not search_quality.issuer_page(row, _normal(row.get("title", "")[:512]))
        ):
            continue
        text = _normal(row.get("text", "")[:32000])
        for offset in range(0, len(text), 180):
            window = text[offset : offset + 360]
            if _CONTROLS.search(window) and not search_terms._UNSAFE.search(window):
                covered.update(w for w in terms if pub._contains(window, w))
    return covered


def directions(spec, candidates, articles, blocked, used):
    """Route a missing operational facet to a different observed issuer.

    Only whole words already in this approved public query and its focus
    are used. The calling scope has validated question, market, access,
    authority and the search history. No navigation or link extraction.
    """
    terms = _steps(spec)
    if len(terms) < 2 or not _terms(terms[0]).isdisjoint(_terms(terms[1])):
        return
    covered = _covered(articles, terms, blocked)
    if covered.issuperset(terms):
        return
    avoid = pub.tried_owners(used, blocked)
    avoid.update(
        pub._owner(host) for a in articles if (host := search_quality._location(a)[0])
    )
    choices = []
    for lead in candidates:
        if lead.get("sourceId") != "web":
            continue
        parts = list(search_terms._windows([lead], [], blocked, require_issuer=True))
        if not parts:
            continue
        host, primary, _, _ = parts[0]
        if not primary or pub._owner(host) in avoid:
            continue
        # Require controls within the same small record window. Don't pool
        # independent results or join a document index with unrelated pages.
        for i, (_, _, line, _) in enumerate(parts):
            related = [w for w in terms if pub._contains(line, w)]
            if not related or not set(related) - covered:
                continue
            local = " ".join(p[2] for p in parts[max(0, i - 1) : i + 2])[:540]
            if not _CONTROLS.search(local):
                continue
            pair = [w for w in terms if pub._contains(local, w)]
            if not pair or not set(pair) - covered:
                continue
            if len(pair) < 2:
                # A single everyday verb cannot identify a new issuer. Permit
                # an unambiguous compound item only with both a constraint and
                # a control, and a previously witnessed companion step.
                word = pair[0]
                if (
                    not re.fullmatch(r"[\u3400-\u9fff]{4,16}", word)
                    or not scenario_fit._BOUNDARY.search(local)
                    or not (
                        search_quality._ACTION.search(local)
                        or scenario_fit._INSTRUCTION.search(local)
                    )
                    or not any(
                        pub._contains(_normal(a.get("title", "")), w)
                        for a in articles
                        for w in terms
                        if w != word
                    )
                ):
                    continue
            body = " ".join(pair)
            try:
                public_search_phrase(body)
            except ValueError:
                continue
            choices.append(
                ((-len(set(pair) - covered), -len(pair)), f"site:{host} {body}")
            )
    for query in dict.fromkeys(q for _, q in sorted(choices, key=lambda c: c[0])):
        yield "publisher", query, ""
