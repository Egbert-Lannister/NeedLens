"""Rank partial process evidence within an authorized reading window.

Hints name original refs only. A match cannot select a claim, certify its
issuer, change its role or reduce the set of excerpts that must be reviewed.
"""

import re
from urllib.parse import urlsplit

from need2code.sources.search_priority import _GENERIC

from . import passage_focus, scenario_fit, search_quality
from .reading_priority import _URL, _normalize, _terms

INSTRUCTION = (
    "Read every ref. Preserve firsthand findings, replication and counterevidence. "
    "For an open question also keep ONE novel, relevant step or boundary from "
    "the operator's own records or product instructions (issuer_record), or a "
    "firsthand constraint (constraint). A partial answer about what can be "
    "observed, missed or done is useful context even without the outcome, "
    "other steps or an exact match to contextQuestion. State only the local "
    "fact with its conditions; put unresolved links in limitations. "
    "Questions and prior topics are not evidence. Skip generic advice, "
    "third-party recipes, repetition, wrong settings and simulations unless "
    "simulation itself is studied. Use claims: [] when none apply."
)

_SCOPE = re.compile(
    r"仅(?:能|可|有|限)|只能|所有|各自|范围|不含|不包括|除外|不同|不一样|分别|当前|跨设备|"
    r"\b(?:only|each|excludes?|except|per|across|local|scope|limited to)\b"
)
_VISIBILITY = re.compile(
    r"保留|删除|移除|清空|隐藏|同步|不显示|不可见|查不到|丢失|消失|留存|存储|"
    r"\b(?:retain\w*|remov\w*|delet\w*|expire\w*|sync\w*|hidden|visible|missing)\b"
)
_RECORD = re.compile(
    r"记录|明细|汇总|统计|报表|数据|日志|凭证|单据|历史|清单|字段|"
    r"\b(?:records?|reports?|history|logs?|entries|fields?|totals?|counts?|data)\b"
)
_FACETS = {
    "coverage": _SCOPE,
    "visibility": _VISIBILITY,
    "record": _RECORD,
    "condition": scenario_fit._BOUNDARY,
    "status": scenario_fit._TRANSITION,
    "verification": scenario_fit._CHECK,
    "transfer": passage_focus._TRANSFER,
}


def _facets(text):
    return {k for k, pattern in _FACETS.items() if pattern.search(text)}


def manual_route(item, title):
    """A knowledge base can share a publisher's blog host. Ignore query strings."""
    host, reference = search_quality._location(item)
    if not host:
        return False
    path = urlsplit(item["url"]).path.casefold()
    if re.search(
        r"(?:^|[./])(?:forums?|community|discussions?|posts?|login|signin|signup|register)(?:[./]|$)",
        host + path,
    ):
        return False
    if re.fullmatch(r"/(?:kb|knowledge-base)/[\w-]+(?:/[\w-]+)*/?", path):
        return True
    return reference and search_quality.issuer_page(item, title)


def record_boundaries(line):
    if not _RECORD.search(line):
        return set()
    return _facets(line) & {"coverage", "visibility", "condition"}


def configuration(item, windows, setting, targets):
    """Recognize a control in an already eligible product walkthrough.

    A setting, record and its restriction must occur together. Do not use
    this to admit a page previously rejected for audience, topic or access.
    """
    host, _ = search_quality._location(item)
    title = _normalize(item.get("title") or "")
    if (
        not host
        or not (setting & _topic(title))
        or not search_quality.issuer_page(item, title)
    ):
        return False
    if not any(term in title for term in targets):
        return False
    return any(
        scenario_fit._INSTRUCTION.search(line)
        and scenario_fit._BOUNDARY.search(line)
        and _RECORD.search(line)
        and (_VISIBILITY.search(line) or _SCOPE.search(line))
        for passage, _ in windows
        for line in passage_focus._SENTENCE.split(passage)
    )


def _topic(text):
    return _terms(_GENERIC.sub(" ", _normalize(text)))


def priority_refs(work, tasks, prior):
    """Prefer a new observable boundary to repeated vocabulary or navigation.

    Use only tasks already scoped to this question, source and market. Score
    each line separately so that unrelated sections cannot donate a condition.
    A verified topic is a soft penalty, never a reason to reject replication.
    """
    target = _topic(work["hypothesis"]["question"])
    for task in tasks:
        pivot = task.get("searchPivot") or {}
        target.update(_topic(pivot.get("focus") or task.get("query", "")))
        target.update(_topic(task["expectedInformation"]))
    covered = _normalize(" ".join(prior["backgroundTopics"])).replace("_", " ")
    known = _terms(covered)
    seen = _facets(covered)
    scores: dict[str, tuple[int, int, int, int]] = {}
    for passage in work["passages"]:
        body = _URL.sub(" ", passage_focus._LINK.sub(" ", _normalize(passage["quote"])))
        for line in body.splitlines():
            hits = _terms(line) & target
            if not hits:
                continue
            facets = _facets(line)
            if len(facets) < 2 and not (
                facets and scenario_fit._INSTRUCTION.search(line)
            ):
                continue
            score = (
                len(facets - seen),
                len(facets),
                len(hits - known),
                len(hits),
            )
            ref = passage["ref"]
            if ref not in scores or scores[ref] < score:
                scores[ref] = score
    if len(work["passages"]) <= 1 or not scores:
        return []
    best = max(scores.values())
    refs = [ref for ref, score in scores.items() if score == best]
    return refs if len(refs) < len(work["passages"]) else []
