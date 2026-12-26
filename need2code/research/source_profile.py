"""Original source-shape policy, with exact UTF-16 locations for embedded leads."""

import re
import unicodedata
from urllib.parse import urlsplit

from need2code.compat import js_trim, utf16_length, utf16_slice

POLICY = "original-source-material-profile-v1"
TARGET = re.compile(
    r"^/([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)/([A-Za-z0-9_.-]{1,100})/(issues|pull)/([1-9][0-9]*)/?$"
)
TOKENS = re.compile(
    r"""(?<![A-Za-z0-9_:/@])https?://[^\s<>()[\]`"'，。]+""", re.IGNORECASE
)


def github_target(raw):
    if not isinstance(raw, str) or any(not 33 <= ord(char) <= 126 for char in raw):
        return None
    try:
        parsed = urlsplit(raw)
        if (
            parsed.scheme != "https"
            or parsed.hostname != "github.com"
            or parsed.port
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
            and not re.fullmatch(
                r"(?:issuecomment-[0-9]+|issue-[0-9]+|pullrequestreview-[0-9]+|discussion_r[0-9]+)",
                parsed.fragment,
            )
            or not re.match(r"https://github\.com/", raw, re.IGNORECASE)
            or "\\" in raw
            or "%" in raw
        ):
            return None
        matched = TARGET.fullmatch(parsed.path)
        if not matched or matched[2] in (".", ".."):
            return None
        return matched.groups()
    except ValueError:
        return None


def original_links(original, own_url=None):
    leads, pulls, repositories, rejected = {}, set(), set(), 0
    own = github_target(own_url)
    for match in TOKENS.finditer(original):
        raw = match[0]
        target = github_target(raw)
        if target is None:
            if re.search("github", raw, re.IGNORECASE):
                rejected += 1
            continue
        owner, repo, kind, number = target
        repository = (owner + "/" + repo).lower()
        repositories.add(repository)
        key = f"{repository}/{kind}/{number}"
        if kind == "pull":
            pulls.add(key)
            continue
        if (
            own
            and own[2] == "issues"
            and (own[0] + "/" + own[1]).lower() == repository
            and own[3] == number
        ):
            continue
        if key in leads:
            continue
        url_start = utf16_length(original[: match.start()])
        url_end = url_start + utf16_length(raw)
        start, end = max(0, url_start - 180), min(utf16_length(original), url_end + 180)
        leads[key] = {
            "sourceId": "github",
            "kind": "issue",
            "url": raw,
            "owner": owner,
            "repository": repo,
            "issueNumber": number,
            "verified": False,
            "discoveryMethod": "embedded_original_issue_link",
            "context": {
                "text": utf16_slice(original, start, end),
                "start": start,
                "end": end,
                "urlStart": url_start,
                "urlEnd": url_end,
            },
        }
    return {
        "upstreamLeads": list(leads.values()),
        "counts": {
            "issueUrls": len(leads),
            "pullRequestUrls": len(pulls),
            "referencedRepositories": len(repositories),
            "rejectedGithubUrls": rejected,
        },
    }


def title_identity(value):
    value = re.sub(r"^#{1,3}\s+", "", js_trim(value))
    while value and unicodedata.category(value[0])[0] not in ("L", "N"):
        value = value[1:]
    value = js_trim(
        re.sub(
            r"\s+\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{2}(?:\s+UTC)?)?\s*$",
            "",
            value,
            flags=re.IGNORECASE,
        )
    )
    suffix = re.search(
        r"(?:日报|周报|生态简报|动态简报|聚合报告|摘要汇总|(?:daily|weekly)\s+(?:digest|report|summary|roundup)|(?:activity|ecosystem)\s+(?:digest|report|summary)|digest)$",
        value,
        re.IGNORECASE,
    )
    if suffix is None:
        return None
    prefix = value[: suffix.start()]
    if len(prefix) > 80 or any(
        unicodedata.category(char)[0] not in ("L", "N") and char not in " _./-"
        for char in prefix
    ):
        return None
    return re.sub(r"\s+", " ", value.lower())


