"""Server-owned collection accounting, separate from evidence and model verdicts."""

import json
import re

from ada_url import URL, URLSearchParams

from need2code.compat import js_trim, utf16_length, utf16_slice

from ..identity import text_hash
from ..source_profile import profile
from ..urls import canonical_url
from .analysis_scope import excluded

STATUSES = {
    "available",
    "needs_configuration",
    "needs_login",
    "access_denied",
    "rate_limited",
    "blocked",
    "partial",
    "empty",
    "unsupported",
    "failed",
    "unverified",
}
TASK_STATUSES = {"pending", "running", "completed", "failed", "cancelled", "paused"}
STOPS = {
    "questions_answered",
    "user_evidence_required",
    "no_new_evidence",
    "actionable_sources_exhausted",
}


def value(raw):
    return raw if isinstance(raw, str) else ""


def allowed(raw, permitted):
    return raw if isinstance(raw, str) and raw in permitted else "unknown"


def count(raw):
    return raw if type(raw) is int and 0 <= raw <= 9007199254740991 else 0


def parse(raw):
    try:
        result = json.loads(raw or "null")
        return result if isinstance(result, dict) else None
    except (ValueError, TypeError):
        return None


def http(raw):
    try:
        result = URL(raw)
        return result if result.protocol in ("http:", "https:") else None
    except ValueError:
        return None


def identity(raw):
    return canonical_url(raw) if http(raw) else None


def target(raw):
    url = http(raw)
    result = {
        "identity": text_hash(identity(raw) or raw),
        "url": None,
        "redacted": True,
    }
    if not url:
        return result
    url.username = url.password = url.hash = ""
    params, changed = URLSearchParams(url.search), False
    for key in list(params.keys()):
        if re.search(
            r"token|key|secret|auth|sig|session|cookie|credential|passw|passwd|pwd|code|jwt|bearer|sas",
            key,
            re.IGNORECASE,
        ):
            params.delete(key)
            changed = True
    if changed:
        url.search = str(params)
    result.update(url=url.href, redacted=url.href != raw)
    return result


def display_data(raw):
    raw = re.sub(
        r"""https?://[^\s<>"']+""",
        lambda m: target(m[0])["url"] or "[URL omitted]",
        raw,
        flags=re.IGNORECASE,
    )
    raw = re.sub(
        r"\bauthorization\s*[:=]\s*(?:bearer|basic)\s+[^\s,;]+",
        "authorization=[redacted]",
        raw,
        flags=re.IGNORECASE,
    )
    return re.sub(
        r"\b((?:api[_-]?)?key|access[_-]?token|token|secret|password|passwd|pwd|authorization|cookie|sig)\s*[:=]\s*[^\s,;]+",
        r"\1=[redacted]",
        raw,
        flags=re.IGNORECASE,
    )


def scope(record, hypotheses):
    return {
        "language": value(record.get("language")) or "unknown",
        "region": value(record.get("region")) or "unspecified",
        "hypothesisIds": list(
            dict.fromkeys(
                h
                for h in record.get("hypothesisIds", [])
                if isinstance(h, str) and h in hypotheses
            )
        )
        if isinstance(record.get("hypothesisIds"), list)
        else [],
    }


def urls(spec):
    multiple = (
        [value(u) for u in spec["urls"]] if isinstance(spec.get("urls"), list) else []
    )
    return list(dict.fromkeys(u for u in [value(spec.get("url")), *multiple] if u))


def text(raw):
    raw = re.sub(r"[\x00-\x1f\x7f]", " ", str(raw))
    return re.sub(
        r"""[<>"'\[\]()*_`#!|\\]""",
        lambda m: f"&#{ord(m[0])};",
        raw.replace("&", "&amp;"),
    )


