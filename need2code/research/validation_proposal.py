"""Bind optional measurement safeguards before the user approves a plan.

The comparison flag is a planning hint. It never enters a query, changes the
evidence contract or causes an additional model request.
"""

import re

from .plans import ValidationProposal

PROTOCOL = "independent-frame-v1"
V2_PROTOCOL = "independent-frame-v2"
V3_PROTOCOL = "independent-frame-v3"
V4_PROTOCOL = "independent-frame-v4"
PROTOCOLS = (PROTOCOL, V2_PROTOCOL, V3_PROTOCOL, V4_PROTOCOL)

INSTRUCTIONS = (
    "Choose the validation design from the actual evidence gap. Set "
    "validationProposal.measuredComparison to true only when estimating an "
    "effect or comparing measured outcomes. For descriptive, documentary or "
    "qualitative work omit it and propose the appropriate direct check. "
    "For a measured comparison, name concrete sources, units and failure modes "
    "in the objective language. Do not assume access. Never copy private rows, "
    "identifiers or proposed measurement details into search requests. "
    "Measure the actual outcome independently of whether the evaluated process "
    "created a record. Separate non-occurrence from missing documentation. "
    "Keep each field concise, ideally within 180 characters."
)

_FIELDS = {
    "procedure": (
        "For comparisons vary only the intervention. Specify the allocation "
        "unit, comparable baseline and window. Randomize or match on named "
        "confounders. Keep ascertainment and follow-up identical."
    ),
    "metric": (
        "Name an independent, upstream frame enumerating ALL eligible units "
        "before selection. Define eligibility, time zero, event, denominator "
        "and deadline. Never use submitted forms, detected cases or the "
        "evaluated system's own logs as the denominator."
    ),
    "records": (
        "Reconcile the independent frame against observed records in both "
        "directions. Audit omissions including unflagged cases, duplicates "
        "and exclusions. Count missing outcomes and loss to follow-up per arm."
    ),
    "decisionRule": (
        "Bound the effect under favorable and adverse missing-outcome "
        "assumptions. If conclusions change or coverage cannot be established, "
        "report inconclusive. Include a harm threshold and stopping rule."
    ),
}


_FRAME_DETAILS = {
    "metric": (
        " Name the specific upstream raw record, its producer and when it "
        "is frozen. A separate checklist alone is insufficient."
    ),
    "records": (
        " Use a second independent source to find units absent from BOTH "
        "lists. Report unlinked records per arm separately."
    ),
    "decisionRule": (
        " In the adverse case assign unfavorable outcomes to missing treated "
        "units and favorable outcomes to missing controls. Reverse for the other bound."
    ),
}


def describe(schema, protocol=PROTOCOL):
    fields = schema["$defs"]["ValidationProposal"]["properties"]
    fields["measuredComparison"] = {
        "type": "boolean",
        "description": "Only for a comparison of measured outcomes.",
    }
    descriptions = _FIELDS
    if protocol == V3_PROTOCOL:
        from .planning_measurement import DESCRIPTIONS

        descriptions = DESCRIPTIONS
    elif protocol == V4_PROTOCOL:
        from .planning_measurement import CONTRAST_DESCRIPTIONS

        descriptions = CONTRAST_DESCRIPTIONS
    for key, description in descriptions.items():
        if protocol == V2_PROTOCOL:
            description += _FRAME_DETAILS.get(key, "")
        fields[key]["description"] = description


