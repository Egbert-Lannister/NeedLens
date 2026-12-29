"""Propose missing primary workflow records before user approval.

Only public discovery targets and their checked pivots supply search words.
No raw objective, private material, rationale or fetched text is a vocabulary
source. Operational documents remain context, separate from tests of impact.
"""

import re

from need2code.sources.search_priority import (
    _DOWNLOAD,
    _GUIDE,
    _PROMOTION,
    _normal,
    _terms,
)

from . import publisher_discovery, search_terms
from .plans import public_search_phrase

_ACTION = re.compile(
    r"通知|提醒|确认|录入|登记|签收|审批|移交|交接|同步|复核|分配|"
    r"\b(?:notifications?|alerts?|reminders?|confirm|register|approve|"
    r"handoff|transfer|dispatch|assign|scan|synchroni[sz]e)\b"
)


def _public(phrase):
    try:
        public_search_phrase(phrase)
    except ValueError:
        return False
    return not search_terms._UNSAFE.search(_normal(phrase))


def _manual(task):
    query = _normal(task["query"])
    return bool(search_terms._MANUAL.search(query) or _GUIDE.search(query))


def _restore_focus(task):
    """Insert spaces only for a unique, exact sequence of whole query terms."""
    pivot = task["searchPivot"]
    focus, query = pivot["focus"], task["query"]
    if (
        not re.fullmatch(r"[\u3400-\u9fff]{4,59}", focus)
        or not all(
            _public(s) for s in (query, focus, pivot["publisher"], pivot["alternative"])
        )
        or publisher_discovery._independent(_normal(query))
        or not (
            _manual(task)
            or _ACTION.search(query)
            or publisher_discovery._WORKFLOW.search(query)
            or publisher_discovery._OPERATION.search(query)
        )
    ):
        return ""
    # Count even splits that would subsequently fail the term checks. A
    # shorter prefix and a compound label may have different meanings.
    vocabulary = set(query.split(" "))
    paths: dict[int, list[str] | None] = {0: []}
    for end in range(1, len(focus) + 1):
        for start in range(end):
            word = focus[start:end]
            if start not in paths or word not in vocabulary:
                continue
            prefix = paths[start]
            if prefix is None or end in paths:
                paths[end] = None
                break
            paths[end] = [*prefix, word]
    words = paths.get(len(focus))
    if not words or len(set(words)) != len(words) or len(words) < 2:
        return ""
    spaced = " ".join(words)
    if (
        len(spaced) > 60
        or publisher_discovery._words(spaced) != words
        or any(w in pivot["publisher"] for w in words)
        or not _public(spaced)
    ):
        return ""
    return spaced


def _record_terms(task):
    """Find an event/item pair and an operational lead in the same search."""
    pivot = task.get("searchPivot", {})
    query = task["query"]
    focus = pivot.get("focus", query)
    other = pivot.get("alternative", "")
    if not all(_public(s) for s in (query, focus, other, pivot.get("publisher", ""))):
        return []
    publisher = _normal(pivot.get("publisher", ""))
    words = publisher_discovery._words(query)
    shared = list(
        dict.fromkeys(
            w
            for w in publisher_discovery._words(focus)
            if w in words
            and w not in publisher
            and not publisher_discovery._BROAD.search(w)
            and not publisher_discovery._independent(w)
        )
    )
    if len(shared) < 2:
        return []
    if _manual(task):
        return shared[:4]
    # A backup action must be anchored to the original event or item.
    # A generic topic, study, complaint or unrelated backup is insufficient.
    backup = publisher_discovery._words(other)
    if publisher_discovery._independent(_normal(other)) or not set(shared) & set(
        backup
    ):
        backup = []
    for term in [*(w for w in backup if w not in shared), *shared]:
        if not (
            _ACTION.search(term)
            or publisher_discovery._WORKFLOW.search(term)
            or publisher_discovery._OPERATION.search(term)
        ) or publisher_discovery._BROAD.search(term):
            continue
        matches = [w for w in shared if w != term]
        event = next((w for w in matches if w in backup), None)
        if term in shared:
            return [term, *matches[:2]]
        if event and term not in publisher:
            # Prefer the field's subject to unrelated outcomes or setting names.
            obj = max(
                (w for w in matches if w != event),
                key=lambda w: len(_terms(w) & _terms(term)),
            )
            if _terms(obj) & _terms(term) or obj in backup:
                return [event, obj, term]
    return []


