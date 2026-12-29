"""Human labels for persisted research states; unknown values stay explicit."""

from django import template

from need2code.research import delivery_policy
from need2code.research.adaptive_reading import STOP_REASONS
from need2code.research.evidence_needs import NEEDS, PROFILES
from need2code.sources.catalog import source_catalog

register = template.Library()
SOURCES = {item["id"]: item["name"] for item in source_catalog()}

LABELS = {
    "effect-v1": ("效果比较", "Comparative effect"),
    "practice-v1": ("现行做法", "Documented practice"),
    "mechanism-v1": ("作用机制", "Mechanism"),
    "experience-v1": ("用户体验", "User experience"),
    **{kind: (need.label[1], need.label[0]) for kind, need in NEEDS.items()},
    "core": ("核心问题", "Core question"),
    "supporting": ("辅助问题", "Supporting question"),
    "zh": ("中文", "Chinese"),
    "en": ("英文", "English"),
    "discover": ("检索", "Search"),
    "verified_gain": ("新增已核验证据", "New verified evidence"),
    "pending_verification": ("待核验", "Pending verification"),
    "not_bound": ("未绑定账本", "No ledger binding"),
    "recorded": ("已记录", "Recorded"),
    "unavailable": ("不可用", "Unavailable"),
    "succeeded": ("已完成", "Completed"),
    "success": ("成功", "Successful"),
    "empty": ("未找到材料", "No material found"),
    "partial": ("部分完成", "Partially completed"),
    "deferred": ("已推迟", "Deferred"),
    "audience": ("目标用户", "Target audience"),
    "pain_intensity": ("问题严重程度", "Severity"),
    "counterevidence": ("反证", "Counterevidence"),
    "alternatives": ("现有替代方案", "Alternatives"),
    "switching_cost": ("切换成本", "Switching cost"),
    "market_difference": ("市场差异", "Market differences"),
    "payment_behavior": ("付费行为", "Payment behavior"),
    "planning": ("制定计划", "Planning"),
    "executing": ("采集材料", "Collection"),
    "analyzing": ("分析材料", "Analysis"),
    "analysis": ("提取证据信号", "Extract evidence signals"),
    "evaluating": ("评估结论", "Evaluation"),
    "reporting": ("整理报告", "Reporting"),
    "transition": ("阶段切换", "Stage transition"),
    "pending": ("等待执行", "Queued"),
    "running": ("执行中", "Running"),
    "completed": ("已完成", "Completed"),
    "response_saved": (
        "响应已保存，等待汇总",
        "Response saved, awaiting consolidation",
    ),
    "failed": ("执行失败", "Failed"),
    "interrupted": ("执行中断", "Interrupted"),
    "paused": ("已暂停", "Paused"),
    "cancelled": ("已取消", "Cancelled"),
    "blocked": ("需要处理", "Needs attention"),
    "awaiting_followup": ("等待后续调查", "Awaiting follow-up"),
    "stopped": ("已停止", "Stopped"),
    **STOP_REASONS,
    "possible_counterevidence": ("可能的反例", "Potential counterexample"),
    "required_direct_feedback": ("问题需要直接反馈", "Direct feedback needed"),
    "project_material": ("项目提供的材料", "Project material"),
    "additional_passage": ("补读其他片段", "Additional passage"),
    "scope_coverage": ("覆盖待研究问题", "Question coverage"),
    "thread_contrast": (
        "同一讨论中的不同亲历线索",
        "Contrasting accounts in one discussion",
    ),
    "thread_deferred": (
        "优先核查同一讨论的亲历回复",
        "Deferred for a firsthand reply in this discussion",
    ),
    "independent_source": ("补充独立来源", "Independent source"),
    "sufficient": ("证据覆盖充分", "Sufficient evidence coverage"),
    "insufficient": ("证据仍需补充", "More evidence needed"),
    "unknown": ("尚不确定", "Unknown"),
    "open": ("尚未解决", "Open"),
    "answered": ("已回答", "Answered"),
    "support": ("支持", "Supporting"),
    "oppose": ("反证", "Opposing"),
    "context": ("背景", "Context"),
    "semantic": ("判断依据核验", "Claim-grounding review"),
    "fidelity": ("引文核验", "Quotation review"),
    "extract": ("分析原始材料", "Analyze originals"),
    "collect_page": ("采集来源页", "Collect source page"),
    "analyze": ("分析证据", "Analyze evidence"),
    "finding": ("已核验发现", "Reviewed finding"),
    "conflict": ("未消解分歧", "Unresolved conflict"),
    "gap": ("研究缺口", "Research gap"),
    "processed": ("已处理材料", "Processed material"),
    "attempt": ("既有尝试", "Prior attempt"),
    "current": ("当前有效", "Currently valid"),
    "invalidated": ("引用已失效", "Reference invalidated"),
    "unmeasured": ("未测量", "Unmeasured"),
    "not_recorded": ("尚未记录", "Not recorded"),
    "recorded_cycle_commits": ("已记录调查提交", "Recorded investigation commits"),
    "partial_recording": ("记录不完整", "Partial recording"),
    "database_bound": ("账本已绑定", "Ledger bound"),
    "partial_binding": ("账本仅部分绑定", "Partially ledger bound"),
    "lexical_only": ("文字检索", "Lexical retrieval"),
    "hybrid": ("文字与向量混合检索", "Lexical and vector retrieval"),
    "no_hits": ("未命中后改写", "Rewritten after zero hits"),
    "repeated_hits": ("重复命中后改写", "Rewritten after repeated hits"),
    "unresolved_gap": ("针对未解决缺口改写", "Rewritten for an unresolved gap"),
    "new_verified_evidence": ("新增已核验证据", "New verified evidence"),
    "no_new_verified_evidence": ("未新增已核验证据", "No new verified evidence"),
    "duplicate_material": ("重复材料", "Duplicate material"),
}


