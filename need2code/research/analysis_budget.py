"""Versioned, finite analysis admission with replayable unread coverage.

Admission starts after exploration closes. Old runs freeze a single sample.
Adaptive runs seal one batch at a time, retaining all original review bindings.
"""

import json
import re
from collections import Counter

from .delivery_policy import READING_VERSIONS
from .identity import bound_hash
from .persistence import ResearchError

PROTOCOL = "research-analysis-admission-v1"
PROFILE = "bounded-core-work-v1"
COVERAGE_SELECTION = "original-coverage-v1"
MAX_UNITS = 8
MAX_CLAIMS = 1


def enabled(state):
    from . import delivery_policy

    return bool(state) and delivery_policy.enabled(state)


def _scope(hypothesis, market):
    return bound_hash({"hypothesis": hypothesis, "market": market})


def _tokens(value, *, include_han=False):
    tokens = set(re.findall(r"[a-z0-9]{3,}", value.lower())) - {
        "the",
        "and",
        "for",
        "with",
        "that",
        "this",
        "are",
        "does",
        "from",
        "have",
        "there",
        "their",
        "which",
        "what",
        "whether",
        "people",
    }
    if include_han:
        for run in re.findall(r"[\u3400-\u9fff]{2,}", value):
            tokens.update(run[i : i + 2] for i in range(len(run) - 1))
    return tokens


def build(
    plan,
    materials,
    *,
    optional_failure_report=None,
    delivery_contract=None,
    selection=None,
    checkpoints=None,
):
    """Replay the selected policy using only the authorized original corpus."""
    manifest, _ = _replay(
        plan,
        materials,
        optional_failure_report=optional_failure_report,
        delivery_contract=delivery_contract,
        selection=selection,
        checkpoints=checkpoints,
    )
    return manifest


def review_original(manifest, item, hypothesis_id):
    """Project the original question links for the already bound review.

    The full corpus and append-only attribution are verified by the caller.
    Never replace the body, issuer, method, author, URL or receipt.
    """
    for step in (manifest or {}).get("checkpoints") or ():
        if not isinstance(step, dict):
            continue
        initial = step.get("frontier", {}).get("initialScopes", {}).get(item["id"])
        if initial and hypothesis_id in initial:
            if item["hypothesisIds"][: len(initial)] != initial:
                raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
            if initial != item["hypothesisIds"]:
                return dict(item, hypothesisIds=initial)
            break
    return item


def replay_works(plan, materials, checkpoints):
    """Keep each original work key tied to exactly the bindings visible at admission."""
    from . import analysis

    initial = {}
    for step in checkpoints or []:
        marker = step.get("frontier") if isinstance(step, dict) else None
        if not isinstance(marker, dict) or "initialScopes" not in marker:
            continue
        bindings = marker["initialScopes"]
        if not isinstance(bindings, dict) or any(
            key in initial or not isinstance(ids, list) or not ids
            for key, ids in bindings.items()
        ):
            raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
        initial.update(bindings)
    if initial:
        yield from analysis.all_works(plan, materials, initial_scopes=initial)
    else:
        yield from analysis.all_works(plan, materials)


def _replay(
    plan,
    materials,
    *,
    optional_failure_report,
    delivery_contract,
    selection,
    checkpoints,
):
    """Keep the enumerated units available for this replay only."""
    if selection not in (None, COVERAGE_SELECTION, *READING_VERSIONS):
        raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
    coverage = selection == COVERAGE_SELECTION
    units = list(replay_works(plan, materials, checkpoints))
    scopes = [
        (hypothesis, market)
        for hypothesis in sorted(
            plan["hypotheses"], key=lambda item: item["importance"] != "core"
        )
        for market in plan["markets"]
    ]
    extra = {}
    if selection in READING_VERSIONS:
        from . import adaptive_reading

        chosen, reasons, extra = adaptive_reading.select(
            plan,
            materials,
            units,
            checkpoints,
            delivery_contract,
            optional_failure_report,
            selection=selection,
        )
    else:
        chosen, reasons = _legacy_selection(units, materials, scopes, coverage)
    manifest = _manifest(
        plan,
        materials,
        units,
        scopes,
        chosen,
        reasons,
        selection,
        extra,
        optional_failure_report,
        delivery_contract,
    )
    return manifest, units


