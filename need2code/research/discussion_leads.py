"""Spend discovery slots on useful leads, never infer stance from snippets."""

import re

from . import discussion_budget, scenario_fit
from .reading_priority import _normalize, _terms
from .search_quality import _ACCOUNT, _NEGATIVE, _STUDY
from .source_profile import github_target

THREAD_SOURCES = {"v2ex", "reddit", "discourse", "hackernews", "stackoverflow"}
_RECORD = re.compile(
    r"技术规范|规格|设计文档|验收标准|故障复盘|事故报告|重现步骤|复现步骤|"
    r"\b(?:specification|design doc(?:ument)?|acceptance criteria|incident report|"
    r"postmortem|steps to reproduce)\b"
)


def prioritize(plan, parent, specs, result):
    """Rank validated original requests. Preserve non-threads and opaque hits.

    One fragmentary lead may earn a look when no better lead exists, if it
    describes a specific primary record for a matching actor or subject.
    """
    hits = {item["url"]: item for item in result["candidates"]}
    actors = scenario_fit.specific_actors(_terms(_normalize(plan["targetUsers"])))
    query = _terms(_normalize(parent["query"]))
    ranked = []
    for spec in specs:
        url = spec["url"]
        hit = hits.get(url, {})
        title = discussion_budget._plain(hit.get("title") or "")
        snippet = discussion_budget._plain(hit.get("snippet") or "")
        text = (title + " " + snippet).strip()
        thread = parent["sourceId"] in THREAD_SOURCES or github_target(url)
        fit = (
            discussion_budget.relevant(plan, parent, text) if thread and text else None
        )
        terms = _terms(text)
        record = bool(_RECORD.search(text))
        if fit is None:
            score = 2
        elif fit:
            firsthand = (
                record
                or _STUDY.search(text)
                or _ACCOUNT.search(text)
                or discussion_budget._OBSERVATION.search(text)
            )
            challenge = parent.get("intent") == "challenge" and _NEGATIVE.search(text)
            score = 3 + bool(firsthand) + bool(challenge) + bool(_terms(title) & query)
        elif (
            (
                record
                and terms & (actors | query)
                and scenario_fit._BOUNDARY.search(text)
            )
            or not snippet
            and terms & query
        ):
            score = 1
        else:
            score = 0
        ranked.append((score, spec))
    ranked.sort(key=lambda pair: -pair[0])
    low_signal = {
        spec["url"]
        for i, (score, spec) in enumerate(ranked)
        if not score or (score == 1 and i > 0)
    }
    return [spec for _, spec in ranked], low_signal
