"""Progressive reading must keep the exact reviewed windows verifiable."""

from copy import deepcopy

import pytest
from test_reading_priority import original, plan

from need2code.research import (
    adaptive_reading,
    analysis_budget,
    delivery_policy,
    optional_failure,
)
from need2code.research.identity import bound_hash
from need2code.research.persistence import ResearchError


def _plan():
    p = plan("Do library reminders reduce overdue loans?")
    p["hypotheses"][0]["evidenceTest"] = {
        "rival": "Loans are written off",
        "expected": "Customers return books sooner",
        "contrary": "Write-offs rise while return times are unchanged",
    }
    return p


def _doc(key, **fields):
    return original(
        key,
        f"Library reminders reduce overdue loans in study {key}.",
        hypothesisIds=["h0"],
        **fields,
    )


def _report(*attempts, closed=False):
    failures = []
    for attempt in attempts:
        receipt = {
            "protocol": optional_failure.PROTOCOL,
            "purpose": "research_mission",
            "errorCode": "MODEL_INVALID_JSON",
            "attemptIds": [attempt],
        }
        failures.append({**receipt, "receiptHash": bound_hash(receipt)})
    report = {
        "protocol": optional_failure.REPORT_PROTOCOL,
        "failures": failures,
        "explorationClosure": {"reason": "optional_failure"} if closed else None,
    }
    return {**report, "reportHash": bound_hash(report)}


def _build(p, docs, steps, report, contract=delivery_policy.V6_PROTOCOL):
    return analysis_budget.build(
        p,
        docs,
        optional_failure_report=report,
        delivery_contract=contract,
        selection=delivery_policy.FOCUSED,
        checkpoints=steps,
    )


def test_preserve_verified_windows_when_later_material_and_failures_arrive():
    p, docs = _plan(), [_doc("first")]
    initial = _report()
    assert (
        adaptive_reading.frontier_checkpoint(
            p,
            [_doc("prior", metadata={"memory": {"versionId": "other"}})],
            [],
            [],
            initial,
        )
        is None
    )
    steps = [adaptive_reading.frontier_checkpoint(p, docs, [], [], initial)]
    first = _build(p, docs, steps, initial)
    assert len(first["admittedKeys"]) == 1
    key = first["admittedKeys"][0]
    snapshot = {
        "claims": [{"id": "c", "data": {"analysisWorkKey": key}}],
        "observations": [{"claimId": "c", "role": "support"}],
    }
    reviewed = adaptive_reading.reviewed_outcomes(first, snapshot)
    assert reviewed == [
        {"roles": ["support"], "claimHash": bound_hash(snapshot["claims"][0])}
    ]
    assert (
        adaptive_reading.frontier_checkpoint(p, docs, steps, reviewed, initial) is None
    )

    # A higher priority item would displace the first if replay used later data.
    docs.append(_doc("second", project=True))
    later = _report("failure-after-first")
    steps = [
        *steps,
        adaptive_reading.frontier_checkpoint(p, docs, steps, reviewed, later),
    ]
    second = _build(p, docs, steps, later)
    assert second["rounds"][:1] == first["rounds"]
    assert len(second["admittedKeys"]) == 2
    assert analysis_budget.binding(second, key) == analysis_budget.binding(first)
    assert (
        key
        not in _build(p, docs, [{"capacity": 1, "outcomes": []}], later)["admittedKeys"]
    )
    assert adaptive_reading.reviewed_outcomes(second, snapshot) == [
        {"roles": [], "claimHash": None}
    ]

    # At closure, an original that could have changed during collection is
    # eligible again. Neither of the first two windows may be billed twice.
    docs.append(_doc("late", externalId="mutable", project=True))
    final_report = _report("failure-after-first", "late-failure", closed=True)
    steps = [
        *steps,
        {
            "capacity": 1,
            "outcomes": adaptive_reading.reviewed_outcomes(second, snapshot),
        },
    ]
    final = _build(p, docs, steps, final_report)
    assert final["rounds"][:2] == second["rounds"]
    assert len(set(final["admittedKeys"])) == 3
    assert analysis_budget.binding(
        final, second["admittedKeys"][1]
    ) == analysis_budget.binding(second)
    steps = [
        *steps,
        {
            "capacity": 0,
            "outcomes": adaptive_reading.reviewed_outcomes(final, snapshot),
        },
    ]
    complete = _build(p, docs, steps, final_report)
    assert complete["stopReason"] and complete["rounds"] == final["rounds"]
    analysis_budget.verify(complete, p, docs)
    adaptive_reading.verify_history(complete, snapshot)
    snapshot["observations"][0]["role"] = "oppose"
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        adaptive_reading.verify_history(complete, snapshot)


