"""Only exact overhead can disappear from the decision and review wire."""

from copy import deepcopy

import pytest
from test_counterevidence_v18 import scope
from test_gap_evidence_choices import review_reply

from need2code.research import evaluation
from need2code.research import evaluation_choices as choices
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


def _previous(context):
    historical = deepcopy(context)
    historical["analysisAdmission"]["profile"] = "adaptive-evidence-v18"
    return historical


@pytest.mark.parametrize("profiled", [False, True])
def test_only_mapped_draft_entries_can_omit_a_discarded_reason(profiled):
    context, wire = scope("support", "context", profiled=profiled)
    previous = _previous(context)
    group = "comparison" if profiled else "alternatives"
    wire["evidenceUse"]["e1"]["gaps"] = [group]
    wire["evidenceUse"]["e2"] = {"gaps": [], "reason": "Different operating site."}
    expected = evaluation.validate(stringify(wire), previous)
    assert evaluation.validate(stringify(wire), context) == expected
    del wire["evidenceUse"]["e1"]["reason"]
    short = stringify(wire)
    assert evaluation.validate(short, context) == expected
    with pytest.raises(ResearchError, match="INVALID_EVALUATION_OUTPUT"):
        evaluation.validate(short, previous)
    review = {**context, "phase": "review", "draft": expected}
    assert choices.payload(review)["draftOmissions"] == [
        {"evidence": "e2", "reason": "Different operating site."}
    ]
    del wire["evidenceUse"]["e2"]["reason"]
    with pytest.raises(ResearchError, match="INVALID_EVALUATION_OUTPUT"):
        evaluation.validate(stringify(wire), context)


def test_invalid_mappings_cannot_remove_independent_omission_check():
    context, wire = scope("context")
    wire["evidenceUse"]["e1"] = {"gaps": ["counterevidence"]}
    draft = evaluation.validate(stringify(wire), context)
    review = {**context, "phase": "review", "draft": draft}
    view = choices.payload(review)
    assert not view["questions"]["counterevidence"]["listedEvidence"]
    assert view["draftOmissions"][0]["evidence"] == "e1"
    assert view["draftOmissions"][0]["reason"]
    assert (
        view["evidence"]["e1"]["quote"] == context["available"][0]["citation"]["quote"]
    )
    reply = review_reply()
    del reply["gapDecisions"]["counterevidence"]["reason"]
    with pytest.raises(ResearchError, match="INVALID_EVALUATION_OUTPUT"):
        evaluation.validate(stringify(reply), review)
    for invalid in (["alternatives"] * 2, ["nonexistent"]):
        wire["evidenceUse"]["e1"]["gaps"] = invalid
        with pytest.raises(ResearchError, match="INVALID_EVALUATION_OUTPUT"):
            evaluation.validate(stringify(wire), context)


def _tasks():
    task = {
        "sourceId": "web",
        "status": "partial",
        "warnings": ["Only part of the original was available."],
        "coverage": {"body": "partial"},
        "continuationAvailable": True,
        "pagesRead": 1,
    }
    return [
        {"sourceId": "web", "status": "unverified"},
        *[
            {
                **task,
                "taskKey": stringify(
                    ["discover", "web", "zh", "香港", f"感应器 🔧 {i}"]
                    if i % 2
                    else ["extract", "web", "en", "", f"https://example.org/{i}"]
                ),
            }
            for i in range(23)
        ],
        {
            **task,
            "status": "blocked",
            "taskKey": stringify(["discover", "web", "zh", "香港", "感应器 🔧 1"]),
        },
    ]


@pytest.mark.parametrize("phase", ["draft", "review"])
def test_all_task_keys_coverage_and_order_are_recoverable(phase):
    context, wire = scope("context")
    if phase == "review":
        context["draft"] = evaluation.validate(stringify(wire), context)
        context["phase"] = "review"
    context["inputs"]["sourceStatuses"] = _tasks()
    frozen = deepcopy(context)
    original = choices.payload(_previous(context))
    view = choices.payload(context)
    assert context == frozen
    assert "taskGroups" not in original["sourceStatuses"]
    table = view["sourceStatuses"]
    assert len(stringify(table)) < len(stringify(original["sourceStatuses"]))
    expanded = []
    for code, source, *target in table["rows"]:
        item = {**table["states"][code], "sourceId": source}
        if target:
            group = table["taskGroups"][target[0]]
            item["taskKey"] = stringify(
                [group["kind"], source, group["language"], group["region"], target[1]]
            )
        expanded.append(item)
    assert expanded == _tasks()
    assert view["evidence"] == original["evidence"]


@pytest.mark.parametrize(
    "key",
    [
        None,
        "opaque",
        stringify(["extract", "web", "zh", "", "example", ["specific"]]),
        stringify(["discover", "other", "en", "", "topic"]),
        stringify(["discover", "web", "en", "", "topic"]) + " ",
    ],
)
def test_unrecognized_keys_are_never_rewritten(key):
    context, _ = scope("context")
    tasks = _tasks()
    tasks[4]["taskKey"] = key
    context["inputs"]["sourceStatuses"] = tasks
    assert (
        choices.payload(context)["sourceStatuses"]
        == choices.payload(_previous(context))["sourceStatuses"]
    )
