"""Auditable priorities over legal research actions, never new authority.

``rank`` is a pure policy used by offline replay and the production builder.
Its scores are ordinal heuristics, not probabilities, realized information
gain, or evidence that a research question has been answered.
"""

import json
from collections import Counter
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .agent_contracts import ActionCandidate
from .identity import bound_hash
from .investigation_calibration import Weights, normalize_profile, selected_profile

PROTOCOL = "research-investigation-v1"
CYCLE_PROTOCOL = "research-investigation-cycle-v1"
MAX_MATERIALS = 256
MAX_TASKS = 1024
MAX_RECORD_CHARS = 256 * 1024


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Gap(Contract):
    id: str = Field(min_length=1)
    kind: Literal[
        "audience",
        "pain_intensity",
        "counterevidence",
        "alternatives",
        "switching_cost",
        "market_difference",
        "payment_behavior",
    ]


class Scope(Contract):
    key: str = Field(min_length=1)
    hypothesis_id: str = Field(min_length=1)
    core: bool = False
    open_gaps: list[Gap] = Field(default_factory=list)
    unknown_gap_ids: list[str] = Field(default_factory=list)
    reviewed_refs: list[str] = Field(default_factory=list)
    evidence_balance: Literal[
        "unknown",
        "support_observed",
        "oppose_observed",
        "context_observed",
        "support_and_oppose",
    ] = "unknown"
    pending_analysis: bool = False
    pending_review: bool = False
    direct_feedback_missing: bool = False
    truncated: bool = False


class Signal(Contract):
    scope_keys: list[str] = Field(default_factory=list)
    source_id: str | None = None
    source_seen: bool | None = None
    has_other_source: bool = False
    duplicate_original: bool = False
    prior_failure: bool = False
    original_available: bool = False


_GAINS = {
    "investigate": (
        "investigate_approved_question",
        "after_one_mission_segment_then_reassess",
    ),
    "collect_page": (
        "inspect_approved_source",
        "after_one_authorized_page_then_reassess",
    ),
    "analyze": (
        "interpret_existing_original",
        "after_assigned_passages_then_require_review",
    ),
    "semantic": ("verify_claim_grounding", "after_assigned_claim_review"),
    "fidelity": ("verify_original_quotation", "after_assigned_quotation_review"),
    "evaluate_draft": (
        "assess_unresolved_gaps",
        "after_scope_draft_then_require_review",
    ),
    "evaluate_review": ("verify_gap_judgments", "after_scope_review_then_reassess"),
    "request_input": ("request_missing_user_evidence", "wait_for_explicit_user_input"),
    "propose_revision": ("request_plan_revision", "wait_for_explicit_plan_approval"),
    "transition": (
        "advance_existing_research_stage",
        "at_next_existing_stage_boundary",
    ),
    "stage_step": ("complete_existing_stage_unit", "at_existing_domain_boundary"),
}
_BASE = {
    "investigate": 20,
    "collect_page": 15,
    "analyze": 25,
    "semantic": 35,
    "fidelity": 35,
    "evaluate_draft": 25,
    "evaluate_review": 35,
    "request_input": 5,
    "propose_revision": 5,
    "transition": 10,
    "stage_step": 10,
}


