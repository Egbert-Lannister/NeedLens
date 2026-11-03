"""Deterministic reports from a verified legacy seal, with full audit retention."""

from need2code.compat import utf16_length, utf16_slice

from ..identity import bound_hash
from . import collection_disclosure, evaluation, references
from .common import require
from .report_provenance import Provenance, reference


def bullets(items):
    return (
        "\n".join("- " + item for item in items)
        if items
        else "- 暂无已记录条目 / None recorded"
    )


def audit_bundle(result):
    return {
        "protocol": "separate-research-audit-v1",
        "compileHash": result["boundEvaluation"]["compileHash"],
        "boundEvaluation": result["boundEvaluation"],
        "semanticReviewSummary": result.get("semanticReviewSummary") or None,
    }


def audit_index(result):
    bundle = audit_bundle(result)
    seal = bundle["boundEvaluation"]
    counts = {
        s: sum(r["status"] == s for r in seal["reviews"])
        for s in ("pass", "needs_revision", "uncertain", "failed")
    }
    return "\n\n".join(
        [
            "## 核验记录索引 / Audit record index",
            f"报告展示协议：separate-audit-v1；结论指纹：{bundle['compileHash']}；完整核验包 SHA-256：{bound_hash(bundle)}。",
            f"本轮判断 {len(seal['statements'])} 条：pass {counts['pass']}，needs_revision {counts['needs_revision']}，uncertain {counts['uncertain']}，failed {counts['failed']}。历史解释审核 {len((bundle['semanticReviewSummary'] or {}).get('audits', []))} 条。数量表示处理记录，不是正确率或人工验收。",
            "完整原稿、绑定原文、模型审核、技术失败及限制保存在同一研究版本的 evaluation.boundEvaluation 与 evaluation.semanticReviewSummary，并随快照 JSON 提供。未通过候选没有进入上方事实或背景结论；拆分展示不会改写或删除这些记录。按 statementId 或原文 evidence ID 可回查；历史版本保留原报告。",
        ]
    )


def technical_failure(result):
    summary = result.get("semanticReviewSummary") or {}
    failed = [a for a in summary.get("audits", []) if a.get("quoteFidelityFailure")]
    require(
        (summary.get("quoteFidelity") or {}).get("technicalFailed", 0) == len(failed),
        "TECHNICAL_FAILURE_COVERAGE_CHANGED",
    )
    semantic = summary.get("semanticReviewFailures") or {}
    require(
        semantic.get("failedCitationUnits", 0) == len(semantic.get("audits", [])),
        "SEMANTIC_FAILURE_COVERAGE_CHANGED",
    )
    seal = result["boundEvaluation"]
    bound = [
        s
        for s in seal["statements"]
        if seal.get("reviewFailurePolicy") == "isolated-check-failures-v1"
        and any(
            r["statementId"] == s["id"]
            and r["status"] == "failed"
            and r.get("technicalFailure")
            for r in seal["reviews"]
        )
    ]
    affected = {
        a["hypothesisId"] for a in [*failed, *semantic.get("audits", []), *bound]
    }
    require(
        not affected
        or result["sufficiency"] != "sufficient"
        and result["opportunity"] == "uncertain"
        and all(
            h["status"] == "insufficient"
            for h in result["hypotheses"]
            if h["hypothesisId"] in affected
        ),
        "TECHNICAL_FAILURE_CONCLUSION_CHANGED",
    )


