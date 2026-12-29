"""Select a complementary record within one approved web search.

Only the public query and discovery fields are visible here. A reported rate,
an example and a restriction are different reasons to inspect an original.
None is a finding, a stance, a reason to stop or an admission override.
"""

import re

from need2code.compat import utf16_length
from need2code.sources.search_priority import (
    _DOWNLOAD,
    _GENERIC,
    _INDEX,
    _PROMOTION,
    _normal,
    _terms,
)

from . import search_quality
from .publisher_discovery import _owner

_FRACTION = re.compile(
    r"分母|除以|每百|每千|\d+\s*/\s*\d+|\b(?:denominator|divided by|per (?:100|thousand))\b"
)
_COMPARE = re.compile(
    r"对照|同比|前后|相比|试验|对比|\b(?:control group|versus|compared|before and after|trial)\b"
)
_CONCURRENT = re.compile(
    r"同期|同时(?:上线|引入|调整)|混杂|季节性|构成变化|\b(?:confound\w*|seasonal\w*|co-intervention|concurrent\w*)\b"
)
_LIMIT = re.compile(
    r"不含|除外|不包括|仅限|只(?:能|显示)|不可见|查不到|未计入|不显示|移除|不同步|取决于|\b(?:excludes?|except|limited to|not (?:included|visible|recorded)|missing from)\b"
)
_RIVAL = re.compile(
    r"反例|无效|反而|仍(?:未|然|会)|未(?:改善|下降|减少)|不降反升|\b(?:despite|unchanged|worse|no (?:change|improvement))\b"
)
_EXAMPLE = re.compile(
    r"假设|虚构|举例|例如|示例|\b(?:hypothetical|fictional|example|illustration)\b"
)
_NUMBER = re.compile(
    r"\d+(?:\.\d+)?\s*(?:%|笔|单|次|人|例|\b(?:cases|events|orders)\b)"
)
_TARGETS = {
    "comparison": {"paired", "denominator", "concurrent", "contrary"},
    "outcome": {"paired", "denominator", "exclusion"},
    "confounding": {"concurrent", "exclusion"},
    "challenge_test": {"contrary", "exclusion", "paired", "denominator"},
    "event_chain": {"exclusion", "contrary"},
    "applicability": {"exclusion"},
}


def _markers(text):
    signals = set()
    if _FRACTION.search(text):
        signals.add("denominator")
    if _LIMIT.search(text):
        signals.add("exclusion")
    if _CONCURRENT.search(text):
        signals.add("concurrent")
    if not _EXAMPLE.search(text):
        if _COMPARE.search(text) and len(_NUMBER.findall(text)) >= 2:
            signals.add("paired")
        if _RIVAL.search(text):
            signals.add("contrary")
    return signals


def _anchors(pivot):
    words = _GENERIC.sub(" ", _normal(pivot["focus"])).split()
    return [_terms(w) for w in words if _terms(w)][:3]


def _local(anchors, text):
    terms = _terms(text)
    return (
        len(anchors) >= 2
        and anchors[0] <= terms
        and any(a.isdisjoint(anchors[0]) and a <= terms for a in anchors[1:])
    )


def prefer_alternative(pivot, choices):
    """Try a discriminating, already approved alternative before a generic fallback."""
    target = _TARGETS.get(pivot.get("target"))
    alternate = pivot["alternative"]
    if not target or not alternate or not (_markers(_normal(alternate)) & target):
        yield from choices
        return
    first = next(choices, None)
    if not first:
        return
    _, query, _ = first
    if (
        first[0] in {"scene", "focus"}
        and len(alternate.encode()) <= len(query.encode())
        and utf16_length(alternate) <= utf16_length(query)
        and _local(_anchors(pivot), _normal(alternate))
        and not _markers(_normal(query)) & target
    ):
        yield "alternative", alternate, ""
        yield first
        yield from (x for x in choices if x[0] != "alternative")
    else:
        yield first
        yield from choices


_DISCREPANCY = re.compile(
    r"差额|不一致|对不上|未同步|过期|断裂|漏记|重复录入|权限变更|"
    r"\b(?:discrepanc\w*|mismatch\w*|unmatched|duplicates?|unrecorded|outage)\b"
)


def _signals(row, anchors):
    title = _normal(row.get("title", "")[:512])
    snippet = row.get("snippet", "")[:1800]
    signals: set[str] = set()
    protected = False
    if (
        _PROMOTION.search(title + " " + _normal(snippet))
        or _DOWNLOAD.search(title)
        or _INDEX.search(title)
    ):
        return signals, True
    # Never combine a topic in the title with unrelated numbers in the body.
    for part in (title, *snippet.splitlines()):
        text = re.sub(r"https?://\S+", "", _normal(part))
        for offset in range(0, len(text), 120):
            window = text[offset : offset + 240]
            # A competing failure mechanism may describe just one side of
            # the comparison. Protect it even without the full query phrase.
            if (
                _DISCREPANCY.search(window)
                or _LIMIT.search(window)
                or _RIVAL.search(window)
                or search_quality._ACCOUNT.search(window)
                or search_quality._NEGATIVE.search(window)
                or search_quality._STUDY.search(window)
                or _NUMBER.search(window)
            ):
                protected = True
            if _local(anchors, window):
                signals.update(_markers(window))
    return signals, protected


def complement(seed, available, candidates):
    """Preserve the first pick, strong eligibility and issuer diversity."""
    pivot = seed.get("searchPivot") or {}
    target = _TARGETS.get(pivot.get("target", ""))
    if not target or len(available) < 3:
        return available
    anchors = _anchors(pivot)
    if len(anchors) < 2:
        return available
    leads: dict[str, dict] = {}
    for row in candidates[:6]:
        if row.get("sourceId") == "web":
            leads.setdefault(row["url"], row)
    if any(s["url"] not in leads for s in available):
        return available
    first, second, *_ = [leads[s["url"]] for s in available]
    known, _ = _signals(first, anchors)
    existing, protected = _signals(second, anchors)
    if existing or protected:
        return available
    owner = _owner(search_quality._location(first)[0])
    if not owner:
        return available
    winner, best = 1, 0
    for index, spec in enumerate(available[2:], 2):
        row = leads[spec["url"]]
        host, _ = search_quality._location(row)
        if not host or _owner(host) == owner:
            continue
        signals, _ = _signals(row, anchors)
        novel = (signals & target) - known
        if not novel:
            continue
        score = 2 if novel & {"paired", "contrary"} else 1
        if score > best:
            winner, best = index, score
    if winner == 1:
        return available
    return [
        available[0],
        available[winner],
        *available[1:winner],
        *available[winner + 1 :],
    ]
