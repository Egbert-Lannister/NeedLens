"""Order a validated search window before its immutable discovery receipt.

These are scheduling hints only. Neither a host name nor a matching excerpt
certifies a publisher, a stance or an original. Keep candidate URLs intact.
"""

import re
import unicodedata
from urllib.parse import urlsplit

_HAN = re.compile(r"[\u3400-\u9fff]+")
_GENERIC = re.compile(
    r"官方网站|官网|官方|帮助中心|使用指南|开放平台|文档|操作手册|原始数据|实证研究|"
    r"\b(?:official|docs?|documentation|manual|help|guide|the|for|and|how|to|of|in|a|on)\b"
)
_REFERENCE = re.compile(
    r"(?:^|[./])(?:help(?:center)?|hc|support|docs?|opendocs|open|developers?|"
    r"reference|manual|guides?|faq|standards|statistics|data|datasets?|"
    r"publications|research|doi)(?:[./]|$)|"
    r"\.(?:gov|edu)(?:\.[a-z]{2})?/"
)
_COMMUNITY = re.compile(r"/(?:articles?|blog|posts?|community|forum|discussions?)/")
_SOURCE = re.compile(
    r"帮助中心|使用手册|开放平台|操作指南|适用范围|开发文档|文档中心|服务条款|统计公报|原始数据|"
    r"研究方法|随机对照|\b(?:documentation|user guide|dataset|methodology|"
    r"release notes|clinical trial|randomized|doi:)"
)
_PROMOTION = re.compile(
    r"广告推广|付费推广|立即咨询|免费试用|加盟热线|十大推荐|排行榜|转载自|"
    r"\b(?:sponsored|advertorial|affiliate links?|buy now|book a demo|top \d+)\b"
)
_DOWNLOAD = re.compile(
    r"下载站|下载中心|下载地址|(?:app|客户端|软件|安卓|正版|官方版|最新版|手机版)\s*下载|"
    r"下载\s*(?:app|手机版|官方版|最新版|安卓版)|\b(?:apk|modded|free download)\b"
)
_CHALLENGE = re.compile(
    r"不支持|不适用|未能|并未|限制|无效|失败|例外|缺陷|"
    r"\b(?:unsupported|failed|limitations?|exceptions?|no effect|not supported|"
    r"no significant|drawbacks?|regressions?)\b"
)
_GUIDE = re.compile(
    r"常见问题|操作说明|操作步骤|使用说明|用户手册|使用手册|操作指南|帮助中心|"
    r"\b(?:instructions?|user guides?|help center|faq|manual)\b"
)
_GUIDE_PATH = re.compile(
    r"/(?:user[-_]guides?|help[-_]center|getting[-_]started|api[-_]reference)(?:/|$)"
)
_STEP = re.compile(
    r"点击|单击|勾选|选中|依次选择|选择.{0,18}(?:菜单|选项|按钮)|进入.{0,20}(?:页面|设置)|"
    r"仅支持|仅限|操作路径|第[一二三\d]步|"
    r"\b(?:click|select|choose|go to|tap|navigate to|step \d+|only available)\b"
)
_DATA = re.compile(
    r"数据集|统计(?:表|公报|数据)|原始数据|研究方法|实验组|对照组|置信区间|"
    r"\b(?:datasets?|metadata|statistics|sample size|methodology|confidence interval|"
    r"clinical trial|control group)\b"
)
_EXPERIENCE = re.compile(
    r"使用体验|自述|亲历|亲测|使用感受|用户反馈|实际体验|"
    r"\b(?:my experience|first.hand|user feedback|user reviews?)\b"
)
_PERSONAL = re.compile(
    r"我在|我用|我曾|我们[用在]|亲身经历|亲测|"
    r"\b(?:i|we) (?:used|tried|tested|experienced|encountered|found)\b"
)
_INDEX = re.compile(
    r"资源导航|文章汇总|内容聚合|大全|站点地图|更新日志|版本日志|"
    r"\b(?:roundup|aggregator|sitemap|changelog|release notes)\b"
)


def _normal(text):
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def _terms(text):
    words = set(re.findall(r"[^\W_]{2,}", _HAN.sub(" ", text)))
    for span in _HAN.findall(text):
        words.update(span[i : i + 2] for i in range(len(span) - 1))
    return words


def _passages(title, snippet, topic):
    """Keep a search hit and its action or limitation close together."""
    for line in [title, *re.split(r"[\r\n。！？!?；;]|\.\s", snippet)]:
        line = _normal(line)
        for offset in range(0, len(line), 160):
            window = line[offset : offset + 240]
            hits = len(topic & _terms(window))
            if hits:
                yield window, hits