def upstream_truncated(original):
    tail = utf16_slice(original, max(0, utf16_length(original) - 4096))
    limit = re.search(
        r"(?:内容|报告|正文)[^\n。！？]{0,80}(?:超过|超出|达到)[^\n。！？]{0,80}(?:GitHub\s*Issue[^\n。！？]{0,20}(?:上限|限制)|(?:字符|长度|大小)(?:上限|限制))|(?:content|report|body)[^\n.]{0,80}(?:exceed(?:s|ed)?|truncat(?:ed|ion)|cut short)[^\n.]{0,80}(?:GitHub\s+issue[^\n.]{0,30}(?:limit|maximum)|(?:character|length|size)[^\n.]{0,20}limit)",
        tail,
        re.IGNORECASE,
    )
    complete = re.search(
        r"(?:完整(?:报告|内容|正文)|全文)[^\n。！？]{0,100}(?:见|参见|查看|文件|链接)|(?:full|complete)\s+(?:report|content|text)[^\n.]{0,100}(?:see|available|file|markdown|link)|see\s+[^\n.]{0,80}(?:file|markdown|link)[^\n.]{0,40}\bfor\s+the\s+(?:full|complete)\s+(?:report|content|text)",
        tail,
        re.IGNORECASE,
    )
    return bool(limit and complete)


def _can_be_digest(item):
    # Only a GitHub issue body can be classified as a generated aggregate.
    url = item.get("url")
    return item.get("sourceId") == "github" and isinstance(url, str) and "#" not in url


def discovery_only(item):
    """Check eligibility without scanning unrelated originals for embedded leads."""
    return _can_be_digest(item) and profile(item)["discoveryOnly"]


def profile(item):
    original = item.get("text") if isinstance(item.get("text"), str) else ""
    opening = utf16_slice(original, 0, 2500)
    first = next((line for line in opening.splitlines() if js_trim(line)), "")
    heading = title_identity(first) if re.match(r"\s*#{1,3}\s+", first) else None
    title = (
        title_identity(item["title"]) if isinstance(item.get("title"), str) else None
    )
    own = github_target(item.get("url"))
    supported = own and own[2] == "issues" and _can_be_digest(item)
    generated = re.search(
        r"(?:^|[|｜>])\s*(?:生成时间|生成于|generated(?:\s+(?:at|on))?|generation\s+time)\s*[:：]\s*\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s|$)",
        opening,
        re.IGNORECASE | re.MULTILINE,
    )
    links = original_links(original, item.get("url"))
    declared = any(
        int(match[1]) >= 2
        for match in re.finditer(
            r"(?:覆盖项目|项目覆盖|projects?\s+covered|repositories\s+covered)\s*[:：]\s*([0-9]+)",
            opening,
            re.IGNORECASE,
        )
    )
    counts = bool(
        re.search(r"\bIssues?\s*[:：]\s*[0-9]+", opening, re.IGNORECASE)
        and re.search(r"\bPRs?\s*[:：]\s*[0-9]+", opening, re.IGNORECASE)
    )
    multiple = (
        links["counts"]["referencedRepositories"] >= 2
        and links["counts"]["issueUrls"] + links["counts"]["pullRequestUrls"] >= 3
    )
    declared_activity = declared and counts
    discovery = bool(
        supported
        and title
        and heading == title
        and generated
        and counts
        and (multiple or declared_activity)
    )
    reasons = []
    if discovery:
        reasons.extend(
            [
                "github_issue_body_scope",
                "own_report_title_and_heading",
                "structured_generation_timestamp",
                "structured_issue_and_pr_counts",
            ]
        )
        if multiple:
            reasons.append("multiple_repository_issue_or_pr_references")
        if declared_activity:
            reasons.append("declared_multi_project_activity_counts")
    truncated = upstream_truncated(original)
    if truncated:
        reasons.append("explicit_upstream_truncation_disclosure")
    return {
        "policyVersion": POLICY,
        "classification": "generated_aggregate" if discovery else "unclassified",
        "discoveryOnly": discovery,
        "reasons": reasons,
        "upstreamTruncated": truncated,
        **links,
    }
