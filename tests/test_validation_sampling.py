"""Versioned measurement planning, exercised without a model or source access."""

from copy import deepcopy
from types import SimpleNamespace

import pytest
from django.template.loader import render_to_string
from test_planning_contract_v2 import context as context_fixture
from test_planning_contract_v2 import response as response_fixture
from test_report_datasets import snapshot as snapshot_fixture

from need2code.research import (
    delivery_policy,
    planning,
    report_layout,
    reporting,
    validation_proposal,
)
from need2code.research import planning_contract_v3 as contract
from need2code.research.identity import stringify, text_hash
from need2code.research.persistence import ResearchError
from need2code.research.plans import parse_plan

context = context_fixture
response = response_fixture
snapshot = snapshot_fixture


def current(context):
    return {
        **context,
        "responseProtocol": contract.REPAIR_PROTOCOL,
        "deliveryContract": contract.REPAIR_DELIVERY,
        "primaryResearch": planning.PRIMARY_RESEARCH,
        "validationSampling": validation_proposal.V2_PROTOCOL,
    }


def comparison():
    return {
        "hypothesisId": "h1",
        "measuredComparison": True,
        "procedure": "Compare the two library reservation reminder policies by branch.",
        "metric": "Measure uncollected holds at the end of each collection window.",
        "records": "Link circulation records to a physical inventory of held books.",
        "decisionRule": "Stop if shelf time increases. Expand if collection improves.",
    }


def test_measurement_uses_only_the_versioned_existing_planning_request(
    monkeypatch, context
):
    state = {
        "planningProtocol": context["protocol"],
        "planningResponseProtocol": contract.REPAIR_PROTOCOL,
        "primaryResearch": planning.PRIMARY_RESEARCH,
        "deliveryPolicy": {
            "protocol": delivery_policy.V6_PROTOCOL,
            "config": {"analysisProfile": delivery_policy.FOCUSED},
        },
        "sourceIds": [],
        "projectMaterialsOnly": True,
        "markets": context["markets"],
        "answers": {},
        "messages": [],
        "privateRows": ["never transmit this unrelated row"],
    }
    project = SimpleNamespace(
        pk="p",
        userId_id="owner",
        title="Study",
        ideaDescription="",
        targetUsers="",
        problemStatement="",
        keyQuestions="",
    )
    run = SimpleNamespace(
        projectId=project, projectId_id="p", objective="Private objective"
    )
    monkeypatch.setattr(planning, "preferences", lambda *_: [])
    target = SimpleNamespace(model="fixture")
    work = planning.prepare(run, state, target)
    planning.authorize(run, state, work)
    system, user = work["request"]["messages"]
    assert "measuredComparison" in system["content"]
    assert "ALL eligible units" in system["content"]
    assert run.objective not in system["content"]
    assert state["privateRows"][0] not in stringify(work)
    assert "validationSampling" in user["content"]
    assert (
        work["context"]
        == planning.prepare(run, state, None, context_only=True)["context"]
    )
    assert work["context"]["validationSampling"] == validation_proposal.V4_PROTOCOL
    assert "absent from BOTH" in system["content"]
    assert "substantive actions" in system["content"]
    assert "competing events" in system["content"]
    state["deliveryPolicy"]["config"]["analysisProfile"] = delivery_policy.PRIOR_FOCUSED
    v6 = planning.prepare(run, state, target)
    assert v6["context"]["validationSampling"] == validation_proposal.V3_PROTOCOL
    assert "substantive actions" in stringify(v6["request"])
    assert "competing events" not in stringify(v6["request"])
    planning.authorize(run, state, v6)
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, state, work)
    state["deliveryPolicy"]["config"]["analysisProfile"] = "adaptive-evidence-v5"
    v5 = planning.prepare(run, state, target)
    assert v5["context"]["validationSampling"] == validation_proposal.V2_PROTOCOL
    assert "absent from BOTH" in stringify(v5["request"])
    assert "substantive actions" not in stringify(v5["request"])
    planning.authorize(run, state, v5)
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, state, work)
    for version in (
        "adaptive-evidence-v2",
        "adaptive-evidence-v3",
        "adaptive-evidence-v4",
    ):
        state["deliveryPolicy"]["config"]["analysisProfile"] = version
        frozen = planning.prepare(run, state, target)
        assert frozen["context"]["validationSampling"] == validation_proposal.PROTOCOL
        assert "absent from BOTH" not in stringify(frozen["request"])
        planning.authorize(run, state, frozen)
        with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
            planning.authorize(run, state, work)
    state["deliveryPolicy"]["config"]["analysisProfile"] = delivery_policy.FOCUSED
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, state, frozen)
    state["deliveryPolicy"]["config"]["analysisProfile"] = delivery_policy.ADAPTIVE
    with pytest.raises(ResearchError, match="FROZEN_PLANNING_CONTEXT_CHANGED"):
        planning.authorize(run, state, work)
    legacy = planning.prepare(run, state, target)
    planning.authorize(run, state, legacy)
    assert "validationSampling" not in legacy["context"]
    assert "measuredComparison" not in stringify(legacy["request"])


