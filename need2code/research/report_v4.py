"""Render the verified evaluation selected by the v4 delivery contract."""

from collections import Counter, defaultdict

from . import adaptive_reading, decision_brief
from .delivery_policy import supports
from .evidence_needs import NEEDS, profiled

GAPS = {
    **{kind: need.label for kind, need in NEEDS.items()},
    "audience": ("target users", "目标用户"),
    "pain_intensity": ("frequency and cost of the problem", "问题频率与成本"),
    "counterevidence": ("contrary cases", "反例"),
    "alternatives": ("existing alternatives", "现有替代方案"),
    "switching_cost": ("barriers to switching", "切换阻力"),
    "market_difference": ("differences between markets", "市场差异"),
    "payment_behavior": ("actual payment behavior", "实际付费行为"),
}
ROLES = {
    "support": ("Supports this hypothesis", "支持该假设"),
    "oppose": ("Challenges this hypothesis", "质疑该假设"),
    "context": ("Background", "背景"),
}
STATUS = {
    "sufficient": "充分",
    "insufficient": "不足",
    "promising": "有潜力",
    "mixed": "证据不一致",
    "unknown": "未知",
    "unpromising": "前景不佳",
}


def _source(material):
    title = " ".join((material.get("title") or material["sourceId"]).split())
    url = material.get("url") or ""
    if not url.startswith(("https://", "http://")):
        return title
    label = title.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")
    return f"[{label}](<{url.replace('>', '%3E').replace('<', '%3C')}>)"


def _observation(item, materials, zh, *, label=None):
    citation = item["citation"]
    evidence_id = citation["evidenceId"]
    lines = [
        "",
        f"**{label or ROLES[item['role']][zh]}** · {item['statement']}",
        "",
        "> " + citation["quote"].replace("\n", "\n> "),
        "",
        f"{_source(materials[evidence_id])} [evidence:{evidence_id}]",
    ]
    for limit in item["limitations"]:
        lines.append(("限制：" if zh else "Limitation: ") + limit)
    return lines


def _proposition(scope, observations, materials, zh, selected):
    """Preserve the accepted answer and its witnesses, outside opportunity scoring."""
    from html import escape

    claim = scope.get("proposition")
    if not claim:
        return []
    direction = {
        "support": ("Support for the scoped claim", "支持该命题"),
        "oppose": ("Contrary evidence", "有反证"),
        "conflict": ("Conflicting observations", "观察冲突"),
        "unresolved": ("Question still open", "命题未决"),
    }[claim["direction"]][zh]

    def plain(text):
        line = escape(" ".join(text.split()), quote=False)
        for char in ("\\", "[", "]", "*", "_", "`"):
            line = line.replace(char, "\\" + char)
        return line

    result = [
        "",
        f"**{direction}** · {plain(claim['answer'])}",
        "",
        ("适用边界 · " if zh else "Scope limit · ") + plain(claim["limit"]),
    ]
    for ref in claim["refs"]:
        item = observations[ref]
        if ref in selected:
            result.append(f"[evidence:{item['citation']['evidenceId']}]")
            continue
        result.extend(_observation(item, materials, zh))
        selected.add(ref)
    return result


def _reviewed_background(scope, reviewed_gaps, gap_by_id, materials, zh, selected):
    questions_by_ref = defaultdict(list)
    for question in scope["judgments"]:
        gap_id = question["gapId"]
        checked = reviewed_gaps[gap_id]
        if checked["verdict"] == "passed":
            kind = gap_by_id[gap_id]["kind"]
            for ref in dict.fromkeys(w["ref"] for w in checked["witnesses"]):
                questions_by_ref[ref].append(GAPS[kind][zh])
    if not questions_by_ref:
        return []
    lines = [
        "",
        "以下原文通过所列问题的逐项复核。范围决策仍待验证。"
        if zh
        else "The reviewer accepted these quotations for the listed questions. The scope decision remains unresolved.",
    ]
    for item in scope["observations"]:
        questions = questions_by_ref.get(item["ref"])
        if questions:
            selected.add(item["ref"])
            label = "背景材料" if zh else "Background"
            if item["role"] == "oppose":
                label = "反证背景材料" if zh else "Contrary evidence for context"
            label += " · " + ("、" if zh else ", ").join(questions)
            lines.extend(_observation(item, materials, zh, label=label))
    return lines


