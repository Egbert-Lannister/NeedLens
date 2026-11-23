"""Conservative, source-audited coverage milestones for research stopping.

This ledger measures first verified coverage in an approved hypothesis/market,
not semantic information gain, demand, independence, or a probability. It never
changes an evaluation verdict and never grants authority to collect evidence.
"""

import re
from copy import deepcopy

from . import analysis, evaluation_audit
from .approval import gaps
from .identity import bound_hash
from .persistence import ResearchError
from .plans import parse_plan

PROTOCOL = "research-investigation-progress-v1"
LIMITATION = (
    "Finite, verified coverage milestones, not information quantity or demand. "
    "A scope earns each support, opposition, direct-feedback and answered-gap "
    "milestone only once per approved revision. More pages, paraphrased statements "
    "and additional same-role observations do not prove semantic novelty. "
    "Historical milestones do not establish current authorization or conclusions. "
    "Only new milestones in core hypotheses reset the no-progress counter."
)
KINDS = {"reviewed_support", "reviewed_opposition", "direct_feedback", "answered_gap"}
MAX_MILESTONES = 12 * 8 * 10
MAX_ROUNDS = 1000


def _require(condition, code="INVESTIGATION_PROGRESS_CHANGED"):
    if not condition:
        raise ResearchError(code)


def _sha(value):
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None


def _integer(value, minimum=0):
    return type(value) is int and minimum <= value <= 2**53 - 1


def _scope(hypothesis, language, region):
    return hypothesis, language, analysis.region(region)


def _identity(owner_id, source):
    _require(isinstance(owner_id, str) and bool(owner_id))
    _require(
        source["protocol"] == "python-bound-evaluation-v1"
        and isinstance(source["runId"], str)
        and bool(source["runId"])
        and _integer(source["revision"], 1)
        and _integer(source["round"], 1)
        and source["round"] <= MAX_ROUNDS
    )
    plan = parse_plan(source["plan"])
    _require(bound_hash(plan) == bound_hash(source["plan"]))
    return {
        "ownerId": owner_id,
        "runId": source["runId"],
        "revision": source["revision"],
        "planHash": bound_hash(plan),
    }


def _milestone_key(item):
    return bound_hash(
        [
            PROTOCOL,
            item["hypothesisId"],
            item["language"],
            analysis.region(item["region"]),
            item["kind"],
            item["gapId"],
        ]
    )


def _binding(observation, materials):
    original = materials[observation["citation"]["evidenceId"]]
    return {
        "ref": observation["ref"],
        "evidenceId": original["id"],
        "citationHash": bound_hash(observation["citation"]),
        "reviewHash": observation["reviewHash"],
        "originalHash": bound_hash(original),
    }


def _current(source, derived):
    materials = {item["id"]: item for item in source["evidence"]}
    by_gap = {item["id"]: item for item in derived["gaps"]}
    result = []
    for entry in derived["scopes"]:
        hypothesis, market = entry["hypothesis"], entry["market"]
        scope = _scope(hypothesis["id"], market["language"], market.get("region"))
        observations = sorted(
            (
                item
                for item in source["observations"]
                if _scope(item["hypothesisId"], item["language"], item.get("region"))
                == scope
                and item["role"] in {"support", "oppose"}
            ),
            key=lambda item: item["ref"],
        )
        direct = [
            item
            for item in observations
            if materials[item["citation"]["evidenceId"]]["kind"] == "survey"
            or materials[item["citation"]["evidenceId"]]
            .get("metadata", {})
            .get("directFeedbackVerified")
            is True
        ]

        def add(kind, witnesses, gap_id=None, *, hypothesis=hypothesis, market=market):
            item = {
                "kind": kind,
                "hypothesisId": hypothesis["id"],
                "language": market["language"],
                "region": analysis.region(market.get("region")),
                "core": hypothesis["importance"] == "core",
                "gapId": gap_id,
                "firstRound": source["round"],
                "observationBindings": [
                    _binding(witness, materials) for witness in witnesses
                ],
            }
            result.append({"key": _milestone_key(item), **item})

        for role, kind in (
            ("support", "reviewed_support"),
            ("oppose", "reviewed_opposition"),
        ):
            witnesses = [item for item in observations if item["role"] == role]
            if witnesses:
                add(kind, witnesses[:1])
        if hypothesis["requiresDirectFeedback"] and direct:
            add("direct_feedback", direct[:1])
        # The scope may have individually answered gaps but still fail its
        # direct-feedback requirement. Such answers do not earn progress here.
        if not entry["reviewAccepted"] or (
            hypothesis["requiresDirectFeedback"] and not direct
        ):
            continue
        available = {item["ref"]: item for item in observations}
        for judgment in entry["judgments"]:
            if judgment["status"] != "answered":
                continue
            gap = by_gap[judgment["gapId"]]
            witnesses = [
                available[ref]
                for ref in judgment["observationRefs"]
                if ref in available
            ]
            if witnesses:
                add("answered_gap", witnesses, gap["id"])
    return sorted(result, key=lambda item: item["key"])