def rank(
    candidates,
    scopes,
    signals,
    *,
    tools_runtime=False,
    truncated=False,
    cycle=False,
    profile=None,
):
    """Rank normalized, trusted facts; this function performs no reads or writes.

    The caller must supply only legal candidates and independently authorized,
    audited scope facts. The production entry point is ``build`` below. ``cycle``
    opts new runs into finishing available originals before further collection;
    its absent/false form preserves the original frozen ranking and hash.
    """
    selected = normalize_profile(profile) if profile is not None else None
    weights = selected["weights"] if selected else Weights().model_dump()
    profile_ref = {"policy_profile_hash": selected["profile_hash"]} if selected else {}
    choices = [ActionCandidate.model_validate(item).model_dump() for item in candidates]
    groups = [Scope.model_validate(item).model_dump() for item in scopes]
    keyed = {item["key"]: item for item in groups}
    if len(keyed) != len(groups) or len({item["id"] for item in choices}) != len(
        choices
    ):
        raise ValueError("Duplicate investigation identity")
    if not isinstance(signals, dict) or set(signals) != {
        item["id"] for item in choices
    }:
        raise ValueError(
            "Investigation signals must cover exactly the legal candidates"
        )
    facts = {
        key: Signal.model_validate(signals[key]).model_dump() for key in sorted(signals)
    }
    if any(type(flag) is not bool for flag in (tools_runtime, truncated, cycle)):
        raise ValueError("Investigation flags must be booleans")
    assessments = []
    for candidate in choices:
        signal = facts[candidate["id"]]
        if not set(signal["scope_keys"]) <= keyed.keys():
            raise ValueError("Unknown investigation scope")
        matched = [keyed[key] for key in sorted(set(signal["scope_keys"]))]
        own_gaps = set(candidate["gap_ids"])
        unresolved = {
            gap["id"]
            for group in matched
            for gap in group["open_gaps"]
            if gap["id"] in own_gaps
        }
        unknown = {
            key
            for group in matched
            for key in group["unknown_gap_ids"]
            if key in own_gaps
        }
        core = any(
            group["core"] and any(gap["id"] in unresolved for gap in group["open_gaps"])
            for group in matched
        )
        priority, reasons, uncertainty = _BASE[candidate["kind"]], [], []
        if unresolved:
            priority += 40 if core else 20
            reasons.append("core_open_gap" if core else "open_gap")
        elif unknown:
            priority += 5
            reasons.append("gap_status_unknown")
        if not unresolved:
            uncertainty.append("gap_resolution_not_established")
        counter = any(
            group["evidence_balance"] == "support_observed"
            and any(
                gap["kind"] == "counterevidence" and gap["id"] in unresolved
                for gap in group["open_gaps"]
            )
            for group in matched
        )
        if counter:
            priority += weights["counterevidence_bonus"]
            reasons.append("counterevidence_gap")
        if any(group["evidence_balance"] == "support_and_oppose" for group in matched):
            priority += weights["disagreement_bonus"]
            reasons.append("unresolved_disagreement")
        kind = candidate["kind"]
        gain, stop = _GAINS[kind]
        if kind == "collect_page":
            if signal["source_seen"] is False and signal["has_other_source"]:
                priority += weights["source_diversity_bonus"]
                reasons.append("broaden_source_channel")
                gain = "seek_additional_source_perspective"
                uncertainty.append("channel_diversity_is_not_independent_support")
            elif signal["source_seen"] is True:
                reasons.append("source_channel_already_observed")
            else:
                uncertainty.append("source_coverage_unknown")
            if signal["duplicate_original"]:
                priority -= weights["duplicate_collection_penalty"]
                reasons.append("original_already_available")
            if signal["prior_failure"]:
                priority -= weights["source_failure_penalty"]
                reasons.append("prior_source_failure")
            uncertainty.append("new_page_may_add_no_verified_information")
        elif kind == "analyze":
            reasons.append("use_existing_original")
            if signal["duplicate_original"]:
                priority -= 20
                reasons.append("overlapping_original_content")
        elif kind in {"semantic", "fidelity", "evaluate_review"}:
            reasons.append("complete_required_verification")
        elif kind == "transition" and (
            any(
                group["pending_analysis"] or group["pending_review"]
                for group in matched
            )
            or signal["original_available"]
            and (truncated or any(group["truncated"] for group in matched))
        ):
            priority += 120
            reasons.append("process_available_evidence_first")
            gain = "process_existing_originals_before_requesting_more"
        elif kind == "request_input" and any(
            group["direct_feedback_missing"] for group in matched
        ):
            priority += 50
            reasons.append("direct_user_evidence_required")
        elif kind == "propose_revision":
            reasons.append("new_scope_requires_approval")
        if cycle and kind in {"analyze", "semantic", "fidelity"}:
            # Distinct prerequisite tiers, above every legacy ordinal score.
            # Only current legal work receives this preference: a pending flag
            # or an isolated technical failure cannot create a blocking action.
            if kind == "analyze":
                priority += 200
                reasons.append("cycle_analyze_available_original")
            else:
                priority += 400
                reasons.append("cycle_verify_before_redispatch")
        if not reasons:
            reasons.append("existing_domain_prerequisite")
        if truncated or any(group["truncated"] for group in matched):
            uncertainty.append("bounded_observation")
        cost = {
            "model_calls_min": 2
            if kind == "collect_page" and tools_runtime
            else 1
            if candidate["budget"] == "model"
            else 0,
            "source_pages_min": 1 if kind == "collect_page" else 0,
            "availability": "lower_bound",
        }
        assessments.append(
            {
                "candidate_id": candidate["id"],
                **profile_ref,
                "priority": max(0, priority),
                "target_gap_ids": sorted(unresolved or unknown),
                "scope_keys": sorted(set(signal["scope_keys"])),
                "expected_gain": gain,
                "stop_condition": stop,
                "reasons": sorted(set(reasons)),
                "evidence_refs": sorted(
                    {ref for group in matched for ref in group["reviewed_refs"]}
                ),
                "cost": cost,
                "uncertainty": sorted(set(uncertainty)),
            }
        )
    assessments.sort(
        key=lambda item: (
            -item["priority"],
            item["cost"]["model_calls_min"] + item["cost"]["source_pages_min"],
            item["candidate_id"],
        )
    )
    for index, item in enumerate(assessments, 1):
        item["rank"] = index
    highest = assessments[0]["priority"] if assessments else None
    return {
        "protocol": PROTOCOL,
        **({"policy_profile": selected} if selected else {}),
        **({"cycle": CYCLE_PROTOCOL} if cycle else {}),
        "basis_hash": bound_hash(
            {
                "protocol": PROTOCOL,
                **profile_ref,
                **({"cycle": CYCLE_PROTOCOL} if cycle else {}),
                "candidates": sorted(choices, key=lambda item: item["id"]),
                "scopes": sorted(groups, key=lambda item: item["key"]),
                "signals": facts,
                "tools_runtime": tools_runtime,
                "truncated": truncated,
            }
        ),
        "eligible_ids": [
            item["candidate_id"] for item in assessments if item["priority"] == highest
        ],
        "ordered_ids": [item["candidate_id"] for item in assessments],
        "assessments": assessments,
        "truncated": truncated or any(group["truncated"] for group in groups),
    }


