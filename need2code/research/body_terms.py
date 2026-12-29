"""Pure disclosure screen for reviewed public web passages.

The query coordinator separately verifies the source receipt, approval, active
batch and trigger. This module cannot authorize a search. It releases no open
class text, even when copied identically by both reviewers. Eligible words are
restricted to existing generic labels and closed relationship markers. These
markers do not classify evidence, infer a mechanism or resolve a gap.
"""

import re
import unicodedata

from need2code.compat import utf16_length, utf16_slice
from need2code.sources.search_priority import _GENERIC, _normal

from . import contrast_search, primary_leads, scenario_fit, search_terms
from .plans import normalized

# Only finite patterns, with literal words in the patterns themselves. Never
# include inferred topics, entity names, arbitrary suffixes or wildcard captures.
_PUBLIC = (
    contrast_search._LIMIT,
    contrast_search._RIVAL,
    contrast_search._COMPARE,
    primary_leads._FAILURE,
    scenario_fit._BOUNDARY,
    scenario_fit._OPEN,
    scenario_fit._TRANSITION,
    search_terms._FIELD,
)


def _safe(value):
    return (
        bool(value)
        and not search_terms._UNSAFE.search(_normal(value))
        and all(
            ch in "\n\r\t" or not unicodedata.category(ch).startswith("C")
            for ch in value
        )
    )


def _edge(text, at, anchors, *, left):
    side = text[:at] if left else text[at:]
    if not side:
        return True
    ch = side[-1] if left else side[0]
    if ch.isspace() or unicodedata.category(ch).startswith("P"):
        return ch not in "_-@/"
    # No split inside a CJK string except at a whole, already public anchor.
    return (
        side.endswith(anchors) if left else side.startswith(anchors)
    ) and "\u3400" <= ch <= "\u9fff"


def _occurrences(text, anchors):
    """Keep whole expressions. Return the offsets to reject clipped witnesses."""
    found: set[tuple[str, int, int]] = set()
    for pattern in _PUBLIC:
        for match in pattern.finditer(text):
            term = match[0]
            if (
                any(word not in pattern.pattern for word in term.split())
                or search_terms._FILLER.fullmatch(term)
                or _GENERIC.fullmatch(term)
                or not re.fullmatch(
                    r"[a-z]+(?: [a-z]+){0,2}|[\u3400-\u9fff]{2,10}", term
                )
                or not _edge(text, match.start(), anchors, left=True)
                or not _edge(text, match.end(), anchors, left=False)
            ):
                continue
            found.add((term, match.start(), match.end()))
    return [
        (t, i, j)
        for t, i, j in found
        if not any(x <= i and j <= y and (i, j) != (x, y) for _, x, y in found)
    ]


def _pairs(text, anchors):
    """Require the same approved anchor in the sentence containing the term."""
    pairs = set()
    for sentence in re.finditer(r"[^。！？；;.!?\r\n]+", text):
        for term, start, stop in _occurrences(sentence[0], anchors):
            for a in anchors:
                if a in term or term in a:
                    continue
                if a in sentence[0] and (
                    not a.isascii()
                    or re.search(r"\b" + re.escape(a) + r"\b", sentence[0])
                ):
                    pairs.add(
                        (term, a, sentence.start() + start, sentence.start() + stop)
                    )
    return pairs


def matches(
    spec: dict, claim: dict, citation_index: int
) -> tuple[tuple[str, str], ...]:
    """Bind each term to an independent, public anchor in the same witness."""
    if (
        spec.get("sourceId") != "web"
        or spec.get("kind") != "discover"
        or claim.get("hypothesisId") not in spec.get("hypothesisIds", [])
        or claim.get("language") != spec.get("language")
        or normalized(claim.get("region") or "") != normalized(spec.get("region") or "")
        or type(citation_index) is not int
        or citation_index < 0
    ):
        return ()
    try:
        quote = claim["citations"][citation_index]["quote"]
        semantic = claim["semanticReview"]["citations"][citation_index]
        fidelity = claim["quoteFidelity"]["citations"][citation_index]
    except (IndexError, KeyError, TypeError):
        return ()
    if (
        any(
            r.get("citationIndex") != citation_index
            or r.get("audienceFit") not in ("match", "not_required", "uncertain")
            for r in (semantic, fidelity)
        )
        or semantic.get("grounding") not in ("explicit", "qualified")
        or fidelity.get("verdict") != "passed"
        or fidelity.get("effectiveRole") not in ("support", "oppose", "context")
        or fidelity.get("hypothesisFit") not in ("direct", "contextual")
        or not _safe(quote)
        or not _safe(semantic.get("groundedStatement", ""))
    ):
        return ()
    pivot = spec.get("searchPivot") or {}
    focus = pivot.get("focus") or spec["query"]
    anchors = tuple(
        w
        for w in focus.split()
        if len(w) >= 2
        and w.isalpha()
        and not _GENERIC.fullmatch(w)
        and not search_terms._FILLER.fullmatch(w)
        and _safe(w)
    )
    known = _normal(
        " ".join(
            (
                spec["query"],
                focus,
                pivot.get("alternative", ""),
                pivot.get("publisher", ""),
            )
        )
    )
    statement = semantic["groundedStatement"]
    candidates = {(t, a) for t, a, _, _ in _pairs(statement, anchors) if t not in known}
    if not candidates:
        return ()
    literal = _pairs(quote, anchors)
    found: set[tuple[str, str]] = set()
    for span in fidelity.get("quoteSpans", []):
        start, stop = span.get("start"), span.get("end")
        if (
            type(start) is not int
            or type(stop) is not int
            or not 0 <= start < stop <= utf16_length(quote)
            or utf16_slice(quote, start, stop) != span.get("text")
        ):
            return ()
        witness = span["text"]
        # Do not accept a partial word just because a witness starts or ends there.
        offset = len(utf16_slice(quote, 0, start))
        for term, anchor, i, j in _pairs(witness, anchors):
            if (term, anchor) in candidates and (
                term,
                anchor,
                i + offset,
                j + offset,
            ) in literal:
                found.add((term, anchor))
    return tuple(sorted(found))


def terms(spec: dict, claim: dict, citation_index: int) -> tuple[str, ...]:
    """Only a single exact UTF-16 witness and its own semantic statement count."""
    return tuple(sorted({term for term, _ in matches(spec, claim, citation_index)}))
