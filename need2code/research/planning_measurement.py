"""Versioned guidance for defining and comparing measurable outcomes.

The planner owns domain-specific definitions. Work only on the proposed method,
before approval, without changing research questions or historical contracts.
"""

import re

DESCRIPTIONS = {
    "procedure": (
        "For a measured comparison specify allocation unit, baseline and period. "
        "Randomize or match on named confounders. Vary only the intervention. "
        "Keep co-interventions equal or explicitly estimate the whole bundle. "
        "Require identical follow-up and independent, blinded ascertainment."
    ),
    "metric": (
        "Name the upstream raw record, producer and cutoff enumerating ALL eligible units "
        "before selection. Give numerator, denominator, time zero and deadline. Exclude "
        "pre-existing events. Assign repeat exposures to a prespecified index time "
        "and account for clustering by allocation unit. Define a verifiable event "
        "with a timestamp. When the "
        "target is timely action, state which substantive actions qualify. Separate "
        "no action from work in progress, pending external completion and missing records. "
        "Do not infer action from a system status or measure final resolution instead."
    ),
    "records": (
        "Reconcile both ways. Audit a separate raw source for units absent from BOTH "
        "lists. Deduplicate and explain exclusions. Report missing outcomes, attrition "
        "and unlinked records per arm. Never treat lack of documentation as failure."
    ),
    "decisionRule": (
        "For comparisons specify a minimum meaningful benefit before testing. "
        "Bound missing outcomes adversely for treatment and favorably for controls, "
        "then reverse. Stop first for verified harm meeting a prespecified safety rule. "
        "Otherwise inconclusive if coverage is unclear, bounds disagree or the interval "
        "crosses no effect. A possible adverse bound alone is not verified harm. "
        "Proceed only if conservative benefit exceeds the minimum."
    ),
}


# Versioned instructions replace the previous schema annotations for new
# plans only. Keep each design concern in one place in the existing call.
CONTRAST_DESCRIPTIONS = {
    "procedure": (
        "For a measured effect isolate the requested change. Name both arms and "
        "their shared actions explicitly. Keep all other procedures, personnel "
        "and follow-up equal. If inseparable, estimate the package only. Specify "
        "allocation unit and period, randomization or matched confounders, and blinded review."
    ),
    "metric": (
        "Name the upstream raw record, producer and cutoff enumerating ALL eligible units "
        "before selection. Define numerator, denominator and time zero. For deadlines "
        "use each case's applicable rule, not an arbitrary observation cutoff. Truncate "
        "neither deadline nor follow-up. If rules are absent prespecify by class. "
        "Index recurring episodes once at first eligibility, report already overdue "
        "cases separately. For timely action name qualifying substantive actions and "
        "timestamps. Count inaction even without downstream harm unless the objective "
        "explicitly targets harm. Separate pending completion and missing records."
    ),
    "records": (
        "Reconcile both ways. Audit independent records for omissions absent from BOTH "
        "lists. Report deduplication, exclusions, missing outcomes, attrition and "
        "linkage failures per arm. Distinguish legitimate action from competing events "
        "that end eligibility. Keep those events visible in the original cohort."
    ),
    "decisionRule": (
        "Estimate effect and interval respecting randomization unit, clustering, "
        "pairing and periods. Bound missing outcomes against treatment then reverse. "
        "Decide in order. First stop for verified harm reaching a preset safety "
        "threshold. Otherwise defer if coverage fails or decisions change under "
        "uncertainty. Proceed only when the conservative interval clears a prespecified "
        "meaningful benefit. Otherwise do not expand. Never invent numerical cutoffs."
    ),
}


def _has(pattern, text):
    return bool(re.search(pattern, text, re.IGNORECASE))


def _deduplicate(text):
    """Drop identical complete sentences. Retain qualifiers and numeric differences."""
    parts = re.split(r"(?<=[。！？])\s*|(?<=[.!?])\s+", text)
    if len(parts) == len(set(parts)):
        return text
    joiner = "" if "。" in text else " "
    return joiner.join(dict.fromkeys(parts))