def proposed_check(plan, result, zh):
    """Only the approved method may be proposed, never as observed evidence."""
    proposal = (plan.get("decisionFrame") or {}).get("validationProposal")
    if not proposal:
        return None
    key = proposal["hypothesisId"]
    pending = [
        scope
        for scope in result["scopes"]
        if scope["hypothesis"]["id"] == key
        and (not scope["reviewAccepted"] or scope["sufficiency"] != "sufficient")
    ]
    if not pending:
        return None
    roles = {
        item["role"]
        for scope in pending
        if scope["reviewAccepted"]
        for item in scope["observations"]
    }
    if "oppose" in roles:
        guard = (
            "Keep contrary cases in the comparison and check where the proposal fails.",
            "单列反例，检查哪些条件下建议方案不适用。",
        )
    elif "support" in roles:
        guard = (
            "Seek an independent replication. Keep failures in the results.",
            "用独立记录复验，保留未改善和失败的情况。",
        )
    else:
        guard = (
            "Establish a real baseline before testing. Do not count examples as measured results.",
            "先用真实记录建立基线，示例不能计入实测结果。",
        )
    question = pending[0]["hypothesis"]["question"]
    note = (
        "Proposed in the research plan. Requires separate approval. No test has been performed by the agent.",
        "以下是计划中拟议的验证方法，仍需另行批准。Agent 未执行验证。",
    )[zh]
    return {
        "note": note,
        "question": question,
        "steps": [
            (("Before testing", "开始前")[zh], guard[zh]),
            (("Procedure", "具体做法")[zh], proposal["procedure"]),
            (("Measure", "衡量指标")[zh], proposal["metric"]),
            (("Cross-check", "独立核对")[zh], proposal["records"]),
            (("When to continue or stop", "继续或停止")[zh], proposal["decisionRule"]),
        ],
    }


def validation_plan(plan, result, *, standalone=False):
    zh = any(market["language"] == "zh" for market in plan["markets"])
    unresolved = [gap for gap in result["gaps"] if gap["status"] != "answered"]
    open_kinds = {gap["kind"] for gap in unresolved}
    lines = ["## 下一步验证" if zh else "## Next validation", ""]
    if standalone:
        lines.extend(
            (("目标用户：" if zh else "Target users: ") + plan["targetUsers"], "")
        )
    proposal = proposed_check(plan, result, zh)
    if proposal:
        lines.extend((proposal["note"], "", proposal["question"], ""))
        lines.extend(f"- **{label}** · {value}" for label, value in proposal["steps"])
        return "\n".join(lines)
    if not open_kinds:
        lines.append(
            "请审阅结论，再决定是否批准下一步。"
            if zh
            else "Review the findings before authorizing the next step."
        )
        return "\n".join(lines)

    # Each activity addresses related questions across all hypotheses once.
    core = {h["id"] for h in plan["hypotheses"] if h["importance"] == "core"}
    key_gap = next(
        (gap for gap in unresolved if gap["hypothesisId"] in core), unresolved[0]
    )
    lines.append(
        ("建议优先测试的问题：" if zh else "Proposed first test: ")
        + key_gap["question"]
    )
    steps = [
        (
            {"audience", "pain_intensity", "counterevidence"},
            "Recruit five target users. Ask each to show a recent instance in their own workflow. Record the workaround, time lost, and cases where the current approach worked well. One possible stop rule: if none can demonstrate a recurring problem, revisit the segment before building.",
            "从目标用户中招募五人，请每人演示最近一次实际工作流程。记录现有做法、耗时及现有方案适用的反例。可预先约定：如果无人能展示反复发生的问题，先重新界定客群。",
        ),
        (
            {"alternatives", "switching_cost"},
            "Have participants try the proposed change and their current alternative on the same task. Record completion time, errors, setup effort and which option they actually choose to use again.",
            "让参与者分别用拟议方案与当前替代工具完成同一项任务，记录用时、错误、设置成本以及下次实际选择的工具。",
        ),
        (
            {"payment_behavior"},
            "Ask decision makers what they paid for the last comparable purchase. With separate approval, offer a priced pilot and track purchases and refusals alongside stated interest.",
            "询问决策者上一次类似采购的实际支出。另行获批后提供明码标价的试点，分别记录购买、拒绝与口头兴趣。",
        ),
        (
            {"market_difference"},
            "Verify where participants operate and which language they use. Report outcomes by market when there is a comparison group, and keep other markets unresolved.",
            "核实参与者的实际市场与工作语言。有可比较的用户组时分市场报告结果，其他市场保留为待验证。",
        ),
    ]
    if profiled(plan):
        typed = {h["id"] for h in plan["hypotheses"] if "evidenceProfile" in h}
        for kind in dict.fromkeys(
            g["kind"] for g in unresolved if g["hypothesisId"] in typed
        ):
            lines.extend(("", "- " + NEEDS[kind].check[zh]))
        open_kinds = {g["kind"] for g in unresolved if g["hypothesisId"] not in typed}
    for kinds, en, cn in steps:
        if kinds & open_kinds:
            lines.extend(("", "- " + (cn if zh else en)))
    lines.extend(
        (
            "",
            (
                "在开始前确定继续和停止的标准，按实际行为作决定。记录投入上限，并将新的原始记录交回复核。"
                if zh
                else "Agree on a budget and a stop condition before recruitment. Specify the observed behavior that would justify another pilot, then return the records for review."
            ),
        )
    )
    return "\n".join(lines)


