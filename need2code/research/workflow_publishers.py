"""Locate missing operator records when an item also occurs in other industries.

Query words come only from approved searches for this question and market.
The audience and public headings select those words locally. A site restriction
requires a validated documentation host in the actual discovery window.
"""

from need2code.sources.search_priority import _normal, _terms

from . import publisher_discovery as publishers
from . import search_quality, search_terms
from .plans import public_search_phrase
from .scenario_fit import specific_actors


def _contexts(spec, peers, anchors, question, audience):
    """Find the setting shared with an approved operation, omitting publishers."""
    actors = specific_actors(_terms(_normal(audience)) & _terms(_normal(question)))
    for seed in [spec, *peers]:
        if not publishers._compatible(spec, seed) or not publishers._operation_seed(
            seed
        ):
            continue
        pivot = seed.get("searchPivot") or {}
        words = publishers._words(seed["query"])
        if not words or pivot.get("target"):
            continue
        owner = _normal(pivot.get("publisher", ""))
        focus = publishers._words(pivot.get("focus", ""))
        for word in words:
            # Prefer an industry/population qualifier outside the event itself.
            # Do not let a shared action in targetUsers become the industry.
            if (
                word in focus
                or word in anchors
                or word in owner
                or publishers._BROAD.search(word)
                or publishers._OPERATION.search(word)
                or publishers._WORKFLOW.search(word)
                or search_terms._FIELD.fullmatch(word)
                or not _terms(word) <= actors
                or not any(w in words for w in anchors)
            ):
                continue
            yield word


def directions(spec, peers, question, audience, candidates, articles, blocked, used):
    """Prefer a witnessed operator for a specific step, then discover one.

    Two search results can each match part of a workflow while neither
    documents it in the requested setting. Search by setting and one step
    at a time instead of repeating the entire proposed solution.
    """
    pivot = spec.get("searchPivot") or {}
    if (
        not publishers._operation_seed(spec)
        or spec.get("intent") != "context"
        or spec.get("language") not in ("zh", "en")
        or pivot.get("target")
        or pivot.get("publisher")
    ):
        return
    words = publishers._words(spec["query"])
    anchors = list(
        dict.fromkeys(
            w
            for w in publishers._words(pivot.get("focus", ""))
            if w in words and not publishers._BROAD.search(w)
        )
    )[:2]
    if len(anchors) != 2 or not _terms(anchors[0]).isdisjoint(_terms(anchors[1])):
        return
    settings = dict.fromkeys(_contexts(spec, peers, anchors, question, audience))
    if not settings:
        return
    headings = [
        (host, primary, line)
        for host, primary, line, heading in search_terms._windows(
            candidates, articles, blocked, require_issuer=True
        )
        if heading
    ]
    record = publishers._record(
        spec, pivot, anchors, [line for _, _, line in headings], scene_records=True
    )
    if record not in ("操作手册", "user manual"):
        return
    record = "帮助中心" if spec["language"] == "zh" else "help center"
    avoid = publishers.tried_owners(used, blocked)
    seen = {publishers._key(q) for q in used}
    choices = []
    for setting in settings:
        pairs = {
            step: [
                (host, primary)
                for host, primary, line in headings
                if publishers._contains(line, setting)
                and publishers._contains(line, step)
            ]
            for step in anchors
        }
        if not any(pairs.values()):
            continue
        for i, step in enumerate(anchors):
            if not any(publishers._contains(line, step) for _, _, line in headings):
                continue
            body = f"{setting} {step}"
            probe = {**spec, "searchPivot": {"focus": body, "gapKind": "alternatives"}}
            if not search_quality.assess(
                probe, articles, [], blocked, require_scene=True, require_issuer=True
            )["gap"]:
                continue
            query = f"{body} {record}"
            try:
                public_search_phrase(query)
            except ValueError:
                continue
            matches = pairs[step]
            for host, primary in matches:
                if primary and publishers._owner(host) not in avoid:
                    choices.append(((0, i), ("publisher", f"site:{host} {body}", "")))
            if not any(publishers._key(query) <= key for key in seen):
                # A witnessed pair comes first. Another independently observed
                # step may be described by a different issuer's terminology.
                choices.append(((1 if matches else 2, i), ("explore", query, "")))
    yield from dict.fromkeys(
        choice for _, choice in sorted(choices, key=lambda item: item[0])
    )
