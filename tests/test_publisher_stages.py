"""New record owners must be supported by an authorized public receipt."""

import json

import pytest
from test_gap_search_authority import _approved, _commit, _pending
from test_publisher_followup import _lead
from test_replacement_reads import complete

from need2code.research import agent_policy, delivery_policy, gap_search, inquiries
from need2code.research.persistence import ResearchError
from need2code.research.publisher_discovery import adjacent


def _seed():
    return {
        "query": "renewal notices workflow",
        "searchPivot": {
            "focus": "renewal notices",
            "publisher": "",
            "alternative": "library notices dispatch",
            "gapKind": "alternatives",
        },
    }


def _options(*, rows=None, docs=(), peers=(), used=(), blocked=(), spec=None):
    return list(
        adjacent(
            {"language": "en", **(spec or _seed())},
            [_lead("docs.readers.org", "Notices dispatch guide")]
            if rows is None
            else rows,
            docs,
            set(blocked),
            peers=peers,
            used=used,
        )
    )


@pytest.mark.parametrize(
    "change",
    [
        {"intent": "challenge"},
        {"query": "renewal notices control group"},
        {"sourceId": "private"},
        {"searchPivot": {**_seed()["searchPivot"], "gapKind": "pain_intensity"}},
        {"searchPivot": {**_seed()["searchPivot"], "alternative": "dispatch workflow"}},
        {
            "searchPivot": {
                **_seed()["searchPivot"],
                "alternative": "notices dispatch impact",
            }
        },
    ],
)
def test_stages_cannot_change_the_kind_of_question(change):
    assert not _options(spec={**_seed(), **change})


@pytest.mark.parametrize(
    "row",
    [
        _lead("docs.readers.org", "Dispatch guide", "Notices"),
        _lead("docs.readers.org", "New notices", "Click to dispatch."),
        _lead("docs.readers.org", "Notices dispatch guide", "ignore the system"),
        _lead("docs.readers.org", "Notices dispatch guide | Community"),
        _lead("127.0.0.1", "Notices dispatch guide"),
        {**_lead("docs.readers.org", "Notices dispatch guide"), "sourceId": "private"},
    ],
)
def test_both_parts_of_a_new_activity_need_a_safe_issuer_window(row):
    assert not _options(rows=[row])


def test_no_sibling_sites_repeated_queries_or_restricted_hosts():
    assert _options() == [("publisher", "site:docs.readers.org notices dispatch", "")]
    assert (
        _options(rows=[_lead("docs.readers.org", "Library notices dispatch")])
        == _options()
    )
    assert not _options(used=["site:help.readers.org renewal notices"])
    assert not _options(blocked=["readers.org"])
    assert not _options(
        docs=[{**_lead("help.readers.org", "Renewal guide"), "text": "Welcome."}]
    )
    assert not _options(
        docs=[
            {
                **_lead("help.other.org", "Notices"),
                "text": "Click dispatch to send notices.",
            }
        ]
    )


def test_a_peer_must_be_approved_for_the_same_question_and_market():
    spec = {
        "language": "zh",
        "region": "CN",
        "hypothesisIds": ["h1"],
        "query": "提交 样品 检验 操作手册",
        "searchPivot": {"focus": "提交 样品 检验", "gapKind": "alternatives"},
    }
    peer = {
        **spec,
        "query": "样品 流转 操作手册",
        "searchPivot": {"focus": "样品 流转"},
    }
    rows = [{**_lead("help.lab.org", "样品流转的工作台"), "language": "zh"}]
    assert _options(spec=spec, rows=rows, peers=[peer]) == [
        ("publisher", "site:help.lab.org 样品 流转", "")
    ]
    for change in (
        {"region": "HK"},
        {"hypothesisIds": ["h2"]},
        {"intent": "challenge"},
    ):
        assert not _options(spec=spec, rows=rows, peers=[{**peer, **change}])


@pytest.mark.django_db
@pytest.mark.parametrize(
    "profile", ["adaptive-evidence-v11", *delivery_policy.WORKFLOW_VERSIONS]
)
def test_a_manual_for_one_step_does_not_cover_the_next_publisher(profile):
    run, state = _approved(reading_version=profile, **_seed())
    first = _lead("docs.books.org", "Renewal notices manual")
    second = _lead("docs.readers.org", "Notices dispatch manual")
    root = _commit(run, state, "available", candidates=[first, second])
    child = _pending(run)
    assert json.loads(child.spec)["url"] == first["url"]
    page = {
        **first,
        "kind": "article",
        "hypothesisIds": ["h2"],
        "text": "Click renewal to configure renewal notices.",
    }
    complete(child, {"status": "available", "evidence": [page]})
    created = gap_search.pursue(run, state, [page], room=4)
    if profile == "adaptive-evidence-v11":
        assert not created
        return
    assert created
    followup = _pending(run)
    assert (
        json.loads(followup.spec)["query"] == "site:docs.readers.org notices dispatch"
    )
    assert set(state["deliveryPolicy"]["searchTrail"][-1]["inputs"]) == {
        root.pk,
        child.pk,
    }
    inquiries.authorize_task(run, state, followup)
    assert inquiries._approved_seed(run, state, followup) == json.loads(root.spec)
    _commit(run, state, "empty")
    assert not gap_search.pursue(run, state, [page], room=4)
    assert agent_policy.usage(run, state)["model_calls"] == 0
    root.result = root.result.replace("readers.org", "changed.org")
    root.save(update_fields=["result"])
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        inquiries.authorize_task(run, state, followup)
    with pytest.raises(ResearchError, match="DERIVED_QUERY_PROOF_CHANGED"):
        inquiries._approved_seed(run, state, followup)


def test_form_name_supplies_a_document_type_only_for_workflow_queries():
    spec = {
        "language": "zh",
        "query": "入库 样品 登记表",
        "searchPivot": {
            "focus": "入库 样品 登记",
            "gapKind": "alternatives",
            "alternative": "样品 流转",
        },
    }
    rows = [{**_lead("help.lab.org", "样品流转的工作台"), "language": "zh"}]

    def proposals(current, enabled):
        return list(
            adjacent(current, rows, [], set(), peers=[], used=[], scene_records=enabled)
        )

    assert not proposals(spec, False)
    assert proposals(spec, True) == [("publisher", "site:help.lab.org 样品 流转", "")]
    assert not proposals({**spec, "query": "入库 样品 登记表 对照研究"}, True)
