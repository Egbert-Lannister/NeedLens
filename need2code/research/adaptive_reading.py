"""Deterministic, review-driven passage selection for newly opted-in runs.

A batch is immutable while any of its work is in flight.  New decisions are
made only at a controller boundary after replaying all existing review receipts.
Choosing a batch never invokes a model or extends source authorization.
"""

import json
from collections import defaultdict

from . import delivery_policy
from .identity import bound_hash
from .persistence import ResearchError

STOP_REASONS = {
    "budget_reserved": (
        "剩余额度需留给核验和最终评估。",
        "Remaining capacity is reserved for checks and final evaluation.",
    ),
    "evidence_sufficient": (
        "已有证据达到深读目标，结论仍以最终评估为准。",
        "The reading goal was met. The final assessment determines what the evidence supports.",
    ),
    "no_relevant_material": (
        "没有找到可继续深读的相关原文。",
        "No further relevant originals were available.",
    ),
    "candidates_exhausted": (
        "可供深读的候选内容已用完。",
        "No reading candidates remain.",
    ),
    "diminishing_returns": (
        "继续阅读对现有证据缺口的帮助有限。",
        "Further reading was unlikely to resolve the remaining gaps.",
    ),
}


def _require(ok):
    if not ok:
        raise ResearchError("ANALYSIS_ADMISSION_CHANGED")


def _outcomes(source, keys):
    """Bind both positive and negative results, including empty extractions."""
    by_key = {r["data"]["analysisWorkKey"]: r for r in source["claims"]}
    roles = defaultdict(set)
    for entry in source["observations"]:
        roles[entry["claimId"]].add(entry["role"])
    return [
        {
            "roles": sorted(roles[by_key[k]["id"]]),
            "claimHash": bound_hash(by_key[k]),
        }
        if k in by_key
        else {"roles": [], "claimHash": None}
        for k in keys
    ]


def checkpoint(run, state, plan, source=None):
    usage = delivery_policy.exploration_usage(run, state)
    limits = state["agentControl"]["limits"]
    # Each scope still requires a draft and an independent review. Re-read
    # actual usage between batches so failed calls and retries count too.
    count = len(plan["hypotheses"]) * len(plan["markets"])
    reserve = 2 * count + delivery_policy.CONFIG["completionMargin"]
    headroom = min(limits[k] - usage[k] for k in ("model_calls", "actions"))
    return {
        "capacity": max(0, headroom - reserve) // 3,
        "outcomes": _outcomes(source, state["analysisAdmission"]["rounds"][-1]["keys"])
        if source is not None
        else [],
    }


def verify_history(manifest, source):
    if manifest.get("selection") not in delivery_policy.READING_VERSIONS:
        return
    for batch, step in zip(manifest["rounds"], manifest["checkpoints"][1:]):
        _require(step["outcomes"] == _outcomes(source, batch["keys"]))


def report_note(coverage, zh):
    if coverage.get("selection") not in delivery_policy.READING_VERSIONS:
        return []
    reason = STOP_REASONS[coverage["stopReason"]][0 if zh else 1]
    sizes = [str(len(r["keys"])) for r in coverage["rounds"]]
    if not sizes:
        return [reason]
    return [
        f"分 {len(sizes)} 批深读，各批选取 {'、'.join(sizes)} 个片段。{reason}"
        if zh
        else f"Passages read in each of {len(sizes)} batches: {', '.join(sizes)}. {reason}"
    ]


def _covered(directions):
    # This is only a saturation signal for reading. It cannot grant an
    # affirmative evaluation, clear an open gap or lift the unread caveat.
    # Mixed evidence needs another independent perspective.
    keys = set().union(*directions.values())
    return len(keys) >= (3 if len(directions) > 1 else 2)


def _batch(
    rows, room, covered, unproductive, seen, total, all_covered, project_misses=None
):
    # Keep room for contrary evidence even after independent corroboration.
    useful = []
    for r in rows:
        scope = r["scope"]
        if scope in covered and not (r["counter"] or r["needed"]):
            continue
        # Keep room to discover synonyms in short imports. A long list of
        # unrelated project rows must not consume the entire model allowance.
        misses = unproductive if project_misses is None else project_misses
        if r["project"] and not r["score"] and misses[scope] >= 2:
            continue
        if not r["counter"] and not r["needed"] and not r["project"]:
            if r["score"] < 30 and seen[scope]:
                continue
            if unproductive[scope] >= 2 and (
                r["score"] < 55 or r["independentKey"] in seen[scope]
            ):
                continue
        useful.append(r)
    if not useful:
        if not total:
            return [], "no_relevant_material"
        if all_covered:
            return [], "evidence_sufficient"
        if not rows:
            return [], "candidates_exhausted"
        return [], "diminishing_returns"
    if not room:
        return [], "budget_reserved"
    # Each active question gets a turn before another result from that
    # question is admitted. Reassess before spending more on the same gap.
    order = []
    touched = set()
    for row in useful:
        if row["scope"] not in touched:
            order.append(row)
            touched.add(row["scope"])
    return order[:room], None


