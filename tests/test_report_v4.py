import pytest

from need2code.research.reporting import action_plan, report_text


@pytest.mark.parametrize("language", ["en", "zh"])
def test_v4_report_keeps_evidence_boundaries_and_groups_followup(language):
    market = {"language": language}
    hypotheses = [
        {"id": key, "question": "Question " + key, "importance": importance}
        for key, importance in [("first", "core"), ("second", "supporting")]
    ]
    plan = {
        "markets": [market],
        "objective": "Research objective",
        "targetUsers": "Target team",
        "assumptions": [],
        "hypotheses": hypotheses,
    }
    materials = [
        {
            "id": key,
            "sourceId": "web",
            "url": f"https://example.org/{key}",
            "title": "Title " + key,
            "kind": kind,
            "independentKey": "thread-one",
            "completeness": "partial",
        }
        for key, kind in [
            ("used", "article"),
            ("opposed", "discussion"),
            ("lead", "search_snippet"),
            ("unread", "article"),
        ]
    ]

    def observation(ref, material_id, role):
        return {
            "ref": ref,
            "role": role,
            "statement": ref + " statement",
            "citation": {"evidenceId": material_id, "quote": ref + " verbatim"},
            "limitations": [ref + " limit"],
        }

    used = observation("used", "used", "context")
    opposed = observation("contrary", "opposed", "oppose")
    rejected = observation("unaccepted", "opposed", "support")
    scopes, gaps = [], []
    for i, hypothesis in enumerate(hypotheses):
        gap = {
            "id": "gap" + str(i),
            "question": hypothesis["question"],
            "kind": "payment_behavior",
            "hypothesisId": hypothesis["id"],
            "status": "user_required",
        }
        gaps.append(gap)
        scopes.append(
            {
                "hypothesis": hypothesis,
                "market": market,
                "reviewAccepted": i == 0,
                "observations": [used] if i == 0 else [rejected, opposed],
                "opportunity": "unknown",
                "sufficiency": "insufficient",
                "judgments": [{"gapId": gap["id"], "status": gap["status"]}],
            }
        )
    result = {
        "sufficiency": "insufficient",
        "opportunity": "unknown",
        "inputSnapshot": {
            "evidence": materials,
            "observations": [used, opposed, rejected],
        },
        "sourceStatuses": [],
        "analysisCoverage": {
            "deliveryContract": "research-delivery-v4",
            "admittedKeys": ["u1", "u2"],
            "omittedUnits": 1,
            "totalUnits": 3,
            "units": [
                {"evidenceId": key, "admitted": key != "unread"}
                for key in ["used", "opposed", "unread"]
            ],
        },
        "scopes": scopes,
        "gaps": gaps,
        "technicalReviewFailures": [
            {"phase": "fidelity", "errorCode": "QUOTE_LOCATOR_MISMATCH"}
        ],
    }
    report = report_text(plan, result)
    for obs in (used, opposed):
        assert report.count(obs["statement"]) == 1
        assert obs["citation"]["quote"] in report
        assert obs["limitations"][0] in report
        assert f"[evidence:{obs['citation']['evidenceId']}]" in report
    assert rejected["statement"] not in report
    assert "Title lead" not in report and "Title unread" not in report
    assert ("1 search snippets" if language == "en" else "1 条为搜索摘要") in report
    assert "QUOTE_LOCATOR_MISMATCH" in report
    next_step = "offer a priced pilot" if language == "en" else "提供明码标价的试点"
    assert report.count(next_step) == 1
    assert action_plan(plan, result).count(next_step) == 1
    assert plan["targetUsers"] in action_plan(plan, result)