_SYSTEM_STEP = re.compile(
    r"同步|推送|导入|导出|上传|回调|订阅|"
    r"\b(?:sync|synchroni[sz]e|export|import|upload|notify|subscribe|publish|automate)\b"
)
_BY_HAND = re.compile(r"(?:人工|手工|手动)[\u3400-\u9fff]{2,6}|manually [a-z]{3,16}")
_BY_SYSTEM = re.compile(
    r"(?:自动|定时|批量)[\u3400-\u9fff]{2,6}|automatically [a-z]{3,16}"
)
_PROCESS = re.compile(
    r"流程|环节|步骤|记录|清单|\b(?:workflow|steps?|processing|records?)\b"
)
_OTHER_RECORD = re.compile(
    r"经验|体验|调查|访谈|反馈|普查|统计|科研|问卷|公告|法条|条例|判决|"
    r"广告|宣传|推广|营销|排行榜|\b(?:advertising|marketing|promotion|"
    r"experiences?|feedback|interviews?|questionnaires?|polls?|legislation|surveys?)\b"
)


def _workflow_terms(phrase):
    """Use complete original tokens. Neither free text nor synonyms supply words."""
    norm = _normal(phrase)
    if (
        not _public(phrase)
        or _PROMOTION.search(norm)
        or _DOWNLOAD.search(norm)
        or _OTHER_RECORD.search(norm)
        or publisher_discovery._independent(norm)
        or publisher_discovery._DATA.search(norm)
        or publisher_discovery._LAW.search(norm)
    ):
        return []
    accepted = set(publisher_discovery._words(phrase))
    return [
        w
        for w in phrase.split(" ")
        if _normal(w) in accepted and not publisher_discovery._BROAD.search(_normal(w))
    ]


def _step(words, pattern):
    return next((w for w in words if pattern.fullmatch(_normal(w))), None)


def _qualified_step(phrase, words, pattern):
    """Keep the full action including its modifier, even across English words."""
    tokens = phrase.split(" ")
    for i, word in enumerate(tokens):
        if word not in words:
            continue
        if pattern.fullmatch(_normal(word)):
            return word
        if i + 1 < len(tokens) and tokens[i + 1] in words:
            pair = " ".join(tokens[i : i + 2])
            if pattern.fullmatch(_normal(pair)):
                return pair
    return None


def _adjacent(phrase, action, obj):
    padded = f" {phrase} "
    return f" {action} {obj} " in padded or f" {obj} {action} " in padded