def _legacy_selection(units, materials, scopes, coverage):
    originals = {item["id"]: item for item in materials}
    order = {item["id"]: index for index, item in enumerate(materials)}
    chosen: list[str] = []
    reasons: dict[str, str] = {}
    used_independence: dict[str, set[str]] = {}
    original_reads: Counter[str] = Counter()
    buckets = {}
    for hypothesis, market in scopes:
        key = _scope(hypothesis, market)
        keywords = _tokens(hypothesis["question"], include_han=coverage)
        matching = [
            unit
            for unit in units
            if unit["hypothesis"] == hypothesis and unit["market"] == market
        ]
        buckets[key] = sorted(
            matching,
            key=lambda unit: (
                -len(
                    keywords
                    & _tokens(
                        " ".join(p["quote"] for p in unit["passages"]),
                        include_han=coverage,
                    )
                ),
                order[unit["evidenceId"]],
                unit["start"],
                unit["key"],
            ),
        )
        used_independence[key] = set()
    # One opportunity for each core scope, then each supporting scope, before
    # admitting additional units. Prefer another independent source on pass 2.
    while len(chosen) < MAX_UNITS:
        added = False
        for hypothesis, market in scopes:
            scope = _scope(hypothesis, market)
            available = [unit for unit in buckets[scope] if unit["key"] not in reasons]
            if not available:
                continue
            diverse = [
                unit
                for unit in available
                if originals[unit["evidenceId"]]["independentKey"]
                not in used_independence[scope]
            ]
            pool = diverse or available
            # Keep per-scope source diversity. Within that pool, avoid spending
            # every scope's first pass on the same original. Stable ties keep
            # the lexical ranking and ultimately the frozen input order.
            unit = (
                min(pool, key=lambda u: original_reads[u["evidenceId"]])
                if coverage
                else pool[0]
            )
            original_reads[unit["evidenceId"]] += 1
            chosen.append(unit["key"])
            reasons[unit["key"]] = (
                "scope_first_lexical_window"
                if not used_independence[scope]
                else "independent_source_lexical_window"
                if diverse
                else "additional_lexical_window"
            )
            used_independence[scope].add(
                originals[unit["evidenceId"]]["independentKey"]
            )
            added = True
            if len(chosen) == MAX_UNITS:
                break
        if not added:
            break
    return chosen, reasons


def _manifest(
    plan,
    materials,
    units,
    scopes,
    chosen,
    reasons,
    selection,
    extra,
    optional_failure_report,
    delivery_contract,
):
    selected = set(chosen)
    total_counts = Counter(_scope(unit["hypothesis"], unit["market"]) for unit in units)
    admitted_counts = Counter(
        _scope(unit["hypothesis"], unit["market"])
        for unit in units
        if unit["key"] in selected
    )
    value = {
        "protocol": PROTOCOL,
        "profile": PROFILE,
        "maxUnits": MAX_UNITS,
        "maxClaimsPerUnit": MAX_CLAIMS,
        "planHash": bound_hash(plan),
        "materialsHash": bound_hash(materials),
        "materialHashes": {item["id"]: bound_hash(item) for item in materials},
        "admittedKeys": chosen,
        "totalUnits": len(units),
        "omittedUnits": len(units) - len(chosen),
        "selectionRule": "core scopes first; round robin; lexical overlap; independent sources before additional windows",
        "units": [
            {
                "key": unit["key"],
                "evidenceId": unit["evidenceId"],
                "hypothesisId": unit["hypothesis"]["id"],
                "market": unit["market"],
                "start": unit["start"],
                "sourceHash": unit["sourceHash"],
                "admitted": unit["key"] in selected,
                "reason": reasons.get(unit["key"], "outside_frozen_analysis_budget"),
            }
            for unit in units
        ],
        "scopes": [
            {
                "hypothesisId": hypothesis["id"],
                "market": market,
                "totalUnits": total_counts[_scope(hypothesis, market)],
                "admittedUnits": admitted_counts[_scope(hypothesis, market)],
                "unreadUnits": total_counts[_scope(hypothesis, market)]
                - admitted_counts[_scope(hypothesis, market)],
            }
            for hypothesis, market in scopes
        ],
        "limitations": [
            "This is bounded sampling, not exhaustive research. Unadmitted original passages remain unread and cannot establish absence of pain, demand, or counterevidence.",
            "At most one candidate claim is extracted per admitted window. This cap is not evidence that the window contains no other relevant or opposing observations.",
        ],
    }
    if selection == COVERAGE_SELECTION:
        value["selection"] = selection
        value["selectionRule"] = (
            "core scopes first, round robin, independent sources within each scope, "
            "least-read originals, then lexical overlap including Han bigrams"
        )
    if selection in READING_VERSIONS:
        value.update(extra)
    if optional_failure_report is not None:
        from . import optional_failure

        optional_failure.verify_report(optional_failure_report)
        value["optionalFailureReport"] = optional_failure_report
    if delivery_contract is not None:
        from .delivery_policy import supports

        if (
            not supports(delivery_contract, "evidenceReview")
            or optional_failure_report is None
        ):
            raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
        value["deliveryContract"] = delivery_contract
    return {**value, "manifestHash": bound_hash(value)}


