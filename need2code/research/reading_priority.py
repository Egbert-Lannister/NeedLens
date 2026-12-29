"""Deterministic priority for already eligible original passages.

These signals are for scheduling only. Neither lexical overlap nor a possible
counterexample is a finding, and the original text is never rewritten.
"""

import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass

from .identity import bound_hash, text_hash

_HAN = re.compile(r"[\u3400-\u9fff]+")
_WORDS = re.compile(r"[^\W_]{2,}")
_URL = re.compile(r"https?://[^\s)\]，。！？]+")
_STOP = {
    "about",
    "and",
    "are",
    "can",
    "could",
    "did",
    "does",
    "for",
    "from",
    "had",
    "has",
    "have",
    "how",
    "into",
    "its",
    "more",
    "not",
    "one",
    "our",
    "should",
    "than",
    "that",
    "the",
    "their",
    "there",
    "these",
    "this",
    "was",
    "were",
    "what",
    "when",
    "where",
    "whether",
    "which",
    "who",
    "why",
    "will",
    "with",
    "would",
    "you",
    "your",
    "research",
    "evidence",
    "public",
    "sources",
    "question",
    "answer",
    "report",
    "这个",
    "这些",
    "能否",
    "是否",
    "有何",
    "什么",
    "怎么",
    "如何",
    "他们",
    "有没有",
    "以及",
    "可以",
    "需要",
    "还有",
    "已经",
    "真的",
    "哪些",
    "还是",
    "用户",
    "公开",
    "来源",
    "研究",
    "问题",
    "证据",
    "资料",
    "检索",
    "中文",
    "即使",
    "可能",
    "导致",
}
# A reason to inspect a passage, not a stance classification. Match near a
# topic term so an unrelated disclaimer does not promote an entire article.
_CONTRAST = re.compile(
    r"并未|并非|并不|(?<!有)没有|不再|不需要|未必|反而|相反|无效|却|仍然|仍会|失败|不如|"
    r"\b(no|never|not|despite|instead|unchanged|worse|failed|without|still)\b|n['’]t\b"
)


def _terms(text):
    tokens = set(_WORDS.findall(_HAN.sub(" ", text)))
    for word in _HAN.findall(text):
        tokens.update(word[i : i + 2] for i in range(len(word) - 1))
    return tokens - _STOP


def _normalize(value):
    return unicodedata.normalize("NFKC", value).casefold()


def passage_digest(unit):
    text = _normalize("".join(p["quote"] for p in unit["passages"]))
    return text_hash(" ".join(_URL.sub(" ", text).split()))


@dataclass(frozen=True, slots=True)
class _Candidate:
    key: str
    scope: str
    evidence: str
    independent: str
    digest: str
    project: bool
    core: bool
    counter: bool
    direct: bool
    score: int


def _coverage(terms, query, weight):
    # Count distinct matches only. A long question need not be repeated in full.
    return weight * min(5, len(terms & query)) // max(1, min(5, len(query)))


def _compute_features(plan, materials, units):
    """Precompute once per authorized all_works enumeration, never across runs."""
    objective = _normalize(plan["objective"])
    goal = _terms(objective)
    # Keep all questions and follow-up constraints. Separately consider only
    # the questions so trailing instructions cannot dominate topical overlap.
    clauses = objective.split("?")
    focus = _terms(" ".join(clauses[:-1])) or goal
    originals = {item["id"]: item for item in materials}
    scopes = {
        (h["id"], bound_hash(m)): (
            bound_hash({"hypothesis": h, "market": m}),
            _terms(_normalize(h["question"])),
        )
        for h in plan["hypotheses"]
        for m in plan["markets"]
    }
    # all_works enumerates all eligible scopes for one original together.
    # Later originals cannot reuse its window terms or contrast sentences.
    current = None
    windows: dict[int, tuple[set[str], list[set[str]], str]] = {}
    result = []
    for unit in units:
        item = originals[unit["evidenceId"]]
        if item["kind"] == "search_snippet":
            continue
        if current != item["id"]:
            windows.clear()
            current = item["id"]
        location = unit["start"]
        if location not in windows:
            text = _normalize("".join(p["quote"] for p in unit["passages"]))
            body = _URL.sub(" ", text)
            terms = _terms(body)
            contrast = [
                _terms(sentence)
                for sentence in re.split(r"[。！？.!?;；\n]+", body)
                if _CONTRAST.search(sentence)
            ]
            windows[location] = (
                terms,
                contrast,
                text_hash(" ".join(body.split())),
            )
        terms, contrast, digest = windows[location]
        hypothesis = unit["hypothesis"]
        scope, question = scopes[hypothesis["id"], bound_hash(unit["market"])]
        topic = goal | question
        matches = terms & topic
        # No title-only admission. Short project feedback can still be useful
        # with just one matching phrase, even for a long multi-part question.
        project = item["sourceId"] in {"manual", "survey"} or item.get("method") in {
            "existing_page_import",
            "existing_project_import",
        }
        if not terms or (not project and not matches):
            continue
        if not project and len(matches) < 2 and len(topic) > 3 and len(question) > 1:
            continue
        anchors = focus | (question & goal)
        score = (
            _coverage(terms, question, 50)
            + _coverage(terms, anchors, 30)
            + _coverage(terms, goal, 10)
        )
        # Weakly connected material can still fill an untouched scope. It
        # should not crowd out original feedback or keep a scope open on its
        # own. A short submission can be meaningful despite using synonyms.
        if not project and len(anchors) >= 5 and len(terms & anchors) < 2:
            score //= 3
        # Incidental negation in a long or off-topic post is not enough to
        # reopen a covered question. Require overlap in the very same sentence.
        counter = (
            any(
                len(sentence & question) >= min(2, len(question))
                and len(sentence & anchors) >= min(2, len(anchors))
                for sentence in contrast
            )
            and score >= 45
        )
        result.append(
            _Candidate(
                unit["key"],
                scope,
                item["id"],
                item["independentKey"],
                digest,
                project,
                hypothesis["importance"] == "core",
                counter,
                bool(hypothesis.get("requiresDirectFeedback"))
                and (
                    item["kind"] == "survey"
                    or item.get("metadata", {}).get("directFeedbackVerified") is True
                ),
                score + 10 * counter,
            )
        )
    return tuple(result)