def _paths(seed, peers, zh):
    """A manual alternative and a different system action need a shared item."""
    pivot = seed["searchPivot"]
    terms = _workflow_terms(seed["query"])
    focus = _workflow_terms(pivot["focus"])
    # The explicit method, when given, is more informative than an incidental
    # verb naming the larger process. A modifier alone is not a workflow.
    scene = _normal(seed["query"])
    contextual = (
        _PROCESS.search(scene)
        or publisher_discovery._WORKFLOW.search(scene)
        or _ACTION.search(scene)
    )
    manual = _qualified_step(seed["query"], terms, _BY_HAND) if contextual else None
    action = (
        manual
        or _step(terms, _ACTION)
        or next((w for w in terms if _ACTION.search(_normal(w)) and len(w) <= 8), None)
    )
    if not action or not focus:
        return
    for j, other in peers:
        if other is seed or not _workflow_terms(other["query"]):
            continue
        for field, phrase in (
            ("query", other["query"]),
            (
                "searchPivot.alternative",
                other.get("searchPivot", {}).get("alternative", ""),
            ),
        ):
            words = _workflow_terms(phrase)
            operation = _qualified_step(phrase, words, _BY_SYSTEM) or _step(
                words, _SYSTEM_STEP
            )
            if not operation or _normal(operation) == _normal(action):
                continue
            items = [
                w
                for w in focus
                if w in terms
                and w in words
                and w not in (*action.split(), *operation.split())
                and not _ACTION.search(_normal(w))
                and not _SYSTEM_STEP.search(_normal(w))
                and not publisher_discovery._FORM.search(_normal(w))
            ]
            # Shared outcomes or settings are not the item. Disambiguate only
            # if exactly one intact term touches both actions in the queries.
            if len(items) > 1:
                items = [
                    w
                    for w in items
                    if _adjacent(seed["query"], action, w)
                    and _adjacent(phrase, operation, w)
                ]
            if len(items) != 1:
                continue
            subject = items[0]
            if publisher_discovery._API.search(_normal(phrase)) or re.search(
                r"字段|回调|推送|同步|\b(?:sync|fields?|webhooks?)\b", _normal(phrase)
            ):
                record = "接口文档" if zh else "API reference"
            else:
                record = "帮助中心" if zh else "help center"
            yield (
                j,
                field,
                (
                    (operation, subject, record),
                    (action, subject, "操作手册" if zh else "user manual"),
                ),
            )


def _append_record(tasks, i, ids, market, zh, query, pivot, adaptations, *, peer=None):
    if len(tasks) >= 8 or any(
        x["marketId"] == market
        and x["sourceId"] == "web"
        and publisher_discovery._key(query)
        == publisher_discovery._key(x.get("query", ""))
        for x in tasks
    ):
        return False
    name = f"record-{i + 1}"
    while any(x["id"] == name for x in tasks):
        name += "-r"
    tasks.append(
        {
            "id": name,
            "sourceId": "web",
            "kind": "discover",
            "intent": "context",
            "hypothesisIds": ids,
            "marketId": market,
            "query": query,
            "searchPivot": pivot,
            "rationale": "补查业务环节的原始操作记录"
            if zh
            else "Locate the operator's original instructions",
            "expectedInformation": "核对操作、状态与限制，不能据此推断效果"
            if zh
            else "Check actions, states and limits. No inference of impact.",
        }
    )
    adaptations.append(
        {
            "operation": "propose_record_search",
            "path": f"$.plan.tasks[{len(tasks) - 1}]",
            "from": f"$.plan.tasks[{i}]",
            **({"peer": peer} if peer else {}),
        }
    )
    return True


def _scene_word(draft, task, ids):
    """Retain one unambiguous public setting lost when reducing to a pivot.

    Private fields can only veto a word already present in this public query.
    Never send additional words from the audience or hypothesis to search.
    """
    from .scenario_fit import specific_actors

    pivot = task.get("searchPivot") or {}
    excluded = set(
        _normal(pivot.get("focus", "") + " " + pivot.get("publisher", "")).split()
    )
    audience = _normal(draft.get("targetUsers", ""))
    questions = [
        _normal(h["question"]) for h in draft.get("hypotheses", []) if h["id"] in ids
    ]
    if not audience or len(questions) != len(ids):
        return ""
    possible = {
        word
        for word in _workflow_terms(task["query"])
        if _normal(word) not in excluded
        and specific_actors({_normal(word)})
        and not _ACTION.search(_normal(word))
        and all(
            publisher_discovery._contains(s, _normal(word))
            for s in [audience, *questions]
        )
    }
    return possible.pop() if len(possible) == 1 else ""


def _include_scene(draft, seed, ids, query):
    if draft and (word := _scene_word(draft, seed, ids)):
        qualified = f"{word} {query}"
        if (
            _normal(word) not in _normal(query).split()
            and len(qualified) <= 120
            and _public(qualified)
        ):
            return qualified
    return query


