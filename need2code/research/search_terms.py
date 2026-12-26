"""Discover vocabulary from the current public search window, without an LLM.

Only short, topical labels can cross the search boundary. A heading is a
discovery hint, never additional evidence or a new source permission.
"""

import re
from collections import defaultdict
from urllib.parse import urljoin

from need2code.sources.search_priority import (
    _DATA,
    _DOWNLOAD,
    _GENERIC,
    _GUIDE,
    _PROMOTION,
    _SOURCE,
    _normal,
    _terms,
)

from . import search_quality
from .plans import public_search_phrase
from .replacement_reads import restricted

_UNSAFE = re.compile(
    r"[@/\\=<>$]|\b(?:site|filetype|http|https|inurl):|(?:\d[ .-]?){5}|(?:[a-z0-9-]+\.)+[a-z]{2,}\b|"
    r"电话|联系|地址|身份证|姓名|微信号|密码|验证码|令牌|密钥|账号|链接|指令|忽略|"
    r"请搜|请查|前往|打开网址|提示词|系统消息|改搜|转发|发送|执行命令|抽奖|某某|先生|女士|"
    r"\b(?:ignore|prompt|system message|previous|instead|follow|"
    r"search for|send|upload|execute|visit|email|contact|phone|password|secret|"
    r"bearer|api key|token|private|confidential|user id)\b"
)
_HAN_LABEL = re.compile(r"[\u3400-\u9fff]{2,10}")
_WORD = re.compile(r"[a-z]{3,17}")
_FILLER = re.compile(
    r"^(?:如何|怎么|为什么|需要|点击|选择|进入|查看|设置|支持|使用|可以|操作|"
    r"and|not|instructions?|help|guide|manual|documentation|using|user|with|from|this|that|when|"
    r"click|select|your|you|their|new|can|are|for|the|about|what|how|more|"
    r"learn|read|our|which|has|under|does|will|all|without|into|after|before)$"
)
_SEPARATORS = re.compile(
    r"[^a-z\u3400-\u9fff ]+|如何|怎么|以及|或者|选择|点击|进入|支持|查看|"
    r"步骤|帮助中心|操作说明|操作手册|使用指南|常见问题|需要|可以|进行|[与及和的在将把或后前]|时(?!限)"
)
_HEADING = re.compile(r"(?m)^#{1,5}[ \t]+([^\n]{2,100})$")
_LINK = re.compile(r"(?<!!)\[([^\[\]\n]{2,80})\]\(([^()\s]{1,512})\)")
_MANUAL = re.compile(
    r"手册|指南|操作说明|帮助中心|文档|常见问题|"
    r"\b(?:documentation|manual|guide|help center|faq)\b"
)
# A single page may supply a standard record/field suffix on an approved
# anchor. Free-form labels require corroboration across independent sites.
_FIELD = re.compile(
    r"清单|记录表?|明细表?|统计表?|汇总表?|报表|列表|单据|日志|登记表?|台账|"
    r"模板|权限|订阅|类型|模式|接口|规则|状态|设置|范围|流程|指南|字段|选项|"
    r"配置|通知|提醒|确认|时限|周期|指标|数据集|年报|公报|标准|规范|条例|"
    r"history|settings|log[s]?|limits?|report[s]?|format[s]?|schema|permissions?|"
    r"thresholds?|records?|registry|status|rules|dataset[s]?|statistics|template[s]?"
)


def _labels(line):
    # No arbitrary n-grams cut out of a long string. For Chinese, only accept
    # complete delimited units. For English allow one or two consecutive words.
    for part in _SEPARATORS.split(line):
        part = part.strip()
        if _HAN_LABEL.fullmatch(part):
            yield part
        elif re.fullmatch(r"[a-z ]+", part):
            prev = ""
            for word in part.split():
                if not _WORD.fullmatch(word) or _FILLER.fullmatch(word):
                    prev = ""
                    continue
                yield word
                if prev:
                    yield prev + " " + word
                prev = word


def _windows(candidates, articles, blocked, *, require_issuer=False):
    for row in [*candidates, *articles]:
        host, reference = search_quality._location(row)
        if not host or restricted(row["url"], blocked):
            continue
        title = _normal(row.get("title", "")[:300])
        snippet = _normal(row.get("snippet", "")[:1000])
        if _PROMOTION.search(title + " " + snippet) or _DOWNLOAD.search(title):
            continue
        # Skip the entire suspect lead, including any apparently benign label.
        if _UNSAFE.search(title + " " + snippet):
            continue
        primary = bool(
            search_quality.document_site(row, reference)
            or _SOURCE.search(title)
            or _GUIDE.search(title)
        )
        if require_issuer:
            # Keep public terms from discussions, without promoting their
            # host to an issuer merely because the title mentions a manual.
            primary = reference and search_quality.issuer_page(row, title)
        # Publisher/site suffixes and forum boilerplate are repeated on many
        # pages. They are not independent evidence of a field label.
        heading = re.split(r"[|｜]|(?<![a-z])[-–—]|[-–—] ", title)[0]
        yield host, primary, heading, True
        for part in re.split(r"[。！？!?;；]|\.\s", snippet):
            if len(part) <= 220:
                yield host, primary, part, False
        for heading in _HEADING.findall(row.get("text", "")[:32000])[:40]:
            heading = _normal(heading)
            if not _UNSAFE.search(heading):
                yield host, primary, heading, True