features = _compute_features


def include_read_reply(features, unit, scope, doc):
    """Include the actual read in next-round novelty and source accounting."""
    if any(feature.key == unit["key"] for feature in features):
        return features
    return (
        *features,
        _Candidate(
            key=unit["key"],
            scope=scope,
            evidence=unit["evidenceId"],
            independent=doc["independentKey"],
            digest=passage_digest(unit),
            project=False,
            core=unit["hypothesis"]["importance"] == "core",
            counter=False,
            direct=False,
            score=0,
        ),
    )


def rank(
    plan,
    materials,
    units,
    *,
    admitted=(),
    sufficient=(),
    feedback_seen=(),
    features=None,
):
    """Return a replayable priority order. The caller decides how far to read.

    A score of 0..100 measures topic overlap, not evidence sufficiency. Suppress
    covered questions only after their review, preserving possible challenges.
    """
    candidates = (
        _compute_features(plan, materials, units) if features is None else features
    )
    used, covered, feedback = set(admitted), set(sufficient), set(feedback_seen)
    previous = [row for row in candidates if row.key in used]
    seen = {row.digest for row in previous}
    sources = Counter(row.independent for row in previous)
    scopes = Counter(row.scope for row in previous)
    lanes = Counter((row.scope, row.project) for row in previous)
    grouped = defaultdict(list)
    for row in candidates:
        if row.digest not in seen and (
            row.scope not in covered
            or row.counter
            or row.project
            or (row.direct and row.scope not in feedback)
        ):
            grouped[row.digest].append(row)

    # Each distinct window competes for the most relevant eligible question.
    # Assign stronger matches first and spread comparable ones across gaps.
    ranked = []
    for group in sorted(grouped.values(), key=lambda rows: -max(r.score for r in rows)):
        row = max(
            group,
            key=lambda r: (
                r.score
                + 15 * (not scopes[r.scope])
                + 25 * (r.direct and r.scope not in feedback),
                -scopes[r.scope],
                r.core,
                r.project,
            ),
        )
        lane = (row.scope, row.project)
        repeated = bool(sources[row.independent])
        needed = row.direct and row.scope not in feedback
        reason = (
            "possible_counterevidence"
            if row.counter
            else "required_direct_feedback"
            if needed
            else "project_material"
            if row.project
            else "additional_passage"
            if repeated
            else "scope_coverage"
            if not scopes[row.scope]
            else "independent_source"
        )
        priority = (
            row.score == 0 or (row.score < 30 and not row.project),
            not needed,
            repeated,
            lanes[lane],
            not row.core,
            not row.counter,
            scopes[row.scope],
            -row.score,
        )
        ranked.append(
            (
                priority,
                {
                    "key": row.key,
                    "scope": row.scope,
                    "evidenceId": row.evidence,
                    "independentKey": row.independent,
                    "project": row.project,
                    "counter": row.counter,
                    "direct": row.direct,
                    "needed": needed,
                    "score": row.score,
                    "reason": reason,
                },
            )
        )
        scopes[row.scope] += 1
        sources[row.independent] += 1
        lanes[lane] += 1
    # Interleave direct feedback and public originals. A high-volume platform
    # cannot bury all the short project submissions, or vice versa.
    ranked.sort(key=lambda pair: pair[0])
    from_project = [r for _, r in ranked if r["project"]]
    external = [r for _, r in ranked if not r["project"]]
    interleaved = []
    for index in range(max(len(from_project), len(external))):
        if index < len(from_project):
            interleaved.append(from_project[index])
        if index < len(external):
            interleaved.append(external[index])
    return interleaved
