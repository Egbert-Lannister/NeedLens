"""Find primary records from other issuers without sending the question."""

import re
from collections import Counter, defaultdict

from need2code.sources.search_priority import (
    _EXPERIENCE,
    _GENERIC,
    _GUIDE,
    _normal,
    _terms,
)

from . import search_quality, search_terms
from .plans import public_search_phrase
from .replacement_reads import restricted

_INDEPENDENT = re.compile(
    r"实证|评估|对照|第三方|独立研究|论文|调查问卷|测评|投诉|"
    r"\b(?:independent|survey|evaluation|review|comparison|trial|study|evidence)\b"
)
_API = re.compile(r"接口|回调|请求参数|开发文档|\b(?:api|sdk|webhooks?|endpoints?)\b")
_LAW = re.compile(
    r"条例|法令|法律|政策|法规|规章|行政许可|"
    r"\b(?:policy|policies|statutes?|regulations?|legislation|law)\b"
)
_DATA = re.compile(
    r"统计|普查|年鉴|数据集|原始数据|"
    r"\b(?:statistics|statistical|census|datasets?|yearbook|raw data)\b"
)
_WORKFLOW = re.compile(
    r"操作|流程|系统|应用|平台|办理|申请|提交|导出|导入|配置|设置|权限|共享|邀请|报表|"
    r"\b(?:workflow|publish|submit|import|export|configure|sync|schedule|permissions?|settings)\b"
)
_OPERATION = re.compile(
    r"(?:^| )(?:自动|定时|批量|手动)[\u3400-\u9fff]{2,8}(?: |$)|"
    r"\b(?:automatic(?:ally)?|scheduled|bulk|manually) [a-z]{3,}\b"
)
_FORM = re.compile(
    r"登记表|记录表|回执|签收单|申请表|审批单|核对表|复核单|"
    r"\b(?:logbook|register|receipts?|checklists?|forms?|sign-off)\b"
)
_BROAD = re.compile(
    r"(?:要求|步骤|方案|原因|案例|概述|支持|规范|指南|流程|说明|手册|帮助|标准)$|"
    r"^(?:系统|平台|工具|软件|功能|应用|业务|数据|查询|管理|方法|原理|统计|操作)$|"
    r"^(?:data|process|procedure|standards?|policy|guidance|steps?|examples?|support|"
    r"statistics|overview|requirements?|system|processes|documentation)$"
)


def _independent(topic):
    return any(
        pattern.search(topic)
        for pattern in (
            _INDEPENDENT,
            _EXPERIENCE,
            search_quality._OUTCOME,
            search_quality._STUDY,
        )
    )


def _record(spec, pivot, anchors, titles, *, scene_records=False):
    zh = spec["language"] == "zh"
    topic = _normal(" ".join([spec["query"], pivot.get("focus", "")]))
    if _independent(topic):
        return ""
    if _API.search(topic):
        return "接口文档" if zh else "API reference"
    if _LAW.search(topic):
        return "政策原文" if zh else "official regulation"
    if _DATA.search(topic):
        return "统计公报" if zh else "official statistics"
    operations = topic + " " + _normal(pivot.get("alternative", ""))
    if _WORKFLOW.search(operations) or _GUIDE.search(operations):
        return "操作手册" if zh else "user manual"
    if scene_records and len(anchors) >= 2 and _FORM.search(operations):
        return "操作手册" if zh else "user manual"
    # An approved operation may omit the name of its system. Require a
    # matching public heading about this event before looking for a manual.
    # The heading can change the type of record, never supply query text.
    if (
        len(anchors) >= 3
        and _OPERATION.search(" ".join(anchors))
        and any(_WORKFLOW.search(title) or _GUIDE.search(title) for title in titles)
    ):
        return "操作手册" if zh else "user manual"
    return ""


def _words(text):
    try:
        public_search_phrase(text)
    except ValueError:
        return []
    text = _normal(text)
    if search_terms._UNSAFE.search(text):
        return []
    return [
        w
        for w in text.split()
        if 2 <= len(w) <= 20
        and w.isalpha()
        and not _GENERIC.search(w)
        and not _GUIDE.search(w)
        and not search_terms._FILLER.fullmatch(w)
    ]