def test_sampling_is_visible_before_approval_and_does_not_expand_targets(
    context, response
):
    ctx = current(context)
    response["plan"]["decisionFrame"]["validationProposal"] = comparison()
    raw = stringify(response)
    result = planning.validate(raw, ctx)
    audit = result["planningResponseAudit"]
    assert audit["rawResponseSha256"] == text_hash(raw)
    assert audit["adaptations"][0]["supplemented"] == [
        "procedure",
        "metric",
        "records",
        "decisionRule",
    ]
    assert result == planning.validate(raw, ctx)
    plan = result["plan"]
    assert plan == parse_plan(plan)
    proposal = plan["decisionFrame"]["validationProposal"]
    assert "measuredComparison" not in proposal
    assert "confounders" in proposal["procedure"]
    assert "all eligible units independently" in proposal["metric"]
    assert "missing outcomes and attrition" in proposal["records"]
    assert "best and worst" in proposal["decisionRule"]
    assert "physical inventory" not in stringify(plan["tasks"])
    html = render_to_string(
        "research/plan_summary.html",
        {"plan": plan, "request": SimpleNamespace(session={"language": "en"})},
    )
    assert all(value in html for value in proposal.values())
    del ctx["validationSampling"]
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        planning.validate(raw, ctx)


@pytest.mark.parametrize("value", [None, 1, "true", {"logs": True}])
def test_untrusted_sampling_flag_cannot_change_the_plan(context, response, value):
    proposal = {**comparison(), "measuredComparison": value}
    response["plan"]["decisionFrame"]["validationProposal"] = proposal
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        planning.validate(stringify(response), current(context))


def test_non_comparative_work_and_legacy_format_do_not_gain_trial_text(
    context, response
):
    method = {
        **comparison(),
        "procedure": "Check the issuer's original specification.",
        "metric": "Compare the relevant clauses.",
        "records": "Check the publication date.",
        "decisionRule": "Defer if versions differ.",
    }
    del method["measuredComparison"]
    ctx = current(context)
    for candidate in (method, {**method, "measuredComparison": False}):
        response["plan"]["decisionFrame"]["validationProposal"] = candidate
        plan = planning.validate(stringify(response), ctx)["plan"]
        assert plan["decisionFrame"]["validationProposal"] == method


def test_no_overflow_or_weakening_of_proposal_validation(context, response):
    method = {**comparison(), "records": "z" * 300}
    response["plan"]["decisionFrame"]["validationProposal"] = method
    plan = planning.validate(stringify(response), current(context))["plan"]
    assert plan["decisionFrame"]["validationProposal"]["records"] == method["records"]
    for invalid in ("https://example.org", "x" * 301, "line\n## False claim"):
        method["records"] = invalid
        with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
            planning.validate(stringify(response), current(context))


