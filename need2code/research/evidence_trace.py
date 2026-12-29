"""Stage accounting over a verified evaluation. Never reads or changes live state."""

from collections import Counter

from .evaluation_choices import assess_proposal


def _scope_counts(result, importance):
    source = result["inputSnapshot"]
    ids = {
        h["id"] for h in source["plan"]["hypotheses"] if h["importance"] == importance
    }
    units = [
        u for u in source["analysisAdmission"]["units"] if u["hypothesisId"] in ids
    ]
    claims = [c for c in source["claims"] if c["data"]["hypothesisId"] in ids]
    available = {
        o["ref"]: o for o in source["observations"] if o["hypothesisId"] in ids
    }
    assigned = set()
    reviewed = set()
    counts: Counter[str] = Counter()
    for scope in result["scopes"]:
        if scope["hypothesis"]["id"] not in ids:
            continue
        counts["scopes"] += 1
        counts["review_accepted"] += int(scope["reviewAccepted"])
        for observation in scope["observations"]:
            ref = observation["ref"]
            assigned.add(ref)
            if scope["reviewAccepted"]:
                reviewed.add(ref)
    for ref, obs in available.items():
        role = obs["role"]
        counts["available_" + role] += 1
        counts["audience_" + obs["audienceFit"]] += 1
        counts["assigned_" + role] += int(ref in assigned)
        counts["accepted_scope_" + role] += int(ref in reviewed)

    # One reading may produce multiple citations. A semantic role describes
    # the proposal, not necessarily its relevance to the original hypothesis.
    transitions: Counter[str] = Counter()
    fit: Counter[str] = Counter()
    with_claim = set()
    for row in claims:
        claim = row["data"]
        with_claim.add((claim["hypothesisId"], claim["analysisWorkKey"]))
        counts["claims_" + claim["stance"]] += 1
        semantic = claim["semanticReview"]
        fidelity = claim["quoteFidelity"]
        for index in range(len(claim["citations"])):
            ref = f"{row['id']}:{index}"
            if semantic.get("status") == "technical_failed":
                transitions["unassessed_to_technical_failure"] += 1
                continue
            role = semantic["citations"][index]["role"]
            if fidelity.get("status") == "technical_failed":
                final = "technical_failure"
            elif ref in available:
                final = available[ref]["role"]
                if role in ("support", "oppose") and final == "context":
                    item = fidelity["citations"][index]
                    fit[item["hypothesisFit"] + "_" + item["audienceFit"]] += 1
            else:
                final = "filtered"
            transitions[f"{role}_to_{final}"] += 1
    admitted = {(u["hypothesisId"], u["key"]) for u in units if u["admitted"]}
    if not with_claim <= admitted:
        raise ValueError("Claim not bound to an admitted unit in its scope")
    counts.update(
        eligible_windows=len(units),
        admitted_windows=len(admitted),
        eligible_originals=len({u["evidenceId"] for u in units}),
        admitted_originals=len({u["evidenceId"] for u in units if u["admitted"]}),
        windows_without_claim=len(admitted - with_claim),
        claims=len(claims),
        citation_attempts=sum(transitions.values()),
        available=len(available),
        omitted=len(available.keys() - assigned),
        assigned=len(assigned),
        in_accepted_scopes=len(reviewed),
    )
    return {
        "counts": dict(counts),
        "citation_transitions": dict(transitions),
        "direction_to_background_fit": dict(fit),
        "by_gap_kind": _gap_counts(result, ids),
    }


def _gap_counts(result, ids):
    gaps = {gap["id"]: gap for gap in result["gaps"]}
    roles = {o["ref"]: o["role"] for o in result["inputSnapshot"]["observations"]}
    by_kind: dict[str, Counter[str]] = {}
    for entry in result["reviews"]["scopes"]:
        for item in entry["draft"]["judgments"]:
            gap = gaps[item["gapId"]]
            if gap["hypothesisId"] not in ids:
                continue
            kind = gap["kind"]
            tally = by_kind.setdefault(kind, Counter())
            tally["proposal_" + item.get("proposalStatus", item["status"])] += 1
            tally["draft_" + item["status"]] += 1
            tally["review_" + gap["reviewVerdict"]] += 1
            tally["final_" + gap["status"]] += 1
            assigned = {roles[ref] for ref in item["observationRefs"]}
            # Test only role compatibility. This does not adjudicate a gap.
            _, gate = assess_proposal(kind, "answered", assigned)
            reason = {
                "missing_directional_evidence": "background_only"
                if assigned
                else "no_references",
                "missing_opposing_evidence": "no_opposition",
                "retained": "direction_present",
            }[gate]
            tally[reason] += 1
    return {kind: dict(tally) for kind, tally in by_kind.items()}


def trace(result):
    """Keep observations, claims, windows and gap decisions in separate units."""
    core = _scope_counts(result, "core")
    supporting = _scope_counts(result, "supporting")
    counts = core["counts"]
    # Offline, conservative challenger. Never promote an unanswered question,
    # treat a supporting hypothesis as core, or overwrite the reviewed result.
    has_direction = any(
        counts.get("accepted_scope_" + role, 0) for role in ("support", "oppose")
    )
    original = result["opportunity"]
    return {
        "core": core,
        "supporting": supporting,
        "decision_check": {
            "original": original,
            "has_reviewed_core_direction": has_direction,
            "requires_review": original != "unknown" and not has_direction,
            "offline_candidate": original if has_direction else "unknown",
        },
    }
