"""Local discovery hints. Only verified observations can resolve a research gap."""

import re
from urllib.parse import urlsplit

from need2code.sources.search_priority import (
    _CHALLENGE,
    _COMMUNITY,
    _DOWNLOAD,
    _GENERIC,
    _PROMOTION,
    _REFERENCE,
    _SOURCE,
    _normal,
    _terms,
)
from need2code.sources.transport import SourceError, parse_public_url

_DOMAIN = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")
_DOCUMENT = re.compile(
    r"常见问题|操作说明|用户手册|使用说明|接口说明|更新日志|升级(?:全量)?日志|白皮书|数据集|数据字典|公告|"
    r"\b(?:help center|manual|faq|changelog|white ?paper|data dictionary|statistical bulletin)\b"
)
_PUBLICATION = re.compile(r"/(?:white-?papers?|changelog|release-notes)(?:[/.]|$)")
_DISCUSSION = re.compile(
    r"(?:^|[./])(?:news|blogs?|posts?|community|forums?|discussions?)(?:[./]|$)"
)
_DISCUSSION_TITLE = re.compile(
    r"(?:^|[-–—|·])[^-–—|·]{0,48}(?:社区|论坛|博客|\b(?:community|forum|blog))"
    r"\s*(?:$|[-–—|·])"
)
_HELP_CENTER = re.compile(
    r"(?:^|[./])(?:help(?:center)?|hc|support|docs?|manual|faq)(?:[./]|$)"
)
_ACTION = re.compile(
    r"点击|选择|进入|设置为|可在|仅限|不允许|字段|适用于|参数|"
    r"\b(?:click|select|choose|must|cannot|requires?|parameter|field)\b"
)
_OUTCOME = re.compile(
    r"效果|改善|变化率|降低|提高|降幅|对照|前后对比|"
    r"\b(?:effects?|impact|reduction|improvement|compared|outcomes?)\b"
)
_STUDY = re.compile(
    r"样本量|对照组|实验组|随机分组|置信区间|研究方法|基线|"
    r"\b(?:sample size|control group|randomi[sz]ed|confidence interval|baseline)\b"
)
_ACCOUNT = re.compile(
    r"我在|我用|我曾|我们[在用]|亲身经历|亲测|"
    r"\b(?:i|we) (?:used|tried|tested|found|saw|encountered|experienced)\b"
)
_NEGATIVE = re.compile(
    r"无法|不能|没有|仍然|未解决|未改善|反而|"
    r"\b(?:cannot|unable|worse|unchanged|did not|does not|still)\b"
)


def _location(row):
    try:
        parsed = parse_public_url(row.get("url"))
    except (SourceError, ValueError):
        return "", False
    host = parsed.host
    # Only use a DNS name as search syntax. Never forward paths, parameters,
    # credentials, IP literals or raw snippets. Fetches still require pinning.
    if (
        len(host) > 253
        or not _DOMAIN.fullmatch(host)
        or host.endswith((".test", ".example", ".invalid", ".onion", ".arpa", ".lan"))
    ):
        return "", False
    path = parsed.path.casefold()
    return host, bool(_REFERENCE.search(host + path) or _PUBLICATION.search(path))


def _publisher_match(publisher, host, title):
    return bool(publisher) and (
        publisher in title
        or (len(publisher) >= 3 and publisher in host.split(".")[:-1])
    )


def document_site(row, reference):
    """Developer discussions and contributor posts are not issuer manuals."""
    return bool(reference and not _COMMUNITY.search(row.get("url", "").casefold()))


def issuer_page(row, title):
    """A validated URL may identify a forum even on a documentation host."""
    parsed = urlsplit(row["url"])
    location = ((parsed.hostname or "") + parsed.path).casefold()
    if _DISCUSSION.search(location) or _DISCUSSION_TITLE.search(title):
        return False
    # Help centers often use /articles/ for their manuals. The generic
    # /developer/ path alone is insufficient to identify such a manual.
    return not _COMMUNITY.search(location) or bool(_HELP_CENTER.search(location))