@register.simple_tag
def current_reading_profile():
    return delivery_policy.FOCUSED


@register.simple_tag
def evidence_profiles(protocol):
    return (
        PROFILES
        if delivery_policy.supports(protocol, "unsupportedDraftDecision")
        else {}
    )


@register.filter
def evidence_checks(profile):
    return PROFILES.get(profile, ())


@register.filter
def adaptive_reading(profile):
    return profile in delivery_policy.READING_VERSIONS


@register.filter
def focused_reading(profile):
    return profile in delivery_policy.FOCUSED_VERSIONS


@register.simple_tag(takes_context=True)
def research_label(context, value):
    language = getattr(context.get("request"), "session", {}).get("language", "zh")
    pair = LABELS.get(value) if isinstance(value, str) else None
    return pair[language == "en"] if pair else str(value or "—")[:160]


@register.simple_tag(takes_context=True)
def research_source(context, value):
    language = getattr(context.get("request"), "session", {}).get("language", "zh")
    if not isinstance(value, str):
        return "—"
    if value == "web" and language != "en":
        return "公开网页"
    if value == "manual":
        return "Manual imports" if language == "en" else "手动导入"
    if value == "survey":
        return "Survey responses" if language == "en" else "问卷回复"
    return SOURCES.get(value, value)


@register.simple_tag
def ledger_totals(ledger):
    """Count distinct recorded usage and unsettled attempts once per revision."""
    if not isinstance(ledger, dict):
        return None
    rows = ledger.get("usage_records") or []
    pending = sum(not item.get("usage_id") for item in ledger.get("attempts", []))
    prices = [
        row["estimated_cost_usd"]
        for row in rows
        if row.get("estimated_cost_usd") is not None
    ]
    return {
        "recorded": len(rows),
        "pending": pending,
        "unpriced": len(rows) - len(prices),
        "priced": len(prices),
        "subtotal": sum(prices) if prices else None,
    }
