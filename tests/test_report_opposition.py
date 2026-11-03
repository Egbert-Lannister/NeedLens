import pytest

from need2code.research.reporting import report_text


@pytest.mark.parametrize("language", ["en", "zh"])
def test_report_retains_unselected_and_rejected_scope_opposition(language):
    def observation(ref, role="oppose"):
        return {
            "ref": ref,
            "role": role,
            "statement": "Original statement " + ref,
            "citation": {"evidenceId": "source-" + ref, "quote": "Quote " + ref},
            "limitations": ["Unverified market " + ref],
        }

    chosen, omitted, rejected, context = [
        observation("chosen"),
        observation("omitted"),
        observation("rejected"),
        observation("context", "context"),
    ]
    result = {
        "sufficiency": "insufficient",
        "opportunity": "unknown",
        "scopes": [
            {
                "hypothesis": {"question": "Question"},
                "market": {"language": language},
                "sufficiency": "insufficient",
                "opportunity": "unknown",
                "reviewAccepted": accepted,
                "observations": [item],
                "judgments": [],
            }
            for accepted, item in [(True, chosen), (False, rejected)]
        ],
        "inputSnapshot": {"observations": [chosen, omitted, rejected, context]},
        "sourceStatuses": [],
        "gaps": [],
    }
    report = report_text(
        {
            "objective": "Question",
            "markets": [{"language": language}],
            "assumptions": [],
        },
        result,
    )
    for item in (chosen, omitted, rejected):
        assert report.count(item["statement"]) == 1
        assert item["citation"]["quote"] in report
        assert item["limitations"][0] in report
    assert context["statement"] not in report
    assert ("不代表" if language == "zh" else "do not establish") in report