def _compatible(spec, other):
    # The caller supplies only approved seeds in this question's scope.
    ids = set(spec.get("hypothesisIds", []))
    return (
        other.get("sourceId", "web") == "web"
        and other.get("kind", "discover") == "discover"
        and other.get("language") == spec["language"]
        and (other.get("region") or "") == (spec.get("region") or "")
        and (not ids or bool(ids.intersection(other.get("hypothesisIds", []))))
    )


def _key(query):
    return frozenset(_normal(query).split())


def _contains(line, word):
    if word.isascii():
        return bool(re.search(r"\b" + re.escape(word) + r"\b", line))
    return word in line


def _operation_seed(seed):
    pivot = seed.get("searchPivot") or {}
    return (
        seed.get("intent") != "challenge"
        and pivot.get("gapKind", "alternatives") == "alternatives"
        and not _independent(_normal(seed["query"] + " " + pivot.get("focus", "")))
    )


def _owner(host):
    # Conservative deduplication only, never a target for a site: query.
    labels = host.split(".")
    n = 3 if len(labels[-1]) == 2 and len(labels) > 2 and len(labels[-2]) <= 3 else 2
    return ".".join(labels[-n:])


def tried_owners(used, blocked):
    """A failed site and its sibling hosts do not identify a new publisher."""
    owners = {_owner(host) for host in blocked if host}
    owners.update(_owner(w[5:]) for q in used for w in _key(q) if w.startswith("site:"))
    return owners


def replacement_covers(spec, articles, blocked):
    """An alternate manual must cover the operation, including its stage."""
    pivot = spec.get("searchPivot") or {}
    anchors = _words(pivot.get("focus", ""))
    if len(anchors) < 2:
        return False
    probe = {**spec, "searchPivot": {**pivot, "publisher": ""}}
    for row in articles:
        host, reference = search_quality._location(row)
        title = _normal(row.get("title", "")[:512])
        if (
            row.get("sourceId") != "web"
            or not host
            or not reference
            or restricted(row["url"], blocked)
            or not search_quality.issuer_page(row, title)
        ):
            continue
        body = _normal(
            re.sub(
                r"\[[^\]\n]{0,160}\]\([^()\n]*\)|https?://\S+", " ", row["text"][:32000]
            )
        )
        if not any(
            all(_contains(body[i : i + 320], w) for w in anchors)
            for i in range(0, len(body), 160)
        ):
            continue
        if not search_quality.assess(
            probe, [row], [], blocked, require_scene=True, require_issuer=True
        )["gap"]:
            return True
    return False


def _recovery_sites(candidates, blocked, anchors, setting, avoid):
    """A manual can name the event in its title and the object in its steps.

    Join only windows from the same safe search result. Neither a fragment
    from a second result nor an untrusted link can establish that relation.
    """
    event, subject = anchors[:2]
    if _BROAD.search(event) or _BROAD.search(subject):
        return
    body = " ".join([*setting, event, subject])
    for row in candidates:
        windows = search_terms._windows([row], [], blocked, require_issuer=True)
        first = next(windows, None)
        if not first:
            continue
        host, primary, title, _ = first
        if not primary or host in avoid or not _contains(title, event):
            continue
        if any(
            not heading
            and _contains(line, subject)
            and (search_quality._ACTION.search(line) or _GUIDE.search(title))
            for _, _, line, heading in windows
        ):
            avoid.add(host)
            yield f"site:{host} {body}", "publisher"