def check_profile(state, manifest):
    from . import delivery_policy

    expected = (
        state["deliveryPolicy"]["config"]["analysisProfile"]
        if delivery_policy.adaptive(state)
        else None
    )
    actual = (manifest or {}).get("selection") if isinstance(manifest, dict) else None
    if (actual if actual in READING_VERSIONS else None) != expected:
        raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
    if actual in READING_VERSIONS:
        from .adaptive_reading import has_scoped_frontier
        from .prediction_review import check_steps

        check_steps(state, manifest)
        checkpoints = manifest.get("checkpoints") or []
        guided = (
            state["deliveryPolicy"]["config"].get("reviewSchedule")
            in delivery_policy.GUIDED_SCHEDULES
        )
        if any(
            isinstance(step, dict)
            and (
                ("publicPhraseCheck" in step) != (guided and "frontier" in step)
                or "publicPhraseCheck" in step
                and step["publicPhraseCheck"] is not True
            )
            for step in checkpoints
        ):
            raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
        if any(
            isinstance(c, dict) and "frontier" in c for c in checkpoints
        ) and has_scoped_frontier(checkpoints) != (
            state["deliveryPolicy"]["config"].get("reviewSchedule")
            in delivery_policy.EARLY_SCHEDULES
        ):
            raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
    if (
        actual in READING_VERSIONS
        and state["deliveryPolicy"]["config"].get("reviewLoop")
        != delivery_policy.BODY_LOOP
        and any(
            isinstance(o, dict) and "localSearch" in o
            for step in manifest.get("checkpoints") or []
            if isinstance(step, dict)
            for o in step.get("outcomes") or []
        )
    ):
        raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
    if (
        actual in READING_VERSIONS
        and any(
            isinstance(step, dict) and "frontier" in step
            for step in manifest.get("checkpoints") or []
        )
        and state["deliveryPolicy"]["config"].get("reviewLoop")
        not in delivery_policy.REVIEW_VERSIONS
    ):
        raise ResearchError("ANALYSIS_ADMISSION_CHANGED")


def verify(manifest, plan, materials, *, state=None):
    if state is not None:
        check_profile(state, manifest)
    _verified_units(manifest, plan, materials)
    return manifest


def _verified_units(manifest, plan, materials):
    if not isinstance(manifest, dict):
        raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
    expected, units = _replay(
        plan,
        materials,
        optional_failure_report=manifest.get("optionalFailureReport"),
        delivery_contract=manifest.get("deliveryContract"),
        selection=manifest.get("selection"),
        checkpoints=manifest.get("checkpoints"),
    )
    if manifest != expected:
        raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
    return units