# Protect against a short plan overlooking a key check. These additions are
# proposed procedures, visible at approval, never claims about collected data.
_CHECKS = {
    "procedure": (
        (
            r"随机|配对|匹配|分层|randomi[sz]|match|stratif",
            r"一致|相同|不变|仅改变|same|identical|constant|only vary",
        ),
        "随机分组或匹配混杂因素，除干预外保持流程和随访一致。",
        "Randomize or match on confounders. Keep other steps and follow-up identical.",
    ),
    "metric": (
        (
            r"独立|上游|independent|upstream",
            r"全部|全量|所有|全体|完整|all eligible|every eligible|complete",
        ),
        "分母须由独立上游来源事先清点全部符合条件的对象，不能只数已入表或系统有日志的对象。",
        "Enumerate all eligible units independently before selection. Forms and system logs alone cannot define the denominator.",
    ),
    "records": (
        (
            r"漏记|遗漏|漏报|漏收|未入|未标|unflagged|unrecorded|omission|missed",
            r"失访|失联|attrition|lost to follow|loss to follow",
            r"缺失|缺测|missing|unknown",
        ),
        "双向核账，抽查未入选对象。按组列明漏记、重复、排除、结局缺失和失访。",
        "Audit unselected units. Reconcile omissions, duplicates, exclusions, missing outcomes and attrition per arm.",
    ),
    "decisionRule": (
        (
            r"敏感性|最坏|最差|上下界|有利.{0,5}不利|sensitivity|worst|bounds",
            r"不确定|无法判断|不下结论|inconclusive|uncertain",
        ),
        "对缺失结局做最好与最坏情形的敏感性分析。结论翻转或母集覆盖不明则判为不确定。",
        "Bound missing outcomes under best and worst cases. Reversal or unclear coverage is inconclusive.",
    ),
}

# The first version always appended a whole paragraph. In the second
# version add only missing checks, including when an "independent" list
# may itself exclude eligible units. Never invent a record the user has.
_FRAME_CHECKS = {
    "procedure": (_CHECKS["procedure"],),
    "metric": (
        (
            (
                r"独立|independent",
                _CHECKS["metric"][0][1],
                r"原始|流水|明细|底账|底册|凭证|台账|raw |ledger|transaction|source records",
            ),
            "须明确独立上游原始记录的名称、生成方和冻结时点，据此清点全部合格对象作为分母。",
            "Name the upstream raw record, producer and cutoff. Enumerate all eligible units independently before selection.",
        ),
    ),
    "records": (
        (
            (r"双向|反查|both directions|two-way|bidirectional",),
            "双向核对漏记、重复和排除项。",
            "Reconcile omissions, duplicates and exclusions both ways.",
        ),
        (
            (
                r"均未|都未|均漏|都漏|两表外|两侧.{0,4}漏|neither|absent from both|missing from both",
            ),
            "另抽查独立原始凭证，找出两边均未登记的对象。",
            "Audit independent records for cases absent from both lists.",
        ),
        (
            (
                _CHECKS["records"][0][1],
                _CHECKS["records"][0][2],
                r"按组|各组|分组|按臂|每组|per arm|each (?:arm|group)",
            ),
            "按组统计结局缺失和失访。",
            "Count missing outcomes and attrition per arm.",
        ),
        (
            (
                r"(?:未|不能|不可|无法)(?:关联|链接|匹配|对应)|失配|unlinked|unmatched|linkage failures",
            ),
            "各组另报无法关联数。",
            "Report unlinked counts per arm.",
        ),
    ),
    "decisionRule": (
        (
            (
                r"最坏|最差|上下界|有利.{0,8}不利|不利.{0,8}有利|worst|bounds|favo[u]?rable.{0,12}adverse",
            ),
            "做敏感性分析，将干预组缺失结局计为失败、对照组计为成功，再反向计算。",
            "Test best and worst cases. Count missing treated outcomes as failures and missing controls as successes, then reverse.",
        ),
        (
            (r"不确定|无法判断|不.{0,2}结论|证据不足|inconclusive|uncertain|defer",),
            "结论翻转或总体覆盖不明则判为不确定。",
            "Reversal or uncertain coverage is inconclusive.",
        ),
    ),
}


