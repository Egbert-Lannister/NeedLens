"""Plain display data derived solely from an authorized, verified evaluation.

Counts use the full snapshot. Quote cards are examples and retain the original
passage, its qualifications and the evidence identifier used by the report.
"""

from collections import Counter, defaultdict
from itertools import chain

from . import decision_brief
from .evidence_coverage import evidence_coverage
from .evidence_needs import NEEDS, profiled
from .report_v4 import GAPS, ROLES, STATUS, proposed_check

PALETTE = ("teal", "blue", "violet", "amber", "rose", "slate")
ROLE_TONES = {"support": "teal", "oppose": "rose", "context": "slate"}
OPPORTUNITY = {
    "promising": ("Promising opportunity", "有潜力"),
    "mixed": ("Mixed signals", "机会信号不一"),
    "unknown": ("Opportunity uncertain", "机会尚不明确"),
    "unpromising": ("Weak prospects", "前景不佳"),
}
MAX_QUOTES = 8
MAX_SCOPES = 12
CHECK_ACTIONS = {
    **{kind: need.check for kind, need in NEEDS.items()},
    "audience": (
        "Check who experienced the problem firsthand.",
        "核实原始记录中的当事人和使用场景。",
    ),
    "pain_intensity": (
        "Check the event count, time window and impact against original records.",
        "用原始记录核对发生次数、统计周期和实际损失。",
    ),
    "counterevidence": (
        "Look for comparable cases with the opposite outcome.",
        "寻找条件相近、结果相反的案例，核对差异。",
    ),
    "alternatives": (
        "Compare the proposed and current workflows using the same metric.",
        "与现有做法对照，两组用同一指标衡量结果。",
    ),
    "switching_cost": (
        "Check setup, training and maintenance costs.",
        "核实更换流程所需的培训、配置和维护成本。",
    ),
    "market_difference": (
        "Verify the market of origin and separate results by market.",
        "核实材料所属市场，分开比较不同市场的结果。",
    ),
    "payment_behavior": (
        "Verify actual transactions with permission.",
        "经授权核查真实交易记录，区分标价与实际付款。",
    ),
}


def _short(text, limit=120):
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _series(key, rows):
    """Offer part-to-whole charts only for mutually exclusive counts."""
    if len(rows) < 2 or not any(row["value"] for row in rows):
        return ["table"]
    charts = ["bars"]
    if key != "questions" and len(rows) <= 6:
        if sum(row["value"] > 0 for row in rows) >= 2 and len(
            {row["tone"] for row in rows}
        ) == len(rows):
            charts.insert(0, "donut")
        # Both translations have compact labels for these fixed categories.
        # Chart choices must survive a language switch after the layout is saved.
        if key in {"roles", "gaps", "reading"}:
            charts.append("columns")
    return charts + ["table"]


def _scope_label(question, market):
    return " · ".join(
        part
        for part in (
            _short(question),
            market.get("language"),
            _short(market.get("region") or "", 40),
        )
        if part
    )


def _quote_rows(items, materials, questions, zh):
    rows = []
    for item in items:
        citation = item["citation"]
        key, quote = citation["evidenceId"], citation["quote"]
        material = materials.get(key)
        if not material or material["kind"] == "search_snippet" or not quote.strip():
            continue
        role = item["role"]
        title = _short(material.get("title") or material["sourceId"], 80)
        row = {
            "label": ROLES[role][zh],
            "value": item["statement"],
            "detail": _scope_label(questions.get(item.get("hypothesisId"), ""), item),
            "tone": ROLE_TONES[role],
            "quote": quote,
            "citation": f"{title} · {key}",
            "limits": list(dict.fromkeys(item["limitations"])),
        }
        # Identical text can serve different questions or have different limits.
        if row not in rows:
            rows.append(row)
        if len(rows) == MAX_QUOTES:
            break
    return rows


