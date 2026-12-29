"""Synthetic mechanism checks. These are neither accuracy nor spend measurements."""

import pytest
from test_guided_inquiry import initial
from test_public_inquiry import BUDGET

from need2code.research.public_inquiry import claims, contrast, engine, guided, runtime

PARTS = ["North station opened in July.", "East station opened in July."]
QUESTION = {"claim": "Both North and East stations opened in July."}
YES = ["support", "context"]
NO = ["context", "oppose"]
NONE = ["context", "context"]


def vote(roles, role="context", accept=True):
    return contrast.PartReview(
        role=role, accept=accept, publicTerm=False, partRoles=roles, reason="reason"
    )


def evidence(ref, roles, role="context"):
    return {"ref": ref, "role": role, "partRoles": roles}


def answer(proposed, records, verdict="supported", **kwargs):
    proposal = claims.Answer(
        verdict=verdict,
        refs=[r["ref"] for r in records],
        joint=True,
        proof=proposed,
        explanation="Bounded test conclusion.",
    )
    audit = claims.Audit(
        **dict(
            {"accept": True, "joint": True, "proof": proposed, "reason": "review"},
            **kwargs,
        )
    )
    return claims.close(proposal, audit, PARTS, records)


def test_decomposition_never_edits_tests_or_sends_part_words():
    raw = initial()
    for item in (
        [],
        None,
        [PARTS[0]],
        PARTS * 2,
        [1, "second"],
        ["local data", "  LOCAL   DATA "],
        ["fact-check", PARTS[0]],
    ):
        assert claims.split(dict(raw, parts=item)) == (raw, [])
    data = dict(raw, parts=PARTS)
    plan, parts = claims.split(data)
    assert parts == PARTS and plan == raw and data["parts"] == PARTS
    assert "North" not in guided.vocabulary(guided.parse_plan(plan))
    assert guided.parse_plan(dict(plan, dispatch="extra")) is None


def test_part_roles_require_two_accepting_reviews_of_the_same_condition():
    assert claims.consensus(PARTS, [vote(YES), vote(YES)]) == YES
    assert claims.consensus(PARTS, [vote(NO), vote(NO)]) == NO
    for votes in (
        [vote(YES)],
        [vote(YES), None],
        [vote(YES), vote(YES, accept=False)],
        [vote(YES), vote(["support"])],
        [vote(YES), vote(NONE)],
        [vote(NO), vote(["oppose", "context"])],
        [vote(NO), vote(NO, "support")],
    ):
        assert claims.consensus(PARTS, votes) == NONE
    assert claims.consensus(PARTS, [vote(YES), vote(["support", "oppose"])]) == YES


def test_proof_requires_coverage_same_scope_and_independent_reconstruction():
    records = [evidence("x", YES), evidence("y", ["context", "support"])]
    assert answer(["x", "y"], records)["verdict"] == "supported"
    for kwargs in (
        {"joint": False},
        {"accept": False},
        {"proof": ["y", "x"]},
        {"proof": ["x", ""]},
        {"proof": ["x"]},
        {"proof": ["x", "z"]},
    ):
        assert answer(["x", "y"], records, **kwargs)["verdict"] == "insufficient"
    assert answer(["x", "x"], records)["verdict"] == "insufficient"
    # A single direct vote for the entire claim cannot bypass a missing clause.
    partial = [evidence("x", YES, "support")]
    assert answer(["x", ""], partial)["verdict"] == "insufficient"
    assert (
        answer(["x", "y"], records + [evidence("z", NO)])["verdict"] == "insufficient"
    )
    assert (
        answer(["x", "y"], records + [evidence("z", NONE, "oppose")])["verdict"]
        == "insufficient"
    )


def test_refutation_cites_one_necessary_clause_but_cannot_hide_a_conflict():
    records = [evidence("x", YES), evidence("y", NO)]
    assert answer(["", "y"], records, "refuted")["verdict"] == "refuted"
    assert answer(["", "y"], [records[0]], "refuted")["verdict"] == "insufficient"
    assert answer(["x", ""], records, "refuted")["verdict"] == "insufficient"
    conflict = [*records, evidence("z", ["context", "support"])]
    declined = answer(["", "y"], conflict, "refuted")
    assert (
        declined["verdict"] == "insufficient" and "conflicts" in declined["explanation"]
    )
    assert claims.unresolved(PARTS, conflict) == [PARTS[1]]
    assert answer([], conflict, "mixed")["verdict"] == "insufficient"
    assert answer([], records, "insufficient", accept=False) is None
    # A distinct disproof basis is not independent confirmation of the same part.
    rival = [evidence("a", ["oppose", "context"]), evidence("b", NO)]
    assert (
        answer(["a", ""], rival, "refuted", proof=["", "b"])["verdict"]
        == "insufficient"
    )


