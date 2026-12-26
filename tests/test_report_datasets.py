"""Chart choices and figures must follow the same reviewed, saved evaluation."""

import json
from copy import deepcopy

import pytest

from need2code.research.approval import gaps
from need2code.research.report_datasets import datasets


def observation(ref, role, material="a", hypothesis="primary"):
    return {
        "ref": ref,
        "hypothesisId": hypothesis,
        "language": "en",
        "region": "US",
        "role": role,
        "statement": f"Reviewed statement {ref}",
        "citation": {"quote": f"Exact text\n{ref}", "evidenceId": material},
        "limitations": [f"Limit on {ref}"],
    }


@pytest.fixture
def snapshot():
    market = {"language": "en", "region": "US"}
    primary = {"id": "primary", "question": "Is search slow?", "importance": "core"}
    secondary = {
        "id": "secondary",
        "question": "Do teams switch tools?",
        "importance": "supporting",
    }
    plan = {
        "markets": [market],
        "hypotheses": [primary, secondary],
        "decisionFrame": {
            "options": [
                {"id": "wait", "action": "hold", "label": "Proposed plan wording"},
                {"id": "go", "action": "build", "label": "Paid demand confirmed"},
            ]
        },
    }
    checks = list(gaps(plan))
    for gap in checks:
        gap["reviewVerdict"] = "passed"
        if gap["hypothesisId"] == "primary":
            if gap["kind"] in ("audience", "counterevidence"):
                gap["status"] = "answered"
            if gap["kind"] == "payment_behavior":
                gap["status"] = "user_required"
    checks[-1].update(proposalStatus="answered", reviewVerdict="uncertain")
    accepted = [observation("yes", "support"), observation("no", "oppose", "b")]
    unresolved = [
        observation("withheld", "support", hypothesis="secondary"),
        observation("contrary", "oppose", "b", "secondary"),
    ]
    result = {
        "createdAt": "2026-01-01T00:00:00.000Z",
        "compileHash": "saved",
        "sufficiency": "insufficient",
        "opportunity": "unknown",
        "sourceStatuses": [],
        "scopes": [
            {
                "hypothesis": hypothesis,
                "market": market,
                "reviewAccepted": reviewed,
                "opportunity": "unknown",
                "sufficiency": "insufficient",
                "optionId": "go" if reviewed else None,
                "observations": observations,
            }
            for hypothesis, reviewed, observations in [
                (primary, True, accepted),
                (secondary, False, unresolved),
            ]
        ],
        "gaps": checks,
        "analysisCoverage": {
            "deliveryContract": "research-delivery-v6",
            "admittedKeys": ["first", "second"],
            "totalUnits": 9,
            "omittedUnits": 7,
        },
        "inputSnapshot": {
            "observations": accepted + unresolved,
            "evidence": [
                {"id": "a", "sourceId": "web", "kind": "article", "title": "Journal"},
                {"id": "b", "sourceId": "manual", "kind": "manual"},
                {
                    "id": "lead",
                    "sourceId": "web",
                    "kind": "search_snippet",
                    "title": "Search lead only",
                    "text": "Unreviewed material",
                },
            ],
        },
    }
    return plan, result


def values(catalog, key):
    return [row["value"] for row in catalog[key]["rows"]]


def test_question_summary_preserves_reviewed_data_without_investment_copy(snapshot):
    plan, result = snapshot
    result["sourceStatuses"] = [
        {"sourceId": "web", "taskKey": "a", "status": "blocked"},
        {"sourceId": "web", "status": "blocked"},
        {"sourceId": "web", "taskKey": "b", "status": "failed"},
    ]
    result["analysisCoverage"]["units"] = [
        {"evidenceId": "a", "admitted": True},
        {"evidenceId": "a", "admitted": True},
        {"evidenceId": "b", "admitted": False},
    ]
    before = deepcopy(result)
    catalog = datasets(plan, result, question=True)
    decision = catalog["decision"]
    assert "无法回答" in decision["rows"][0]["action"]
    assert "覆盖了其中 1 条" in decision["rows"][0]["detail"]
    assert "1 项外部取证任务受阻" in decision["note"]
    assert "投入" not in str(decision)
    assert len(set(values(catalog, "next_steps"))) == 7
    assert catalog["metrics"] == datasets(plan, result)["metrics"]
    assert result == before


def test_report_title_keeps_short_objectives_and_separates_long_instructions():
    from need2code.research.artifact_views import report_title

    short = "排班工具有用吗？仅研究中文市场。"
    assert report_title(short) == short
    assert report_title(short + "补充研究条件。" * 15) == "排班工具有用吗？"
    url = "Inspect https://example.test/page?id=1 " + "with context " * 4
    assert report_title(url) == url