def adjacent(spec, candidates, articles, blocked, *, peers, used, scene_records=False):
    """Trace another step on the same object, even if step one has a manual.

    The next publisher may not use the first publisher's name for the event.
    Only propose a step if an approved search and a public window both link
    it to the same object. No raw heading, body or link becomes query text.
    """
    pivot = spec.get("searchPivot") or {}
    if (
        spec.get("language") not in ("zh", "en")
        or spec.get("sourceId", "web") != "web"
        or not _operation_seed(spec)
    ):
        return
    seeds = [
        spec,
        *(
            p
            for p in peers
            if p != spec and _compatible(spec, p) and _operation_seed(p)
        ),
    ]
    brands = {
        _normal((s.get("searchPivot") or {}).get("publisher", "")) for s in seeds
    } - {""}

    def terms(phrase):
        return [
            word
            for word in _words(phrase)
            if not any(word in b or b in word for b in brands)
            and not _BROAD.search(word)
        ]

    anchors = list(dict.fromkeys(terms(pivot.get("focus", ""))))
    if len(anchors) < 2:
        return
    event, subject = anchors[:2]
    stages: list[str] = []
    for seed in seeds:
        other = seed.get("searchPivot") or {}
        for phrase in (other.get("focus", ""), other.get("alternative", "")):
            words = terms(phrase)
            if subject in words and not _independent(_normal(phrase)):
                # A preceding word in a long alternative is often a sector
                # or product. Prefer a concrete action adjacent to the item.
                index = words.index(subject)
                stages.extend(
                    w
                    for w in [*words[index + 1 :], *reversed(words[:index])]
                    if w not in (event, subject)
                    and _terms(w).isdisjoint(_terms(subject))
                )
    if not stages:
        return
    candidates = [c for c in candidates if c.get("sourceId") == "web"]
    articles = [a for a in articles if a.get("sourceId") == "web"]
    windows = list(
        search_terms._windows(candidates, articles, blocked, require_issuer=True)
    )
    titles = [
        line for _, _, line, heading in windows if heading and _contains(line, event)
    ]
    record = _record(spec, pivot, anchors, titles, scene_records=scene_records)
    if record not in ("操作手册", "user manual", "接口文档", "API reference"):
        return
    used_owners = {_owner(search_quality._location(a)[0]) for a in articles}
    used_owners.update(
        _owner(w[5:]) for q in used for w in _key(q) if w.startswith("site:")
    )
    for row in candidates:
        host, _ = search_quality._location(row)
        title = _normal(row.get("title", "")[:512])
        if any(search_quality._publisher_match(b, host, title) for b in brands):
            used_owners.add(_owner(host))
    stages = list(dict.fromkeys(stages))
    _, sites = search_terms._discover(
        [subject, *stages],
        "",
        candidates,
        articles,
        blocked,
        require_issuer=True,
        require_site_scene=True,
    )
    for stage in stages:
        body = f"{subject} {stage}"
        matches = [
            host
            for host, primary, line, _ in windows
            if primary and _contains(line, subject) and _contains(line, stage)
        ]
        if not matches:
            continue
        probe = {**spec, "searchPivot": {"focus": body, "gapKind": "alternatives"}}
        if not search_quality.assess(
            probe, articles, [], blocked, require_scene=True, require_issuer=True
        )["gap"]:
            continue
        for host in sites:
            if host in matches and _owner(host) not in used_owners:
                used_owners.add(_owner(host))
                yield "publisher", f"site:{host} {body}", ""