def binding(manifest, work_key=None):
    if (
        not isinstance(manifest, dict)
        or manifest.get("protocol") != PROTOCOL
        or manifest.get("profile") not in (PROFILE, *READING_VERSIONS)
    ):
        raise ResearchError("ANALYSIS_ADMISSION_REQUIRED")
    identity = manifest["manifestHash"]
    checked = False
    if manifest["profile"] in READING_VERSIONS:
        if work_key is not None:
            identity = next(
                (r["bindingHash"] for r in manifest["rounds"] if work_key in r["keys"]),
                None,
            )
            if not identity:
                raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
        elif not manifest["stopReason"]:
            identity = manifest["rounds"][-1]["bindingHash"]
        checked = any(
            step.get("publicPhraseCheck") is True and batch["bindingHash"] == identity
            for batch, step in zip(manifest["rounds"], manifest.get("checkpoints", []))
            if isinstance(step, dict)
        )
    return {
        "protocol": PROTOCOL,
        "profile": manifest["profile"],
        "manifestHash": identity,
        **({"publicPhraseCheck": True} if checked else {}),
        **(
            {"deliveryContract": manifest["deliveryContract"]}
            if "deliveryContract" in manifest
            else {}
        ),
    }


def freeze(run, state):
    from need2code.core.models import ResearchClaimV3, ResearchProcessedEvidenceV3

    from . import agent_policy, analysis, delivery_policy
    from .collection import plan_row

    if not enabled(state) or not delivery_policy.closure_requested(state):
        raise ResearchError("ANALYSIS_ADMISSION_NOT_CLOSED")
    plan = json.loads(plan_row(run, state).data)
    materials = analysis.originals(run, state)
    failure_report = delivery_policy.optional_failure_report(run, state)
    contract = (
        state["deliveryPolicy"]["protocol"] if delivery_policy.v4(state) else None
    )
    if "analysisAdmission" in state:
        if (
            state["analysisAdmission"].get("optionalFailureReport") != failure_report
            or state["analysisAdmission"].get("deliveryContract") != contract
        ):
            raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
        return verify(state["analysisAdmission"], plan, materials, state=state)
    if (
        ResearchProcessedEvidenceV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).exists()
        or ResearchClaimV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).exists()
    ):
        raise ResearchError("ANALYSIS_ADMISSION_REQUIRES_FRESH_WORK")
    from . import adaptive_reading

    adaptive = delivery_policy.adaptive(state)
    state["analysisAdmission"] = build(
        plan,
        materials,
        optional_failure_report=failure_report,
        delivery_contract=contract,
        selection=state["deliveryPolicy"]["config"]["analysisProfile"]
        if adaptive
        else COVERAGE_SELECTION
        if agent_policy.approved_first(state)
        else None,
        checkpoints=[adaptive_reading.checkpoint(run, state, plan)]
        if adaptive
        else None,
    )
    return state["analysisAdmission"]


def advance(run, state):
    from . import adaptive_reading

    adaptive_reading.advance(run, state)


def admitted(state, plan, materials):
    if "analysisAdmission" not in state:
        return []
    manifest = state["analysisAdmission"]
    check_profile(state, manifest)
    if bound_hash(materials) == manifest.get("materialsHash"):
        units = _verified_units(manifest, plan, materials)
    else:
        # Outcome/feedback projections enumerate one original at a time. They
        # may project the sealed set but cannot silently replace its originals.
        if (
            manifest.get("planHash") != bound_hash(plan)
            or manifest.get("manifestHash")
            != bound_hash(
                {key: value for key, value in manifest.items() if key != "manifestHash"}
            )
            or any(
                manifest.get("materialHashes", {}).get(item["id"]) != bound_hash(item)
                for item in materials
            )
        ):
            raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
        units = replay_works(plan, materials, manifest.get("checkpoints"))
    by_key = {unit["key"]: unit for unit in units}
    return [by_key[key] for key in manifest["admittedKeys"] if key in by_key]


def scope_limited(source, hypothesis, market):
    manifest = source.get("analysisAdmission")
    if manifest is None:
        return False
    return any(
        item["hypothesisId"] == hypothesis["id"]
        and item["market"] == market
        and item["unreadUnits"] > 0
        for item in manifest["scopes"]
    )