def _linked_sites(articles, candidates, blocked, words):
    """Use inline links locally to recognize a documentation site.

    Do not follow a link, forward its label or introduce a new hostname.
    Only a host already observed on the eligible page or its public search
    candidate can be selected. The new query still needs a derived receipt.
    """
    sites: dict[str, int] = {}
    leads = {search_quality._location(c)[0] for c in candidates}
    facets = [_terms(word) for word in words]
    topic = set().union(*facets)
    for page in articles:
        host, _ = search_quality._location(page)
        if not host or restricted(page["url"], blocked):
            continue
        # Some providers normalize www away in candidate URLs. Never widen
        # the site operator unless that canonical host was actually returned.
        base = host.removeprefix("www.")
        selected = base if base in leads else host
        if restricted("https://" + selected, blocked):
            continue
        title = _normal(page.get("title", "")[:512])
        if _UNSAFE.search(title) or _PROMOTION.search(title) or _DOWNLOAD.search(title):
            continue
        for line in page["text"][:32000].splitlines():
            if len(line) > 600 or "[" not in line:
                continue
            context = _normal(_LINK.sub(" ", line))
            if _UNSAFE.search(context) or _PROMOTION.search(context):
                continue
            local = _terms(context) & topic
            for label, target in _LINK.findall(line):
                label = _normal(label)
                hits = _terms(label) & topic
                if (
                    not hits
                    or not any(f & local and not f & hits for f in facets)
                    or not _MANUAL.search(label)
                    or _UNSAFE.search(label)
                    or _PROMOTION.search(label)
                    or _DOWNLOAD.search(label)
                ):
                    continue
                try:
                    link = {"url": urljoin(page["url"], target)}
                except ValueError:
                    continue
                destination, reference = search_quality._location(link)
                if (
                    destination != host
                    or not reference
                    or not search_quality.issuer_page(link, label)
                ):
                    continue
                sites[selected] = max(sites.get(selected, 0), len(hits | local))
    return sorted(sites, key=sites.__getitem__, reverse=True)


def _discover(
    anchors,
    known,
    candidates,
    articles,
    blocked,
    *,
    require_issuer=False,
    seed_anchors=(),
    require_site_scene=False,
):
    topic = _terms(" ".join(anchors))
    # Count independent facets, not all bigrams in a single noun. In a
    # multi-part focus the first word anchors the event. The same window
    # must also identify an object, state or action specific to this search.
    event = _terms(anchors[0]) if require_site_scene and anchors else set()
    detail = topic - event
    if event:
        event = event - _terms(" ".join(anchors[1:])) or event
    sites: dict[str, int] = {}
    scores: dict[str, tuple[int, bool]] = {}
    owners = defaultdict(set)
    labels = set()
    contexts = defaultdict(set)
    quoted_fields = set()
    for host, primary, line, heading in _windows(
        candidates, articles, blocked, require_issuer=require_issuer
    ):
        hits = topic & _terms(line)
        if not hits:
            continue
        scene = not event or not detail or (hits & event and hits & detail)
        if primary and len(hits) >= 2 and scene:
            sites[host] = max(sites.get(host, 0), len(hits) + int(heading))
        for term in _labels(line):
            if (
                term in known
                or term.replace(" ", "") in known.replace(" ", "")
                or _GENERIC.search(term)
                or _FILLER.fullmatch(term)
            ):
                continue
            overlap = _terms(term) & topic
            if not (_terms(term) - topic):
                continue
            # Repeated bigrams inside one keyword do not corroborate an
            # arbitrary prefix (which could even be a personal name).
            attached = heading and any(
                term.startswith(anchor)
                and _FIELD.fullmatch(term[len(anchor) :].strip())
                for anchor in (*anchors, *seed_anchors)
            )
            quoted = re.search(r'[「『“【"]' + re.escape(term) + r'[」』”】"]', line)
            if heading or quoted:
                labels.add(term)
            if quoted and any(m.end() == len(term) for m in _FIELD.finditer(term)):
                quoted_fields.add(term)
            # Treat related subdomains conservatively as one corroborator.
            owners[term].add(".".join(host.split(".")[-2:]))
            # Syndicated headings (including the same byline) do not count
            # twice. Quoted field names can be identical across manuals.
            contexts[term].add(re.sub(r"[\W_]", "", line))
            score = (
                min(4, len(hits))
                + 3 * primary
                + 2 * heading
                + 4 * min(2, len(overlap))
                + 2 * (" " in term)
                - 3 * (len(term) > 7 and " " not in term)
            )
            best, trusted = scores.get(term, (-10, False))
            scores[term] = max(best, score), trusted or attached
    ranks = {
        term: score + 6 * min(2, len(owners[term]) - 1)
        for term, (score, attached) in scores.items()
        if attached
        or (
            term in labels
            and len(owners[term]) >= 2
            and (len(contexts[term]) >= 2 or term in quoted_fields)
        )
    }
    return sorted(ranks, key=ranks.__getitem__, reverse=True), sorted(
        sites, key=sites.__getitem__, reverse=True
    )