def _scope_key(hypothesis, language, region):
    from .analysis import region as normalize

    return bound_hash([hypothesis, language, normalize(region)])


def _same_scope(item, hypothesis, language, region):
    from .analysis import region as normalize

    return (
        hypothesis in item["hypothesisIds"]
        and item.get("language") == language
        and (
            not region
            or item.get("metadata", {}).get("marketVerified") is True
            and normalize(item.get("market")) == normalize(region)
        )
    )


def _records(run, state, *, full_corpus=False):
    from django.db.models import Count, Sum
    from django.db.models.functions import Length

    from need2code.core.models import ResearchEvidence, ResearchTask

    from . import agent_observation
    from .access import authorize_evidence
    from .reads import evidence_data

    if full_corpus:
        reasons: set[str] = set()
        materials = agent_observation.corpus_materials(run, state, reasons)
        task_query = ResearchTask.objects.filter(
            runId=run, revision=state["revision"]
        ).annotate(priority_size=Length("spec"))
        totals = task_query.aggregate(count=Count("pk"), chars=Sum("priority_size"))
        if totals["count"] > 10000 or (totals["chars"] or 0) > 16 * 1024 * 1024:
            from .persistence import ResearchError

            raise ResearchError("AGENT_OBSERVATION_LIMIT", 413)
        truncated = (
            bool(reasons)
            or task_query.filter(priority_size__gt=MAX_RECORD_CHARS).exists()
        )
        tasks = list(
            task_query.filter(priority_size__lte=MAX_RECORD_CHARS).order_by(
                "createdAt", "id"
            )
        )
        return materials, tasks, truncated

    query = ResearchEvidence.objects.filter(
        runId=run, revision=state["revision"]
    ).annotate(priority_size=Length("data") + Length("hypothesisIds"))
    truncated = query.filter(priority_size__gt=MAX_RECORD_CHARS).exists()
    rows = list(
        query.filter(priority_size__lte=MAX_RECORD_CHARS).order_by("createdAt", "id")[
            : MAX_MATERIALS + 1
        ]
    )
    truncated |= len(rows) > MAX_MATERIALS
    # Include the feedback's exact material window even if larger, earlier
    # records filled the metadata window. Every finding/count dependency must
    # remain visible to permanent-deletion traversal in the frozen strategy.
    feedback_rows = agent_observation._window(
        ResearchEvidence.objects.filter(runId=run, revision=state["revision"]).order_by(
            "createdAt", "id"
        ),
        "data",
        agent_observation.MAX_MATERIALS,
        set(),
        "materials",
        extra=("hypothesisIds", "dedupeKey", "contentHash", "independentKey"),
    )
    bound_rows = {row.pk: row for row in [*rows[:MAX_MATERIALS], *feedback_rows]}
    materials = []
    for row in bound_rows.values():
        item = evidence_data(row)
        if item.get("purged") or any(
            item.get("metadata", {}).get(key) is True
            for key in ("excluded", "deleted", "superseded")
        ):
            continue
        materials.append(item)
    authorize_evidence(run.projectId.userId_id, run.projectId_id, materials)
    task_query = ResearchTask.objects.filter(
        runId=run, revision=state["revision"]
    ).annotate(priority_size=Length("spec"))
    truncated |= task_query.filter(priority_size__gt=MAX_RECORD_CHARS).exists()
    tasks = list(
        task_query.filter(priority_size__lte=MAX_RECORD_CHARS).order_by(
            "createdAt", "id"
        )[: MAX_TASKS + 1]
    )
    truncated |= len(tasks) > MAX_TASKS
    return materials, tasks[:MAX_TASKS], truncated


