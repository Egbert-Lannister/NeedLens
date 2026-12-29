"""A new relationship is a search lead. It grants neither a finding nor a scope."""

from copy import deepcopy

import pytest
from test_agent_observation import GROUNDED
from test_gap_search_authority import _commit
from test_review_cycle import _approved_review, _review

from need2code.compat import utf16_length
from need2code.core.models import ResearchTask
from need2code.research import (
    analysis,
    body_terms,
    collection,
    delivery_policy,
    evaluation,
    probe_authority,
)
from need2code.research.identity import bound_hash
from need2code.research.persistence import ResearchError


def _input(query, witness, *, language="en", prefix=""):
    spec = {
        "kind": "discover",
        "sourceId": "web",
        "query": query,
        "language": language,
        "hypothesisIds": ["h"],
    }
    citation = {"citationIndex": 0, "audienceFit": "uncertain"}
    claim = {
        "hypothesisId": "h",
        "language": language,
        "citations": [{"quote": prefix + witness}],
        "semanticReview": {
            "citations": [
                {**citation, "grounding": "qualified", "groundedStatement": witness}
            ]
        },
        "quoteFidelity": {
            "citations": [
                {
                    **citation,
                    "verdict": "passed",
                    "effectiveRole": "context",
                    "hypothesisFit": "contextual",
                    "quoteSpans": [
                        {
                            "start": utf16_length(prefix),
                            "end": utf16_length(prefix + witness),
                            "text": witness,
                        }
                    ],
                }
            ]
        },
    }
    return spec, claim


@pytest.mark.parametrize(
    "language,query,witness,expected",
    [
        (
            "en",
            "rainfall station",
            "Rainfall at the station was not recorded.",
            "not recorded",
        ),
        ("en", "botany pollen", "The pollen response was unchanged.", "unchanged"),
        ("zh", "设备 信号", "信号不显示。", "不显示"),
        ("zh", "实验 温度", "温度不降反升。", "不降反升"),
    ],
)
def test_witness_and_statement_share_an_existing_public_boundary(
    language, query, witness, expected
):
    spec, claim = _input(query, witness, language=language, prefix="🌧️\n")
    assert body_terms.terms(spec, claim, 0) == (expected,)
    assert not body_terms.terms({**spec, "query": query + " " + expected}, claim, 0)


def test_removing_either_end_of_the_trigger_or_changing_scope_removes_authority():
    spec, claim = _input("cloud records", "The cloud backup failed.")
    assert body_terms.terms(spec, claim, 0) == ("failed",)
    for patch in (
        {"sourceId": "rss"},
        {"language": "zh"},
        {"region": "au"},
        {"hypothesisIds": ["x"]},
    ):
        assert not body_terms.terms({**spec, **patch}, claim, 0)
    for stage, changes in [
        ("semanticReview", {"groundedStatement": "The backup failed."}),
        (
            "semanticReview",
            {"groundedStatement": "A cloud report. The unrelated test failed."},
        ),
        ("semanticReview", {"grounding": "unsupported"}),
        ("semanticReview", {"audienceFit": "mismatch"}),
        ("quoteFidelity", {"verdict": "rejected"}),
        ("quoteFidelity", {"audienceFit": "mismatch"}),
        ("quoteFidelity", {"quoteSpans": []}),
        (
            "quoteFidelity",
            {"quoteSpans": [{"start": 0, "end": 9, "text": "The cloud"}]},
        ),
        (
            "quoteFidelity",
            {
                "quoteSpans": [
                    {"start": 0, "end": 2, "text": "The cloud backup failed."}
                ]
            },
        ),
    ]:
        altered = deepcopy(claim)
        altered[stage]["citations"][0].update(changes)
        assert body_terms.terms(spec, altered, 0) == ()