# Distinguish a missed action from a pending outcome only for an unambiguous
# process question. An actual completion study must retain its own endpoint.
_ACTION = (
    r"(?:未|无|漏|没有|无人)(?:及时|有效|按时|实质)?(?:受理|处理|跟进|响应|接手|回复|采取行动)"
    r"|(?:first|timely|missed|no|without) (?:response|action|follow[- ]?up)|unattended"
)
_RESOLUTION = r"解决率|完成率|解决时间|办结率|结案率|未解决|未办结|resolution rate|completion rate|unresolved"


def _align_event(draft, method, zh):
    questions = draft.get("hypotheses")
    if not isinstance(questions, list):
        return
    matched = [
        row.get("question")
        for row in questions
        if isinstance(row, dict) and row.get("id") == method["hypothesisId"]
    ]
    if len(matched) != 1 or not isinstance(matched[0], str):
        return
    question = matched[0]
    if not _has(_ACTION, question) or _has(_RESOLUTION, question):
        return
    metric = method["metric"]
    if _has(_ACTION, metric):
        return
    # Restrict rewrites to explicit primary rate expressions. Do not turn
    # ineligible or unresolved units in a denominator into different units.
    if zh:
        adjusted = re.sub(
            r"(?:仍)?未(?:解决|办结|结案)(?=(?:的)?(?:比例|占比|率|数))",
            "无有效跟进",
            metric,
        )
        note = "以可核验的首次实质动作时间为准。已跟进待结果单列，记录缺失另报。"
    else:
        adjusted = re.sub(
            r"(?i)\b(?:still )?unresolved(?=\s*(?:by|at|within|rate|proportion)\b)",
            "without timely action",
            metric,
        )
        note = "Use the first substantive action timestamp. Separate pending outcomes and missing data."
    if adjusted == metric:
        return
    if len(adjusted) + len(note) + 1 <= 300:
        method["metric"] = adjusted + " " + note
        rule = method["decisionRule"]
        if zh:
            rule = re.sub(r"(?<=记)未解决", "无跟进", rule)
            rule = re.sub(r"(?<=记)已解决", "有跟进", rule)
        method["decisionRule"] = rule


def _separate_stop(rule, zh):
    # A possible adverse outcome under one missing-data assumption can
    # overlap "inconclusive". Restrict repairs to unqualified any-bound
    # stop rules. Never discard numbers or specific safety triggers.
    if zh:
        pattern = (
            r"(?:若|如)?任(?:一|意)(?:点估计或)?(?:一?界|边界|上下界)"
            r"(?:显示|表明)[^，。；,;\d]{0,12}(?:更高|更差|恶化|有害)"
            r"(?:即|则|就)(?:因伤害)?(?:停止|停用|暂停)(?=[，,])"
        )
        replacement = "先按预设安全阈值核实伤害，达到阈值即停止，否则"
    else:
        pattern = r"(?i)stop if any bound (?:suggests|shows|indicates) harm"
        replacement = (
            "Stop first for verified harm meeting the prespecified safety threshold"
        )
    updated = re.sub(pattern, replacement, rule)
    if updated == rule or len(updated) > 300:
        return rule
    return updated.replace("否则，", "否则")