def _complement(
    tasks, candidates, languages, adaptations, draft=None, *, peer_scene=False
):
    """Propose at most two complementary lookups, never replacing existing work."""
    initial = len(tasks)
    for i, seed in candidates:
        if seed.get("searchPivot", {}).get("gapKind") != "alternatives":
            continue
        market = seed["marketId"]
        zh = languages[market] == "zh"
        peers = [
            (j, t)
            for j, t in candidates
            if t["marketId"] == market
            and set(t["hypothesisIds"]).intersection(seed["hypothesisIds"])
        ]
        if any(
            _manual(t) or t.get("searchPivot", {}).get("publisher") for _, t in peers
        ):
            continue
        for j, field, pair in _paths(seed, peers, zh):
            ids = [h for h in seed["hypothesisIds"] if h in tasks[j]["hypothesisIds"]]
            # Both tasks already supply the proposed public record. Where
            # the seed omits the setting, retain an unambiguous scene from
            # that same peer. The plan is still subject to review and approval.
            scene = seed
            if (
                peer_scene
                and draft
                and not _scene_word(draft, seed, ids)
                and tasks[j].get("intent") == "support"
                and not tasks[j].get("searchPivot", {}).get("publisher")
                and not seed.get("searchPivot", {}).get("publisher")
            ):
                scene = tasks[j]
            queries = [
                _include_scene(draft, scene, ids, f"{obj} {step} {record}")
                for step, obj, record in pair
            ]
            if not all(_public(q) for q in queries):
                continue
            for n, (step, obj, _) in enumerate(pair):
                if len(tasks) >= min(8, initial + 2):
                    return
                pivot = {
                    "focus": f"{step} {obj}",
                    "gapKind": "alternatives",
                    "publisher": "",
                    "alternative": queries[1] if n == 0 and len(tasks) == 7 else "",
                }
                _append_record(
                    tasks,
                    i,
                    ids,
                    market,
                    zh,
                    queries[n],
                    pivot,
                    adaptations,
                    peer=f"$.plan.tasks[{j}].{field}",
                )
            return


def _shared_manual(draft, candidates, languages, adaptations):
    """Recover a vendor-neutral workflow when brands crowd out the operation."""
    for i, seed in candidates:
        pivot = seed.get("searchPivot", {})
        owner = _normal(pivot.get("publisher", ""))
        if (
            seed["intent"] != "context"
            or not owner
            or pivot.get("target")
            or pivot.get("gapKind") != "alternatives"
            or not _public(owner)
            or not publisher_discovery._contains(_normal(seed["query"]), owner)
        ):
            continue
        market = seed["marketId"]
        terms = set(_workflow_terms(seed["query"])) & set(
            _workflow_terms(pivot["focus"])
        )
        steps = [
            w
            for w in terms
            if _normal(w) not in owner
            and (
                _ACTION.search(_normal(w))
                or publisher_discovery._WORKFLOW.search(_normal(w))
            )
            and not _BY_SYSTEM.search(_normal(w))
        ]
        for j, peer in candidates:
            other = peer.get("searchPivot", {})
            issuer = _normal(other.get("publisher", ""))
            ids = [h for h in seed["hypothesisIds"] if h in peer["hypothesisIds"]]
            if (
                not ids
                or market != peer["marketId"]
                or peer["intent"] != "context"
                or other.get("target")
                or other.get("gapKind") != "alternatives"
                or not issuer
                or owner in issuer
                or issuer in owner
                or not _public(issuer)
                or not publisher_discovery._contains(_normal(peer["query"]), issuer)
            ):
                continue
            shared = [
                w
                for w in steps
                if w in _workflow_terms(peer["query"])
                and w in _workflow_terms(other["focus"])
                and _normal(w) not in issuer
            ]
            if len(shared) != 1:
                continue
            event = shared[0]
            ids = [
                h
                for h in ids
                if not any(
                    p["marketId"] == market
                    and h in p["hypothesisIds"]
                    and _manual(p)
                    and not p.get("searchPivot", {}).get("publisher")
                    and _normal(event) in _normal(p["query"]).split()
                    for _, p in candidates
                )
            ]
            if not ids:
                continue
            focus = _include_scene(draft, seed, ids, event)
            if focus == event:
                focus = _include_scene(draft, peer, ids, event)
            # Bare short verbs such as "sync" or "提交" don't describe a domain.
            if focus == event and (event.isascii() or len(event) < 3):
                continue
            zh = languages[market] == "zh"
            query = focus + (" 帮助中心" if zh else " help center")
            if not _public(query):
                continue
            gap = {
                "focus": focus,
                "gapKind": "alternatives",
                "publisher": "",
                "alternative": "",
            }
            if _append_record(
                draft["tasks"],
                i,
                ids,
                market,
                zh,
                query,
                gap,
                adaptations,
                peer=f"$.plan.tasks[{j}].query",
            ):
                return


