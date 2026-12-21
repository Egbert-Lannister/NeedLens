"""Paid bounded corrections use real pure domain validators; no model network."""

import json
from copy import deepcopy
from dataclasses import replace

import pytest
from test_tool_turn_repair import TARGET, model
from test_tool_turn_repair import session as _session_fixture

from need2code.core import models as m
from need2code.research import (
    analysis,
    delivery_policy,
    evaluation,
    foreground,
    ledger,
)
from need2code.research import domain_response_repair as repair
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db(transaction=True)
VALID = {"claims": [], "reviewedPassageRefs": ["p0"]}


@pytest.fixture
def domain(monkeypatch):
    def create(*, calls=100, marked=True):
        s = _session_fixture.__wrapped__()(calls=calls)
        s.work.pop("agentRuntime")
        s.work["context"] = {
            "phase": "analysis",
            "work": {"passages": [{"ref": "p0", "quote": "Original evidence"}]},
            "analysisAdmission": {
                "protocol": "research-analysis-admission-v1",
                "profile": "bounded-core-work-v1",
                "manifestHash": "a" * 64,
            },
            **({"domainResponseRepair": repair.PROTOCOL} if marked else {}),
        }
        s.state["deliveryPolicy"] = delivery_policy.initial()
        s.run.researchState = stringify(s.state)
        s.run.save(update_fields=["researchState"])
        # Foreground's existing hash/handler authorization is tested separately.
        # This fixture isolates the sidecar and actual domain output validator.
        monkeypatch.setattr(foreground, "_work", lambda run, state: (None, s.work))
        return s

    return create


def execute(s, *, authorize=lambda: None):
    return repair.execute(
        s.call,
        s.work["request"],
        target=TARGET,
        authorize=authorize,
        validate=lambda raw: analysis.validate(raw, s.work["context"]),
    )


@pytest.mark.parametrize("bad", [{}, {"claims": [], "reviewedPassageRefs": []}])
def test_one_domain_correction_is_frozen_billed_replayed(monkeypatch, domain, bad):
    s = domain()
    original = deepcopy(s.work)
    requests = model(monkeypatch, [stringify(bad), stringify(VALID)])
    result = execute(s)
    assert result["value"] == VALID
    assert result["domainRepairAudit"]["protocol"] == repair.PROTOCOL
    assert s.work == original
    assert requests[1]["messages"][:-2] == requests[0]["messages"]
    assert requests[1]["messages"][-2] == {
        "role": "assistant",
        "content": stringify(bad),
    }
    saved = repair.frozen_calls(s.run, s.state, s.work)
    assert len(saved) == 1 and saved[0]["ordinal"] == 1
    assert saved[0]["request"] == requests[1]
    assert list(
        m.ResearchUsage.objects.filter(runId=s.run)
        .order_by("createdAt")
        .values_list("status", flat=True)
    ) == ["failed", "success"]
    assert execute(s)["replayed"]
    assert len(requests) == 2
    assert m.ResearchUsage.objects.filter(runId=s.run).count() == 2


def test_second_invalid_domain_reply_never_recurses(monkeypatch, domain):
    s = domain()
    requests = model(monkeypatch, ["{}", "{}"])
    for _ in range(2):
        with pytest.raises(ResearchError, match="INVALID_ANALYSIS_OUTPUT"):
            execute(s)
    assert len(requests) == 2
    assert len(repair.frozen_calls(s.run, s.state, s.work)) == 1


@pytest.mark.parametrize("version", ["research-delivery-v3", "research-delivery-v4"])
def test_two_objects_need_one_complete_new_reply_under_v4(monkeypatch, domain, version):
    s = domain()
    if version.endswith("v4"):
        s.work["context"]["analysisAdmission"]["deliveryContract"] = version
    # R8 read-later emitted these two fields in separate top-level objects.
    bad = '{"claims":[]}\n{"reviewedPassageRefs":["p0"]}'
    requests = model(monkeypatch, [bad, stringify(VALID)])
    if version.endswith("v3"):
        with pytest.raises(ResearchError, match="MODEL_INVALID_JSON"):
            execute(s)
        assert len(requests) == 1
        return
    result = execute(s)
    assert result["value"] == VALID
    assert len(requests) == 2 and requests[1]["messages"][-2]["content"] == bad
    assert result["domainRepairAudit"]["originalResponseSha256"]
    assert len(repair.frozen_calls(s.run, s.state, s.work)) == 1