def _checked(value, *, owner_id, run_id, revision, plan):
    _require(isinstance(value, dict))
    _require(
        set(value)
        == {
            "protocol",
            "ownerId",
            "runId",
            "revision",
            "planHash",
            "round",
            "inputHash",
            "reviewsHash",
            "basisHash",
            "milestones",
            "history",
            "newMilestoneKeys",
            "newCoreMilestoneKeys",
            "madeProgress",
            "noProgressRounds",
            "limitation",
            "checkpointHash",
        }
    )
    identity = {
        "ownerId": owner_id,
        "runId": run_id,
        "revision": revision,
        "planHash": bound_hash(parse_plan(plan)),
    }
    _require(
        value["protocol"] == PROTOCOL
        and all(value[key] == item for key, item in identity.items())
        and value["limitation"] == LIMITATION
        and value["checkpointHash"]
        == bound_hash(
            {key: item for key, item in value.items() if key != "checkpointHash"}
        )
        and _integer(value["round"], 1)
        and value["round"] <= MAX_ROUNDS
        and isinstance(value["milestones"], list)
        and len(value["milestones"]) <= MAX_MILESTONES
        and isinstance(value["history"], list)
        and len(value["history"]) == value["round"]
        and type(value["madeProgress"]) is bool
        and _integer(value["noProgressRounds"])
    )
    scopes = {
        _scope(hypothesis["id"], market["language"], market.get("region")): hypothesis
        for hypothesis in plan["hypotheses"]
        for market in plan["markets"]
    }
    gap_map = {item["id"]: item for item in gaps(plan)}
    milestones = {}
    for item in value["milestones"]:
        _require(
            isinstance(item, dict)
            and set(item)
            == {
                "key",
                "kind",
                "hypothesisId",
                "language",
                "region",
                "core",
                "gapId",
                "firstRound",
                "observationBindings",
            }
            and _sha(item["key"])
            and item["key"] not in milestones
            and item["kind"] in KINDS
            and item["key"] == _milestone_key(item)
            and _integer(item["firstRound"], 1)
            and item["firstRound"] <= value["round"]
            and isinstance(item["observationBindings"], list)
            and 1 <= len(item["observationBindings"]) <= 24
        )
        scope = _scope(item["hypothesisId"], item["language"], item["region"])
        _require(
            scope in scopes
            and type(item["core"]) is bool
            and item["core"] == (scopes[scope]["importance"] == "core")
            and item["region"] == scope[2]
        )
        if item["kind"] == "answered_gap":
            gap = gap_map.get(item["gapId"])
            _require(gap is not None)
            assert gap is not None
            _require(
                _scope(gap["hypothesisId"], gap["language"], gap.get("region")) == scope
            )
        else:
            _require(item["gapId"] is None)
            if item["kind"] == "direct_feedback":
                _require(scopes[scope]["requiresDirectFeedback"])
        refs = set()
        for binding in item["observationBindings"]:
            _require(
                isinstance(binding, dict)
                and set(binding)
                == {"ref", "evidenceId", "citationHash", "reviewHash", "originalHash"}
                and all(
                    isinstance(binding[key], str) and bool(binding[key])
                    for key in ("ref", "evidenceId")
                )
                and all(
                    _sha(binding[key])
                    for key in ("citationHash", "reviewHash", "originalHash")
                )
                and binding["ref"] not in refs
            )
            refs.add(binding["ref"])
        milestones[item["key"]] = item
    _require([item["key"] for item in value["milestones"]] == sorted(milestones))
    seen: set[str] = set()
    no_progress, previous = 0, None
    for round_number, receipt in enumerate(value["history"], 1):
        _require(
            isinstance(receipt, dict)
            and set(receipt)
            == {
                "round",
                "inputHash",
                "reviewsHash",
                "basisHash",
                "previousHash",
                "observedKeys",
                "addedKeys",
                "coreAddedKeys",
                "noProgressRounds",
                "receiptHash",
            }
            and receipt["round"] == round_number
            and type(receipt["round"]) is int
            and all(
                _sha(receipt[key])
                for key in ("inputHash", "reviewsHash", "basisHash", "receiptHash")
            )
            and receipt["previousHash"] == previous
            and receipt["receiptHash"]
            == bound_hash(
                {key: item for key, item in receipt.items() if key != "receiptHash"}
            )
            and receipt["basisHash"]
            == bound_hash(
                {
                    **identity,
                    "round": round_number,
                    "inputHash": receipt["inputHash"],
                    "reviewsHash": receipt["reviewsHash"],
                }
            )
        )
        observed = receipt["observedKeys"]
        _require(
            isinstance(observed, list)
            and all(_sha(key) for key in observed)
            and observed == sorted(set(observed))
            and set(observed) <= set(milestones)
        )
        added = sorted(set(observed) - seen)
        core = [key for key in added if milestones[key]["core"]]
        no_progress = 0 if core else no_progress + 1
        _require(
            receipt["addedKeys"] == added
            and receipt["coreAddedKeys"] == core
            and type(receipt["noProgressRounds"]) is int
            and receipt["noProgressRounds"] == no_progress
            and all(milestones[key]["firstRound"] == round_number for key in added)
        )
        seen.update(observed)
        previous = receipt["receiptHash"]
    last = value["history"][-1]
    _require(
        seen == set(milestones)
        and value["newMilestoneKeys"] == last["addedKeys"]
        and value["newCoreMilestoneKeys"] == last["coreAddedKeys"]
        and value["madeProgress"] == bool(last["coreAddedKeys"])
        and value["noProgressRounds"] == no_progress
        and all(
            value[key] == last[key] for key in ("inputHash", "reviewsHash", "basisHash")
        )
    )
    return deepcopy(value)