@pytest.mark.parametrize(
    ("metric", "keep", "reject"),
    [
        (
            "7日内离站人数除以系统清单所列乘客数。",
            ("7日内离站人数", "独立上游", "仅供核对"),
            "除以系统清单",
        ),
        (
            "24小时内答题人数除以被测系统名册所列考生数。",
            ("24小时内答题人数", "独立上游", "仅供核对"),
            "除以被测系统名册",
        ),
        (
            "成人读者7日内逾期人数，分母为系统日志中已登记的读者数。",
            ("成人读者7日内逾期人数", "独立上游", "仅供核对"),
            "分母为系统日志",
        ),
        (
            "以已提交的表单数为分母，分子是48小时内完成预约的学生数。",
            ("独立上游", "48小时内完成预约的学生数"),
            "以已提交",
        ),
        (
            "Adult reservations cancelled within 72 hours / submitted forms.",
            (
                "Adult reservations cancelled within 72 hours",
                "independently",
                "audit only",
            ),
            "/ submitted forms",
        ),
        (
            "Failures by day 3. Use only flagged cases as the denominator.",
            ("Failures by day 3", "all eligible units"),
            "Use only flagged",
        ),
    ],
)
def test_sel_bias_is_repaired_without_assuming_a_trial(
    context, response, metric, keep, reject
):
    method = {**comparison(), "metric": metric}
    del method["measuredComparison"]
    response["plan"]["decisionFrame"]["validationProposal"] = method
    result = planning.validate(stringify(response), current(context))
    repaired = result["plan"]["decisionFrame"]["validationProposal"]
    assert result["planningResponseAudit"]["adaptations"][0]["correctedDenominator"]
    assert all(term in repaired["metric"] for term in keep)
    assert reject not in repaired["metric"]
    assert repaired["procedure"] == method["procedure"]
    assert repaired["records"] != method["records"]
    assert repaired["decisionRule"] != method["decisionRule"]


@pytest.mark.parametrize(
    "metric",
    [
        "Interview students about submitted forms and recorded events.",
        "统计已提交表单中的典型意见并核对系统日志。",
        "不得以已登记的读者数为分母。",
        "Do not use flagged cases as the denominator.",
        "Denominator is all eligible visits independently counted against logs.",
        "分母为独立清点的全体使用者，分子为已提交表单数。",
        "24小时内答题人数除以上游独立名册所列考生数。",
        "7日内离站人数除以上游清单所列乘客数。",
    ],
)
def test_qualitative_and_independent_methods_stay_intact(metric):
    proposal = {**comparison(), "metric": metric}
    del proposal["measuredComparison"]
    before = deepcopy(proposal)
    assert (
        validation_proposal.bind({"decisionFrame": {"validationProposal": proposal}})
        is None
    )
    assert proposal == before


def test_selected_denominator_in_full_field_preserves_the_outcome():
    outcome = "14日内按时归还册数"
    metric = ("分母为已提交表单数，" + outcome).ljust(300, "。")
    proposal = {**comparison(), "metric": metric}
    audit = validation_proposal.bind(
        {"decisionFrame": {"validationProposal": proposal}}
    )
    assert audit["correctedDenominator"]
    assert "分母为已提交" not in proposal["metric"]
    assert outcome in proposal["metric"]
    assert len(proposal["metric"]) <= 300