# Correct only an explicitly stated denominator. Mere mentions of forms in
# the numerator, or of logs as a cross-check, aren't grounds for a rewrite.
_BASE = r"[^,，。.;；、!?！？]+?"
_DENOMINATOR = re.compile(
    rf"(?:分母\s*(?:取自|采用|取|用|为|是|设为|[:：=])|除以|"
    rf"\bdenominator\s*(?:is\b|equals\b|[:=])|\bdivided by\b|[/／÷])\s*"
    rf"(?P<after>{_BASE})(?=[,，。.;；、!?！？]|$)"
    rf"|(?:以|将|用|把|\buse\s+)(?P<before>{_BASE})(?:作为分母|作分母|为分母|\s+as (?:the )?denominator)",
    re.IGNORECASE,
)
_NEGATIVE = re.compile(
    r"不|勿|禁止|排除|而非|并非|独立|上游|核对|核查|访谈|定性|"
    r"\b(?:not|never|exclude|independent\w*|upstream|audit|against|instead of)\b",
    re.IGNORECASE,
)
_SELECTED = re.compile(
    r"(?:已|被)(?:提交|登记|入表|入选|上报|填报|标记|识别|捕获|记录|检出|筛选|响应|回复)"
    r"|表单|系统日志|日志中|入表|填表|登记在册|(?:清单|名册)所列|"
    r"(?:系统|平台)(?:中|内|已|自动)?(?:登记|记录|录入|标记|识别|捕获|选中|检出)|"
    r"\b(?:submitted|selected|flagged|detected|reported|recorded|logged|respondents|forms?|logs?)\b",
    re.IGNORECASE,
)


def _correct_base(metric):
    """Preserve the proposed outcome and window, demote selected units to audit only."""
    for match in reversed(list(_DENOMINATOR.finditer(metric))):
        start, end = match.span("before" if match["before"] else "after")
        base = metric[start:end]
        if _NEGATIVE.search(
            metric[max(0, match.start() - 12) : end]
        ) or not _SELECTED.search(base):
            continue
        zh = bool(re.search(r"[\u3400-\u9fff]", base))
        options = (
            (
                f"由独立上游来源事先清点的全部合格对象数（{base}仅供核对）",
                "独立清点的全部合格对象数",
                "全体",
            )
            if zh
            else (
                f"all eligible units independently counted before selection ({base} for audit only)",
                "all eligible units counted independently",
                "all eligible",
                "all",
            )
        )
        for replacement in options:
            if len(metric) + len(replacement) - len(base) <= 300:
                metric = metric[:start] + replacement + metric[end:]
                break
    return metric


def bind(draft, protocol=PROTOCOL, *, objective=""):
    """Validate the original text first, then project to the approved four fields."""
    if not isinstance(draft, dict):
        return None
    frame = draft.get("decisionFrame")
    proposal = frame.get("validationProposal") if isinstance(frame, dict) else None
    if not isinstance(proposal, dict):
        return None
    declared = "measuredComparison" in proposal
    measured = proposal.pop("measuredComparison", False)
    if type(measured) is not bool:
        raise ValueError("Expected a boolean measurement design flag")
    checked = ValidationProposal.model_validate(proposal)
    if protocol in (V3_PROTOCOL, V4_PROTOCOL) and declared and not measured:
        return None
    metric = _correct_base(checked.metric)
    corrected = metric != checked.metric
    if corrected:
        proposal["metric"] = metric
    elif not declared:
        return None
    added = []
    if protocol in (V3_PROTOCOL, V4_PROTOCOL) and (measured or corrected):
        from .planning_measurement import refine

        added = refine(
            draft,
            proposal,
            measured,
            contrast=protocol == V4_PROTOCOL,
            objective=objective,
        )
    elif measured or corrected:
        zh = bool(re.search(r"[\u3400-\u9fff]", checked.procedure + checked.metric))
        for key, legacy in _CHECKS.items():
            if key == "procedure" and not measured:
                continue
            text = metric if key == "metric" else getattr(checked, key)
            checks = _FRAME_CHECKS[key] if protocol == V2_PROTOCOL else (legacy,)
            amended = text
            for patterns, chinese, english in checks:
                if all(re.search(pattern, text, re.IGNORECASE) for pattern in patterns):
                    continue
                # Preserve the original proposal. A long valid field must
                # never be truncated or trigger a paid correction request.
                candidate = amended + (" " + chinese if zh else " " + english)
                if len(candidate) <= 300:
                    amended = candidate
            if amended != text:
                proposal[key] = amended
                added.append(key)
    return {
        "operation": "bind_measurement_design",
        "path": "$.plan.decisionFrame.validationProposal",
        "measuredComparison": measured,
        "correctedDenominator": corrected,
        "supplemented": added,
    }