# Each check covers one concept. Names, units, controls, and actual times
# must come from the proposed design. Never invent access or a numeric target.
_CHECKS = {
    "procedure": (
        (
            r"随机|配对|匹配|分层|randomi[sz]|match|stratif",
            "随机分组或匹配混杂因素。",
            "Randomize or match on confounders.",
        ),
        (
            r"一致|相同|不变|[只仅]改变|仅变|同一|same|identical|constant|only vary|vary only",
            "两组仅改变干预，随访一致。",
            "Vary only the intervention with equal follow-up.",
        ),
    ),
    "metric": (
        (
            r"独立上游|上游.{0,8}原始|原始.{0,8}(?:记录|明细|流水|台账|日志|名册|清册)|冻结.{0,6}(?:导出|提取)|upstream|raw (?:ledger|records|logs|register)|frozen export",
            "以独立上游原始记录清点全部合格对象，注明生成方和截止时点。",
            "Count all eligible units from independent upstream records. Name producer and cutoff.",
        ),
        (
            r"到期|截止|期限|以前|结束|时点|前|后|内|时限|deadline|cutoff|by |within|before|until|after|end of",
            "事先约定观察起点和截止时点。",
            "Define time zero and deadline upfront.",
        ),
    ),
    "records": (
        (
            r"双向|反查|互查|both directions|two-way|bidirectional",
            "双向核对漏记、重复和排除。",
            "Reconcile omissions, duplicates and exclusions both ways.",
        ),
        (
            r"(?:均|都)(?:未|漏|缺|无|没有)|两表外|两侧.{0,4}漏|neither|(?:absent|missing|omitted) from both",
            "另抽查原始凭证，找出两边均未登记的对象。",
            "Audit independent records for cases absent from both lists.",
        ),
    ),
    "decisionRule": (
        (
            r"最坏|最差|上下界|极端|保守界|乐观界|有利.{0,8}不利|不利.{0,8}有利|反向|反之|worst|bounds|then reverse|favo[u]?rable.{0,12}adverse",
            "缺失结局按干预组最差、对照组最好再反向重算。",
            "Set missing treatment outcomes to worst and controls to best, then reverse.",
        ),
        (
            r"不确定|无法判断|不.{0,2}结论|证据不足|待定|判.{0,2}不明|暂缓|尚无定论|inconclusive|uncertain|defer|indeterminate",
            "结论翻转或覆盖不明则判不确定。",
            "Reversal or uncertain coverage is inconclusive.",
        ),
        (
            r"停[用止]|暂停|终止|stop|halt",
            "已核实伤害达到预设安全阈值时优先停止。",
            "Stop first if verified harm meets a preset safety threshold.",
        ),
    ),
}


def _missing_records(text, zh):
    missing = [
        cn if zh else en
        for pat, cn, en in (
            (r"缺失|缺测|missing|unknown", "缺失结局", "missing outcomes"),
            (r"失访|失联|attrition|lost to follow|loss to follow", "失访", "attrition"),
            (
                r"(?:未|不能|不可|无法)(?:关联|链接|匹配|对应)|失配|unlinked|unmatched|linkage failures",
                "无法关联",
                "unlinked records",
            ),
        )
        if not _has(pat, text)
    ]
    if missing:
        return (
            "分组统计" + "、".join(missing) + "。"
            if zh
            else "Report " + ", ".join(missing) + " per arm."
        )
    if not _has(
        r"按组|各组|分组|按臂|每组|分臂|per arm|each (?:arm|group)|by (?:arm|group)",
        text,
    ):
        return "以上各项按组报告。" if zh else "Report each count by arm."
    return ""


# Fallback checks are conditional on the chosen design. A continuous
# endpoint, for instance, has no implicit deadline or overdue population.
_TIMED_EVENT = (
    r"逾期|到期|超期|超时|限期|时限|未及时|未按时|时效|按时率|"
    r"截止.{0,18}(?:未|无)|(?:前|内|后)(?:仍|没有|未|无).{0,6}(?:行动|处理|跟进|响应|回复|办理|完成)|"
    r"\b(?:overdue|on[- ]time|missed|late|deadline|timely|due date)\b"
)
_ISOLATED = (
    r"(?:[仅只](?:改变|变更|更换|比较|切换)|唯一(?:变化|差异|差别|变量)|"
    r"[^，。、；]{1,10}、[^，。、；]{1,10}(?:和|与|及|、)[^，。、；]{1,10}(?<!不)(?:相同|一致|不变)|"
    r"\b(?:same|identical) [^.;]{1,36}, [^.;]{1,32}\band\b|"
    r", [^.;]{1,32}\band\b [^.;]{1,24}(?<!not )(?:identical|constant|unchanged)\b|"
    r"两[端组臂][^，。；]{1,22}(?:相同|一致|不变)|"
    r"(?:其余|其[它他]|配套).{0,14}(?:相同|一致|不变|同样|相等)|"
    r"两[组臂](?:均|都)?(?:执行|采用|要求|保持|需|实行|由|遵循)?(?:同样|同一|一致|相同)|"
    r"两[组臂].{0,8}(?:步骤|操作|流程|规则|配套).{0,6}(?:相同|一致)|"
    r"组合(?:效应|效果)|整体效果|无法单独归因|"
    r"only (?:vary|change|difference)|vary only|identical procedures|"
    r"(?:same|equal) (?:process|procedure|co-intervention)|both arms receive|bundle|package effect)"
)
_CLUSTERED = (
    r"分组|随机|配对|匹配|分层|集群|整群|交叉|轮换|分批|分配单位|"
    r"\b(?:randomi[sz]\w*|match(?:ed|ing)?|paired|cluster\w*|crossover|allocation unit)\b"
)