def _matched(phrases, text, terms):
    return sum(p in text if _HAN.search(p) else p in terms for p in phrases)


def ranked_leads(request, candidates):
    """Reward specific matches and original publication formats within a topic."""
    query = re.sub(r"\b(?:site|filetype):\S+", "", _normal(request["query"]))
    quoted = re.findall(r'["“]([^"”]{2,120})["”]', query)
    focus = _EXPERIENCE.sub(" ", _GENERIC.sub(" ", query))
    topic = _terms(focus) or _terms(query)
    # Whole phrases in a title and explicit names in a publisher host can
    # identify a publisher even when its domain differs from the query script.
    parts_in_order = re.findall(r"[^\W_]{2,}", focus)
    phrases = set(parts_in_order)
    if not topic or len(candidates) < 2:
        return candidates
    challenge = request.get("intent") == "challenge" or _CHALLENGE.search(query)
    data = _DATA.search(query)
    experience = _EXPERIENCE.search(query)
    publisher = _normal((request.get("searchPivot") or {}).get("publisher", ""))
    # Publications often concatenate two words in a domain label. Only
    # compare whole labels with approved words, never URL parameters.
    names = phrases | {"".join(parts_in_order[:2]), publisher.replace(" ", "")}
    # Keep brand-only pages below documents about the requested action.
    subject = topic - _terms(publisher) or topic
    remaining = []
    for position, item in enumerate(candidates):
        parts = urlsplit(item["url"])
        host = (parts.hostname or "").removeprefix("www.")
        title = _normal(item["title"][:512])
        if item["title"] == item["url"] or title.startswith(
            (host + "/", "www." + host + "/")
        ):
            title = ""
        snippet = item["snippet"][:4000]
        excerpt = _normal(snippet)
        body = f"{title} {excerpt}"
        words = _terms(body)
        heading = _terms(title)
        matches = len(topic & words)
        passages = list(_passages(title, snippet, topic))
        nearby = max((n for _, n in passages), default=0)
        # Several terms in a short passage or title are more useful than an
        # equivalent number scattered across a long index or release history.
        score = (30 * matches + 30 * nearby + 20 * len(topic & heading)) // len(topic)
        if phrases:
            score += 18 * _matched(phrases, body, words) // len(phrases)
        if quoted:
            score += 22 * sum(p in body for p in quoted) // len(quoted)
        # An official-looking site without substantive overlap cannot displace
        # a relevant original. URL parameters never earn a reference bonus.
        exact_title = bool(_matched(phrases, title, heading))
        named_host = any(p in names and len(p) >= 3 for p in host.split(".")[:-1])
        if matches and (matches >= min(2, len(topic)) or exact_title or named_host):
            # Preserve part of the provider's relevance ranking. Syndicated
            # articles often repeat more query words than a primary table.
            score += max(0, 16 - 4 * position)
            score += 10 * exact_title + 20 * named_host
            path = parts.path.casefold()
            reference = (
                _REFERENCE.search(host + path) and not _COMMUNITY.search(path)
            ) or _GUIDE_PATH.search(path)
            if reference:
                score += 26
            if not subject & words:
                score -= 32
            if _SOURCE.search(title) or any(_SOURCE.search(s) for s, _ in passages):
                score += 12
            if publisher and publisher in title and (reference or _GUIDE.search(title)):
                score += 12
            if challenge and any(_CHALLENGE.search(s) for s, _ in passages):
                score += 28
            if experience and any(_PERSONAL.search(s) for s, _ in passages):
                score += 52
            if data and any(_DATA.search(s) for s, _ in passages):
                score += 24
            if not experience and _GUIDE.search(title):
                score += 12
            if not (experience or data) and any(_STEP.search(s) for s, _ in passages):
                score += 30 if reference else 16
            if _INDEX.search(title) and not _INDEX.search(query):
                score -= 26
        if _PROMOTION.search(body):
            score -= 30
        if _DOWNLOAD.search(title) and not _DOWNLOAD.search(query):
            score -= 65
        remaining.append((score, host, excerpt if len(excerpt) >= 35 else "", item))

    # Rerank greedily so closely matched independent hosts get a chance
    # before the per-discovery admission boundary. Ties retain provider order.
    hosts: set[str] = set()
    seen: set[str] = set()
    ordered = []
    while remaining:
        index = max(
            range(len(remaining)),
            key=lambda i: (
                remaining[i][0]
                - 18 * (remaining[i][1] in hosts)
                - 80 * (remaining[i][2] in seen)
            ),
        )
        _, host, excerpt, item = remaining.pop(index)
        ordered.append(item)
        hosts.add(host)
        if excerpt:
            seen.add(excerpt)
    return ordered
