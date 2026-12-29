"""Decide whether to spend another source call on a discovered discussion.

This is a local scheduling hint. It does not discard a collected original,
decide its stance, or claim the unvisited remainder is empty.
"""

import re

from need2code.sources.search_priority import _CHALLENGE, _EXPERIENCE, _GENERIC

from . import scenario_fit
from .reading_priority import _URL, _normalize, _terms
from .search_quality import _ACCOUNT, _NEGATIVE, _STUDY

_OBSERVATION = re.compile(
    r"\d+(?:[.,]\d+)?\s*(?:%|次|件|例|人|天|小时|分钟|秒|个|笔|条|"
    r"(?:cases?|times?|days?|hours?|minutes?|seconds?|out of)\b)"
    r"|实测|复现|实际发生|我们发现|我们遇到|记录显示|"
    r"\b(?:observed|measured|reproduced|detected|reports? show)\b"
)
PAUSED = "本页未发现与研究问题相关的新讨论线索，已暂停自动翻页并保留续读位置。"


def _plain(text):
    return " ".join(_URL.sub(" ", _normalize(text)).split())


def relevant(plan, spec, text, *, reply=False):
    """Look for locally connected query facets, favoring the assigned question.

    A topical question can justify sampling its replies. Further pages need
    specific observations, counterexamples or constraints in the replies.
    Return None when there is no meaningful query to compare.
    """
    pivot = spec.get("searchPivot") or {}
    query = _normalize((spec.get("query") or "") + " " + pivot.get("focus", ""))
    query = re.sub(r"\b(?:site|filetype):\S+", " ", query)
    query = _EXPERIENCE.sub(" ", _GENERIC.sub(" ", query))
    groups = {
        frozenset(terms)
        for word in re.findall(r"[^\W_]{2,}", query)
        if (terms := _terms(word))
    }
    if not groups:
        return None
    topic = frozenset.union(*groups)
    question = _terms(
        _normalize(
            " ".join(
                h["question"]
                for h in plan["hypotheses"]
                if h["id"] in spec["hypothesisIds"]
            )
        )
    )
    anchors = topic & question or topic
    setting = (
        scenario_fit.specific_actors(_terms(_normalize(plan["targetUsers"])) & question)
        - topic
    )
    body = _plain(text)
    for start in range(0, len(body), 160):
        window = body[start : start + 240]
        terms = _terms(window)
        hits = topic & terms
        if not hits & anchors:
            continue
        complete = [group for group in groups if group <= hits]
        anchored = [group for group in complete if group & anchors]
        paired = any(a.isdisjoint(b) for a in anchored for b in complete)
        if not reply and (paired or hits == topic):
            return True
        # The approved setting can restore a shortened event name. Replies
        # to a topical thread may omit context already given by its root.
        if not ((reply and anchored) or terms & setting):
            continue
        if (
            _OBSERVATION.search(window)
            or _ACCOUNT.search(window)
            or _STUDY.search(window)
            or _CHALLENGE.search(window)
            or _NEGATIVE.search(window)
            or scenario_fit._DIAGNOSIS.search(window)
            or scenario_fit._BOUNDARY.search(window)
        ):
            return True
    return False


def pause_reason(state, plan, spec, result, previous, *, reply):
    """Keep direct requests, retry handling and non-comment cursors untouched."""
    from . import delivery_policy

    if (
        spec["kind"] != "extract"
        or spec.get("checkpointId")
        or spec.get("includeComments")
        or spec.get("urls")
        or result.get("retryAfterMs")
        or result.get("error")
        or result["status"] not in ("partial", "empty", "available")
        or result["continuation"].get("phase") not in ("replies", "threads")
        or not delivery_policy.enabled(state)
        or state["deliveryPolicy"]["config"]["analysisProfile"]
        not in delivery_policy.DISCUSSION_VERSIONS
        or any(t["id"] == spec["id"] for t in plan["tasks"])
    ):
        return None
    page = result.get("evidence", [])
    if not page or any(item["kind"] != "discussion" for item in page):
        return None
    seen = {
        _plain(item["text"])
        for item in previous
        if item["kind"] == "discussion"
        and item["sourceId"] == spec["sourceId"]
        and item.get("canonicalUrl", item.get("url")) == spec["url"]
    }
    for item in page:
        if _plain(item["text"]) in seen:
            continue
        # Repeated thread titles must not keep unrelated comments alive.
        text = item["text"] if reply else item.get("title", "") + " " + item["text"]
        if relevant(plan, spec, text, reply=reply) is not False:
            return None
    return PAUSED
