"""A deterministic decision view of the verified Python evaluation.

No extra model judgment or historical seal is manufactured. Every field is
reproducible from the approved decision frame and the saved reviewed result.
"""

from . import decision_basis, evaluation, evidence_needs
from .delivery_policy import supports
from .identity import bound_hash
from .persistence import ResearchError

PROTOCOL = "python-reviewed-decision-brief-v1"


def _reviewed_headline(result, action, zh):
    if result["sufficiency"] == "insufficient":
        assessment = (
            "Evidence is insufficient for an investment decision.",
            "现有证据不足以支持投资决策。",
        )
    else:
        assessment = {
            "promising": (
                "The reviewed evidence points to a promising opportunity.",
                "经审核的证据显示该机会有潜力。",
            ),
            "unpromising": (
                "The reviewed evidence indicates an unpromising opportunity.",
                "经审核的证据显示该机会前景不佳。",
            ),
            "mixed": (
                "The reviewed evidence gives a mixed picture of this opportunity.",
                "经审核的证据对该机会给出的信号不一致。",
            ),
            "unknown": ("The opportunity remains undetermined.", "该机会仍待判断。"),
        }[result["opportunity"]]
    step = {
        "hold": ("Defer further investment.", "暂缓进一步投入。"),
        "public_research": ("Gather further public evidence.", "继续收集公开证据。"),
        "user_validation": (
            "Validate the open questions with target users.",
            "与目标用户核实待解问题。",
        ),
        "prototype": (
            "Consider a prototype to test the proposed solution.",
            "考虑以原型检验拟议方案。",
        ),
        "build": ("Consider proceeding to development.", "考虑进入开发。"),
    }[action]
    return ("" if zh else " ").join((assessment[zh], step[zh]))


def select_option(options, hold, result):
    """Choose only an approved action, separately from report wording."""
    proposed = {scope["optionId"] for scope in result["scopes"]}
    chosen = options.get(next(iter(proposed))) if len(proposed) == 1 else None
    if (
        not chosen
        or chosen["action"] == "build"
        and (
            result["sufficiency"] != "sufficient"
            or result["opportunity"] != "promising"
        )
    ):
        return hold
    return chosen


def build(plan, result):
    frame = plan.get("decisionFrame")
    if not frame:
        return None
    options = {item["id"]: item for item in frame["options"]}
    hold = next((item for item in options.values() if item["action"] == "hold"), None)
    if hold is None:
        # Historical manually edited plans may omit a defer option. Rendering
        # must not invent an unapproved decision or make their report fail.
        return None
    chosen = select_option(options, hold, result)
    observations = result["inputSnapshot"]["observations"]
    selected = list(
        dict.fromkeys(
            item["ref"]
            for scope in result["scopes"]
            if scope["reviewAccepted"]
            for item in scope["observations"]
        )
    )
    opposed = [item for item in observations if item["role"] == "oppose"]
    questions = {item["id"]: item["question"] for item in plan["hypotheses"]}
    unknowns = [
        {
            "id": gap["id"],
            "question": f"{questions[gap['hypothesisId']]} · {gap['language']} {gap.get('region') or ''} · {gap['kind']}",
            "decisionImpact": "尚未解决，不能据此扩大投资 / Unresolved; does not justify expanding investment",
            "method": "user_validation",
            "statementIds": gap.get("observationRefs", []),
        }
        for gap in result["gaps"]
        if gap["status"] != "answered"
    ]
    limitations = [
        "此简报按已审核评估确定性生成；没有另一次模型判断，也不是人工或独立真实性验证。 / Deterministic view of reviewed evaluation, not an additional model judgment, human acceptance or independent verification.",
        "来源中的自述、营销和价格不等于实际行为或已验证支付；语言不证明地域。 / Self-reports, marketing and prices do not prove observed behavior or verified payment; language does not establish geography.",
    ]
    source_limits = [
        f"{item['sourceId']}: {item['status']} · {item.get('coverage', {}).get('scope', item.get('reason', ''))}"
        for item in result["sourceStatuses"]
    ]
    recommendation = {
        "optionId": chosen["id"],
        "headline": chosen["label"],
        "rationale": f"{result['sufficiency']} / {result['opportunity']}. 仅在全部范围判断一致且证据门槛满足时采用该选项，否则暂缓。 / Use a unanimous scoped decision subject to evidence gates; otherwise hold.",
        "statementIds": selected,
    }
    coverage = result.get("analysisCoverage") or {}
    if evidence_needs.profiled(plan):
        zh = any(m["language"] == "zh" for m in plan["markets"])
        recommendation["rationale"] = decision_basis.explain(
            result, zh, recommendation["rationale"]
        )
    if supports(coverage.get("deliveryContract"), "conservativeDecisionTitle"):
        zh = any(market["language"] == "zh" for market in plan["markets"])
        recommendation.update(
            headline=_reviewed_headline(result, chosen["action"], zh),
            plannedOptionLabel=chosen["label"],
        )
    content = {
        "recommendation": recommendation,
        "findings": [
            {
                "id": bound_hash([scope["hypothesis"]["id"], scope["market"]]),
                "title": f"{scope['hypothesis']['question']} · {scope['market']['language']} {scope['market'].get('region') or ''}",
                "implication": f"{scope['sufficiency']} / {scope['opportunity']}",
                "statementIds": [item["ref"] for item in scope["observations"]]
                if scope["reviewAccepted"]
                else [],
            }
            for scope in result["scopes"]
        ],
        "alternatives": [
            {
                "id": item["ref"],
                "explanation": "反对观察 / Opposing observation: " + item["statement"],
                "implication": "保留此原文解释与限制，不因未入选主结论而删除。 / Retained even when omitted from the selected conclusion.",
                "statementIds": [item["ref"]],
            }
            for item in opposed
        ],
        "unknowns": unknowns,
        "nextStep": {
            "title": "确认下一项验证 / Agree the next validation",
            "method": "user_validation",
            "unknownIds": [item["id"] for item in unknowns],
            "materials": [
                "与尚未回答假设相关、已获授权的原始材料 / Authorized original material for the unresolved hypotheses"
            ],
            "steps": [
                "选择一项未解决问题并确认受众、范围、指标和阈值 / Select an unresolved question and confirm audience, scope, metrics and thresholds",
                "经用户决定后记录观察及限制；回填为新研究版本 / Record observations and limits only after user decision; submit as a new research revision",
            ],
            "observations": [
                "区分自述与亲自观察；不推断支付或独立性 / Distinguish self-report and direct observation; do not infer payment or independence"
            ],
            "changeConditions": [
                {
                    "condition": "新增材料改变已审核结论时，重新评估再决定 / Reassess before deciding if new material changes the reviewed conclusion",
                    "optionId": hold["id"],
                }
            ],
        },
        "limitations": limitations,
    }
    value = {
        "protocol": PROTOCOL,
        "frame": frame,
        "content": content,
        "basisStatementIds": selected,
        "counterEvidenceStatementIds": [item["ref"] for item in opposed],
        "sourceLimitations": source_limits,
        "evaluationHash": result["compileHash"],
        "planHash": bound_hash(plan),
        "generatedAt": result["createdAt"],
        "generator": "deterministic",
        "humanReview": False,
    }
    return {**value, "contentHash": bound_hash(value)}


def verify(value, plan, result, evidence):
    evaluation.verify(result, plan, evidence)
    if value != build(plan, result):
        raise ResearchError("DECISION_BRIEF_DERIVATION_CHANGED")
    return value