def checked(value, *, owner_id, run_id, revision, plan):
    """Validate the current-plan append-only ledger without reusing its prose."""
    try:
        return _checked(
            value, owner_id=owner_id, run_id=run_id, revision=revision, plan=plan
        )
    except (KeyError, TypeError, ValueError, AttributeError, IndexError):
        raise ResearchError("INVESTIGATION_PROGRESS_CHANGED") from None


def advance(source, saved, prior=None, *, owner_id):
    """Measure only a fully replayed evaluation; caller owns current access checks.

    ``source`` must be the foreground's freshly authorized frozen input. This
    pure function cannot grant access to supplied evidence or query an owner.
    Old strategies do not call it and their stopping protocols remain intact.
    """
    try:
        identity = _identity(owner_id, source)
        previous = (
            checked(
                prior,
                owner_id=owner_id,
                run_id=source["runId"],
                revision=source["revision"],
                plan=source["plan"],
            )
            if prior is not None
            else None
        )
        evaluation_audit.verify_claims(source)
        derived = evaluation_audit.derive(source, saved)
        input_hash, reviews_hash = bound_hash(source), bound_hash(saved)
        basis = bound_hash(
            {
                **identity,
                "round": source["round"],
                "inputHash": input_hash,
                "reviewsHash": reviews_hash,
            }
        )
        if previous is not None and source["round"] == previous["round"]:
            _require(previous["basisHash"] == basis)
            return previous
        _require(
            source["round"] == (previous["round"] + 1 if previous else 1),
            "INVESTIGATION_PROGRESS_BASELINE_MISSING",
        )
        current = _current(source, derived)
        milestones = (
            {item["key"]: item for item in previous["milestones"]} if previous else {}
        )
        observed = [item["key"] for item in current]
        added = sorted(set(observed) - set(milestones))
        for item in current:
            milestones.setdefault(item["key"], item)
        core = [key for key in added if milestones[key]["core"]]
        no_progress = (
            0 if core else (previous["noProgressRounds"] if previous else 0) + 1
        )
        history = previous["history"] if previous else []
        receipt = {
            "round": source["round"],
            "inputHash": input_hash,
            "reviewsHash": reviews_hash,
            "basisHash": basis,
            "previousHash": history[-1]["receiptHash"] if history else None,
            "observedKeys": observed,
            "addedKeys": added,
            "coreAddedKeys": core,
            "noProgressRounds": no_progress,
        }
        receipt["receiptHash"] = bound_hash(receipt)
        result = {
            "protocol": PROTOCOL,
            **identity,
            "round": source["round"],
            "inputHash": input_hash,
            "reviewsHash": reviews_hash,
            "basisHash": basis,
            "milestones": [milestones[key] for key in sorted(milestones)],
            "history": [*history, receipt],
            "newMilestoneKeys": added,
            "newCoreMilestoneKeys": core,
            "madeProgress": bool(core),
            "noProgressRounds": no_progress,
            "limitation": LIMITATION,
        }
        result["checkpointHash"] = bound_hash(result)
        return checked(
            result,
            owner_id=owner_id,
            run_id=source["runId"],
            revision=source["revision"],
            plan=source["plan"],
        )
    except (KeyError, TypeError, ValueError, AttributeError, IndexError):
        raise ResearchError("INVESTIGATION_PROGRESS_CHANGED") from None