def datasets(plan, result, *, english=False, question=False) -> dict[str, dict]:
    """The caller verifies the evaluation and access before projecting it."""
    zh = not english
    output: dict[str, dict] = {}

    def t(en, cn):
        return en if english else cn

    def add(key, title, note, rows, charts=None):
        if rows:
            output[key] = {
                "title": title,
                "note": note,
                "charts": charts or _series(key, rows),
                "rows": rows,
            }

    def assessment(value):
        sufficiency, opportunity = value["sufficiency"], value["opportunity"]
        evidence = t(
            f"{sufficiency.capitalize()} evidence", f"证据{STATUS[sufficiency]}"
        )
        return f"{evidence} · {OPPORTUNITY[opportunity][zh]}"

    snapshot = result["inputSnapshot"]
    materials = {row["id"]: row for row in snapshot["evidence"]}
    scopes = result["scopes"]
    questions = {h["id"]: h["question"] for h in plan["hypotheses"]}
    accepted = [s for s in scopes if s["reviewAccepted"]]
    selected = {item["ref"]: item for s in accepted for item in s["observations"]}
    coverage = evidence_coverage(result)
    brief = None if question else decision_brief.build(plan, result)
    decision = assessment(result)
    detail = ""
    headline = ""
    if brief:
        # Earlier protocols could use a proposal's free-text label as a title.
        # Keep the reviewed choice but never present that label as a finding.
        chosen = brief["content"]["recommendation"]["optionId"]
        action = next(
            o["action"] for o in brief["frame"]["options"] if o["id"] == chosen
        )
        detail = decision_brief._reviewed_headline(result, action, zh)
        rationale = brief["content"]["recommendation"]["rationale"]
        if profiled(plan) and "[evidence:" in rationale:
            detail += " " + rationale
        headline = {
            "hold": t("Defer investment", "暂缓投入"),
            "public_research": t("Gather more public evidence", "继续收集公开证据"),
            "user_validation": t("Validate with users", "先向用户验证"),
            "prototype": t("Test a prototype", "建议验证原型"),
            "build": t("Consider development", "可考虑进入开发"),
        }[action]
    note = t(
        "Self-reports and prices alone cannot establish payment. Further action requires approval.",
        "自述和标价无法单独证明实际付费。后续行动仍需确认。",
    )
    if question:
        # The saved decision brief is still available in the full report.
        # A question's summary describes the reach of the verified evidence.
        headline = (
            t("Evidence is inconclusive", "现有证据还无法回答这个问题")
            if result["sufficiency"] != "sufficient"
            else t("Evidence reviewed", "已完成证据复核")
        )
        decision = t(
            f"{len(selected)} cited observations", f"采纳 {len(selected)} 条观察"
        )
        units = (result.get("analysisCoverage") or {}).get("units", [])
        sampled = {unit["evidenceId"] for unit in units if unit["admitted"]}
        detail = (
            t(
                f"Analysis covered {len(sampled)} of {len(materials)} saved records.",
                f"共保存 {len(materials)} 条材料，本轮分析覆盖了其中 {len(sampled)} 条。",
            )
            if units
            else t(
                f"{len(accepted)} of {len(scopes)} scopes passed review.",
                f"共评估 {len(scopes)} 个范围，其中 {len(accepted)} 个通过复核。",
            )
        )
        observations = snapshot.get("observations", [])
        if observations and all(item["role"] == "context" for item in observations):
            detail += t(
                " All reviewed observations provide background only.",
                "已核验的观察只能提供背景信息。",
            )
        blocked = sum(
            bool(item.get("taskKey")) and item.get("status") == "blocked"
            for item in result.get("sourceStatuses", [])
        )
        note = (
            t(
                f"{blocked} external tasks were blocked. These results cannot establish absence.",
                f"有 {blocked} 项外部取证任务受阻，不能据此推断相关现象不存在。",
            )
            if blocked
            else t(
                "A passed review confirms the assessment, which may still be inconclusive.",
                "复核通过只代表评估有据可查，问题仍可能没有答案。",
            )
        )
    add(
        "decision",
        t("Answer", "问题解答") if question else t("Research assessment", "研究判断"),
        note,
        [
            {
                "label": t("Core hypotheses", "核心假设"),
                "value": decision,
                "action": headline,
                "detail": detail,
                "tone": "amber" if result["sufficiency"] != "sufficient" else "blue",
            }
        ],
        ["callout"],
    )

    metrics = [
        {
            "label": t("Saved records", "保存材料"),
            "value": len(materials),
            "tone": "blue",
        },
        {
            "label": t("Accepted scopes", "复核通过的范围"),
            "value": len(accepted),
            "detail": t(f"Of {len(scopes)} assessed", f"共评估 {len(scopes)} 个范围"),
            "tone": "violet",
        },
        {
            "label": t("Cited observations", "采纳观察"),
            "value": len(selected),
            "tone": "teal",
        },
    ]
    if coverage:
        total, score = coverage["total"], coverage["score"]
        metrics.append(
            {
                "label": t("Answered checks", "已解答项"),
                "value": coverage["answered"],
                "detail": t(
                    f"{total} checks · {score:g}% coverage",
                    f"共 {total} 项 · 覆盖率 {score:g}%",
                ),
                "tone": "amber",
            }
        )
    add(
        "metrics",
        t("Research in numbers", "研究概览"),
        t(
            "A scope pairs a hypothesis with a market. One record can yield several observations.",
            "每项假设在每个市场单独复核。一条材料可能包含多条观察。",
        ),
        metrics,
        ["metrics"],
    )

    if coverage:
        by_question: dict[str, list] = defaultdict(list)
        counts: Counter[str] = Counter()
        for gap in result["gaps"]:
            by_question[gap["hypothesisId"]].append(gap)
            status = gap["status"] if gap["reviewVerdict"] == "passed" else "open"
            counts[status] += 1
        add(
            "gaps",
            t("Evidence coverage", "证据覆盖情况"),
            t(
                "Coverage tracks which questions have reviewed answers. Market demand is assessed separately.",
                "只有通过复核的回答才计入覆盖率。市场需求另行评估。",
            ),
            [
                {
                    "label": t("Answered", "已解答"),
                    "value": counts["answered"],
                    "tone": "teal",
                },
                {
                    "label": t("Open", "未解决"),
                    "value": counts["open"],
                    "tone": "slate",
                },
                {
                    "label": t("User input due", "需用户证据"),
                    "value": counts["user_required"],
                    "tone": "amber",
                },
            ],
        )
        comparison = []
        for key, question_text in questions.items():
            progress = evidence_coverage({"gaps": by_question[key]})
            if progress:
                total = progress["total"]
                comparison.append(
                    {
                        "label": _short(question_text),
                        "value": progress["answered"],
                        "detail": t(
                            f"{total} checks across markets", f"各市场共 {total} 项"
                        ),
                        "tone": "blue",
                    }
                )
        if len(comparison) > 1:
            add(
                "questions",
                t("Answers by research question", "各研究问题的已解答项"),
                t(
                    "Counts combine all planned markets.",
                    "按研究假设汇总各计划市场的复核结果。",
                ),
                comparison,
            )

    scope_rows = [
        {
            "label": _scope_label(s["hypothesis"]["question"], s["market"]),
            "value": assessment(s)
            if s["reviewAccepted"]
            else t("Review unresolved", "复核未通过"),
            "tone": "blue" if s["reviewAccepted"] else "amber",
        }
        for s in scopes[:MAX_SCOPES]
    ]
    note = t(
        "Language alone does not establish location.", "仅凭语言无法确定所在地区。"
    )
    if len(scopes) > MAX_SCOPES:
        note += t(
            f" Showing {MAX_SCOPES} of {len(scopes)} scopes.",
            f"仅列出 {len(scopes)} 个范围中的前 {MAX_SCOPES} 个。",
        )
    add(
        "scopes",
        t("Findings by market", "分市场判断"),
        note,
        scope_rows,
        ["table", "cards"],
    )

    if selected:
        roles = Counter(item["role"] for item in selected.values())
        add(
            "roles",
            t("How observations relate to hypotheses", "观察与假设的关系"),
            t(
                "Each cited observation counts once. Several may come from the same person or discussion.",
                "采纳的每条观察计一次。多条观察可能来自同一个人或同一段讨论。",
            ),
            [
                {"label": label, "value": roles[role], "tone": ROLE_TONES[role]}
                for role, label in (
                    ("support", t("Support", "支持")),
                    ("oppose", t("Challenge", "质疑")),
                    ("context", t("Context", "背景")),
                )
            ],
        )
        # Reserve a place for each available role before filling the remaining slots.
        first: dict[str, dict] = {}
        for item in selected.values():
            first.setdefault(item["role"], item)
        examples = _quote_rows(
            chain(first.values(), selected.values()), materials, questions, zh
        )
        add(
            "observations",
            t("Quoted evidence", "采纳的原文"),
            t(
                f"Reviewed observations cited in findings · {len(examples)} of {len(selected)} shown.",
                f"已通过复核的结论共引用 {len(selected)} 条观察，以下展示 {len(examples)} 条原文示例。",
            ),
            examples,
            ["quotes"],
        )
    outside = (
        item
        for item in snapshot["observations"]
        if item["role"] == "oppose" and item["ref"] not in selected
    )
    add(
        "opposition",
        t("Contrary observations outside the findings", "未纳入范围结论的反证"),
        t(
            "These examples are retained for review. Their relevance to the scope decisions remains unresolved.",
            "以下原文示例保留供复核，能否用于范围判断仍待确认。",
        ),
        _quote_rows(outside, materials, questions, zh),
        ["quotes"],
    )

    sources = Counter(row["sourceId"] for row in materials.values())
    distribution = sources.most_common()
    if len(distribution) > len(PALETTE):
        distribution = distribution[:5] + [
            (t("Other sources", "其他来源"), sum(n for _, n in distribution[5:]))
        ]
    snippets = sum(row["kind"] == "search_snippet" for row in materials.values())
    add(
        "sources",
        t("Saved records by source", "材料来源分布"),
        t(
            f"Search snippets included · {snippets}. Saved records can share a source or remain unread.",
            f"含 {snippets} 条搜索摘要。已保存的材料可能同源，也可能尚未分析。",
        ),
        [
            {"label": _short(source, 60), "value": count, "tone": PALETTE[index]}
            for index, (source, count) in enumerate(distribution)
        ],
    )
    reading = result.get("analysisCoverage")
    if reading and reading["totalUnits"]:
        add(
            "reading",
            t("Passage coverage", "原文片段分析进度"),
            t(
                "Passages are counted per hypothesis and market. Unread text can contain contrary evidence.",
                "按假设与市场分别统计片段。未读部分仍可能包含反证。",
            ),
            [
                {
                    "label": t("Analyzed", "已分析"),
                    "value": len(reading["admittedKeys"]),
                    "tone": "blue",
                },
                {
                    "label": t("Unread", "未读"),
                    "value": reading["omittedUnits"],
                    "tone": "slate",
                },
            ],
        )

    # Count only failures captured by the reviewed evaluation, never live logs
    # from other revisions or failed attempts that later succeeded.
    optional = result.get("optionalFailureReport") or {}
    failures = Counter(
        (row["phase"], row["errorCode"])
        for row in result.get("technicalReviewFailures", [])
    )
    failures.update(
        (row["purpose"], row["errorCode"]) for row in optional.get("failures", [])
    )
    if failures:
        note = t(
            "These failed checks contributed no evidence to the decision.",
            "这些环节未能完成，相关结果未用作判断依据。",
        )
        if optional.get("explorationClosure"):
            note += t(
                " Collection ended early. Some approved tasks were deferred.",
                "取证提前结束，部分已批准的任务延期。",
            )
        add(
            "failures",
            t("Investigation limits", "研究过程中的限制"),
            note,
            [
                {"label": phase, "value": count, "detail": code, "tone": "amber"}
                for (phase, code), count in failures.most_common()
            ],
            ["bars", "table"] if 1 < len(failures) <= 8 else ["table"],
        )

    proposal = proposed_check(plan, result, zh)
    if proposal:
        add(
            "next_steps",
            t("Proposed validation", "建议如何验证"),
            proposal["note"] + " " + proposal["question"],
            [
                {"label": label, "value": value, "tone": "blue"}
                for label, value in proposal["steps"]
            ],
            ["steps", "table"],
        )
        output["next_steps"]["proposal"] = True
        return output

    pending: dict[str, list] = defaultdict(list)
    for gap in result["gaps"]:
        if gap["status"] != "answered" or gap.get("reviewVerdict") != "passed":
            pending[gap["kind"]].append(gap)
    steps = []
    core = {h["id"] for h in plan["hypotheses"] if h["importance"] == "core"}
    for kind, gaps in pending.items():
        example = min(gaps, key=lambda gap: gap["hypothesisId"] not in core)
        count = len(gaps)
        steps.append(
            {
                "label": GAPS.get(kind, (kind, kind))[zh],
                "value": CHECK_ACTIONS[kind][zh]
                if question and kind in CHECK_ACTIONS
                else _scope_label(questions[example["hypothesisId"]], example),
                "detail": t(f"Pending checks · {count}", f"{count} 项待核实"),
                "tone": "amber",
            }
        )
    add(
        "next_steps",
        t("What to verify next", "下一步核实什么"),
        t(
            "Suggested checks based on unresolved topics.",
            "根据尚未解答的问题列出核实建议。",
        )
        if question
        else t(
            "One example per open topic, prioritizing core hypotheses.",
            "每类待核实事项列举一个问题，优先展示核心假设。",
        ),
        steps,
        ["steps", "table"],
    )
    return output