def _contrast_notes(method, zh, metric):
    """Check the whole plan first so a detail in another field isn't repeated."""
    plan = " ".join(method[key] for key in _CHECKS)
    procedure = method["procedure"]
    if not _has(_ISOLATED, procedure):
        # A package and its separate component have different estimands.
        # Preserve any proposed package comparison and label its scope.
        yield (
            "procedure",
            "主比较须用配套措施相同、仅去掉目标干预的对照。若配套不同，只能估计组合效果。"
            if zh
            else "Match all companion steps in the primary control or report only a package effect.",
        )
    scheduled_action = _has(_ACTION, metric) and _has(
        r"至.{0,16}(?:结束|为止|到期)|截止|截至|以内|之前|by the end|until|within",
        metric,
    )
    if scheduled_action or _has(_TIMED_EVENT, metric):
        if not _has(
            r"原定|(?:各自|原有|原始|既定|既有|适用).{0,6}(?:期限|时限|截止|到期)|约定时限|业务规则|规则规定|应办时|按.{0,8}(?:时限|期限)|SLA|contractual|applicable|case-specific|original due",
            plan,
        ):
            yield (
                "metric",
                "观察节点与到期日分开，主判定按各自适用时限，无规则时事前约定。未到期继续随访。"
                if zh
                else "Follow each applicable deadline to maturity. Prespecify by class if absent.",
            )
        if not _has(
            r"已(?:经)?(?:逾期|超时|过期|超期)|此前.{0,5}到期|未逾期|尚未到期|未超时|未过期|already (?:overdue|late)|not yet due|pre-existing breaches",
            plan,
        ):
            yield (
                "metric",
                "起点前已逾期者另报，不计入新增风险。"
                if zh
                else "Separate baseline breaches from new risk.",
            )
        if not _has(
            r"首次(?:纳入|符合|暴露|入组|合格|满足|触发|达到|进入)|首个(?:符合|合格|周期)|跨.{0,5}(?:去重|一次|不重复)|仅计一次|first (?:eligib|expos)|index episode|count once",
            plan,
        ):
            yield (
                "metric",
                "同一事件跨期仅在首次符合条件时计入。"
                if zh
                else "Index each episode once at first eligibility.",
            )
        if not _has(
            r"竞争(?:结局|风险|事件)|(?:合法|正常|有效|外部|提前)终止|外因.{0,6}(?:终止|撤销|取消)|competing (?:risks?|events?|outcomes?)",
            plan,
        ):
            yield (
                "records",
                "区分主动处置与外因提前终止，后者保留在原队列，按竞争事件单列。"
                if zh
                else "Keep external terminations in the cohort as competing events, separate from action.",
            )
    if _has(_CLUSTERED, procedure) and not _has(
        r"聚类|簇级|按.{0,6}(?:分配|随机|分组)单位.{0,14}(?:区间|误差|分析|推断)|cluster[- ](?:robust|adjusted|level)|by allocation unit",
        plan,
    ):
        yield (
            "decisionRule",
            "按分配单位估计效应区间，有配对或分期时保留相应结构。"
            if zh
            else "Estimate intervals by allocation unit, respecting any pairs or periods.",
        )
    if not _has(
        r"优先|(?<!预)先.{0,20}(?:停|危害|伤害)|依次|否则|其余|first.{0,12}(?:harm|stop)|stop first|otherwise|in order",
        method["decisionRule"],
    ):
        yield (
            "decisionRule",
            "条件重叠时依次判断安全停止、证据不足、收益达标。"
            if zh
            else "Priority is stop, then defer, then proceed.",
        )