@pytest.mark.parametrize(
    "content,finish,code",
    [
        ('{"claims":[],"claims":[]}', "stop", "MODEL_DUPLICATE_JSON_KEYS"),
        ('{"claims":[]}', "length", "MODEL_OUTPUT_TRUNCATED"),
        ('{"claims":[]}{}', None, "MODEL_INVALID_JSON"),
    ],
)
def test_invalid_or_unconfirmed_replies_do_not_gain_fresh_attempt(
    monkeypatch, domain, content, finish, code
):
    s = domain()
    s.work["context"]["analysisAdmission"]["deliveryContract"] = "research-delivery-v4"
    requests = model(monkeypatch, [(content, finish)])
    with pytest.raises(ResearchError, match=code):
        execute(s)
    assert len(requests) == 1 and not repair.frozen_calls(s.run, s.state, s.work)


def test_domain_correction_passes_legacy_limit_without_duplicate_calls(
    monkeypatch, domain
):
    s = domain(calls=1)
    requests = model(monkeypatch, ["{}", stringify(VALID)])
    assert execute(s)["value"] == VALID
    assert execute(s)["replayed"]
    assert len(requests) == m.ResearchUsage.objects.filter(runId=s.run).count() == 2
    assert len(repair.frozen_calls(s.run, s.state, s.work)) == 1


def test_old_unmarked_work_does_not_gain_domain_correction(monkeypatch, domain):
    s = domain(marked=False)
    requests = model(monkeypatch, ["{}"])
    with pytest.raises(ResearchError, match="INVALID_ANALYSIS_OUTPUT"):
        execute(s)
    assert len(requests) == 1 and not repair.frozen_calls(s.run, s.state, s.work)


@pytest.mark.parametrize("finish", ["length", "content_filter"])
def test_non_normal_finish_never_corrected(monkeypatch, domain, finish):
    s = domain()
    requests = model(monkeypatch, [("{}", finish)])
    with pytest.raises(
        ResearchError, match="MODEL_OUTPUT_TRUNCATED|MODEL_INVALID_FINISH"
    ):
        execute(s)
    assert len(requests) == 1 and not repair.frozen_calls(s.run, s.state, s.work)


def test_scope_revoked_between_original_and_correction(monkeypatch, domain):
    s = domain()
    requests = model(monkeypatch, ["{}"])

    def authorize():
        if m.ResearchUsage.objects.filter(runId=s.run).exists():
            raise ResearchError("MEMORY_ACCESS_REVOKED", 403)

    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        execute(s, authorize=authorize)
    assert len(requests) == 1
    assert not m.ResearchMemoryOperation.objects.filter(
        scope=repair.scope(s.work)
    ).exists()


def test_quote_reference_error_is_never_structural_recovery(monkeypatch, domain):
    s = domain()
    value = {
        "reviewedPassageRefs": ["p0"],
        "claims": [
            {
                "semanticKey": "c",
                "statement": "A claim",
                "stance": "context",
                "passageRefs": ["unauthorized"],
                "limitations": [],
                "relation": "new",
            }
        ],
    }
    requests = model(monkeypatch, [stringify(value)])
    with pytest.raises(ResearchError, match="UNREGISTERED_QUOTE"):
        execute(s)
    assert len(requests) == 1 and repair._diagnostic(s.work, stringify(value)) is None
    assert not repair.frozen_calls(s.run, s.state, s.work)


@pytest.mark.parametrize(
    "code",
    [
        "QUOTE_LOCATOR_MISMATCH",
        "UNWITNESSED_REVIEW",
        "REVIEW_ROLE_ESCALATION",
        "EVALUATION_REFERENCE_CHANGED",
        "EVALUATION_UNGROUNDED_ANSWER",
        "COUNTEREVIDENCE_NOT_COLLECTED",
        "UNREGISTERED_REVIEW_WITNESS",
        "UNWITNESSED_GAP_ANSWER",
        "DECISION_OPTION_CHANGED",
        "PLANNER_INVENTED_URL",
        "MEMORY_ACCESS_REVOKED",
    ],
)
def test_content_and_authority_errors_not_in_recovery_white_list(code):
    assert code not in repair.REPAIRABLE