def render(disclosure):
    d = disclosure
    lines = [
        "## 采集披露与剩余范围 / Collection disclosure and remaining scope",
        "以下由服务器根据采集记录生成，不是模型结论。发现线索、访问状态和存有材料均不构成支持／反对、付费或市场充分度证据；来源访问失败不等于需求不存在。语言不是地域来源证明。",
        f"停止原因: {text(d['stopReason'])}。授权且未排除材料 {d['materialCount']} 项；语言未验证 {d['languageUnverifiedCount']} 项，地域未验证 {d['regionUnverifiedCount']} 项。材料条数不代表独立来源数。已撤回材料不在披露范围内。",
    ]

    def scope_text(item):
        return f"语言: {text(item['language'])} · 地域: {text(item['region'])} · 假设: {', '.join(map(text, item['hypothesisIds'])) or '未登记'}"

    def target_text(t):
        return (
            f"目标 {t['identity']} · {text(t['url']) if t['url'] else '无效或非 HTTP(S) 地址，未展示'}"
            + ("（显示地址已规范化／脱敏）" if t["redacted"] else "")
        )

    states = {
        "material_recorded": "同来源和 URL 已存非搜索摘要材料；不表示正文、回复完整或语义合格",
        "attempted_without_matching_material": "已尝试抽取，没有匹配的非搜索摘要材料",
        "queued": "已登记抽取任务，尚未尝试",
        "not_scheduled": "尚未登记匹配的抽取任务",
    }
    lines.extend(
        [
            "### 尚待核验的发现线索 / Discovery leads",
            "摘要是未经核验的发现记录，不是正文引用或结论；已存材料仍须单独核验市场、完整度和论断。",
        ]
    )
    for lead in d["leads"]:
        lines.extend(
            [
                f"- {text(lead['title'])} · 材料 ID: {text(lead['materialId'])} · {scope_text(lead)}",
                target_text(lead["target"]),
                f"摘要预览（非逐字证据，显示内容经过转义／脱敏）：{text(lead['snippetPreview'])}",
                f"显示前 {lead['previewChars']} / {lead['originalChars']} 个 UTF-16 单元；{states[lead['collectionState']]}。匹配任务: {', '.join(map(text, lead['taskIds'])) or '无'}。",
            ]
        )
        for m in lead["matchedMaterials"]:
            lines.append(
                f"已存材料 ID: {text(m['id'])} · 完整度: {text(m['completeness'])} · {scope_text(m)} · 语言已标记核验: {m['languageVerified']} · 地域已标记核验: {m['marketVerified']}"
            )
    if not d["leads"]:
        lines.append("没有记录到搜索发现线索；这不表示没有相关内容。")
    if d.get("discoveryIndexes"):
        lines.extend(
            [
                "### 聚合索引与未访问原文 / Aggregate indexes and unvisited originals",
                "索引解释不是用户或维护者原话，不作为独立事实。未调度、失败与已存材料分别披露；已存不等于通过语义核验。",
            ]
        )
        for index in d["discoveryIndexes"]:
            lines.extend(
                [
                    f"- 材料 ID: {text(index['materialId'])} · {text(index['title'])} · {scope_text(index)}",
                    target_text(index["target"]),
                    f"分类: {text(index['classification'])} · 依据: {', '.join(map(text, index['reasons']))} · 已存 {index['storedCharacters']} 个 UTF-16 单元 · 上游声明截断: {index['upstreamTruncated']} · PR 链接: {index['pullRequestUrls']} · 拒绝解析地址: {index['rejectedGithubUrls']}",
                ]
            )
            for linked in index["linkedOriginals"]:
                lines.append(
                    f"{target_text(linked['target'])} · {states[linked['collectionState']]} · 任务: {', '.join(map(text, linked['taskIds'])) or '无'} · 材料: {', '.join(map(text, linked['materialIds'])) or '无'}"
                )
    lines.extend(
        [
            "### 来源覆盖 / Source coverage",
            "任务次数只表示实际尝试；最近状态不代表全部目标均可访问，导入材料不证明本轮访问成功。",
        ]
    )
    for s in d["sources"]:
        lines.append(
            f"- {text(s['sourceId'])} · {'计划内' if s['approved'] else '已有材料／任务'} · 尝试发现 {s['attemptedDiscover']} / 抽取 {s['attemptedExtract']} · 材料 {s['materialCount']}（非摘要 {s['nonSnippetCount']}，非合格事实计数） · 语言未验证 {s['languageUnverifiedCount']} / 地域未验证 {s['regionUnverifiedCount']} · 最近状态 {s['latestStatus']}; discover={s['discovery']}; extract={s['detail']}; replies={s['replies']}"
        )
    lines.extend(
        [
            "### 逐任务实际范围 / Task-level collection status",
            "completed 只表示任务结束；available 不是事实核验。多 URL 返回状态不能赋给每个目标。回复 none_confirmed=确认无回复，unknown=未知，unavailable=不可访问，partial=部分，complete_for_requested_scope=请求范围内完成。只展示安全状态码，不复制原始错误或请求头。",
        ]
    )
    for t in d["tasks"]:
        lines.extend(
            [
                f"- 任务 {text(t['id'])} · {text(t['sourceId'])}/{t['kind']} · {scope_text(t)} · 查询: {text(t['query']) or '未登记'}",
                f"任务状态={t['status']}; 尝试次数={t['attempts']}; {'已尝试' if t['attempted'] else '未尝试'}; 返回={t['resultStatus']}; 正文={t['body']}; 回复={t['replies']}"
                + ("; 记录不可解析，范围未知" if t["malformed"] else ""),
                *[target_text(u) for u in t["targets"]],
            ]
        )
    if not d["tasks"]:
        lines.append("没有登记采集任务，不能据此声称来源已穷尽。")
    lines.append("### 尚未完成的续采 / Remaining registered batches")
    for c in d["remaining"]:
        lines.extend(
            [
                f"- 检查点 {text(c['id'])} · {text(c['sourceId'])} · 已提交 {c['pagesRead']} 批 · {scope_text(c)} · 查询: {text(c['query']) or '未登记'}"
                + (" · 记录不可解析，范围未知" if c["malformed"] else ""),
                *[target_text(u) for u in c["targets"]],
            ]
        )
    if not d["remaining"]:
        lines.append(
            "没有登记可继续的检查点；未尝试、失败、部分或空结果仍以上述记录为准，这不表示穷尽平台或回复。"
        )
    return "\n\n".join(lines)