def _adjacent_manual(tasks, candidates, languages, adaptations):
    """Expose a complementary record hidden in a workflow's fallback query.

    Preserve complete public terms, including any proposed product name. Never
    guess the issuer from a free-form query or use project text as vocabulary.
    """
    for i, seed in candidates:
        if len(tasks) >= 8:
            return
        pivot = seed.get("searchPivot", {})
        backup = pivot.get("alternative", "")
        if (
            seed["intent"] != "context"
            or not _manual(seed)
            or pivot.get("gapKind") != "alternatives"
            or pivot.get("target")
            or not backup
            or publisher_discovery._API.search(_normal(backup))
            or _BY_SYSTEM.search(_normal(backup))
            or len(backup.split()) > 6
        ):
            continue
        terms = set(_workflow_terms(seed["query"]))
        anchors = terms.intersection(_workflow_terms(pivot["focus"]))
        other = _workflow_terms(backup)
        if len(anchors) < 2 or not 2 <= len(other) <= 4:
            continue
        owner = _normal(pivot.get("publisher", ""))
        shared = [w for w in other if w in anchors and _normal(w) not in owner]
        steps = [
            w
            for w in other
            if w not in terms
            and _normal(w) not in owner
            and (
                _ACTION.search(_normal(w))
                or _SYSTEM_STEP.search(_normal(w))
                or publisher_discovery._FORM.search(_normal(w))
                or re.search(
                    r"报表|台账|明细|日志|签字|回执|\b(?:reports?|logs?)\b", _normal(w)
                )
            )
        ]
        if len(shared) != 1 or len(steps) != 1:
            continue
        item, step = shared[0], steps[0]
        if (
            _ACTION.fullmatch(_normal(item))
            or _terms(_normal(item)) & _terms(_normal(step))
            or any(_normal(step) in _normal(w) for w in terms)
        ):
            continue
        market = seed["marketId"]
        focus = f"{item} {step}"
        ids = [
            h
            for h in seed["hypothesisIds"]
            if not any(
                t["sourceId"] == "web"
                and t["marketId"] == market
                and h in t["hypothesisIds"]
                and publisher_discovery._key(focus)
                <= publisher_discovery._key(t.get("query", ""))
                for t in tasks
            )
        ]
        zh = languages[market] == "zh"
        query = (
            backup
            if _manual({"query": backup})
            else backup + (" 帮助中心" if zh else " help center")
        )
        if not ids or len(query) > 120 or not _public(query) or not _public(focus):
            continue
        gap = {
            "focus": focus,
            "publisher": "",
            "alternative": "",
            "gapKind": "alternatives",
        }
        _append_record(
            tasks,
            i,
            ids,
            market,
            zh,
            query,
            gap,
            adaptations,
            peer=f"$.plan.tasks[{i}].searchPivot.alternative",
        )


