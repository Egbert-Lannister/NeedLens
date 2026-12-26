"""Identical scoped evidence and access limits on the shorter evaluation wire."""

from copy import deepcopy

import pytest
from test_gap_evidence_choices import draft_reply, review_reply

from need2code.research import (
    delivery_policy,
    evaluation,
)
from need2code.research import (
    evaluation_choices as choices,
)
from need2code.research.approval import GAP_KINDS
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError


def _source_statuses():
    adapter = {
        "sourceId": "web",
        "status": "unverified",
        "reason": "This public adapter has not verified target access.",
    }
    access = {
        "sourceId": "web",
        "status": "partial",
        "warnings": ["Only a subset of replies was available."],
        "continuationAvailable": True,
        "pagesRead": 2,
        "coverage": {"body": "partial", "replies": "unknown"},
        "error": None,
    }
    blocked = {
        **access,
        "status": "blocked",
        "pagesRead": 0,
        "continuationAvailable": False,
        "error": "Public DNS answer failed validation",
    }
    return [
        *[{**adapter, "sourceId": f"source-{i}"} for i in range(10)],
        *[
            {**(access if i % 2 else blocked), "taskKey": f"task-{i}"}
            for i in range(10)
        ],
        {**blocked, "taskKey": None},
        {**access, "taskKey": "task-2", "warnings": ["A different limitation."]},
    ]


def _context():
    scope = {"hypothesis": {"id": "h1"}, "market": {"language": "en"}}
    materials = [
        {
            "id": f"doc-{i}",
            "kind": "article",
            "sourceId": "web",
            "title": "Long original title 📖 " + str(i),
            "url": "https://help.publisher.org/notes/overview/" + str(i),
        }
        for i in range(2)
    ]
    observations = [
        {
            "ref": f"item-{i}:0",
            "statement": f"Individual note {i}",
            "role": "oppose" if i == 2 else "context",
            "audienceFit": "uncertain",
            "hypothesisFit": "contextual",
            "limitations": [f"Limit {i}"],
            "independentKeys": [materials[i // 3]["url"]],
            "citation": {
                "evidenceId": materials[i // 3]["id"],
                "quote": f"Original {i} 📄.",
            },
        }
        for i in range(6)
    ]
    admission = {
        "profile": delivery_policy.PRIOR_FOCUSED,
        "selection": delivery_policy.PRIOR_FOCUSED,
        "deliveryContract": delivery_policy.V6_PROTOCOL,
        "scopes": [],
        "limitations": ["Unread material remains unverified."],
    }
    return {
        "scope": scope,
        "phase": "draft",
        "analysisAdmission": admission,
        "materialRoutes": {"projectCount": 0, "routes": []},
        "inputs": {
            "plan": {"objective": "Study notes.", "targetUsers": "Writers"},
            "technicalReviewFailures": [],
            "corrections": [],
            "sourceStatuses": _source_statuses(),
            "evidence": materials,
            "analysisAdmission": admission,
        },
        "available": observations,
        "gaps": [
            {"kind": k, "id": "gap-" + k, "expectedInformation": k} for k in GAP_KINDS
        ],
    }


def _expanded(view):
    result = deepcopy(view)
    sources = result.pop("materialIndex")
    for item in result["evidence"].values():
        item.update(sources[item["materialKey"]])
    table = result["sourceStatuses"]
    assert table["columns"] == ["state", "sourceId", "taskKey?"]
    result["sourceStatuses"] = [
        {
            **table["states"][key],
            "sourceId": source,
            **({"taskKey": task[0]} if task else {}),
        }
        for key, source, *task in table["rows"]
    ]
    return result


@pytest.mark.parametrize("phase", ["draft", "review"])
def test_lossless_status_and_source_factoring_for_both_phases(phase):
    legacy = _context()
    if phase == "review":
        draft = choices.Draft.model_validate(
            draft_reply(choices.payload(legacy)["evidence"])
        )
        legacy.update(phase="review", draft=choices.canonical_draft(draft, legacy))
    original = choices.payload(legacy)
    assert "materialIndex" not in original
    assert original["sourceStatuses"] == legacy["inputs"]["sourceStatuses"]
    new = deepcopy(legacy)
    new["analysisAdmission"].update(
        profile=delivery_policy.FOCUSED, selection=delivery_policy.FOCUSED
    )
    frozen = deepcopy(new)
    view = choices.payload(new)
    assert _expanded(view) == original
    assert new == frozen
    assert len(stringify(view)) + len(choices.instructions(new, view)) < len(
        stringify(original)
    ) + len(choices.instructions(legacy, original))
    assert list(view["materialIndex"]) == ["m1", "m2"]
    assert len(view["evidence"]) == 6
    if phase == "review":
        reply = stringify(review_reply())
        reviewed = evaluation.validate(reply, new)
        assert reviewed == evaluation.validate(reply, legacy)
        assert [w["text"] for w in reviewed["judgments"][0]["witnesses"]] == [
            item["citation"]["quote"] for item in new["available"]
        ]
    else:
        reply = draft_reply(view["evidence"])
        reply["evidenceUse"].pop("e3")
        with pytest.raises(ResearchError, match="INVALID_EVALUATION_OUTPUT"):
            evaluation.validate(stringify(reply), new)


def test_no_merging_different_attributions_or_expanding_small_source_lists():
    context = _context()
    context["analysisAdmission"].update(
        profile=delivery_policy.FOCUSED, selection=delivery_policy.FOCUSED
    )
    context["inputs"]["sourceStatuses"] = [{"sourceId": "a"}, {"sourceId": "b"}]
    context["available"][1]["independentKeys"] = ["different"]
    view = choices.payload(context)
    assert view["sourceStatuses"] == context["inputs"]["sourceStatuses"]
    assert "materialIndex" not in view
    assert view["evidence"]["e2"]["independentKeys"] == ["different"]
    assert view["evidence"]["e1"]["source"] == view["evidence"]["e2"]["source"]
