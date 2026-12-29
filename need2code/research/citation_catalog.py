"""Narrow the selectable quotations in a long window without eliding text."""

import re

from need2code.compat import utf16_length

# Prefer a new paragraph after a complete sentence. A table, a heading or a
# run-on paragraph without such a boundary stays one indivisible quotation.
_BREAK = re.compile(r"(?<=[。！？.!?])[\t ]*\r?\n\s*")
_QUALIFIED = re.compile(
    r"但是|然而|除非|例外|仅限|相反|限制|注意|不适用|虚构|假设|模拟|示例|"
    r"\b(?:but|however|except|unless|limitation[s]?|caveat[s]?|instead|"
    r"hypothetical|simulated|fictional|illustrative|example[s]?)\b",
    re.IGNORECASE,
)


def _cut(passage):
    text = passage["quote"]
    if utf16_length(text) < 480 or _QUALIFIED.search(text):
        return None
    # Do not leave a short orphan on either side. These are code point
    # indices for choosing a boundary, never persisted as document offsets.
    points = [
        match.end()
        for match in _BREAK.finditer(text)
        if 100 <= match.end() <= len(text) - 100
    ]
    return min(points, key=lambda p: abs(len(text) - 2 * p), default=None)


def partition(passages):
    """Register disjoint original spans in order, preserving full coverage.

    A claim may need every passage for context or counterevidence. Never
    increase the number of refs past the existing eight-citation contract.
    """
    room = 8 - len(passages)
    cuts: dict[str, int] = {}
    for passage in sorted(passages, key=lambda p: -len(p["quote"])):
        if len(cuts) >= room:
            break
        if cut := _cut(passage):
            cuts[passage["ref"]] = cut
    if not cuts:
        return passages
    result = []
    for p in passages:
        ref = p["ref"]
        if ref not in cuts:
            result.append(p)
            continue
        cut = cuts[ref]
        left, right = p["quote"][:cut], p["quote"][cut:]
        midpoint = p["start"] + utf16_length(left)
        result.extend(
            (
                {**p, "ref": ref + "a", "end": midpoint, "quote": left},
                {**p, "ref": ref + "b", "start": midpoint, "quote": right},
            )
        )
    return result
