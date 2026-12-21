"""Versioned, finite analysis admission with replayable unread coverage.

Admission is frozen only after exploration closes. It is a sampling contract,
not evidence of exhaustiveness; all original materials remain in evaluation.
"""

import json
import re
from collections import Counter

from .identity import bound_hash
from .persistence import ResearchError

PROTOCOL = "research-analysis-admission-v1"
PROFILE = "bounded-core-work-v1"
MAX_UNITS = 8
MAX_CLAIMS = 1


def enabled(state):
    from . import delivery_policy

    return bool(state) and delivery_policy.enabled(state)


def _scope(hypothesis, market):
    return bound_hash({"hypothesis": hypothesis, "market": market})


def _tokens(value):
    return set(re.findall(r"[a-z0-9]{3,}", value.lower())) - {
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


def build(plan, materials, *, optional_failure_report=None, delivery_contract=None):
    """Select without looking at model outputs, stance, or review results."""
    from . import analysis

    units = list(analysis.all_works(plan, materials))
    originals = {item["id"]: item for item in materials}
    order = {item["id"]: index for index, item in enumerate(materials)}
    scopes = [
        (hypothesis, market)
        for hypothesis in sorted(
            plan["hypotheses"], key=lambda item: item["importance"] != "core"
        )
        for market in plan["markets"]
    ]
    chosen: list[str] = []
    reasons: dict[str, str] = {}
    used_independence: dict[str, set[str]] = {}
    buckets = {}
    for hypothesis, market in scopes:
        key = _scope(hypothesis, market)
        keywords = _tokens(hypothesis["question"])
        matching = [
            unit
            for unit in units
            if unit["hypothesis"] == hypothesis and unit["market"] == market
        ]
        buckets[key] = sorted(
            matching,
            key=lambda unit: (
                -len(
                    keywords & _tokens(" ".join(p["quote"] for p in unit["passages"]))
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
            unit = (diverse or available)[0]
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


def verify(manifest, plan, materials):
    if not isinstance(manifest, dict) or manifest != build(
        plan,
        materials,
        optional_failure_report=manifest.get("optionalFailureReport"),
        delivery_contract=manifest.get("deliveryContract"),
    ):
        raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
    return manifest


def binding(manifest):
    if (
        not isinstance(manifest, dict)
        or manifest.get("protocol") != PROTOCOL
        or manifest.get("profile") != PROFILE
    ):
        raise ResearchError("ANALYSIS_ADMISSION_REQUIRED")
    return {
        "protocol": PROTOCOL,
        "profile": PROFILE,
        "manifestHash": manifest["manifestHash"],
        **(
            {"deliveryContract": manifest["deliveryContract"]}
            if "deliveryContract" in manifest
            else {}
        ),
    }


def freeze(run, state):
    from need2code.core.models import ResearchClaimV3, ResearchProcessedEvidenceV3

    from . import analysis, delivery_policy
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
        return verify(state["analysisAdmission"], plan, materials)
    if (
        ResearchProcessedEvidenceV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).exists()
        or ResearchClaimV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).exists()
    ):
        raise ResearchError("ANALYSIS_ADMISSION_REQUIRES_FRESH_WORK")
    state["analysisAdmission"] = build(
        plan,
        materials,
        optional_failure_report=failure_report,
        delivery_contract=contract,
    )
    return state["analysisAdmission"]


def admitted(state, plan, materials):
    from . import analysis

    if "analysisAdmission" not in state:
        return []
    manifest = state["analysisAdmission"]
    if bound_hash(materials) == manifest.get("materialsHash"):
        verify(manifest, plan, materials)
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
    by_key = {unit["key"]: unit for unit in analysis.all_works(plan, materials)}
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