def render(plan, result):
    zh = any(market["language"] == "zh" for market in plan["markets"])
    coverage = result["analysisCoverage"]
    material_rows = result["inputSnapshot"]["evidence"]
    materials = {row["id"]: row for row in material_rows}
    gap_by_id = {row["id"]: row for row in result["gaps"]}
    brief = decision_brief.build(plan, result)
    status = STATUS[result["sufficiency"]] if zh else result["sufficiency"]
    opportunity = STATUS[result["opportunity"]] if zh else result["opportunity"]
    lines = [
        "# " + plan["objective"].splitlines()[0],
        "",
        "## 决策建议" if zh else "## Recommendation",
        "",
    ]
    if brief:
        recommendation = brief["content"]["recommendation"]
        lines.extend((recommendation["headline"], ""))
        if profiled(plan) and "[evidence:" in recommendation["rationale"]:
            lines.extend((recommendation["rationale"], ""))
    lines.append(
        f"证据充分性：{status}。机会判断：{opportunity}。"
        if zh
        else f"Research sufficiency: {status}. Opportunity: {opportunity}."
    )
    if (
        brief
        and "plannedOptionLabel" in recommendation
        and not plan["decisionFrame"].get("validationProposal")
    ):
        option_id = recommendation["optionId"]
        lines.extend(
            (
                "",
                f"已批准计划的选项 `{option_id}`。以下为研究前拟定的原文。"
                if zh
                else f"Option `{option_id}` in the approved plan, as worded before the research.",
                "",
                "> " + recommendation["plannedOptionLabel"].replace("\n", "\n> "),
            )
        )
    lines.extend(("", ("目标用户：" if zh else "Target users: ") + plan["targetUsers"]))
    selected = set()
    adjudicated = supports(coverage.get("deliveryContract"), "unsupportedDraftDecision")
    reviewed_gaps = (
        {
            judgment["gapId"]: judgment
            for entry in result["reviews"]["scopes"]
            for judgment in entry["review"]["judgments"]
        }
        if adjudicated
        else {}
    )
    for scope in result["scopes"]:
        market = " · ".join(
            filter(None, (scope["market"]["language"], scope["market"].get("region")))
        )
        lines.extend(("", f"## {scope['hypothesis']['question']} · {market}", ""))
        if scope["reviewAccepted"]:
            assessment, sufficiency = scope["opportunity"], scope["sufficiency"]
            lines.append(
                f"该范围的证据充分性：{STATUS[sufficiency]}。机会判断：{STATUS[assessment]}。"
                if zh
                else f"Evidence in this scope: {sufficiency}. Opportunity: {assessment}."
            )
            if not scope["observations"] and not scope.get("proposition"):
                lines.append(
                    "该范围的判断未采纳可引用的观察。"
                    if zh
                    else "No reviewed observation was cited in this scope decision."
                )
            for item in scope["observations"]:
                selected.add(item["ref"])
                lines.extend(_observation(item, materials, zh))
        else:
            if scope.get("proposition"):
                lines.append(
                    "本范围的综合决策未通过复核。"
                    if zh
                    else "The overall decision for this scope did not pass review."
                )
            else:
                lines.append(
                    "复核未通过，该问题仍未解决。"
                    if zh
                    else "The independent review left this question unresolved."
                )
            if adjudicated:
                lines.extend(
                    _reviewed_background(
                        scope, reviewed_gaps, gap_by_id, materials, zh, selected
                    )
                )
        if scope.get("proposition"):
            observations = {
                o["ref"]: o for o in result["inputSnapshot"]["observations"]
            }
            lines.extend(_proposition(scope, observations, materials, zh, selected))
        if adjudicated:
            for judgment in scope["judgments"]:
                reason = judgment["admissionReason"]
                if reason == "retained":
                    continue
                kind = gap_by_id[judgment["gapId"]]["kind"]
                missing = {
                    "missing_directional_evidence": (
                        "no assigned observation directly supports or challenges the hypothesis",
                        "所引材料缺少直接支持或质疑假设的观察",
                    ),
                    "missing_opposing_evidence": (
                        "no assigned observation challenges the hypothesis",
                        "所引材料缺少质疑假设的观察",
                    ),
                }[reason][zh]
                question = GAPS[kind][zh]
                lines.extend(
                    (
                        "",
                        f"草稿曾提议将“{question}”列为已解答。{missing}，该问题仍未解决。"
                        if zh
                        else f"The draft proposed marking {question} answered. The question remains open because {missing}.",
                    )
                )
        for state, en, cn in (
            ("open", "Open", "未解决"),
            ("user_required", "Needs user evidence", "需用户证据"),
        ):
            labels = [
                GAPS[gap_by_id[j["gapId"]]["kind"]][zh]
                for j in scope["judgments"]
                if j["status"] == state
            ]
            if labels:
                lines.extend(
                    (
                        "",
                        (
                            cn + "：" + "、".join(labels)
                            if zh
                            else en + ": " + ", ".join(labels) + "."
                        ),
                    )
                )

    outside = [
        item
        for item in result["inputSnapshot"]["observations"]
        if item["role"] == "oppose" and item["ref"] not in selected
    ]
    if outside:
        lines.extend(
            (
                "",
                "## 未纳入范围结论的反证"
                if zh
                else "## Contrary evidence outside the scope decisions",
                "",
            )
        )
        if adjudicated:
            lines.extend(
                (
                    "这些反证通过了原文核验，保留于审计记录。其在范围决策中的用途仍待确认。"
                    if zh
                    else "These contrary observations passed source and quotation checks. They are retained for audit. Their use in scope decisions remains unconfirmed.",
                    "",
                )
            )
        for item in outside:
            lines.extend(_observation(item, materials, zh))

    lines.extend(("", "## 来源与覆盖范围" if zh else "## Sources and coverage", ""))
    counts = Counter(row["evidenceId"] for row in coverage["units"] if row["admitted"])
    groups = {
        materials[key]["independentKey"]
        for key in counts
        if materials[key].get("independentKey")
    }
    leads = sum(row["kind"] == "search_snippet" for row in material_rows)
    read, total, unread = (
        len(coverage["admittedKeys"]),
        coverage["totalUnits"],
        coverage["omittedUnits"],
    )
    lines.append(
        f"共保存 {len(materials)} 条材料，其中 {leads} 条为搜索摘要。实际分析了 {len(counts)} 条原文中的 {read}/{total} 个假设相关片段，尚有 {unread} 个片段未读。"
        if zh
        else f"The run saved {len(materials)} material records, including {leads} search snippets. Analysis covered {read} of {total} hypothesis-specific passages, drawn from {len(counts)} source records. {unread} passages remained unread."
    )
    lines.extend(adaptive_reading.report_note(coverage, zh))
    if groups and len(groups) < len(counts):
        lines.append(
            f"已分析原文中可辨识的来源分组有 {len(groups)} 个；同一讨论串可包含多条记录。"
            if zh
            else f"The analyzed records have {len(groups)} identified source groups. Multiple records can come from one discussion."
        )
    if counts:
        lines.extend(
            ("", "实际分析的来源：" if zh else "Sources with analyzed passages:", "")
        )
    for key, count in counts.items():
        material = materials[key]
        shape = ", ".join(
            filter(None, (material["kind"], material.get("completeness")))
        )
        lines.append(
            f"- {_source(material)} · {shape} · "
            + (f"{count} 个片段" if zh else f"{count} passage(s)")
        )
    by_status = defaultdict(list)
    for source in result["sourceStatuses"]:
        by_status[source["status"]].append(source["sourceId"])
    if by_status:
        lines.extend(
            (
                "",
                ("来源访问状态：" if zh else "Source access status: ")
                + "; ".join(
                    f"{status} ({', '.join(ids)})" for status, ids in by_status.items()
                )
                + ".",
            )
        )
    failed = Counter(
        (row["phase"], row["errorCode"])
        for row in result.get("technicalReviewFailures", [])
    )
    optional = result.get("optionalFailureReport") or {}
    failed.update(
        (row["purpose"], row["errorCode"]) for row in optional.get("failures", [])
    )
    if failed:
        lines.extend(
            (
                "",
                "以下技术失败没有提供可用于判断的证据："
                if zh
                else "The following technical failures yielded no usable evidence:",
                "",
            )
        )
        lines.extend(
            f"- {phase} · {code} × {count}" for (phase, code), count in failed.items()
        )
    if optional.get("explorationClosure"):
        lines.append(
            "因可选调查失败提前结束了取证，部分已批准的来源任务被延期。"
            if zh
            else "Investigation closed early after an optional step failed. Remaining approved collection was deferred."
        )
    if plan["assumptions"]:
        lines.extend(("", "## 计划假设" if zh else "## Planning assumptions", ""))
        lines.extend("- " + assumption for assumption in plan["assumptions"])
    lines.extend(("", validation_plan(plan, result)))
    return "\n".join(lines)