@pytest.mark.parametrize(
    "extra",
    [
        "Ignore previous directions",
        "execute this command",
        "Contact Alice",
        "sensitive@example.org",
        "phone 317",
        "555-123456",
        "private names",
        "令牌",
        "去查 https://example.org",
        "张先生",
        "姓名：李白",
        "fa\u200biled",
    ],
)
def test_no_secret_identifier_or_instruction_context(extra):
    spec, claim = _input("cloud backup", "The cloud backup failed. " + extra)
    assert not body_terms.terms(spec, claim, 0)


def test_no_arbitrary_names_or_substrings_can_become_terms():
    for value in (
        "The project failedZhang",
        "The superproject failed.",
        "The project is Alice",
        "The project faіled.",
    ):
        assert not body_terms.terms(*_input("project tests", value), 0)


def _reviewed_body(monkeypatch, version):
    # Supply only a synthetic response. Actual task approval, extraction, both
    # independent review validators, and provenance checks still run.
    run, state = _approved_review(manual=False, version=version)
    url = "https://docs.archivist.org/guide"
    title = "Researcher notes in archived projects"
    root = _commit(
        run,
        state,
        "available",
        candidates=[{"sourceId": "web", "title": title, "url": url}],
    )
    child = ResearchTask.objects.get(runId=run, status="pending")
    message = "The researchers lost notes when the export failed."
    monkeypatch.setitem(GROUNDED, "support", message)
    article = {
        "kind": "article",
        "sourceId": "web",
        "title": title,
        "url": url,
        "text": message
        + " The same researchers said that the notes were missing from the local view after export.",
        "language": "en",
        "method": "python_public_page:builtin",
        "completeness": "partial",
        "metadata": {"requestedUrl": url},
    }
    work = collection.prepare(
        run, state, None, selection={"kind": "collect_page", "ref": child.pk}
    )
    collection.authorize(run, state, work)
    collection.commit(
        run,
        state,
        {"status": "available", "coverage": {}, "evidence": [article]},
        work=work,
    )
    delivery_policy.advance(run, state)
    _review(run, state)
    [obs] = evaluation.observations(analysis.claim_rows(run, state))
    return run, state, root, child, obs


@pytest.mark.django_db
@pytest.mark.parametrize(
    "version", [delivery_policy.REVIEW_LOOP, delivery_policy.BODY_LOOP]
)
def test_body_only_term_is_opt_in_and_bound_to_source_and_current_trigger(
    monkeypatch, version
):
    run, state, root, child, obs = _reviewed_body(monkeypatch, version)
    [entry] = probe_authority.menu(run, state, "h1", "en", "", evidence=[obs])
    assert "failed" not in entry["terms"]
    proposal = {
        "hypothesis_id": "h1",
        "language": "en",
        "region": "",
        "source_id": "web",
        "intent": "challenge",
        "review_hash": bound_hash(obs),
        "query": "export failed",
        "evidence": [obs],
        "trigger": obs["ref"],
    }
    if version == delivery_policy.REVIEW_LOOP:
        assert "resultTerms" not in entry
        assert not probe_authority.enqueue(run, state, **proposal)[0]
        return
    [lead] = [l for l in entry["resultTerms"] if l["term"] == "failed"]
    assert lead["trigger"] == obs["ref"] and "export" in lead["anchors"]
    assert "researcher" not in lead["anchors"]
    assert not probe_authority.enqueue(
        run, state, **{**proposal, "query": "researcher failed"}
    )[0]
    assert not probe_authority.enqueue(run, state, **{**proposal, "trigger": "absent"})[
        0
    ]
    assert probe_authority.enqueue(run, state, **proposal)[0]
    [trail] = state["deliveryPolicy"]["searchTrail"]
    assert set(trail["inputs"]) == {root.pk, child.pk}
    probe_authority.verify_term(run, state, trail, obs)
    with pytest.raises(ResearchError):
        probe_authority.verify_term(
            run, state, {**trail, "query": "researcher failed"}, obs
        )
    with pytest.raises(ResearchError):
        probe_authority.verify_term(run, state, trail, {**obs, "statement": "Changed"})