def test_omitting_material_evidence_never_passes_even_with_positive_review():
    draft = claims.Answer(
        verdict="refuted", refs=["b"], joint=True, proof=["", "b"], explanation="scope"
    )
    audit = claims.Audit(accept=True, reason="ok", joint=True, proof=["", "b"])
    records = [evidence("a", YES), evidence("b", NO)]
    assert claims.close(draft, audit, PARTS, records)["verdict"] == "insufficient"
    assert claims.close(draft, audit, PARTS, records[:1]) is None
    assert claims.close(draft, audit, PARTS, records * 2) is None


class Study:
    """An in-memory deterministic manifest and script for checking actual requests."""

    def __init__(self, policy):
        self.protocol = policy
        self.rows = []
        self.budget = BUDGET
        self.parent = "start"
        self.searches = []
        self.inputs = []

    def left(self):
        return runtime.remaining(self.budget, self.rows)

    def note(self, stage, value):
        self.event("trace", stage, value)

    def event(self, kind, stage, payload):
        row = {"kind": kind, "stage": stage, "request": payload, "result": {}}
        self.rows.append(row)
        self.parent = str(len(self.rows))
        if kind == "search":
            self.searches.append(payload["query"])
            idx = len(self.searches)
            if idx <= 2:
                row["result"] = {
                    "leads": [
                        {
                            "url": f"https://p{idx}.example/release",
                            "title": str(idx),
                            "snippet": "record",
                        }
                    ]
                }
        if kind == "page":
            n = len(self.searches)
            line = PARTS[0] if n == 1 else "East station first opened in August."
            row["result"] = {
                "pages": [{"url": payload["url"], "title": "date", "text": line}]
            }
        return row["result"]

    def model(self, stage, prompt, data):
        self.inputs.append((stage, prompt, data))
        self.event("model", stage, data)
        modern = self.protocol == contrast.PROTOCOL
        if stage == "plan":
            if modern:
                return dict(initial(), parts=PARTS)
            return guided.parse_plan(initial()).model_dump()
        if stage == "select":
            return {"order": [0], "exposed": [], "why": "primary"}
        if stage == "analysis":
            return {
                "finding": {
                    "quote": data["passage"],
                    "observation": data["passage"],
                    "attribution": "archive",
                    "limit": "one station",
                    "term": "",
                },
                "exposed": False,
            }
        if stage in ("semantic", "fidelity"):
            result = {
                "accept": True,
                "role": "context",
                "publicTerm": False,
                "reason": "bounded",
            }
            if modern:
                result["partRoles"] = YES if len(self.searches) == 1 else NO
            return result
        if stage == "revise":
            return {
                "refs": data["fresh"],
                "inference": "Only one event.",
                "unresolved": "Check the event dates.",
            }
        proof = (
            {"proof": ["", data["verified"][1]["ref"]], "joint": True} if modern else {}
        )
        if stage == "answer":
            return dict(
                verdict="refuted" if modern else "insufficient",
                refs=[r["ref"] for r in data["verified"]],
                explanation="dates",
                **proof,
            )
        assert stage == "final_audit"
        return dict(accept=True, reason="checked", **proof)


@pytest.mark.parametrize("arm", list("ABC"))
def test_only_c_routes_unresolved_part_locally_and_final_audit_reconstructs(arm):
    rt = Study(contrast.PROTOCOL)
    prefix = engine.start(rt, QUESTION)
    assert prefix["parts"] == PARTS and prefix["first"]["partRoles"] == YES
    result = engine.finish(rt, arm, QUESTION, prefix)
    assert result["verdict"] == "refuted"
    assert set(result) == {"verdict", "refs", "explanation"}
    assert rt.searches == [t["query"] for t in prefix["plan"]["tests"]]
    assert len(rt.inputs) == 13 and min(rt.left().values()) >= 0
    selections = [data for stage, _, data in rt.inputs if stage == "select"]
    assert "nextObservation" not in selections[0]
    if arm == "C":
        assert selections[1]["nextObservation"]["unresolvedParts"] == [PARTS[1]]
        assert selections[1]["nextObservation"]["basis"] == prefix["first"]["ref"]
    else:
        assert "nextObservation" not in selections[1]
    final = rt.inputs[-1][2]
    assert final["answer"] == result and "reasoning" not in final
    assert final["parts"] == PARTS
    assert [f["partRoles"] for f in final["verified"]] == [YES, NO]
    for stage, _, data in rt.inputs:
        if stage in ("semantic", "fidelity"):
            assert data["parts"] == PARTS and "partRoles" not in data["finding"]


@pytest.mark.parametrize("policy", ["public-claim-abc-v1", guided.PROTOCOL])
def test_older_contracts_never_receive_the_new_local_fields(policy):
    rt = Study(policy)
    prefix = engine.start(rt, QUESTION)
    assert "parts" not in prefix
    assert engine.finish(rt, "C", QUESTION, prefix)["verdict"] == "insufficient"
    for _, prompt, data in rt.inputs:
        assert "partRoles" not in prompt and "partRoles" not in str(data)
        assert not {"parts", "nextObservation", "proof"} & data.keys()