_HARM = (
    r"伤害|危害|损失|赔付|赔偿|返工|重做|投诉|客诉|损害|事故|不良后果|"
    r"\b(?:harms?|damage|loss(?:es)?|complaints?|rework|compensation|injur\w+)\b"
)


def _clarify_action(text, target, zh):
    """Separate mixed administrative and substantive endpoints in a draft.

    A study may explicitly measure receipt or documentation itself. Do not
    change those endpoints, pure receipt metrics or domain-specific actions.
    """
    if _has(
        r"认领|签收|收悉|确认率|确认记录|确认时间|记录率|记录完整|登记率|"
        r"\b(?:claims?|acknowledg\w*|receipts?|documentation|assignment)\b",
        target,
    ):
        return text
    if zh:
        token = r"(?:认领|签收|收悉|[\u4e00-\u9fff]{0,4}确认|处理|处置|响应|跟进)"
        pattern = rf"(?:仍)?无(?P<items>{token}(?:(?:、|或|和|及){token}){{1,4}})记录"
        action = r"处理|处置|响应|跟进"
        receipt = r"认领|签收|收悉|确认"
    else:
        token = r"(?:acknowledge?ment|receipt|claim|action|response|follow[- ]?up)"
        pattern = rf"\b(?:no|without) record of (?P<items>{token}(?:(?:, |,? or | and ){token}){{1,4}})\b"
        action = r"action|response|follow[- ]?up"
        receipt = r"acknowledg|receipt|claim"
    match = re.search(pattern, text, re.IGNORECASE)
    if not match:
        return text
    items = re.split(
        r"、|或|和|及|,? (?:or|and) |, ", match["items"], flags=re.IGNORECASE
    )
    actions = [item for item in items if re.fullmatch(action, item, re.IGNORECASE)]
    receipts = [item for item in items if _has(receipt, item)]
    if not actions or not receipts:
        return text
    if zh:
        replacement = "经复核确认无实质" + "或".join(actions)
        note = f"按首次可核验的实质行动时间判定，仅{'或'.join(receipts)}不算，无法核实记未知。"
    else:
        prefix = "with " if match[0].lower().startswith("without") else ""
        replacement = prefix + "verified lack of substantive " + " or ".join(actions)
        note = "Use the first verified action time. Receipt alone does not count. Code unverifiable cases as unknown."
    revised = text[: match.start()] + replacement + text[match.end() :] + " " + note
    return revised if len(revised) <= 300 else text


def _separate_consequences(draft, method, objective, zh):
    """A negative consequence is not required to establish inaction."""
    questions = draft.get("hypotheses")
    if not isinstance(questions, list) or not isinstance(objective, str):
        return
    relevant = [
        q.get("question")
        for q in questions
        if isinstance(q, dict) and q.get("id") == method["hypothesisId"]
    ]
    if len(relevant) != 1 or not isinstance(relevant[0], str):
        return
    target = objective + " " + relevant[0]
    method["metric"] = _clarify_action(method["metric"], target, zh)
    if _has(_HARM, target):
        return
    pattern = (
        r"(?P<event>(?:无人|未|无|没有)(?:有效|及时|实质)?(?:跟进|处理|响应|回复|受理|采取行动))"
        r"(?:并|且|并且)(?:导致|引发|造成)(?P<harm>[^，；。]{1,44}?)(?=为分子|计入|的比例|的占比|[。；])"
        if zh
        else r"(?P<event>\b(?:no|without|missed) (?:timely )?(?:action|follow[- ]?up|response))"
        r"(?: and (?:causing|resulting in)| leading to) (?P<harm>[^.,;]{1,48})(?=[.;]|$)"
    )
    text = method["metric"]
    match = re.search(pattern, text, re.IGNORECASE)
    if not match or not _has(_HARM, match["harm"]):
        return
    note = (
        f"另报{match['harm']}，无此后果也计入。"
        if zh
        else f"Report {match['harm']} separately, not as a prerequisite."
    )
    revised = text[: match.end("event")] + text[match.end() :] + " " + note
    if len(revised) <= 300:
        method["metric"] = revised