def test_figures_count_reviewed_answers_and_separate_unaccepted_opposition(snapshot):
    plan, result = snapshot
    original = deepcopy(snapshot)
    catalog = datasets(plan, result, english=True)
    assert snapshot == original
    assert values(catalog, "metrics") == [3, 1, 2, 2]
    assert values(catalog, "gaps") == [2, 11, 1]
    assert values(catalog, "questions") == [2, 0]
    assert values(catalog, "roles") == [1, 1, 0]
    assert values(catalog, "sources") == [2, 1]
    assert values(catalog, "reading") == [2, 7]
    assert "14.3%" in catalog["metrics"]["rows"][-1]["detail"]
    assert "Review unresolved" in values(catalog, "scopes")
    assert "Defer" in catalog["decision"]["rows"][0]["detail"]
    assert values(catalog, "observations") == [
        "Reviewed statement yes",
        "Reviewed statement no",
    ]
    assert values(catalog, "opposition") == ["Reviewed statement contrary"]
    row = catalog["observations"]["rows"][0]
    assert row["quote"] == "Exact text\nyes"
    assert row["limits"] == ["Limit on yes"]
    assert row["citation"] == "Journal · a"
    assert row["detail"] == "Is search slow? · en · US"
    assert "Do teams switch tools?" in catalog["opposition"]["rows"][0]["detail"]
    assert len(catalog["next_steps"]["rows"]) == 7
    assert any(
        row["label"] == "actual payment behavior"
        for row in catalog["next_steps"]["rows"]
    )
    for hidden in (
        "withheld",
        "Search lead only",
        "Unreviewed material",
        "Paid demand confirmed",
        "Proposed plan wording",
    ):
        assert hidden not in json.dumps(catalog)


def test_layout_options_are_language_independent_and_numbers_have_valid_scales(
    snapshot,
):
    plan, result = snapshot
    records = result["inputSnapshot"]["evidence"]
    for i in range(9):
        records.append(
            {"id": str(i), "sourceId": f"Long source name {i}", "kind": "article"}
        )
    zh = datasets(plan, result)
    en = datasets(plan, result, english=True)
    assert zh["decision"]["title"] == "研究判断"
    assert "暂缓" in zh["decision"]["rows"][0]["detail"]
    assert {k: v["charts"] for k, v in zh.items()} == {
        k: v["charts"] for k, v in en.items()
    }
    assert "columns" not in zh["sources"]["charts"]
    assert "columns" in zh["reading"]["charts"]
    assert en["questions"]["charts"] == ["bars", "table"]
    assert sum(values(zh, "sources")) == len(records)
    assert zh["sources"]["rows"][-1]["label"] == "其他来源"
    for panel in zh.values():
        rows = panel["rows"]
        assert rows and panel["charts"]
        if set(panel["charts"]) & {"bars", "donut", "columns", "metrics"}:
            assert all(type(row["value"]) is int and row["value"] >= 0 for row in rows)
        if "donut" in panel["charts"]:
            assert 2 <= len(rows) <= 6
            assert sum(row["value"] > 0 for row in rows) >= 2
            assert len({row["tone"] for row in rows}) == len(rows)


def test_historical_plan_without_decision_frame_or_analysis_sampling(snapshot):
    plan, result = snapshot
    del plan["decisionFrame"], result["analysisCoverage"]
    result["inputSnapshot"] = {"evidence": [], "observations": []}
    for scope in result["scopes"]:
        scope["observations"] = []
    for gap in result["gaps"]:
        gap.update(status="open", reviewVerdict="uncertain")
    catalog = datasets(plan, result, english=True)
    assert values(catalog, "decision") == [
        "Insufficient evidence · Opportunity uncertain"
    ]
    assert "donut" not in catalog["gaps"]["charts"]
    assert catalog["questions"]["charts"] == ["table"]
    assert (
        not {"observations", "opposition", "roles", "reading", "sources"}
        & catalog.keys()
    )
    assert values(catalog, "gaps") == [0, 14, 0]
    del result["gaps"][0]["reviewVerdict"]
    catalog = datasets(plan, result)
    assert not {"gaps", "questions"} & catalog.keys()
    assert len(catalog["metrics"]["rows"]) == 3


def test_matching_quotes_keep_distinct_sources_and_limits(snapshot):
    plan, result = snapshot
    first = result["scopes"][0]["observations"][0]
    varied = [
        {**first, "ref": "duplicate"},
        {**first, "ref": "qualified", "limitations": ["Other limit"]},
        {
            **first,
            "ref": "elsewhere",
            "citation": {**first["citation"], "evidenceId": "b"},
        },
    ]
    result["scopes"][0]["observations"].extend(varied)
    result["inputSnapshot"]["observations"].extend(varied)
    rows = datasets(plan, result)["observations"]["rows"]
    repeated = [row for row in rows if row["quote"] == first["citation"]["quote"]]
    assert len(repeated) == 3
    assert {row["citation"] for row in repeated} == {"Journal · a", "manual · b"}
    assert {row["limits"][0] for row in repeated} == {"Limit on yes", "Other limit"}


def test_limited_examples_preserve_contrary_observations_and_full_counts(snapshot):
    plan, result = snapshot
    additional = [observation(str(i), "support") for i in range(10)]
    result["scopes"][0]["observations"][:0] = additional
    result["inputSnapshot"]["observations"].extend(additional)
    catalog = datasets(plan, result, english=True)
    assert values(catalog, "roles") == [11, 1, 0]
    assert len(catalog["observations"]["rows"]) == 8
    assert "8 of 12 shown" in catalog["observations"]["note"]
    assert "Reviewed statement no" in values(catalog, "observations")


def test_execution_limits_are_not_treated_as_evidence(snapshot):
    plan, result = snapshot
    assert "failures" not in datasets(plan, result)
    result["technicalReviewFailures"] = [
        {"phase": "fidelity", "errorCode": "MODEL_TIMEOUT"}
    ] * 2
    result["optionalFailureReport"] = {
        "failures": [{"purpose": "agent_decision", "errorCode": "MODEL_INVALID_JSON"}],
        "explorationClosure": {"reason": "failed"},
    }
    data = datasets(plan, result)
    assert values(data, "failures") == [2, 1]
    assert "延期" in data["failures"]["note"]
    assert values(data, "roles") == [1, 1, 0]