def test_chinese_plan_preserves_one_method_in_reader_and_both_exports(
    context, response, snapshot
):
    response["plan"]["decisionFrame"]["validationProposal"] = {
        "hypothesisId": "h1",
        "measuredComparison": True,
        "procedure": "比较两种提醒方式下的归还情况。",
        "metric": "计算到期未还册数占比。",
        "records": "逐册核对出借条和馆藏清点记录。",
        "decisionRule": "逾期下降且工作量不增才继续。",
    }
    saved = planning.validate(stringify(response), current(context))["plan"]
    proposal = saved["decisionFrame"]["validationProposal"]
    assert "独立上游" in proposal["metric"] and "分母" in proposal["metric"]
    assert "漏记" in proposal["records"] and "失访" in proposal["records"]
    assert "敏感性分析" in proposal["decisionRule"]
    plan, result = snapshot
    plan.update(objective="Compare reminders", targetUsers="Readers", assumptions=[])
    plan["decisionFrame"]["validationProposal"] = {
        **proposal,
        "hypothesisId": "primary",
    }
    result["analysisCoverage"]["units"] = [
        {"evidenceId": key, "admitted": True} for key in ("a", "b")
    ]
    result["reviews"] = {"scopes": []}
    for scope in result["scopes"]:
        scope["judgments"] = []
    before = deepcopy(result)
    panel = report_layout.datasets(plan, result, question=True)["next_steps"]
    values = [row["value"] for row in panel["rows"]]
    for text in (
        reporting.report_text(plan, result),
        reporting.action_plan(plan, result),
    ):
        for key in ("procedure", "metric", "records", "decisionRule"):
            assert proposal[key] in values
            assert text.count(proposal[key]) == 1
    assert result == before


def test_independent_list_still_needs_upstream_records(context, response):
    method = {
        **comparison(),
        "procedure": "按校区随机分组，保持随访期限一致。",
        "metric": "独立核对清单列出全部借阅者，比较未归还率。",
        "records": "双向核对漏报、重复与排除，按组报告结局缺失和失访。",
        "decisionRule": "在有利与不利缺失假设下均改善才推广，覆盖不足则不结论。",
    }
    response["plan"]["decisionFrame"]["validationProposal"] = method
    ctx = current(context)
    raw = stringify(response)
    result = planning.validate(raw, ctx)
    assert result == planning.validate(raw, ctx)
    proposal = result["plan"]["decisionFrame"]["validationProposal"]
    assert "独立上游原始记录" in proposal["metric"]
    assert "两边均未登记" in proposal["records"]
    assert "各组另报无法关联数" in proposal["records"]
    assert proposal["records"].count("双向") == 1
    assert proposal["records"].count("失访") == 1
    assert proposal["decisionRule"] == method["decisionRule"]
    ctx["validationSampling"] = validation_proposal.PROTOCOL
    legacy = planning.validate(raw, ctx)["plan"]["decisionFrame"]["validationProposal"]
    assert legacy["metric"] == method["metric"]
    assert legacy["records"] == method["records"]
    assert legacy["decisionRule"] != method["decisionRule"]


def test_missing_outcome_bounds_are_opposite_by_arm():
    method = comparison()
    validation_proposal.bind(
        {"decisionFrame": {"validationProposal": method}},
        validation_proposal.V2_PROTOCOL,
    )
    assert "absent from both" in method["records"]
    assert "unlinked counts per arm" in method["records"]
    assert "missing controls as successes, then reverse" in method["decisionRule"]


def refine(method, question):
    draft = {
        "hypotheses": [{"id": method["hypothesisId"], "question": question}],
        "decisionFrame": {"validationProposal": method},
    }
    validation_proposal.bind(draft, validation_proposal.V3_PROTOCOL)
    return method


def test_v3_respects_equivalent_checks_and_distinguishes_actions_from_outcomes():
    method = {
        **comparison(),
        "procedure": "按年级匹配后随机分配，只改变通知方式，两日后盲审。",
        "metric": "由借阅系统冻结并导出全部申请作为分母，核算两日内仍未解决的占比。",
        "records": "双向对账，查重和排除。按组分列缺失结局、失访及无法关联，并用第二来源补查两表均缺项。",
        "decisionRule": "缺失结局取极端界，干预缺失记未解决、对照缺失记已解决为保守界，反向为乐观界。若任一点估计或界显示干预组更高即因伤害停止，跨零或覆盖不足判不确定。",
    }
    original = deepcopy(method)
    result = refine(method, "更换通知方式能否减少两日内仍未处理的申请？")
    for key in ("procedure", "records"):
        assert result[key] == original[key]
    assert "无有效跟进的占比" in result["metric"]
    assert "首次实质动作时间" in result["metric"]
    assert "已跟进待结果" in result["metric"]
    assert result["metric"].count("全部") == 1
    assert "任一点" not in result["decisionRule"]
    assert "预设安全阈值" in result["decisionRule"]
    assert result["decisionRule"].count("反向") == 1
    assert "跨零或覆盖不足判不确定" in result["decisionRule"]
    assert "未解决" not in result["decisionRule"]
    assert "仍未解决的占比" in refine(original, "能否改善申请的解决率？")["metric"]