def _specify_bounds(rule, zh):
    """Expand only a bare two-way sensitivity instruction, in place."""
    if _has(r"最差|最坏|反向|反之|不利|worst|reverse|adverse", rule):
        return rule
    if zh:
        pattern = r"(?:对)?缺失(?:结局|结果)(?:做|作|取|计算|估计)双向(?:边界|界限|界)(?=[，。；]|$)"
        replacement = "将缺失结局按干预组最差、对照组最好处理，再反向重算"
    else:
        pattern = r"\bbound missing outcomes both ways\b(?=[,.;]|$)"
        replacement = (
            "set missing treatment outcomes to worst and controls to best, then reverse"
        )
    revised = re.sub(pattern, replacement, rule, count=1, flags=re.IGNORECASE)
    return revised if len(revised) <= 300 else rule


def _recognized(key, text):
    """Normalize synonyms for detecting existing checks, never for display."""
    if key == "decisionRule" and _has(
        r"伤害|损害|危害|安全|有害|\b(?:harm|safety|adverse)\b", text
    ):
        return re.sub(
            r"停试|停研|中止试验|中止实验|\b(?:discontinue|suspend|terminate)\b",
            "停止",
            text,
            flags=re.IGNORECASE,
        )
    if key == "records":
        return re.sub(
            r"关联失败|链接失败|匹配失败|关联不上|无法串联",
            "无法关联",
            text.replace("均遗漏", "均漏").replace("都遗漏", "都漏"),
        ).replace("遗漏", "缺失")
    return text


def refine(draft, method, measured, *, contrast=False, objective=""):
    original = method.copy()
    zh = _has(r"[\u3400-\u9fff]", method["procedure"] + method["metric"])
    for key in _CHECKS:
        method[key] = _deduplicate(method[key])
    if measured:
        if contrast:
            _separate_consequences(draft, method, objective, zh)
            method["decisionRule"] = _specify_bounds(method["decisionRule"], zh)
        _align_event(draft, method, zh)
        method["decisionRule"] = _separate_stop(method["decisionRule"], zh)
    for key, rules in _CHECKS.items():
        if key == "procedure" and not measured:
            continue
        if contrast and key == "procedure":
            # The isolated comparison check replaces the older generic
            # requirement to vary only one step.
            rules = rules[:1]
        text = method[key]
        recognized = _recognized(key, text) if contrast else text
        notes = [
            cn if zh else en
            for pattern, cn, en in rules
            if not _has(pattern, recognized)
        ]
        if key == "records":
            notes.append(_missing_records(recognized, zh))
        for note in notes:
            if note and len(text) + len(note) + 1 <= 300:
                text += " " + note
        method[key] = text
    if contrast and measured:
        rule = method["decisionRule"]
        if (
            _has(r"先(?:核实|核验|检查|评估)(?:安全事件|伤害风险|安全风险)，否则", rule)
            and "停止" not in original["decisionRule"]
        ):
            rewritten = re.sub(
                r"(先(?:核实|核验|检查|评估)(?:安全事件|伤害风险|安全风险))，否则",
                r"\1，达到预设伤害阈值即停止，否则",
                rule,
            ).replace(" 已核实伤害达到预设安全阈值时优先停止。", "")
            if len(rewritten) <= 300:
                method["decisionRule"] = rewritten
        for key, note in _contrast_notes(method, zh, original["metric"]):
            candidate = method[key] + " " + note
            if len(candidate) <= 300:
                method[key] = candidate
    return [key for key in _CHECKS if method[key] != original[key]]