def propose_records(
    draft,
    markets,
    adaptations,
    *,
    scene_records=False,
    workflow_gaps=False,
    separate_records=False,
    retain_setting=False,
    independent_manual=False,
    adjacent_records=False,
    peer_scene=False,
):
    """Fill one missing operations path per question and market, within scope."""
    tasks = draft["tasks"]
    languages = {m["marketId"]: m["language"] for m in markets}
    candidates = [
        (i, t)
        for i, t in enumerate(tasks)
        if t["sourceId"] == "web"
        and t["kind"] == "discover"
        and t["marketId"] in languages
        and "checkpointId" not in t
        and t["intent"] != "challenge"
        and t.get("searchPivot", {}).get("gapKind")
        in (None, "alternatives", "pain_intensity")
    ]
    covered = {
        (t["marketId"], h)
        for _, t in candidates
        if t.get("searchPivot", {}).get("gapKind") == "alternatives"
        and not (separate_records and t["intent"] == "support" and _manual(t))
        for h in t["hypothesisIds"]
    }
    before = len(adaptations)
    for i, t in candidates:
        if (
            scene_records
            and languages[t["marketId"]] == "zh"
            and t.get("searchPivot", {}).get("gapKind") == "alternatives"
            and (focus := _restore_focus(t))
        ):
            t["searchPivot"]["focus"] = focus
            adaptations.append(
                {
                    "operation": "restore_focus_word_boundaries",
                    "path": f"$.plan.tasks[{i}].searchPivot.focus",
                    "from": f"$.plan.tasks[{i}].query",
                }
            )
    if adjacent_records:
        _adjacent_manual(tasks, candidates, languages, adaptations)
    if independent_manual and len(tasks) < 8:
        _shared_manual(draft, candidates, languages, adaptations)
    if workflow_gaps and len(tasks) < 8:
        _complement(
            tasks,
            candidates,
            languages,
            adaptations,
            draft if retain_setting else None,
            peer_scene=peer_scene,
        )
    # Reuse an actual documentation lookup first, even when the plan is full.
    for i, t in sorted(candidates, key=lambda pair: not _manual(pair[1])):
        market = t["marketId"]
        ids = [h for h in t["hypothesisIds"] if (market, h) not in covered]
        if not ids or (workflow_gaps and not _workflow_terms(t["query"])):
            continue
        words = _record_terms(t)
        focus = " ".join(words)
        if not words or len(focus) > 60 or not _public(focus):
            continue
        pivot = {
            "focus": focus,
            "gapKind": "alternatives",
            "publisher": "",
            "alternative": "",
        }
        zh = languages[market] == "zh"
        if separate_records and _manual(t) and t["intent"] == "support":
            # The plan can mix a manual and an effect in one support query.
            # Offer a distinct, shorter context lookup *before* approval.
            src = t.get("searchPivot", {})
            if (
                src.get("gapKind") != "alternatives"
                or src.get("target")
                or len(words) < 3
                or not (
                    _ACTION.search(words[0])
                    or _ACTION.search(words[1])
                    or publisher_discovery._WORKFLOW.search(" ".join(words[:2]))
                )
            ):
                continue
            event = " ".join(words[:2])
            publisher = src.get("publisher", "")
            query = " ".join(
                filter(None, (publisher, event, "帮助中心" if zh else "user manual"))
            )
            if retain_setting and not publisher:
                query = _include_scene(draft, t, ids, query)
            if not _public(query) or len(query) >= len(t["query"]):
                continue
            pivot.update(focus=event, publisher=publisher)
            if not _append_record(tasks, i, ids, market, zh, query, pivot, adaptations):
                continue
        elif _manual(t):
            if t["intent"] != "context" or publisher_discovery._independent(
                _normal(t["query"])
            ):
                continue
            t["searchPivot"] = {
                **t.get("searchPivot", pivot),
                "gapKind": "alternatives",
            }
            adaptations.append(
                {
                    "operation": "bind_record_gap",
                    "path": f"$.plan.tasks[{i}].searchPivot",
                }
            )
        else:
            query = focus + (" 操作手册" if zh else " user manual")
            if retain_setting:
                query = _include_scene(draft, t, ids, query)
            if not _append_record(tasks, i, ids, market, zh, query, pivot, adaptations):
                continue
        covered.update((market, h) for h in ids)
    return len(adaptations) > before