def build(source):
    plan = source["plan"]
    hypotheses = {h["id"] for h in plan["hypotheses"]}
    evidence = [e for e in source["evidence"] if not excluded(e)]
    tasks = []
    for row in source["tasks"]:
        spec, result = parse(row["spec"]), parse(row.get("result"))
        coverage = (result or {}).get("coverage")
        coverage = coverage if isinstance(coverage, dict) else {}
        s = spec or {}
        d = {
            "id": row["id"],
            "sourceId": value(s.get("sourceId")) or "unknown",
            "kind": allowed(s.get("kind"), {"discover", "extract"}),
            "query": display_data(value(s.get("query"))),
            **scope(s, hypotheses),
            "targets": [target(u) for u in urls(s)],
            "status": allowed(row["status"], TASK_STATUSES),
            "attempts": count(row["attempts"]),
            "attempted": count(row["attempts"]) > 0 or bool(row.get("startedAt")),
            "resultStatus": allowed((result or {}).get("status"), STATUSES),
            "body": allowed(
                coverage.get("body"), {"complete", "partial", "unavailable", "unknown"}
            ),
            "replies": allowed(
                coverage.get("replies"),
                {
                    "none_confirmed",
                    "unavailable",
                    "partial",
                    "complete_for_requested_scope",
                    "unknown",
                },
            ),
            "malformed": spec is None or bool(row.get("result")) and result is None,
        }
        tasks.append((d, [key for u in urls(s) if (key := identity(u)) is not None]))

    def matched(source_id, url):
        key = identity(url)
        linked = [
            t
            for t, keys in tasks
            if key
            and t["sourceId"] == source_id
            and t["kind"] == "extract"
            and key in keys
        ]
        materials = [
            e
            for e in evidence
            if key
            and e["sourceId"] == source_id
            and e["kind"] != "search_snippet"
            and js_trim(e["text"])
            and identity(e.get("canonicalUrl") or e["url"]) == key
        ]
        state = (
            "material_recorded"
            if materials
            else "attempted_without_matching_material"
            if any(t["attempted"] for t in linked)
            else "queued"
            if linked
            else "not_scheduled"
        )
        return linked, materials, state

    def material_scope(e):
        return scope(
            {
                "language": e.get("language"),
                "region": e.get("market"),
                "hypothesisIds": e.get("hypothesisIds"),
            },
            hypotheses,
        )

    def verified(e):
        return {
            k: (e.get("metadata") or {}).get(k) is True
            for k in ("languageVerified", "marketVerified")
        }

    leads, indexes = [], []
    for e in evidence:
        if e["kind"] == "search_snippet":
            linked, materials, state = matched(
                e["sourceId"], e.get("canonicalUrl") or e["url"]
            )
            preview = utf16_slice(e["text"], 0, 600)
            leads.append(
                {
                    "id": "lead-" + text_hash(e["sourceId"] + "\0" + e["id"])[:20],
                    "materialId": e["id"],
                    "sourceId": e["sourceId"],
                    "title": display_data(e.get("title") or "（无标题）"),
                    "target": target(e["url"]),
                    "snippetPreview": display_data(preview),
                    "originalChars": utf16_length(e["text"]),
                    "previewChars": utf16_length(preview),
                    "previewRedacted": display_data(preview) != preview,
                    **material_scope(e),
                    **verified(e),
                    "taskIds": [t["id"] for t in linked],
                    "matchedMaterials": [
                        {
                            "id": m["id"],
                            "completeness": m["completeness"],
                            **material_scope(m),
                            **verified(m),
                        }
                        for m in materials
                    ],
                    "collectionState": state,
                }
            )
        material_profile = profile(e)
        if material_profile["discoveryOnly"]:
            originals = []
            for lead in material_profile["upstreamLeads"]:
                linked, materials, state = matched(lead["sourceId"], lead["url"])
                originals.append(
                    {
                        "target": target(lead["url"]),
                        "taskIds": [t["id"] for t in linked],
                        "materialIds": [m["id"] for m in materials],
                        "collectionState": state,
                    }
                )
            indexes.append(
                {
                    "materialId": e["id"],
                    "sourceId": e["sourceId"],
                    "target": target(e["url"]),
                    "title": display_data(e.get("title") or "（无标题）"),
                    **material_scope(e),
                    "classification": material_profile["classification"],
                    "reasons": material_profile["reasons"],
                    "storedCharacters": utf16_length(e["text"]),
                    "upstreamTruncated": material_profile["upstreamTruncated"],
                    "rejectedGithubUrls": material_profile["counts"][
                        "rejectedGithubUrls"
                    ],
                    "pullRequestUrls": material_profile["counts"]["pullRequestUrls"],
                    "linkedOriginals": originals,
                }
            )
    source_ids = list(
        dict.fromkeys(
            [
                *plan["sourceIds"],
                *[e["sourceId"] for e in evidence],
                *[t["sourceId"] for t, _ in tasks],
            ]
        )
    )

    def unverified(records):
        return {
            "languageUnverifiedCount": sum(
                (e.get("metadata") or {}).get("languageVerified") is not True
                for e in records
            ),
            "regionUnverifiedCount": sum(
                not e.get("market")
                or (e.get("metadata") or {}).get("marketVerified") is not True
                for e in records
            ),
        }

    sources = []
    for source_id in source_ids:
        records, attempts = (
            [e for e in evidence if e["sourceId"] == source_id],
            [t for t, _ in tasks if t["sourceId"] == source_id],
        )
        latest: dict = next(
            (s for s in source.get("sourceStatuses", []) if s["sourceId"] == source_id),
            {},
        )
        sources.append(
            {
                "sourceId": source_id,
                "approved": source_id in plan["sourceIds"],
                "attemptedDiscover": sum(
                    t["kind"] == "discover" and t["attempted"] for t in attempts
                ),
                "attemptedExtract": sum(
                    t["kind"] == "extract" and t["attempted"] for t in attempts
                ),
                "materialCount": len(records),
                "nonSnippetCount": sum(e["kind"] != "search_snippet" for e in records),
                **unverified(records),
                "latestStatus": allowed(latest.get("status"), STATUSES),
                **{
                    k: allowed(latest.get(k), STATUSES)
                    for k in ("discovery", "detail", "replies")
                },
            }
        )
    remaining = []
    for c in source.get("checkpoints", []):
        if c["status"] == "available":
            spec = parse(c["request"])
            remaining.append(
                {
                    "id": c["id"],
                    "sourceId": c["sourceId"],
                    "query": display_data(value((spec or {}).get("query"))),
                    "targets": [target(u) for u in urls(spec or {})],
                    "pagesRead": count(c["pagesRead"]),
                    "malformed": spec is None,
                    **scope(spec or {}, hypotheses),
                }
            )
    return {
        "protocol": "server_collection_disclosure_v1",
        "stopReason": allowed(source["stopReason"], STOPS)
        if source.get("stopReason")
        else "awaiting_confirmation",
        "materialCount": len(evidence),
        "excludedCount": len(source["evidence"]) - len(evidence),
        **unverified(evidence),
        "leads": leads,
        "tasks": [t for t, _ in tasks],
        "discoveryIndexes": indexes,
        "sources": sources,
        "remaining": remaining,
    }