def _site(publisher, topic, candidates, blocked, *, require_issuer=False):
    choices = []
    excluded = {name.casefold().rstrip(".") for name in blocked if name}
    for row in candidates:
        host, reference = _location(row)
        if not host or any(
            host == name or host.endswith("." + name) for name in excluded
        ):
            continue
        title = _normal(row.get("title", "")[:512])
        snippet = _normal(row.get("snippet", "")[:1200])
        if require_issuer and not issuer_page(row, title):
            continue
        if _DOWNLOAD.search(title) or _PROMOTION.search(title + " " + snippet):
            continue
        named = _publisher_match(publisher, host, title)
        if publisher and not named:
            continue
        document = bool(_SOURCE.search(title) or _DOCUMENT.search(title))
        hits = len(topic & _terms(title + " " + snippet))
        # A named help center is worth searching even if the provider
        # returned its index. A mention on an unrelated page is not.
        if not reference or not (named and document or hits and (named or document)):
            continue
        choices.append((int(document), hits, host))
    return max(choices, key=lambda item: item[:2])[2] if choices else None


def assess(
    spec: dict,
    originals: list[dict],
    candidates: list[dict],
    blocked: set[str],
    *,
    require_scene=False,
    require_issuer=False,
) -> dict:
    """Judge retrieval quality, not whether a claim is true or admissible."""
    pivot = spec.get("searchPivot") or {}
    publisher = _normal(pivot.get("publisher", ""))
    focus = _normal(pivot.get("focus") or spec["query"])
    focus = re.sub(r"\b(?:site|filetype):\S+", "", focus)
    subject = focus.replace(publisher, " ") if publisher else focus
    topic = _terms(_GENERIC.sub(" ", subject)) or _terms(subject)
    # New plans separate the event from the affected state or object. A long
    # product name or a repeated technical word cannot satisfy both facets.
    facets = (
        [
            _terms(word)
            for word in subject.split()
            if _terms(word) and not _GENERIC.fullmatch(word)
        ]
        if require_scene and pivot.get("focus")
        else []
    )

    def relevant_window(text):
        terms = _terms(text)
        if len(terms & topic) < minimum:
            return False
        if len(facets) < 2:
            return True
        return bool(terms & facets[0]) and any(
            (other - facets[0]) & terms for other in facets[1:]
        )

    challenge = (
        spec.get("intent") == "challenge" or pivot.get("gapKind") == "counterevidence"
    )
    minimum = min(len(topic), 5, max(2, (len(topic) + 1) // 2))
    gap = "off_topic" if originals else "missing"
    for row in originals:
        # Do not count a title, a URL, a menu of Markdown links or a snippet
        # as a topical original. Only inspect a bounded copy of the body.
        body = _normal(
            re.sub(
                r"\[[^\]\n]{0,160}\]\([^()\n]*\)|https?://\S+", " ", row["text"][:32000]
            )
        )
        # Words spread over unrelated releases or index entries do not
        # establish that a single passage addresses the requested record.
        if not topic or not any(
            relevant_window(body[start : start + 320])
            for start in range(0, len(body), 160)
        ):
            continue
        gap = "indirect"
        title = _normal(row.get("title", "")[:512])
        if _PROMOTION.search(title + " " + body) or _DOWNLOAD.search(title):
            continue
        host, reference = _location(row)
        if require_scene and not require_issuer:
            reference = document_site(row, reference)
        named = _publisher_match(publisher, host, title)
        document = bool(reference or _SOURCE.search(title) or _DOCUMENT.search(title))
        relevant = [
            line for line in re.split(r"[。！？.!?;；]", body) if topic & _terms(line)
        ]
        if len(facets) >= 2:
            relevant = [
                body[start : start + 320]
                for start in range(0, len(body), 160)
                if relevant_window(body[start : start + 320])
            ]
        exception = any(
            _CHALLENGE.search(line) or _NEGATIVE.search(line) for line in relevant
        )
        if challenge and not exception:
            continue
        study = any(
            _STUDY.search(line) and re.search(r"\d", line)
            for line in (relevant if require_scene else [body])
        )
        if _OUTCOME.search(focus) and not study:
            continue
        if study or any(_ACCOUNT.search(line) for line in relevant):
            return {"gap": None, "host": None}
        if require_issuer and not (host and issuer_page(row, title)):
            continue
        if (publisher and not named) or not (document or named):
            continue
        if exception or any(
            _ACTION.search(line) or _SOURCE.search(line) or re.search(r"\d", line)
            for line in relevant
        ):
            return {"gap": None, "host": None}
    return {
        "gap": gap,
        "host": _site(
            publisher, topic, candidates, blocked, require_issuer=require_issuer
        ),
    }