def render(plan, result, evidence, disclosure=None):
    evaluation.verify(result, plan, evidence)
    technical_failure(result)
    require(
        result["boundEvaluation"].get("reportPresentationPolicy")
        == "separate-audit-v1",
        "LEGACY_REPORT_PRESENTATION_NOT_VERIFIED",
    )
    citations = references.role_citations(result)
    require(citations is not None, "BOUND_CITATION_POLICY_INVALID")
    by_id = {e["id"]: e for e in evidence}
    provenance = Provenance(evidence, [c["evidenceId"] for c in citations])
    cited = {}

    def details(e):
        cited[e["id"]] = e
        return (
            "来源详情：见文末单一来源登记 "
            + reference(e["id"])
            + "；重复展示不是新增独立来源。"
        )

    def context(e, quote):
        at = e["text"].find(quote)
        require(at >= 0, "BOUND_CITATION_CHANGED")
        start = utf16_length(e["text"][:at])
        return "原文上下文:\n\n" + utf16_slice(
            e["text"], max(0, start - 250), start + utf16_length(quote) + 250
        )

    sections = [
        "# 研究报告 / Research report",
        plan["objective"],
        "目标人群 / Audience: " + plan["targetUsers"],
        f"证据充分度: {result['sufficiency']} · 产品机会: {result['opportunity']}",
        result["summary"],
        "来源阅读说明: 作者为来源保存的字符串，身份未认证，不能据此判定职业、买家、开发者或供应方身份。发布日期与采集日期分别标注；采集日期不是发布日期，历史表述／报价不代表当前情况或当前定价，未注明的币种不推断。缺失字段标为未知，不从语言推断地域，不从 @ 提及补全回复关系。重复引用、同作者字符串或同页面材料不等于多个独立来源。",
    ]
    for h in result["hypotheses"]:
        question = next(
            (p["question"] for p in plan["hypotheses"] if p["id"] == h["hypothesisId"]),
            h["hypothesisId"],
        )
        sections.extend(["## " + question, h["status"] + " — " + h["rationale"]])
        rows = [c for c in citations if c["hypothesisId"] == h["hypothesisId"]]
        for c in rows:
            if c["role"] == "context":
                continue
            e = by_id[c["evidenceId"]]
            sections.extend(
                [
                    "### "
                    + (
                        "反对 / Opposing"
                        if c["role"] == "oppose"
                        else "支持 / Supporting"
                    )
                    + " "
                    + reference(e["id"]),
                    f"角色来源：已审核判断 {c['statementId']}；市场 {c['market']['language']} / {c['market'].get('region') or '未限定地域'}。同文档中的另一引用不会继承此角色。",
                    "> " + c["quote"].replace("\n", "\n> "),
                    context(e, c["quote"]),
                    details(e),
                ]
            )
        backgrounds = [c for c in rows if c["role"] == "context"]
        if backgrounds:
            sections.extend(
                [
                    "### 背景材料 / Context only",
                    "以下具体解释只用于其登记假设与市场的背景，不据此计入需求支持、反对或市场充分度。同一原文的其他解释若经过独立核验，仍按各自判断与角色展示；不能从文档或引用相同推定角色相同。",
                ]
            )
            for c in backgrounds:
                e = by_id[c["evidenceId"]]
                sections.extend(
                    [
                        "#### 背景引用 / Background " + reference(e["id"]),
                        "> " + c["quote"].replace("\n", "\n> "),
                        f"背景角色来源：已审核判断 {c['statementId']}；市场 {c['market']['language']} / {c['market'].get('region') or '未限定地域'}。该背景角色属于此解释，不覆盖同一原文的其他已审核判断。",
                        context(e, c["quote"]),
                        details(e),
                    ]
                )
        sections.extend(["未解决缺口:", bullets(h["gaps"])])
    sections.append("## 市场分别评估 / Market findings")
    for m in result["marketFindings"]:
        sections.extend(
            [
                "### " + m["language"],
                m["summary"],
                " ".join(map(reference, m["evidenceIds"])),
            ]
        )
    sections.extend(
        [
            "地域范围: "
            + "; ".join(
                m["language"] + " / " + (m.get("region") or "未限定地域")
                for m in plan["markets"]
            )
            + "。语言不是地域来源证明。",
            "## 冲突 / Conflicts",
            bullets(result["conflicts"]),
            "## 未知项及限制 / Unknowns",
            bullets(result["unknowns"]),
            "公开表达、自述、竞品定价不能直接证明真实支付。原文摘录与上述模型解释分开呈现。",
            "## 下一步行动 / Next actions",
            bullets(result["nextActions"]),
        ]
    )
    if disclosure is not None:
        sections.append(collection_disclosure.render(disclosure))
    if result.get("processNotices"):
        sections.extend(
            ["## 运行记录 / Process accounting", bullets(result["processNotices"])]
        )
    if cited:
        sections.append("## 单一来源登记 / Source registry")
        for e in cited.values():
            sections.extend(["### " + reference(e["id"]), provenance.render(e)])
    if provenance.relationship_index:
        sections.append(provenance.relationship_index)
    sections.append(audit_index(result))
    return "\n\n".join(sections)


def artifacts(source, disclosure=None):
    result = source["evaluation"]
    return {
        "report": render(source["plan"], result, source["evidence"], disclosure),
        "actionPlan": "# 验证行动 / Validation actions\n\n"
        + bullets(result["nextActions"])
        + "\n\n所有阈值待用户确认；未执行外联、发布、购买或代码。\n\n"
        + bullets(result["unknowns"]),
        "mode": "report",
    }