def test_valid_original_cannot_be_resealed_as_failed_to_create_repair(
    monkeypatch, domain
):
    s = domain()
    requests = model(monkeypatch, [stringify(VALID)])
    execute(s)
    m.ResearchUsage.objects.filter(runId=s.run).update(status="failed")
    with pytest.raises(ResearchError, match="DOMAIN_REPAIR_ORIGINAL_NOT_ELIGIBLE"):
        repair._freeze(
            s.call, s.work["request"], TARGET, lambda: None, "INVALID_ANALYSIS_OUTPUT"
        )
    assert len(requests) == 1


def test_resealed_sidecar_cannot_change_corrective_request(monkeypatch, domain):
    s = domain()
    model(monkeypatch, ["{}", stringify(VALID)])
    execute(s)
    row = m.ResearchMemoryOperation.objects.get(scope=repair.scope(s.work))
    document = json.loads(row.result)
    document["work"]["request"]["messages"][-1]["content"] += " New authority"
    row.result, row.requestHash = stringify(document), bound_hash(document)
    row.save(update_fields=["result", "requestHash"])
    with pytest.raises(ResearchError, match="DOMAIN_REPAIR_CHANGED"):
        repair.frozen_calls(s.run, s.state, s.work)


def test_unknown_outcome_is_never_domain_feedback(monkeypatch, domain):
    s = domain()
    ledger.begin(s.call, s.work["requestSha256"], s.work["target"], lambda: None)
    requests = model(monkeypatch, [])
    with pytest.raises(ResearchError, match="MODEL_RECOVERY_CALL_ALREADY_INFLIGHT"):
        execute(s)
    assert requests == [] and not repair.frozen_calls(s.run, s.state, s.work)


def test_max_claim_schema_failure_is_reprompted_without_clipping(monkeypatch, domain):
    s = domain()
    candidate = {
        "semanticKey": "c",
        "statement": "A claim",
        "stance": "context",
        "passageRefs": ["p0"],
        "limitations": [],
        "relation": "new",
    }
    bad = {"claims": [candidate, candidate], "reviewedPassageRefs": ["p0"]}
    good = {"claims": [candidate], "reviewedPassageRefs": ["p0"]}
    requests = model(monkeypatch, [stringify(bad), stringify(good)])
    assert execute(s)["value"] == good
    assert requests[1]["messages"][-2]["content"] == stringify(bad)


@pytest.mark.parametrize("phase", ["semantic", "fidelity", "evaluation_review"])
def test_review_coverage_binding_recovery_uses_actual_validator(
    monkeypatch, domain, phase
):
    s = domain()
    s.work["purpose"] = "research_" + phase
    s.call = replace(s.call, purpose=s.work["purpose"])
    context = s.work["context"]
    if phase == "evaluation_review":
        context.update(
            phase="review",
            gaps=[{"id": f"g{i}"} for i in range(7)],
            available=[],
            draft={
                "judgments": [
                    {"status": "open", "observationRefs": []} for _ in range(7)
                ]
            },
        )
        good = {
            "judgments": [
                {
                    "gapId": f"g{i}",
                    "verdict": "uncertain",
                    "witnesses": [],
                    "reason": "Evidence remains insufficient",
                }
                for i in range(7)
            ],
            "omissionsAccepted": True,
            "decisionAccepted": False,
            "reason": "No grounded answer yet",
        }
        bad = deepcopy(good)
        bad["judgments"][0]["gapId"] = "wrong-gap"
        validate = evaluation.validate
    else:
        context.update(
            phase=phase,
            claim={
                "citations": [{"quote": "Original evidence"}],
                "semanticReview": {
                    "citations": [{"grounding": "unsupported", "role": "context"}]
                },
            },
        )
        citation = {
            "citationIndex": 0,
            "audienceFit": "uncertain",
            "reason": "Insufficient grounding",
        }
        if phase == "semantic":
            citation.update(
                grounding="unsupported",
                role="context",
                groundedStatement="Unknown",
                limitations=[],
            )
        else:
            citation.update(
                verdict="uncertain",
                effectiveRole="context",
                hypothesisFit="uncertain",
                quoteSpans=[],
            )
        good = {"citations": [citation]}
        bad = deepcopy(good)
        bad["citations"][0]["citationIndex"] = 1
        validate = analysis.validate
    requests = model(monkeypatch, [stringify(bad), stringify(good)])
    result = repair.execute(
        s.call,
        s.work["request"],
        target=TARGET,
        validate=lambda raw: validate(raw, context),
    )
    assert result["value"] == good and len(requests) == 2
    assert repair.frozen_calls(s.run, s.state, s.work)[0]["ordinal"] == 1
