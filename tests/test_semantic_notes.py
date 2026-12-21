from copy import deepcopy

import pytest

from need2code.research import analysis
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


def test_semantic_notes_preserve_qualified_roles_and_every_material_limitation():
    context = {
        "phase": "semantic",
        "analysisAdmission": {"deliveryContract": "research-delivery-v5"},
        "claim": {
            "citations": [
                {"quote": "I export once a month."},
                {"quote": "Sync failed."},
            ]
        },
    }
    note = {
        "citationIndex": 0,
        "audienceFit": "uncertain",
        "grounding": "qualified",
        "role": "context",
        "groundedStatement": "One author exports.",
        "reason": "The speaker describes their own behavior.",
        "limitationNote": "The market is unknown. Frequency may depend on their bank.",
    }
    wire = {
        "citations": [
            note,
            {
                **note,
                "citationIndex": 1,
                "grounding": "unsupported",
                "role": "irrelevant",
                "limitationNote": None,
            },
        ]
    }
    canonical = analysis.validate(stringify(wire), context)
    a, b = canonical["citations"]
    assert a["limitations"] == [note["limitationNote"]] and a["role"] == "context"
    assert b["limitations"] == [] and b["grounding"] == "unsupported"
    assert analysis.validate_canonical(stringify(canonical), context) == canonical
    prior = {
        **context,
        "analysisAdmission": {"deliveryContract": "research-delivery-v4"},
    }
    assert analysis.validate(stringify(canonical), prior) == canonical
    with pytest.raises(ResearchError, match="INVALID_ANALYSIS_OUTPUT"):
        analysis.validate(stringify(wire), prior)
    changed = deepcopy(wire)
    changed["citations"][1]["citationIndex"] = 0
    with pytest.raises(ResearchError, match="REVIEW_COVERAGE_MISMATCH"):
        analysis.validate(stringify(changed), context)
    with pytest.raises(ResearchError, match="MODEL_INVALID_JSON"):
        analysis.validate(stringify(wire)[:-2], context)