def test_v3_keeps_qualitative_comparisons_and_non_measurement_work_unchanged():
    method = {
        **comparison(),
        "metric": "Review responses in submitted forms.",
        "measuredComparison": False,
    }
    original = {k: v for k, v in method.items() if k != "measuredComparison"}
    assert refine(method, "How do readers describe this experience?") == original


def test_v3_avoids_duplicate_sentences_and_only_supplies_missing_checks():
    method = {
        **comparison(),
        "procedure": "Randomize by branch. Randomize by branch. Vary only the reminder.",
        "metric": "Use all eligible cases in the upstream register at the end of each day.",
        "records": "Check both directions and sample those absent from both lists. Count missing outcomes and attrition per arm.",
        "decisionRule": "Use conservative bounds. Stop at the safety threshold. Defer if uncertain.",
    }
    original = deepcopy(method)
    result = refine(method, "Do reminders change the uptake of library services?")
    assert result["procedure"].count("Randomize") == 1
    assert result["metric"] == original["metric"]
    assert result["records"].count("attrition") == 1
    assert "unlinked" in result["records"]
    assert result["decisionRule"] == original["decisionRule"]


@pytest.mark.parametrize(
    ("metric", "rule"),
    [
        (
            "以学籍系统原始日志枚举全体新生，分母为全部入学者，分子为入学后30天内转系的人数。",
            "分组重算缺失结局的上下界，保守界收益达标才继续，核实严重伤害就停止，覆盖不清或两界不一致则判不明确并暂缓。",
        ),
        (
            "Enumerate all students from raw logs at entry and count transfers within 30 days.",
            "Stop for verified harm. If bounds disagree classify as indeterminate.",
        ),
    ],
)
def test_v3_recognizes_equivalent_audit_and_uncertainty_terms(metric, rule):
    method = {**comparison(), "metric": metric, "decisionRule": rule}
    result = refine(method, "Does the program change transfer rates?")
    assert result["metric"] == metric
    assert result["decisionRule"] == rule


def isolated_trial(method, question="Can reminders reduce overdue requests?"):
    draft = {
        "hypotheses": [{"id": method["hypothesisId"], "question": question}],
        "decisionFrame": {"validationProposal": method},
    }
    validation_proposal.bind(draft, validation_proposal.V4_PROTOCOL)
    return method


def test_v4_distinguishes_package_controls_due_dates_and_uncertainty(context, response):
    method = {
        **comparison(),
        "procedure": "按校区匹配并随机分组，干预组启用通知并新增专人指导，对照维持原流程，随访周期相同。",
        "metric": "以教务系统原始日志列出全部待办申请。周五为截止，分子为截止时仍无人跟进的申请，分母为全部待办申请。",
        "records": "双向核查，另抽查两表均缺项。各组分别列出排除、缺失、失访和无法关联数。",
        "decisionRule": "保守界收益超过阈值才推进。核实伤害达到预先设定的停止规则即停止。覆盖不清或两界不一致则暂缓。",
    }
    ctx = current(context)
    ctx["validationSampling"] = validation_proposal.V4_PROTOCOL
    response["plan"]["decisionFrame"]["validationProposal"] = method
    raw = stringify(response)
    result = planning.validate(raw, ctx)
    assert result == planning.validate(raw, ctx)
    assert result["plan"] == parse_plan(result["plan"])
    proposal = result["plan"]["decisionFrame"]["validationProposal"]
    assert "组合效果" in proposal["procedure"]
    assert "仅去掉目标干预" in proposal["procedure"]
    assert "各自适用时限" in proposal["metric"]
    assert "已逾期者另报" in proposal["metric"]
    assert "首次符合条件" in proposal["metric"]
    assert "竞争事件" in proposal["records"]
    assert "按分配单位估计效应区间" in proposal["decisionRule"]
    assert "依次" in proposal["decisionRule"]
    assert proposal["records"].count("失访") == 1
    assert "原始日志" not in stringify(result["plan"]["tasks"])
    ctx["validationSampling"] = validation_proposal.V3_PROTOCOL
    old = planning.validate(raw, ctx)["plan"]["decisionFrame"]["validationProposal"]
    assert old == {k: v for k, v in method.items() if k != "measuredComparison"}