def _specific_chain(
    anchors,
    original,
    seeds,
    windows,
    fields,
    sites,
    setting,
    question,
    branded,
    record,
    seen,
    avoid,
    *,
    recover=False,
):
    """Preserve the event and its object when a new operation or field is found."""
    event = anchors[0]
    words = list(dict.fromkeys([*original, *anchors[1:]]))
    actions = [
        match.group().strip()
        for phrase in (original, anchors)
        for match in _OPERATION.finditer(" ".join(phrase))
        if not branded(match.group().strip())
    ]
    if not actions and len(anchors) > 2:
        actions = [
            w
            for w in anchors[1:]
            if w not in original and _WORKFLOW.fullmatch(w) and not _BROAD.search(w)
        ]
    action = actions[0] if actions else ""
    context = _normal(question)
    support: Counter[str] = Counter()
    for _, primary, line, heading in windows:
        if _contains(line, event):
            for word in words:
                if _contains(line, word):
                    support[word] += 1 + int(primary) + int(heading)

    def useful(word):
        return (
            word != event
            and not branded(word)
            and not _BROAD.search(word)
            and not _independent(word)
        )

    objects = [
        w
        for w in words
        if useful(w)
        and w not in setting
        and w not in action.split()
        and (w in anchors or _contains(context, w) or support[w])
    ]
    if not objects and not action:
        return
    # An outcome can appear between an event and its object. Prefer a
    # co-occurring object shared across approved paths when seeking a manual.
    shared = Counter(
        word
        for seed in (seeds[1:] if recover else ())
        for word in set(_words(seed["query"]))
    )
    subject = max(
        objects,
        key=lambda w: (
            w in original and w in anchors,
            shared[w],
            _contains(context, w),
            support[w],
            w in original,
        ),
        default="",
    )
    core = [w for w in (event, subject, action) if w]
    core_words = set(" ".join(core).split())
    # An alternate action or role must be an approved complete word and
    # reappear with this event or object in a validated public passage.
    stages = []
    for seed in seeds:
        pivot = seed.get("searchPivot") or {}
        for phrase in (
            seed["query"],
            pivot.get("focus", ""),
            pivot.get("alternative", ""),
        ):
            terms = _words(phrase)
            if _independent(_normal(phrase)) or (
                event not in terms and (not subject or subject not in terms)
            ):
                continue
            for term in terms:
                if (
                    not useful(term)
                    or term in setting
                    or term in core_words
                    or (term == terms[0] and not _contains(context, term))
                    or not any(
                        _contains(line, term)
                        and (
                            _contains(line, event)
                            or (subject and _contains(line, subject))
                        )
                        for _, _, line, _ in windows
                    )
                ):
                    continue
                stages.append(term)
    # Fields already satisfy the shared corroboration / attached suffix
    # checks. Never use raw headings, arbitrary substrings or question words.
    labels = [
        f for f in fields if useful(f) and any(_contains(f, word) for word in core)
    ]
    # A replacement issuer may use a different term for the failed stage.
    # Start with the shared operation in its approved setting.
    extras = [*stages, *labels, ""]
    if recover and setting and shared[subject]:
        extras.insert(0, "")
    for extra in dict.fromkeys(extras):
        body_words = list(
            dict.fromkeys(extra if extra and _contains(extra, w) else w for w in core)
        )
        if extra and extra not in body_words:
            body_words.append(extra)
        body = " ".join([*setting, *body_words])
        query = f"{body} {record}"
        try:
            public_search_phrase(query)
        except ValueError:
            continue
        if _key(query) not in seen:
            seen.add(_key(query))
            yield query, "explore"
        for host, primary, line, _ in windows:
            if (
                not primary
                or host not in sites
                or host in avoid
                or not _contains(line, event)
            ):
                continue
            if not _contains(line, subject or action) or (
                extra and not _contains(line, extra)
            ):
                continue
            avoid.add(host)
            yield f"site:{host} {body}", "publisher"


