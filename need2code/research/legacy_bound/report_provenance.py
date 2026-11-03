"""Lossless recorded source relationships; metadata never becomes a citation."""

import math
import re
from collections import Counter

from ada_url import URL

from ..identity import stringify


def display(raw):
    if not isinstance(raw, str) or not raw.strip():
        return "未知 / Unknown"
    raw = re.sub(
        r"[\x00-\x1f\x7f\u2028\u2029]",
        lambda m: {"\n": "\\n", "\r": "\\r", "\t": "\\t"}.get(
            m[0], f"\\u{ord(m[0]):04x}"
        ),
        raw,
    )
    return re.sub(
        r"""[<>"'\[\]()*_`#!|\\]""",
        lambda m: f"&#{ord(m[0])};",
        raw.replace("&", "&amp;"),
    )


def link(raw):
    if not isinstance(raw, str) or not raw.strip():
        return display(raw)
    try:
        url = URL(raw)
        if url.protocol not in ("http:", "https:"):
            return display(raw)
        if re.search(r"[\[\]\\]", url.href):
            return (
                re.sub(r"[:.]", lambda m: f"&#{ord(m[0])};", display(raw))
                + "（仅显示原地址；Markdown 会改写目标，未生成链接）"
            )
        return f"[{display(raw)}](<{url.href.replace('&', '&amp;')}>)"
    except ValueError:
        return display(raw)


def reference(id):
    return (
        f"[evidence:{id}]"
        if re.fullmatch(r"[A-Za-z0-9_-]+", id)
        else "evidence ID（仅显示）: " + display(id)
    )


class Provenance:
    def __init__(self, evidence, cited_ids):
        self.counts = Counter(cited_ids)
        by_id = {e["id"]: e for e in evidence}
        cited = [by_id[id] for id in self.counts if id in by_id]
        self.memberships: dict[str, list[str]] = {}
        groups = []
        for key, label, prefix, is_url in (
            (
                "canonicalUrl",
                "共用已记录 Canonical URL（页面／讨论定位，不推断线程关系）",
                "P",
                True,
            ),
            ("author", "同平台作者字符串相同（身份未认证，不等于同一人）", "A", False),
            (
                "parentId",
                "同平台原始 parentId 保存值相同（不补全父子关系）",
                "R",
                False,
            ),
        ):
            buckets: dict[str, list] = {}
            for e in cited:
                if not all(
                    isinstance(e.get(k), str) and e[k].strip()
                    for k in ("sourceId", key)
                ):
                    continue
                buckets.setdefault(stringify([e["sourceId"], e[key]]), []).append(e)
            ordinal = 0
            for records in buckets.values():
                if len(records) < 2:
                    continue
                ordinal += 1
                name = f"{prefix}{ordinal}"
                value = (link if is_url else display)(records[0][key])
                groups.append(
                    f"- {name} · {label} · sourceId: {display(records[0]['sourceId'])}: {value}\n  原文记录: "
                    + " ".join(reference(e["id"]) for e in records)
                )
                for e in records:
                    self.memberships.setdefault(e["id"], []).append(name)
        self.relationship_index = (
            "\n\n".join(
                [
                    "## 来源关系索引 / Recorded source relationships",
                    "仅对本报告引用的原文记录按同平台、完全相同的已保存字段列组。相同作者字符串不认证身份；相同页面或 parentId 不证明原文独立，也不补全缺失关系。不同组也不代表独立来源。",
                    *groups,
                ]
            )
            if groups
            else ""
        )

    def render(self, e):
        meta = e.get("metadata") or {}
        raw = meta.get("rawExternalId")
        if (
            isinstance(raw, (int, float))
            and not isinstance(raw, bool)
            and math.isfinite(raw)
        ):
            raw = stringify(raw)
        count, relations = self.counts.get(e["id"], 1), self.memberships.get(e["id"])
        attribution = meta.get("marketAttribution")
        label = (
            "用户声明，未独立验证"
            if attribution == "user_attested"
            else "未验证"
            if attribution == "unknown"
            else "来源标记已验证"
            if meta.get("marketVerified") is True
            else "未验证"
        )
        return "\n\n".join(
            [
                f"来源原文 URL: {link(e.get('url'))} · 已记录 Canonical URL（页面／讨论定位）: {link(e.get('canonicalUrl'))}",
                f"作者（来源字符串，身份未认证）: {display(e.get('author'))} · 发布日期（来源记录）: {display(e.get('publishedAt'))} · 采集日期: {display(e.get('retrievedAt'))}",
                f"原文身份: {reference(e['id'])} · sourceId: {display(e.get('sourceId'))} · externalId（保存值）: {display(e.get('externalId'))} · rawExternalId（来源原始 ID）: {display(raw)} · 原始 parentId（保存值，未提供则未知）: {display(e.get('parentId'))}",
                f"材料类型: {display(e.get('kind'))} · 语言: {display(e.get('language'))} · 地域记录（{label}）: {display(e.get('market'))} · 完整度: {display(e.get('completeness'))}",
                *(
                    [
                        f"重复引用: 此原文记录在本报告引用 {count} 次（含 AI 核验记录）；不是 {count} 个独立来源。"
                    ]
                    if count > 1
                    else []
                ),
                *(
                    [
                        f"来源关系索引: {' / '.join(relations)}（共享记录字段，不是独立来源计数）。"
                    ]
                    if relations
                    else []
                ),
                *(
                    [
                        "回复关系记录: 仅主题父级；没有已记录的回复对象，不从 @ 提及推断父子关系。"
                    ]
                    if meta.get("replyRelation") == "topic_parent_only"
                    else []
                ),
            ]
        )