def test_v4_complete_design_needs_no_additions():
    method = {
        **comparison(),
        "procedure": "Randomize libraries in pairs. Vary only reminder format.",
        "metric": "Use upstream logs to count each case once at first eligibility. Report already overdue separately. Measure late requests by the applicable deadline.",
        "records": "Reconcile both directions. Audit cases absent from both files, linkage failures, attrition and missing outcomes per arm. Keep competing events distinct.",
        "decisionRule": "Estimate cluster-adjusted intervals at the branch level. Stop first for verified harm. Defer if bounds disagree. Proceed only above the threshold.",
    }
    original = deepcopy(method)
    assert isolated_trial(method) == {
        k: v for k, v in original.items() if k != "measuredComparison"
    }


def test_v4_continuous_endpoint_has_no_implicit_deadline_or_competing_event():
    method = {
        **comparison(),
        "procedure": "对照实验仅改变光源，按机型分层匹配。",
        "metric": "从实验室原始记录提取全部样本，比较10分钟内平均能耗。",
        "decisionRule": "核实伤害即停止。敏感性分析上下界不确定则暂缓。",
    }
    result = isolated_trial(method, "不同光源是否改变实验能耗？")
    assert "竞争事件" not in result["records"]
    assert "逾期" not in result["metric"]
    assert "各自适用时限" not in result["metric"]


def test_v4_does_not_expand_qualitative_work_or_truncate_an_approved_length_field():
    qualitative = {**comparison(), "measuredComparison": False}
    assert isolated_trial(qualitative) == {
        k: v for k, v in comparison().items() if k != "measuredComparison"
    }
    metric = "Report overdue events.".ljust(300, "x")
    assert isolated_trial({**comparison(), "metric": metric})["metric"] == metric


def test_v4_complete_chinese_design_avoids_repeating_actions_or_deadlines():
    method = {
        **comparison(),
        "procedure": "按部门分层随机，唯一差别为派发渠道，两组执行相同的登记流程。",
        "metric": "从工单原始日志枚举全部申请。每件在首次符合条件时计入，仅纳入未逾期事项。分子为原定期限仍未处理数，分母为全部纳入申请。",
        "records": "另取申诉原件核查两表均无的对象，双向对账、去重；按组报失访、缺失、无法关联、排除和竞争事件。",
        "decisionRule": "按分配单位估计区间，缺失上下界反向重算。优先核查伤害阈值并按规则停止，区间跨零暂缓，保守界改善达标才推广。",
    }
    original = deepcopy(method)
    result = isolated_trial(method, "渠道是否降低到期未处理率？")
    assert result == {k: v for k, v in original.items() if k != "measuredComparison"}


@pytest.mark.parametrize("requires_harm", [True, False])
def test_consequences_and_deadline_are_separate_from_action(requires_harm):
    method = {
        **comparison(),
        "procedure": "按周随机分组，两端人员和培训相同。",
        "metric": "由申请系统原始日志枚举所有事项，至本月结束，无人跟进并导致投诉为分子。",
        "records": "双向核查，另查两表均遗漏。合法终止事件单列，分臂报告遗漏、失访和关联失败。",
        "decisionRule": "先核实安全事件，否则上下界不一致暂缓，达标才扩大。",
    }
    draft = {
        "hypotheses": [{"id": "h1", "question": "提醒能否减少无人跟进的申请？"}],
        "decisionFrame": {"validationProposal": method},
    }
    before = deepcopy(method)
    validation_proposal.bind(
        draft,
        validation_proposal.V4_PROTOCOL,
        objective="研究投诉" if requires_harm else "研究漏跟进",
    )
    assert ("并导致投诉" in method["metric"]) == requires_harm
    assert "各自适用时限" in method["metric"]
    assert "组合效果" not in method["procedure"]
    assert method["records"] == before["records"]
    assert method["decisionRule"].count("停止") == 1