def test_early_selection_is_scoped_but_full_reading_still_covers_other_questions():
    p = _plan()
    p["hypotheses"][0]["importance"] = "supporting"
    p["hypotheses"].append(
        {
            "id": "h1",
            "question": "Can library users renew loans online?",
            "importance": "core",
        }
    )
    docs = [
        original("shared", "Library reminders reduce overdue loans.", project=True),
        original("ordinary", "Library users renew loans online.", project=True),
    ]
    step = adaptive_reading.frontier_checkpoint(p, docs, [], [], _report())
    early = _build(p, docs, [step], _report())
    assert [u["hypothesisId"] for u in early["units"] if u["admitted"]] == ["h0"]
    normal = {"capacity": 2, "outcomes": [{"roles": [], "claimHash": None}]}
    full = _build(p, docs, [step, normal], _report())
    assert {u["hypothesisId"] for u in full["units"] if u["admitted"]} == {
        "h0",
        "h1",
    }
    assert full["rounds"][:1] == early["rounds"]
    analysis_budget.verify(full, p, docs)

    # The only material belongs to the unmarked core question. Its passage
    # cannot be consumed early under a lower priority tested question.
    single = docs[1:]
    trial = adaptive_reading.frontier_checkpoint(p, single, [], [], _report())
    assert not _build(p, single, [trial], _report())["admittedKeys"]
    normal = _build(p, single, [{"capacity": 1, "outcomes": []}], _report())
    assert [u["hypothesisId"] for u in normal["units"] if u["admitted"]] == ["h1"]


def test_unstable_or_unapproved_inputs_do_not_offer_early_reading():
    p = _plan()
    docs = [
        _doc("mutable", externalId="remote"),
        _doc("legacy", metadata={"researchAnalysisV1": {}}),
        _doc("snippet", kind="search_snippet"),
        _doc("removed", metadata={"superseded": True}),
        _doc("unverified", metadata={"languageVerified": False}),
        {**_doc("partial"), "hypothesisIds": []},
    ]
    propose = adaptive_reading.frontier_checkpoint
    assert propose(p, docs, [], [], _report()) is None
    docs.append(_doc("eligible"))
    assert propose(p, docs, [], [], _report(closed=True)) is None
    step = propose(p, docs, [], [], _report())
    assert step["capacity"] == 1
    assert step["frontier"]["added"] == ["eligible"]
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        _build(p, docs, [step], _report(), delivery_policy.V5_PROTOCOL)
    del p["hypotheses"][0]["evidenceTest"]
    assert propose(p, docs, [], [], _report()) is None
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        _build(p, docs, [step], _report())


def test_reject_changed_prefix_even_when_rebuilding_from_newer_corpus():
    p, docs = _plan(), [_doc("first"), _doc("second")]
    report = _report("old")
    step = adaptive_reading.frontier_checkpoint(p, docs[:1], [], [], report)
    later = _report("old", "later")
    for altered in (
        {**step, "capacity": 2},
        {**step, "capacity": True},
        {**step, "outcomes": [{"roles": [], "claimHash": None}]},
        *(
            {**step, "frontier": {**step["frontier"], **change}}
            for change in (
                {"added": ["second"]},
                {"added": ["first", "first"]},
                {"failureCount": 2},
                {"seal": "new"},
            )
        ),
    ):
        with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
            _build(p, docs, [altered], later)
    changed = deepcopy(docs)
    changed[0]["title"] = "New title on the same record"
    for records, failures in (
        (changed, later),
        (docs[1:], later),
        (docs, _report("different", "later")),
    ):
        with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
            _build(p, records, [step], failures)
