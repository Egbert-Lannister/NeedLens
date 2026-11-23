"""Human labels for persisted research states; unknown values stay explicit."""

from django import template

register = template.Library()

LABELS = {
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


@register.simple_tag(takes_context=True)
def research_label(context, value):
    language = getattr(context.get("request"), "session", {}).get("language", "zh")
    pair = LABELS.get(value) if isinstance(value, str) else None
    return pair[language == "en"] if pair else str(value or "—")[:160]
