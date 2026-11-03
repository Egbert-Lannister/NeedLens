import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import (
    collection_disclosure,
    report,
    report_provenance,
)
from need2code.research.persistence import ResearchError

DATA = json.loads(Path("migration_baseline/report-vectors.json").read_text("utf-8"))


@pytest.mark.parametrize("case", DATA["vectors"])
def test_original_report_and_audit_bundle(case):
    source = case["input"]
    if (
        source["evaluation"]["boundEvaluation"].get("reportPresentationPolicy")
        != "separate-audit-v1"
    ):
        with pytest.raises(
            ResearchError, match="LEGACY_REPORT_PRESENTATION_NOT_VERIFIED"
        ):
            report.render(source["plan"], source["evaluation"], source["evidence"])
        return
    assert (
        report.render(source["plan"], source["evaluation"], source["evidence"])
        == case["report"]
    )
    assert stringify(report.audit_bundle(source["evaluation"])) == stringify(
        case["audit"]
    )


@pytest.mark.parametrize("case", DATA["disclosures"], ids=lambda c: c["variant"])
def test_original_collection_disclosure(case):
    result = collection_disclosure.build(case["input"])
    assert stringify(result) == stringify(case["output"])
    rendered = collection_disclosure.render(result)
    assert all(
        value not in rendered
        for value in (
            "secret-value",
            "synthetic-secret",
            "hidden-secret",
            "also-secret",
            "must-not-be-copied",
            "javascript:alert",
        )
    )
    for task in result["tasks"]:
        assert task["body"] in rendered and task["replies"] in rendered
    assert "不表示穷尽" in collection_disclosure.render({**result, "remaining": []})


@pytest.mark.parametrize("case", DATA["provenanceCases"])
def test_original_provenance_and_escaped_relationships(case):
    provenance = report_provenance.Provenance(case["evidence"], case["ids"])
    assert [provenance.render(e) for e in case["evidence"]] == case["rendered"]
    assert provenance.relationship_index == case["relationships"]
