"""A rejected scope can share only the quotations passed for a question."""

import pytest

from need2code.research.reporting import report_text


@pytest.mark.parametrize("language", ["en", "zh"])
def test_reviewed_background_stays_bound_to_its_question_and_scope(language):
    hypothesis = {
        "id": "h",
        "question": "Does the workflow help?",
        "importance": "core",
    }
    markets = [{"language": language, "region": region} for region in ("US", "CA")]
    plan = {
        "markets": markets,
        "hypotheses": [hypothesis],
        "objective": "Workflow research",
        "targetUsers": "Small teams",
        "assumptions": [],
    }
    material = {
        "id": "m",
        "kind": "article",
        "sourceId": "web",
        "title": "Interview",
        "url": "https://example.org/interview",
    }

    def obs(ref, role):
        return {
            "ref": ref,
            "role": role,
            "statement": ref + " statement",
            "limitations": [ref + " limit"],
            "citation": {"quote": ref + " verbatim", "evidenceId": "m"},
        }

    background, contrary, withheld, negative = [
        obs(key, role)
        for key, role in (
            ("first", "context"),
            ("challenge", "oppose"),
            ("unaccepted", "support"),
            ("archived", "oppose"),
        )
    ]
    draft_regions = [
        [
            ("audience", [background, contrary], "passed"),
            ("alternatives", [background, withheld], "rejected"),
        ],
        [("audience", [withheld, negative], "uncertain")],
    ]
    scopes, reviews, gaps = [], [], []
    for market, drafts in zip(markets, draft_regions, strict=True):
        judgments, checked, items = [], [], {}
        for kind, citations, verdict in drafts:
            gap_id = market["region"] + kind
            gaps.append(
                {
                    "id": gap_id,
                    "question": kind,
                    "hypothesisId": "h",
                    "kind": kind,
                    "status": "open",
                }
            )
            judgments.append(
                {
                    "gapId": gap_id,
                    "status": "open",
                    "proposalStatus": "answered" if kind == "alternatives" else "open",
                    "admissionReason": "missing_directional_evidence"
                    if kind == "alternatives"
                    else "retained",
                }
            )
            checked.append(
                {
                    "gapId": gap_id,
                    "verdict": verdict,
                    "witnesses": [{"ref": c["ref"]} for c in citations]
                    if verdict == "passed"
                    else [],
                }
            )
            items.update((c["ref"], c) for c in citations)
        scopes.append(
            {
                "hypothesis": hypothesis,
                "market": market,
                "judgments": judgments,
                "reviewAccepted": False,
                "observations": list(items.values()),
            }
        )
        reviews.append(
            {
                "scope": {"hypothesis": hypothesis, "market": market},
                "review": {"judgments": checked},
            }
        )
    result = {
        "sufficiency": "insufficient",
        "opportunity": "unknown",
        "sourceStatuses": [],
        "technicalReviewFailures": [],
        "scopes": scopes,
        "reviews": {"scopes": list(reversed(reviews))},
        "gaps": gaps,
        "analysisCoverage": {
            "deliveryContract": "research-delivery-v5",
            "admittedKeys": ["u"],
            "totalUnits": 1,
            "omittedUnits": 0,
            "units": [{"evidenceId": "m", "admitted": True}],
        },
        "inputSnapshot": {
            "evidence": [material],
            "observations": [background, contrary, withheld, negative],
        },
    }
    report = report_text(plan, result)
    for item in (background, contrary, negative):
        assert report.count(item["statement"]) == 1
        assert item["citation"]["quote"] in report and item["limitations"][0] in report
    assert "unaccepted statement" not in report
    assert "[Interview](<https://example.org/interview>) [evidence:m]" in report
    assert (
        "Background · target users" if language == "en" else "背景材料 · 目标用户"
    ) in report
    assert (
        "Contrary evidence for context" if language == "en" else "反证背景材料"
    ) in report
    assert ("retained for audit" if language == "en" else "保留于审计记录") in report
    assert (
        "no assigned observation directly supports or challenges"
        if language == "en"
        else "缺少直接支持或质疑假设的观察"
    ) in report
    assert (
        report.index("first statement")
        < report.index("· CA")
        < report.index("archived statement")
    )