def test_untimed_actions_do_not_gain_due_dates_from_added_measurement_checks():
    method = {**comparison(), "metric": "核查无人跟进的申请数量。"}
    result = isolated_trial(method, "哪些申请无人跟进？")
    assert "适用时限" not in result["metric"]
    assert "竞争事件" not in result["records"]


@pytest.mark.parametrize(
    "procedure,rule,stop,bounds",
    [
        (
            "按机房随机，两组测试不同的联络渠道，设备、操作培训、值班安排和复核流程一致。",
            "按机房聚类计算区间，并对缺失结局做双向边界。先因核实伤害超阈值停试，否则覆盖不足暂缓。",
            "停试",
            "干预组最差、对照组最好",
        ),
        (
            "Randomize archives. Keep equipment, staffing and follow-up identical.",
            "Estimate cluster-adjusted intervals and bound missing outcomes both ways. First suspend for verified harm. Otherwise defer if uncertain.",
            "suspend",
            "treatment outcomes to worst and controls to best",
        ),
    ],
)
def test_v4_listed_controls_and_safety_criteria_are_kept_once(
    procedure, rule, stop, bounds
):
    method = {**comparison(), "procedure": procedure, "decisionRule": rule}
    result = isolated_trial(method)
    assert result["procedure"] == procedure
    rule = result["decisionRule"]
    assert rule.count(stop) == rule.count(bounds) == 1
    assert "优先停止" not in rule and "Stop first" not in rule
    assert "双向边界" not in rule and "both ways" not in rule


@pytest.mark.parametrize(
    "metric,process,receipt,clarified,unknown",
    [
        (
            "入库系统原始记录为分母，分子为到期仍无签收、处理或接收确认记录者。",
            "提醒是否减少未处理的馆藏申请？",
            "提醒是否提高签收率？",
            "首次可核验的实质行动时间",
            "无法核实记未知",
        ),
        (
            "Use raw logs at entry. Count requests with no record of receipt, action or acknowledgment.",
            "Can we reduce the rate of missed actions?",
            "Can we improve the acknowledgment rate?",
            "first verified action time",
            "unverifiable cases as unknown",
        ),
    ],
)
def test_v4_separates_action_from_passive_receipts_only_for_process_endpoints(
    metric, process, receipt, clarified, unknown
):
    method = {**comparison(), "metric": metric}
    result = isolated_trial(deepcopy(method), process)
    assert result["metric"].count(clarified) == 1
    assert unknown in result["metric"]
    assert isolated_trial(deepcopy(method), receipt)["metric"].startswith(metric)
    assert refine(deepcopy(method), process)["metric"].startswith(metric)


def test_v4_preserves_numeric_sensitivity_rules_and_unrelated_stop_words():
    method = {
        **comparison(),
        "procedure": "随机分组，设备、培训与随访不一致。",
        "decisionRule": "按组报告失访，缺失结局按10%和30%做双向边界。到期停试，覆盖不明暂缓。",
    }
    result = isolated_trial(method)
    assert "组合效果" in result["procedure"]
    assert "10%和30%" in result["decisionRule"]
    assert "达到预设安全阈值" in result["decisionRule"]


def test_v4_keeps_receipt_only_and_other_specific_actions():
    metric = "从原始记录提取未补录、无签收或处理确认记录的材料。"
    method = {**comparison(), "metric": metric}
    assert isolated_trial(method)["metric"].startswith(metric)
    metric = "Review cases without record of receipt or follow-up."
    method = {**comparison(), "metric": metric}
    assert (
        "with verified lack of substantive follow-up"
        in isolated_trial(method)["metric"]
    )
