"""Actionable local evidence should win without changing any quote or ref."""

from copy import deepcopy

import pytest
from test_focused_reading import replay
from test_reading_priority import original, plan

from need2code.research import adaptive_reading, analysis, delivery_policy
from need2code.research.passage_focus import priority_refs


def _plan():
    p = plan("Do hospital reminders reduce missed appointments?")
    p["targetUsers"] = "hospital nurses"
    p["tasks"] = [
        {
            "query": "hospital missed appointments reminders",
            "hypothesisIds": ["h0"],
            "searchPivot": {"focus": "reminders appointments"},
        }
    ]
    return p


def _work(p, *quotes):
    return {
        "hypothesis": p["hypotheses"][0],
        "passages": [
            {"ref": f"p{index}", "quote": quote} for index, quote in enumerate(quotes)
        ],
    }


def test_priority_refs_require_one_coherent_instruction():
    p = _plan()
    operation = "Nurses must verify pending appointments and record missed reminders."
    summary = "Hospital reminders and missed appointments are important."
    work = _work(
        p,
        summary,
        "Q: What are the appointments reminders?\nA: Nurses must verify the log.",
        operation,
        "Hospital reminders. Nurses must record the temperature before discharge.",
    )
    before = deepcopy(work)
    assert priority_refs(p, work) == ["p2"]
    assert work == before
    assert not priority_refs(p, _work(p, operation))
    assert not priority_refs(p, _work(p, summary, summary))
    assert not priority_refs(p, _work(p, operation, operation))


def test_chinese_responsibility_transfer_survives_role_in_search_pivot():
    p = plan("实验室验收时能否减少试剂遗漏？", language="zh")
    p["targetUsers"] = "实验室验收人员"
    p["tasks"] = [
        {
            "query": "实验室 验收 试剂",
            "hypothesisIds": ["h0"],
            "searchPivot": {"focus": "验收 试剂"},
        }
    ]
    work = _work(
        p,
        "摘要：实验室试剂的验收很重要。",
        "实验室验收时，双方必须逐项核对试剂、共同签字，签字后责任转移。",
        "问：实验室试剂验收资料如何申请？\n答：联系管理员。",
    )
    assert priority_refs(p, work) == ["p1"]


@pytest.mark.parametrize("order", ["early", "late"])
def test_instruction_beats_repeated_faq_in_either_order(order):
    p = _plan()
    intro = "Hospital reminders reduce missed appointments. "
    operation = (
        intro + "Nurses must verify pending appointments and record missed reminders."
    )
    faq = (
        intro
        + "Q: Why choose hospital reminders to reduce missed appointments?\n"
        + "A: Enable automatic status before the deadline."
    )
    a, b = (operation, faq) if order == "early" else (faq, operation)
    text = ("Background. " * 90 + a).ljust(4100) + b
    docs = [original("manual", text)]
    units = list(analysis.all_works(p, docs))
    before = deepcopy(units)
    keys, _, _ = adaptive_reading.select(
        p,
        docs,
        units,
        [{"capacity": 1, "outcomes": []}],
        None,
        None,
        selection=delivery_policy.FOCUSED,
    )
    expected = units[0 if order == "early" else 1]
    assert keys == [expected["key"]]
    assert units == before


def test_unrelated_list_rows_do_not_outweigh_local_controls_or_contrary_results():
    p = _plan()
    docs = [
        original(
            "feature-list",
            "Manage every hospital department.\n"
            "Reminders for missed appointments.\n"
            "Enable automatic settings.\n"
            "Registration is required before access.",
        ),
        original(
            "rule",
            "Hospital nurses must verify pending appointments and record missed reminders.",
        ),
        original(
            "counter",
            "Hospital reminders did not reduce missed appointments.",
        ),
    ]
    selected, _, _ = replay(p, docs)
    assert set(selected) == {"rule", "counter"}