def directions(
    spec,
    question,
    candidates,
    articles,
    blocked,
    *,
    used=(),
    peers=(),
    operation_context=True,
    chain_followup=False,
    scene_records=False,
    recover=False,
    history_candidates=(),
    history_articles=(),
):
    """Propose a public record lookup, never a fetch or a claim of authorship.

    Only approved search terms and labels passing the existing field discovery
    checks can enter a proposal. The question and prior queries are local
    ranking and deduplication signals, never vocabulary sources.
    """
    pivot = spec.get("searchPivot") or {}
    if (
        spec.get("sourceId", "web") != "web"
        or spec.get("intent") == "challenge"
        or pivot.get("gapKind", "alternatives") != "alternatives"
        or spec.get("language") not in ("zh", "en")
    ):
        return
    seeds = [spec, *(p for p in peers if p != spec and _compatible(spec, p))]
    if chain_followup:
        seeds = [seed for seed in seeds if _operation_seed(seed)]
        candidates = [
            c
            for c in [*candidates, *history_candidates]
            if c.get("sourceId", "web") == "web"
        ]
        articles = [
            a
            for a in [*articles, *history_articles]
            if a.get("sourceId", "web") == "web"
        ]

    brands = {
        _normal((seed.get("searchPivot") or {}).get("publisher", "")) for seed in seeds
    } - {""}

    def branded(word):
        return any(word in brand or brand in word for brand in brands)

    focus = _words(pivot.get("focus", ""))
    anchors = list(dict.fromkeys(w for w in focus if not branded(w)))
    if len(anchors) < 2:
        return
    event = anchors[0]
    windows = list(
        search_terms._windows(candidates, articles, blocked, require_issuer=True)
    )
    titles = [
        line
        for _, _, line, heading in windows
        if operation_context and heading and _terms(event) <= _terms(line)
    ]
    record = _record(spec, pivot, anchors, titles, scene_records=scene_records)
    if (
        not record
        and recover
        and _operation_seed(spec)
        and search_terms._MANUAL.search(_normal(spec["query"]))
    ):
        record = "帮助中心" if spec["language"] == "zh" else "user manual"
    if not record:
        return
    original = _words(spec["query"])
    alternative = _words(pivot.get("alternative", ""))
    known = _normal(" ".join([*original, *focus, *alternative]))
    fields, sites = search_terms._discover(
        anchors,
        known,
        candidates,
        articles,
        blocked,
        require_issuer=True,
        seed_anchors=original,
        require_site_scene=True,
    )
    # A peer may name the sector before or after the event. For a trailing
    # qualifier require a match in both the question and a public heading.
    question_terms = _terms(_normal(question))
    settings = []
    for seed in seeds:
        words = _words(seed["query"])
        if (
            words
            and event in words[1:]
            and words[0] not in anchors
            and not branded(words[0])
            and (seed is spec or _terms(words[0]) <= question_terms)
        ):
            settings.append(words[0])
        elif (
            seed is not spec
            and len(words) >= 2
            and event == words[0]
            and words[-1] not in anchors
            and not branded(words[-1])
            and _terms(words[-1]) <= question_terms
            and any(_terms(words[-1]) <= _terms(title) for title in titles)
        ):
            settings.append(words[-1])
        elif (
            recover
            and seed is not spec
            and anchors[1] in words[1:]
            and words[0] not in anchors
            and not branded(words[0])
            and _contains(_normal(question), words[0])
        ):
            # A peer may use a different name for the event. Keep its
            # approved setting only when the affected object is identical.
            settings.append(words[0])
    setting = settings[:1]

    seen = {_key(q) for q in [*(s["query"] for s in seeds), *used]}
    avoid = {word[5:] for query in seen for word in query if word.startswith("site:")}
    for row in [*candidates, *articles]:
        host, _ = search_quality._location(row)
        title = _normal(row.get("title", "")[:512])
        if any(search_quality._publisher_match(b, host, title) for b in brands):
            avoid.add(host)
    if chain_followup:
        setting = [
            w
            for w in settings
            if not _BROAD.search(w) and not _contains(_normal(record), w)
        ][:1]
        yield from _specific_chain(
            anchors,
            original,
            seeds,
            windows,
            fields,
            sites,
            setting,
            question,
            branded,
            record,
            seen,
            avoid,
            recover=recover,
        )
        if recover:
            yield from _recovery_sites(candidates, blocked, anchors, setting, avoid)
            # If a peer already looked for the same operation, distinguish
            # this missing step without dropping the approved setting.
            for step in anchors[2:]:
                if not setting or _BROAD.search(step):
                    continue
                query = " ".join([*setting, *anchors[:2], step, record])
                if _key(query) not in seen:
                    yield query, "explore"
        return

    # Prefer operations attested beside the event. Otherwise try a specific
    # focus word that the first query did not already cover.
    support: Counter[str] = Counter()
    records: dict[str, set[str]] = defaultdict(set)
    for host, primary, line, heading in windows:
        if event in line:
            for word in anchors[1:]:
                if word in line:
                    support[word] += 1 + int(primary) + int(heading)
            if primary:
                records[host].update(w for w in [*anchors[1:], *fields] if w in line)
    details = sorted(
        anchors[1:],
        key=lambda w: (support[w], w not in original, w in alternative),
        reverse=True,
    )
    labels = [f for f in fields if not branded(f) and any(w in f for w in anchors)]
    for detail in [*labels, *details]:
        words = [*setting, *([] if event in detail else [event]), detail]
        if len(words) < 2:
            words.append(details[0])
        body = " ".join(words)
        try:
            public_search_phrase(f"{body} {record}")
        except ValueError:
            continue
        query = f"{body} {record}"
        if _key(query) not in seen:
            seen.add(_key(query))
            yield query, "explore"
        for site in sites:
            # A record found at another host is not a site-specific lead.
            if site in avoid or detail not in records[site]:
                continue
            avoid.add(site)
            yield f"site:{site} {body}", "publisher"