def build(run, state, candidates, feedback=None, *, full_corpus=False):
    """Rebuild only from owned, authorized, currently audited domain records."""
    from . import agent_observation, collection, context_tools, controller, evaluation
    from .persistence import ResearchError
    from .plans import parse_plan

    try:
        current = controller.recovery_candidates(run, state)
        if len({item["id"] for item in candidates}) != len(candidates) or any(
            item not in current for item in candidates
        ):
            raise ResearchError("AGENT_INVESTIGATION_STALE")
        plan_row = collection.plan_row(run, state)
        plan = parse_plan(json.loads(plan_row.data))
        observed = agent_observation.build(run, state, full_corpus=full_corpus)
        if feedback is not None and bound_hash(feedback) != bound_hash(observed):
            raise ResearchError("AGENT_INVESTIGATION_STALE")
        materials, tasks, truncated = _records(run, state, full_corpus=full_corpus)
        # Raw survey presence does not establish relevance to this hypothesis.
        # Only references already replayed by the feedback audit may lower the
        # priority of requesting verified direct feedback.
        from need2code.core.models import ResearchClaimV3

        reviewed_refs = {
            item["ref"] for group in observed["scopes"] for item in group["findings"]
        }
        reviewed_claim_ids = {ref.rsplit(":", 1)[0] for ref in reviewed_refs}
        direct_refs = {}
        material_ids = {
            item["id"]
            for item in materials
            if item.get("kind") == "survey"
            or item.get("metadata", {}).get("directFeedbackVerified") is True
        }
        for row in ResearchClaimV3.objects.filter(
            runId=run.pk, revision=state["revision"], pk__in=reviewed_claim_ids
        ):
            for item in evaluation.observations([row]):
                if (
                    item["ref"] in reviewed_refs
                    and item["citation"]["evidenceId"] in material_ids
                    and item["hypothesisFit"] == "direct"
                ):
                    direct_refs[item["ref"]] = item["citation"]["evidenceId"]
        hypotheses = {item["id"]: item for item in plan["hypotheses"]}
        scopes, scope_materials = [], {}
        for group in observed["scopes"]:
            hypothesis = hypotheses[group["hypothesis_id"]]
            key = _scope_key(group["hypothesis_id"], group["language"], group["region"])
            selected = [
                item
                for item in materials
                if _same_scope(
                    item, group["hypothesis_id"], group["language"], group["region"]
                )
            ]
            scope_materials[key] = selected
            scopes.append(
                {
                    "key": key,
                    "hypothesis_id": group["hypothesis_id"],
                    "core": hypothesis["importance"] == "core",
                    "open_gaps": [
                        {"id": gap["id"], "kind": gap["kind"]}
                        for gap in group["gaps"]
                        if gap["status"] == "open"
                    ],
                    "unknown_gap_ids": [
                        gap["id"] for gap in group["gaps"] if gap["status"] != "open"
                    ],
                    "reviewed_refs": [item["ref"] for item in group["findings"]],
                    "evidence_balance": group["evidence_balance"],
                    "pending_analysis": bool(group["pending_units"]),
                    "pending_review": bool(group["pending_claims"]),
                    "direct_feedback_missing": hypothesis["requiresDirectFeedback"]
                    and not any(
                        item["ref"] in direct_refs for item in group["findings"]
                    ),
                    "truncated": group["truncated"] or truncated,
                }
            )
        specs = {}
        for task in tasks:
            spec = parse_plan({**plan, "tasks": [json.loads(task.spec)]})["tasks"][0]
            specs[task.pk] = (task, spec)
        signals = {}
        by_id = {item["id"]: item for item in materials}
        works = {}
        if any(item["kind"] == "analyze" for item in candidates):
            from . import analysis

            wanted = {item["ref"] for item in candidates if item["kind"] == "analyze"}
            works = {
                item["key"]: item
                for item in analysis.works(run, state, plan, materials)
                if item["key"] in wanted
            }
        hashes = Counter(
            item.get("contentHash") for item in materials if item.get("contentHash")
        )
        for candidate in candidates:
            own_gaps = set(candidate["gap_ids"])
            groups = [
                group
                for group in scopes
                if candidate["kind"] == "transition"
                or own_gaps
                & (
                    {item["id"] for item in group["open_gaps"]}
                    | set(group["unknown_gap_ids"])
                )
            ]
            keys = [group["key"] for group in groups]
            signal = Signal(scope_keys=keys).model_dump()
            matched = {
                item["id"]: item for key in keys for item in scope_materials[key]
            }.values()
            if candidate["kind"] == "transition":
                signal["original_available"] = any(
                    item.get("kind") != "search_snippet" for item in matched
                )
            if candidate["kind"] == "collect_page":
                if candidate["ref"] not in specs:
                    # A bounded history may omit the live candidate's task.
                    from need2code.core.models import ResearchTask

                    task = ResearchTask.objects.get(
                        pk=candidate["ref"], runId=run, revision=state["revision"]
                    )
                    specs[task.pk] = (
                        task,
                        parse_plan({**plan, "tasks": [json.loads(task.spec)]})["tasks"][
                            0
                        ],
                    )
                task, spec = specs[candidate["ref"]]
                channels = {
                    item["sourceId"]
                    for item in matched
                    if item.get("kind") != "search_snippet"
                }
                existing = [
                    item
                    for item in matched
                    if spec.get("url")
                    and item.get("url") == spec["url"]
                    and item.get("kind") != "search_snippet"
                ]
                signal.update(
                    source_id=spec["sourceId"],
                    source_seen=True
                    if spec["sourceId"] in channels
                    else None
                    if truncated
                    else False,
                    has_other_source=bool(channels - {spec["sourceId"]}),
                    duplicate_original=bool(existing),
                    original_available=bool(existing),
                    prior_failure=any(
                        previous.status == "failed"
                        and old["sourceId"] == spec["sourceId"]
                        and set(old["hypothesisIds"]) & set(spec["hypothesisIds"])
                        and old["language"] == spec["language"]
                        and _scope_key("x", old["language"], old.get("region"))
                        == _scope_key("x", spec["language"], spec.get("region"))
                        for previous, old in specs.values()
                    ),
                )
            elif candidate["kind"] == "analyze" and candidate["ref"] in works:
                item = by_id[works[candidate["ref"]]["evidenceId"]]
                signal.update(
                    source_id=item["sourceId"],
                    original_available=True,
                    duplicate_original=hashes[item.get("contentHash")] > 1,
                )
            signals[candidate["id"]] = signal
        result = rank(
            candidates,
            scopes,
            signals,
            tools_runtime=state.get("agentControl", {}).get("runtime") == "tools",
            truncated=truncated or observed["truncated"],
            cycle=state.get("agentControl", {}).get("cycle") == CYCLE_PROTOCOL,
            profile=selected_profile(state),
        )
        # Hash all consulted identities but expose no raw task query, original
        # prose, unreviewed claim, credential, or private metadata in priorities.
        result["basis_hash"] = bound_hash(
            [
                result["basis_hash"],
                {
                    "ownerId": run.projectId.userId_id,
                    "projectId": run.projectId_id,
                    "runId": run.pk,
                    "revision": state["revision"],
                    "planVersion": state["planVersion"],
                    "stage": run.currentStage,
                },
                plan_row.data,
                observed,
                sorted([item["id"], bound_hash(item)] for item in materials),
                sorted([task.pk, task.spec, task.status] for task, _ in specs.values()),
            ]
        )
        if full_corpus:
            from . import evidence_corpus

            result["corpus_protocol"] = "research-coordinator-corpus-v1"
            result["basis_hash"] = bound_hash(
                [result["basis_hash"], result["corpus_protocol"]]
            )
            result["dependencies"] = evidence_corpus.dependencies(run, materials)
        else:
            result["dependencies"] = context_tools._dependencies(run, materials)
        return result
    except (KeyError, ValueError, TypeError, AttributeError, ValidationError):
        raise ResearchError("AGENT_INVESTIGATION_STALE") from None


def select_batch(strategy, candidate_ids, *, seed_id, limit):
    """Choose legal siblings with scope diversity before repeated coverage."""
    if type(limit) is not int or not 1 <= limit <= 4:
        raise ValueError("Invalid investigation batch limit")
    allowed = set(candidate_ids)
    indexed = {item["candidate_id"]: item for item in strategy["assessments"]}
    if seed_id not in allowed or not allowed <= indexed.keys():
        raise ValueError("Unknown investigation candidate")
    selected, seen = [seed_id], set(indexed[seed_id]["scope_keys"])
    pending = [
        key for key in strategy["ordered_ids"] if key in allowed and key != seed_id
    ]
    while pending and len(selected) < limit:
        # Respect the best remaining priority tier; diversify only within it.
        best = max(indexed[key]["priority"] for key in pending)
        same = [key for key in pending if indexed[key]["priority"] == best]
        key = next(
            (key for key in same if set(indexed[key]["scope_keys"]) - seen), same[0]
        )
        selected.append(key)
        seen.update(indexed[key]["scope_keys"])
        pending.remove(key)
    return selected