def select(
    plan,
    materials,
    units,
    checkpoints,
    contract,
    failures,
    *,
    selection=delivery_policy.ADAPTIVE,
):
    from . import reading_priority

    _require(isinstance(checkpoints, list) and 0 < len(checkpoints) <= len(units) + 1)
    _require(selection in delivery_policy.READING_VERSIONS)
    features = reading_priority.features(plan, materials, units)
    focus = None
    if selection in delivery_policy.FOCUSED_VERSIONS:
        from .focused_reading import FocusedReading

        focus = FocusedReading(
            plan,
            materials,
            units,
            features,
            contextual=selection in delivery_policy.CONTEXTUAL_VERSIONS,
            task_context=selection in delivery_policy.TASK_VERSIONS,
            chain_context=selection in delivery_policy.CHAIN_VERSIONS,
            operation_context=selection in delivery_policy.OPERATION_VERSIONS,
            passage_context=selection == delivery_policy.FOCUSED,
            separate_setting=selection != "adaptive-evidence-v2",
            require_local_subject=selection
            in (
                "adaptive-evidence-v4",
                "adaptive-evidence-v5",
                *delivery_policy.CONTEXTUAL_VERSIONS,
            ),
            preserve_subject=selection
            in (
                "adaptive-evidence-v5",
                *delivery_policy.CONTEXTUAL_VERSIONS,
            ),
        )
    expected = len(plan["hypotheses"]) * len(plan["markets"])
    feedback_required = sum(
        bool(h.get("requiresDirectFeedback")) for h in plan["hypotheses"]
    ) * len(plan["markets"])
    root = bound_hash([selection, plan, materials, contract, failures])
    rounds: list[dict] = []
    reasons = {}
    chosen: list[str] = []
    last: list[dict] = []
    directions: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    seen = defaultdict(set)
    feedback_seen = set()
    unproductive = defaultdict(int)
    covered = set()
    reason = None
    maximum = 0
    for step in checkpoints:
        _require(
            reason is None
            and isinstance(step, dict)
            and set(step) == {"capacity", "outcomes"}
        )
        room = step["capacity"]
        _require(type(room) is int and 0 <= room <= 10000)
        results = step["outcomes"]
        _require(isinstance(results, list) and len(results) == len(last))
        for row, outcome in zip(last, results, strict=True):
            _require(
                isinstance(outcome, dict) and set(outcome) == {"roles", "claimHash"}
            )
            roles = outcome["roles"]
            _require(
                isinstance(roles, list)
                and all(r in ("support", "oppose", "context") for r in roles)
            )
            scope, independent = row["scope"], row["independentKey"]
            seen[scope].add(independent)
            if row["direct"] and roles:
                feedback_seen.add(scope)
            if focus is not None:
                focus.review(row, roles)
            directional = set(roles) & {"support", "oppose"}
            if directional:
                for role in directional:
                    directions[scope][role].add(independent)
                unproductive[scope] = 0
            else:
                unproductive[scope] += 1
        covered = {scope for scope, counts in directions.items() if _covered(counts)}
        rows = reading_priority.rank(
            plan,
            materials,
            units,
            admitted=chosen,
            sufficient=covered,
            feedback_seen=feedback_seen,
            features=features
            if focus is None
            else focus.eligible(features, unproductive, feedback_seen, covered),
        )
        if focus is not None:
            rows = focus.prioritize(rows)
        maximum = min(len(units), len(chosen) + room)
        last, reason = _batch(
            rows,
            room,
            covered,
            unproductive,
            seen,
            len(chosen),
            len(covered) == expected and len(feedback_seen) == feedback_required,
            project_misses=focus.project_misses if focus is not None else None,
        )
        if not last:
            _require(len(checkpoints) == len(rounds) + 1)
            break
        keys = [r["key"] for r in last]
        root = bound_hash([root, step, keys])
        rounds.append(
            {"keys": keys, "bindingHash": root, "coveredScopes": sorted(covered)}
        )
        for row in last:
            reasons[row["key"]] = row["reason"]
        chosen.extend(keys)
    if focus is not None:
        reasons.update(focus.unread_reasons(chosen))
    return (
        chosen,
        reasons,
        {
            "selection": selection,
            "profile": selection,
            "selectionRule": focus.rule
            if focus is not None
            else "Rank eligible originals by research question and market. Reassess independent evidence, contrary signals and remaining calls after dual review.",
            "rounds": rounds,
            "checkpoints": checkpoints,
            "maxUnits": maximum,
            "stopReason": reason,
        },
    )


def advance(run, state):
    from need2code.core.models import ResearchProcessedEvidenceV3

    from . import analysis, analysis_budget, evaluation, evaluation_audit

    manifest = state.get("analysisAdmission") or {}
    analysis_budget.check_profile(state, manifest)
    _require(manifest.get("selection") in delivery_policy.READING_VERSIONS)
    if manifest["stopReason"]:
        return
    keys = manifest["admittedKeys"]
    processed = set(
        ResearchProcessedEvidenceV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).values_list("evidenceId", flat=True)
    )
    if not set(keys).issubset(processed):
        return
    if any(
        "quoteFidelity" not in json.loads(row.data)
        for row in analysis.claim_rows(run, state)
    ):
        return
    source = evaluation.inputs(run, state, reading=True)
    evaluation_audit.verify_claims(source)
    step = checkpoint(run, state, source["plan"], source)
    state["analysisAdmission"] = analysis_budget.build(
        source["plan"],
        source["evidence"],
        optional_failure_report=manifest.get("optionalFailureReport"),
        delivery_contract=manifest.get("deliveryContract"),
        selection=manifest["selection"],
        checkpoints=[*manifest["checkpoints"], step],
    )
