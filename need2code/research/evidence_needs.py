"""Versioned, closed sets of questions for an explicitly scoped hypothesis.

Only a plan can select a profile. Material, search results and evaluation output
never control which requirements will be checked. Unmarked plans retain v1.
"""

from typing import Literal, NamedTuple, get_args

Profile = Literal["effect-v1", "mechanism-v1", "practice-v1", "experience-v1"]
BusinessGap = Literal[
    "audience",
    "pain_intensity",
    "counterevidence",
    "alternatives",
    "switching_cost",
    "market_difference",
    "payment_behavior",
]
GapKind = Literal[
    BusinessGap,
    "comparison",
    "outcome",
    "confounding",
    "event_chain",
    "record",
    "applicability",
    "challenge_test",
]
BUSINESS = get_args(BusinessGap)
SCOPED_PIVOTS = frozenset(get_args(GapKind)) - set(BUSINESS)

# Each row is a separate evidentiary obligation, never a substitute for a
# directional finding on the hypothesis itself. The final check can be answered
# by a recorded falsification test even when it did not refute the hypothesis.
PROFILES = {
    "effect-v1": ("audience", "comparison", "outcome", "confounding", "challenge_test"),
    "mechanism-v1": ("event_chain", "alternatives", "challenge_test"),
    "practice-v1": ("record", "applicability", "challenge_test"),
    "experience-v1": ("audience", "pain_intensity", "alternatives", "challenge_test"),
}


class Need(NamedTuple):
    label: tuple[str, str]
    check: tuple[str, str]


NEEDS = {
    "audience": Need(
        ("population", "目标人群"),
        ("Verify actual people and setting.", "核实实际人群和发生场景。"),
    ),
    "comparison": Need(
        ("comparison", "可比对照"),
        (
            "Compare intervention and control under like conditions.",
            "核对干预与可比对照的条件和差异。",
        ),
    ),
    "outcome": Need(
        ("measured outcome", "结果口径"),
        (
            "Verify real outcomes, units, time and denominators for rates.",
            "核实真实结果、单位、时限及比率分母。",
        ),
    ),
    "confounding": Need(
        ("other causes", "混杂因素"),
        (
            "Check changes in composition, process and co-interventions.",
            "排查构成、流程和同期措施的影响。",
        ),
    ),
    "event_chain": Need(
        ("event sequence", "事件链"),
        (
            "Verify the sequence and causal links in original records.",
            "用原始记录核对先后顺序及因果环节。",
        ),
    ),
    "record": Need(
        ("documented practice", "原始记载"),
        (
            "Identify the exact action or claim in the original.",
            "核查原文具体操作或声明。",
        ),
    ),
    "applicability": Need(
        ("applicability", "适用边界"),
        (
            "Check version, setting and whether use was observed.",
            "核对版本、场景及是否有实际使用记录。",
        ),
    ),
    "alternatives": Need(
        ("alternatives", "替代解释"),
        (
            "Check competing explanations or existing alternatives.",
            "核查其他解释或现有替代做法。",
        ),
    ),
    "pain_intensity": Need(
        ("impact", "问题强度"),
        (
            "Check firsthand frequency, severity and cost.",
            "核查亲历频率、严重程度及代价。",
        ),
    ),
    "challenge_test": Need(
        ("contrary test", "反证核查"),
        (
            "Cite a contrary observation or a direct test of a rival prediction. Absence alone is inconclusive.",
            "引用相反观察或直接检验相反预期的记录。未找到反例不能作答。",
        ),
    ),
}


def kinds(hypothesis):
    profile = hypothesis.get("evidenceProfile")
    return PROFILES[profile] if profile else BUSINESS


def profiled(plan):
    return any("evidenceProfile" in h for h in plan["hypotheses"])


def search_kind(hypothesis, pivot, challenge):
    """Translate legacy search intents only inside the chosen hypothesis."""
    profile = hypothesis.get("evidenceProfile")
    if not profile:
        return pivot or ("counterevidence" if challenge else "alternatives")
    if pivot in SCOPED_PIVOTS:
        return pivot if pivot in PROFILES[profile] else None
    if pivot == "counterevidence" or (
        challenge and pivot in (None, "alternatives", "pain_intensity")
    ):
        return "challenge_test"
    if pivot in PROFILES[profile]:
        return pivot
    if pivot and pivot != "alternatives":
        return None
    return {"practice-v1": "record", "effect-v1": "comparison"}.get(
        profile, "alternatives"
    )