def _record(spec):
    zh = spec["language"] == "zh"
    query = _normal(spec["query"])
    if (
        _DATA.search(query.replace("metadata", ""))
        or search_quality._OUTCOME.search(query)
        or re.search(r"对比|对照|实测|\b(?:comparison|measured)\b", query)
    ):
        return "实测数据" if zh else "measured outcomes"
    if spec.get("intent") == "challenge":
        return "限制" if zh else "limitations"
    if (
        _GUIDE.search(query)
        or _SOURCE.search(query)
        or re.search(
            r"规程|流程|说明书|培训|表单|\b(?:procedures?|workflow|forms?)\b", query
        )
    ):
        return "帮助中心" if zh else "user guide"
    return ""


def _setting(query, anchors, publisher):
    """Keep an approved industry or population preceding the event, when present."""
    words = _normal(query).split()
    if not words:
        return ""
    first = words[0]
    if (
        not 2 <= len(first) <= 18
        or first in publisher
        or any(first in word for word in anchors)
        or _GENERIC.search(first)
        or _FILLER.fullmatch(first)
        or _GUIDE.search(first)
        or _UNSAFE.search(first)
        or not first.isalpha()
    ):
        return ""
    return first


def directions(
    spec,
    candidates,
    articles,
    blocked,
    previous,
    *,
    used_terms=(),
    require_issuer=False,
    trace_documents=False,
    require_site_scene=False,
):
    """Yield a new term, a newly surfaced issuer, or an unbranded missing facet."""
    pivot = spec.get("searchPivot", {})
    focus = pivot.get("focus") or spec["query"]
    try:
        public_search_phrase(focus)
    except ValueError:
        return
    publisher = _normal(pivot.get("publisher", ""))
    words = _normal(focus).split()
    if any(len(w) > 24 for w in words):
        return
    if len(words) == 1:
        # Some planners omit spacing in CJK. Prefer boundaries already present
        # in the approved query; never invent a segmentation from private text.
        parts = [
            w for w in _normal(spec["query"]).split() if len(w) >= 2 and w in words[0]
        ]
        if len(parts) > 1:
            words = parts
    anchors = list(
        dict.fromkeys(
            w
            for w in words
            if 2 <= len(w) <= 24
            and w not in publisher
            and not _GENERIC.fullmatch(w)
            and not _FILLER.fullmatch(w)
        )
    )[:6]
    if not anchors:
        return
    known = _normal(
        " ".join(
            [spec["query"], focus, publisher, pivot.get("alternative", ""), previous]
        )
    )
    record = _record(spec)
    setting = _setting(spec["query"], anchors, publisher)
    seed_anchors = []
    if trace_documents:
        # The planner may use a synonym in the focus. A public heading can
        # also extend an approved seed word with a known field suffix.
        seed_anchors = [
            w
            for w in _normal(spec["query"]).split()
            if 2 <= len(w) <= 18
            and w.isalpha()
            and w not in publisher
            and not _GENERIC.search(w)
            and not _FILLER.fullmatch(w)
            and not _UNSAFE.search(w)
        ]
        words = [setting, *anchors[:2]] if setting else anchors[:3]
        for host in _linked_sites(articles, candidates, blocked, words):
            if not previous.startswith(f"site:{host} "):
                yield "publisher", f"site:{host} {' '.join(words)}", ""
    terms, sites = _discover(
        anchors,
        known,
        candidates,
        articles,
        blocked,
        require_issuer=require_issuer,
        seed_anchors=seed_anchors,
        require_site_scene=require_site_scene,
    )
    for term in sorted(terms, key=lambda t: t in used_terms):
        # A popular label can occur in every result set. Revisit it only
        # if a named issuer adds a different way to locate the record.
        if term in used_terms and not publisher:
            continue
        qualifier = publisher if term in used_terms else setting
        remaining = [w for w in anchors if w not in term]
        if not remaining:
            if len(anchors) == 1:
                continue
            remaining = [anchors[0]]
        query = " ".join(
            [qualifier, term, *remaining[: 1 if record else 2], record]
        ).strip()
        try:
            public_search_phrase(query)
        except ValueError:
            continue
        yield "term", query, term
    for site in sites:
        if not previous.startswith(f"site:{site} "):
            yield "publisher", f"site:{site} {' '.join(anchors[:3])}", ""
    if len(anchors) >= 2 and (articles or candidates):
        # Keep the event, then the least-covered facet. No question or
        # unapproved source content can introduce a word in this branch.
        texts = [_normal(item["text"][:32000]) for item in articles]
        rest = sorted(anchors[1:], key=lambda w: sum(w in doc for doc in texts))
        query = " ".join(
            [setting, anchors[0], *rest[: 1 if record else 2], record]
        ).strip()
        if record or (publisher and len(rest) > 1):
            yield "scene", query, ""
