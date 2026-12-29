"""Bounded, deterministic feedback from current authorized, committed records.

This is a read projection, not a new evidence or authorization policy. A review
must replay through evaluation_audit before any of its prose can be a finding.
Window counts describe work only; absence in this window never proves absence.
"""

import json
from itertools import islice
from typing import Any

from django.db.models import Count, Expression, Sum
from django.db.models.functions import Length

from need2code.core.models import (
    AgentStep,
    ResearchClaimV3,
    ResearchEvidence,
    ResearchGapV3,
    ResearchProcessedEvidenceV3,
    ResearchTask,
)

from . import (
    agent_actions,
    analysis,
    analysis_budget,
    approval,
    collection,
    evaluation,
    evaluation_audit,
    prediction_assessment,
)
from .access import authorize_evidence
from .agent_contracts import CorpusResearchFeedback, ResearchFeedback
from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError
from .plans import parse_plan
from .reads import evidence_data
from .session_store import MESSAGE_TOOL, SESSION_TOOL, TURN_TOOL

MAX_MATERIALS = 32
MAX_CLAIMS = 96
MAX_WORKS = 512
MAX_SCOPES = 24
MAX_STEP_SCAN = 24
MAX_RECORD_CHARS = 65536
MAX_STEP_CHARS = 262144
MAX_FEEDBACK_BYTES = 65536
MAX_OBSERVATION_BYTES = 262144
MAX_CORPUS_CLAIMS = 10000
MAX_CORPUS_CLAIM_CHARS = 16 * 1024 * 1024
MAX_CORPUS_WORKS = 50000


def _window(query, field, limit, reasons, reason, *, size=MAX_RECORD_CHARS, extra=()):
    """Size-filter in SQL before loading text; one sentinel, no COUNT queries."""
    length: Expression = Length(field)
    for name in extra:
        length += Length(name)
    sized = query.annotate(observation_size=length)
    if sized.filter(observation_size__gt=size).exists():
        reasons.add(reason)
    rows = list(sized.filter(observation_size__lte=size)[: limit + 1])
    if len(rows) > limit:
        reasons.add(reason)
    return rows[:limit]


def _scope(hypothesis, language, region):
    return hypothesis, language, analysis.region(region)


def _clip(value, limit, reasons):
    if len(value) > limit:
        reasons.add("text")
    return value[:limit]


def _reviewed(rows, material, plan, state, processed, admission_materials=None):
    """Reuse the existing full identity/quotation/review replay, without I/O."""
    claims = [{"id": row.pk, "data": json.loads(row.data)} for row in rows]
    observations = evaluation.observations(rows)
    failures = [
        {
            "claimId": entry["id"],
            "hypothesisId": entry["data"]["hypothesisId"],
            "phase": key,
            "errorCode": entry["data"][key]["errorCode"],
        }
        for entry in claims
        for key in ("semanticReview", "quoteFidelity")
        if entry["data"][key].get("status") == "technical_failed"
    ]
    source = {
        "plan": plan,
        "evidence": [material],
        "processedKeys": sorted(processed),
        "claims": claims,
        "observations": observations,
        "technicalReviewFailures": failures,
        "corrections": state.get("corrections", []),
    }
    if state.get("propositionReview") == prediction_assessment.RELATIVE:
        source["propositionReview"] = state["propositionReview"]
    if analysis_budget.enabled(state):
        source["analysisAdmission"] = state.get("analysisAdmission")
        if (
            source["analysisAdmission"]
            and "optionalFailureReport" in source["analysisAdmission"]
        ):
            source["optionalFailureReport"] = source["analysisAdmission"][
                "optionalFailureReport"
            ]
        evaluation_audit.verify_claims(source, admission_materials=admission_materials)
    else:
        evaluation_audit.verify_claims(source)
    return observations, {failure["claimId"] for failure in failures}


def _audit_group(rows, material, plan, state, processed, admission_materials=None):
    # Replay all claims for an original together. A malformed claim is isolated
    # by splitting the bounded group, so it cannot hide other valid findings.
    try:
        observations, failures = _reviewed(
            rows, material, plan, state, processed, admission_materials
        )
    except (ResearchError, KeyError, TypeError, ValueError, AttributeError):
        if len(rows) == 1:
            yield rows[0], "invalid_claims", []
        else:
            middle = len(rows) // 2
            yield from _audit_group(
                rows[:middle], material, plan, state, processed, admission_materials
            )
            yield from _audit_group(
                rows[middle:], material, plan, state, processed, admission_materials
            )
        return
    for row in rows:
        yield (
            row,
            "technical_failures" if row.pk in failures else "reviewed_claims",
            [item for item in observations if item["claimId"] == row.pk],
        )


def _recent(run, state, plan_row, materials, reasons):
    rows = _window(
        AgentStep.objects.filter(
            runId=run,
            status__in=("completed", "failed"),
            completedAt__isnull=False,
        )
        .exclude(
            tool__in=(
                "research_agent_decision",
                "research_parallel",
                SESSION_TOOL,
                TURN_TOOL,
                MESSAGE_TOOL,
            )
        )
        .order_by("-sequence", "id")
        .only("id", "input", "output", "status"),
        "input",
        MAX_STEP_SCAN,
        reasons,
        "steps",
        size=MAX_STEP_CHARS,
        extra=("output",),
    )
    tasks = None
    result = []
    for row in rows:
        try:
            work = json.loads(row.input)
            output = json.loads(row.output or "{}")
            context, identity = work["context"], work["identity"]
            if (
                work["protocol"] != "python-foreground-v1"
                or work["runId"] != run.pk
                or work["ownerId"] != run.projectId.userId_id
                or work["revision"] != state["revision"]
                or identity["planVersion"] != state["planVersion"]
                or identity
                != {
                    "protocol": work["protocol"],
                    "runId": run.pk,
                    "revision": state["revision"],
                    "stage": work["stage"],
                    "round": identity["round"],
                    "planVersion": state["planVersion"],
                    "input": context,
                }
                or work["logicalTaskKey"] != bound_hash(identity)
                or work["requestSha256"] != text_hash(stringify(work["request"]))
                or output.get("revision") != state["revision"]
                or output.get("workHash") != bound_hash(work)
                or row.status == "failed"
                and output.get("isolated") is not True
            ):
                continue
            kind = work.get("agentAction", {}).get("candidate", {}).get("kind")
            if kind not in {
                "collect_page",
                "analyze",
                "semantic",
                "fidelity",
                "transition",
            }:
                continue
            task_status = "unknown"
            if context.get("protocol") == collection.PROTOCOL:
                if context["planId"] != plan_row.pk or context["planHash"] != text_hash(
                    plan_row.data
                ):
                    continue
                if context.get("taskId"):
                    if tasks is None:
                        # Fetch only task identities referenced by the bounded step window.
                        ids = []
                        for item in rows:
                            try:
                                ids.append(
                                    json.loads(item.input)["context"].get("taskId")
                                )
                            except (ValueError, KeyError, TypeError):
                                pass
                        tasks = {
                            task.pk: task
                            for task in ResearchTask.objects.filter(
                                runId=run,
                                revision=state["revision"],
                                pk__in=ids,
                            )
                            .annotate(spec_size=Length("spec"))
                            .filter(spec_size__lte=MAX_RECORD_CHARS)
                            .only("id", "spec", "status")
                        }
                    task = tasks.get(context["taskId"])
                    if not task or text_hash(task.spec) != context["specHash"]:
                        continue
                    parse_plan(
                        {**json.loads(plan_row.data), "tasks": [json.loads(task.spec)]}
                    )
                    if task.status in {"pending", "completed", "failed"}:
                        task_status = task.status
            elif context.get("protocol") == analysis.PROTOCOL:
                if bound_hash(context["plan"]) != bound_hash(
                    json.loads(plan_row.data)
                ) or context.get("corrections", []) != state.get("corrections", []):
                    continue
                used = (
                    [context["material"]]
                    if context["phase"] == "analysis"
                    else context.get("materials", [])
                )
                if any(
                    bound_hash(materials.get(item["id"])) != bound_hash(item)
                    for item in used
                ):
                    continue
            else:
                continue
            if len(row.pk) > 160:
                reasons.add("text")
                continue
            result.append(
                {
                    "step_id": row.pk,
                    "kind": kind,
                    "status": "committed"
                    if row.status == "completed"
                    else "isolated_failure",
                    "current_task_status": task_status,
                }
            )
            if len(result) == 6:
                if row != rows[-1]:
                    reasons.add("steps")
                break
        except (KeyError, TypeError, ValueError, AttributeError, ResearchError):
            # Malformed or obsolete records cannot establish a committed result.
            continue
    return result


def corpus_materials(run, state, reasons):
    """Read the complete authorized corpus under a pre-hydration storage budget.

    This is server-side input, never a model prompt. Both the coordinator and
    its priority projection use the same corpus so deletion dependencies cannot
    disappear between the findings and the policy that consumes them.
    """
    from . import evidence_corpus

    if evidence_corpus.coverage(run, state)["truncationReasons"]:
        reasons.add("materials")
    return [
        item
        for batch in evidence_corpus.iter_authorized_batches(run, state)
        for item in batch
    ]


def _corpus_claims(run, state, scopes, reasons):
    query = ResearchClaimV3.objects.filter(
        runId=run.pk,
        revision=state["revision"],
        hypothesisId__in=[key[0] for key in scopes],
    ).annotate(observation_size=Length("data"))
    totals = query.aggregate(count=Count("pk"), chars=Sum("observation_size"))
    if (
        totals["count"] > MAX_CORPUS_CLAIMS
        or (totals["chars"] or 0) > MAX_CORPUS_CLAIM_CHARS
    ):
        # A capacity failure is not a zero-claim finding. No scheduler decision
        # may be made from a silently incomplete scan.
        raise ResearchError("AGENT_OBSERVATION_LIMIT", 413)
    if query.filter(observation_size__gt=MAX_RECORD_CHARS).exists():
        reasons.add("claims")
    return list(
        query.filter(observation_size__lte=MAX_RECORD_CHARS)
        .order_by("createdAt", "id")
        .only("id", "hypothesisId", "language", "region", "data")
    )


def _select_findings(scopes, reasons):
    """Bound disclosure after scanning, preserving opposing roles and scopes."""
    # Each scope retained at most four candidates while scanning. Favor scopes
    # with actual opposition, then distribute the global sixteen slots fairly.
    groups = sorted(
        scopes.values(),
        key=lambda group: (
            not any(item["role"] == "oppose" for item in group["findings"]),
            group["hypothesis_id"],
            group["language"],
            group["region"],
        ),
    )
    selected: dict[int, list[dict[str, Any]]] = {id(group): [] for group in groups}
    remaining = 16
    for ordinal in range(4):
        for group in groups:
            if len(group["findings"]) <= ordinal:
                continue
            if remaining:
                selected[id(group)].append(group["findings"][ordinal])
                remaining -= 1
            else:
                reasons.add("findings")
                group["truncated"] = True
    for group in groups:
        group["findings"] = selected[id(group)]


def _retain_finding(scope, finding, reasons, direct_refs):
    pool = [*scope["findings"], finding]
    role_order = {"oppose": 0, "support": 1, "context": 2}
    pool.sort(
        key=lambda item: (
            role_order[item["role"]],
            item["ref"] not in direct_refs,
            item["ref"],
        )
    )
    # Reserve a representative for every observed role before filling extras.
    first: list[dict[str, Any]] = []
    for item in pool:
        if item["role"] not in {entry["role"] for entry in first}:
            first.append(item)
    chosen = [*first, *[item for item in pool if item not in first]][:4]
    if len(pool) > 4:
        reasons.add("findings")
        scope["truncated"] = True
    scope["findings"] = chosen


def build(run, state, *, full_corpus=False):
    agent_actions._authorize_run(run, state)
    plan_row = collection.plan_row(run, state)
    plan = parse_plan(json.loads(plan_row.data))
    reasons = set()
    scopes: dict[tuple[str, str, str], dict[str, Any]] = {}
    for hypothesis in sorted(plan["hypotheses"], key=lambda h: h["id"]):
        for market in sorted(
            plan["markets"],
            key=lambda m: (m["language"], analysis.region(m.get("region"))),
        ):
            if len(scopes) >= MAX_SCOPES:
                reasons.add("scopes")
                continue
            if len(hypothesis["id"]) > 160 or len(market.get("region", "")) > 120:
                reasons.add("text")
                continue  # Do not truncate identities into ambiguous scopes.
            scopes[
                _scope(hypothesis["id"], market["language"], market.get("region"))
            ] = {
                "hypothesis_id": hypothesis["id"],
                "question": _clip(hypothesis["question"], 240, reasons),
                "language": market["language"],
                "region": market.get("region", ""),
                "analyzed_units": 0,
                "pending_units": 0,
                "analysis_status": "unknown",
                "reviewed_claims": 0,
                "pending_claims": 0,
                "invalid_claims": 0,
                "technical_failures": 0,
                "review_status": "unknown",
                "evidence_balance": "unknown",
                "findings": [],
                "gaps": [],
                "truncated": len(hypothesis["question"]) > 240,
            }

    rows = (
        []
        if full_corpus
        else _window(
            ResearchEvidence.objects.filter(runId=run, revision=state["revision"])
            .order_by("createdAt", "id")
            .only(
                "id",
                "data",
                "dedupeKey",
                "contentHash",
                "independentKey",
                "hypothesisIds",
            ),
            "data",
            MAX_MATERIALS,
            reasons,
            "materials",
            extra=("hypothesisIds", "dedupeKey", "contentHash", "independentKey"),
        )
    )
    materials = corpus_materials(run, state, reasons) if full_corpus else []
    for row in rows:
        item = evidence_data(row)
        if item.get("purged") or any(
            item.get("metadata", {}).get(key) is True
            for key in ("excluded", "deleted", "superseded")
        ):
            continue
        materials.append(item)
    if not full_corpus:
        authorize_evidence(run.projectId.userId_id, run.projectId_id, materials)
    admission_materials = None
    if analysis_budget.enabled(state) and state.get("analysisAdmission"):
        admission_materials = (
            materials if full_corpus else corpus_materials(run, state, reasons)
        )
        analysis_budget.verify(
            state["analysisAdmission"], plan, admission_materials, state=state
        )
    by_id = {item["id"]: item for item in materials}
    work_limit = MAX_CORPUS_WORKS if full_corpus else MAX_WORKS
    units = [
        {key: unit[key] for key in ("key", "evidenceId", "hypothesis", "market")}
        for unit in islice(analysis.works(run, state, plan, materials), work_limit + 1)
    ]
    unfinished_material = units[-1]["evidenceId"] if len(units) > work_limit else None
    if len(units) > work_limit:
        reasons.add("works")
    units = units[:work_limit]
    by_key = {unit["key"]: unit for unit in units}
    keys = list(by_key)
    key_batches = (
        [keys[start : start + 256] for start in range(0, len(keys), 256)]
        if full_corpus
        else [keys]
    )
    processed = {
        key
        for batch in key_batches
        for key in ResearchProcessedEvidenceV3.objects.filter(
            runId=run.pk, revision=state["revision"], evidenceId__in=batch
        ).values_list("evidenceId", flat=True)
    }
    for unit in units:
        scope = scopes.get(
            _scope(
                unit["hypothesis"]["id"],
                unit["market"]["language"],
                unit["market"].get("region"),
            )
        )
        if scope is not None:
            scope[
                "analyzed_units" if unit["key"] in processed else "pending_units"
            ] += 1

    claims = (
        _corpus_claims(run, state, scopes, reasons)
        if full_corpus
        else _window(
            ResearchClaimV3.objects.filter(
                runId=run.pk,
                revision=state["revision"],
                hypothesisId__in=[key[0] for key in scopes],
            )
            .order_by("createdAt", "id")
            .only("id", "hypothesisId", "language", "region", "data"),
            "data",
            MAX_CLAIMS,
            reasons,
            "claims",
        )
    )
    balances: dict[tuple[str, str, str], set[str]] = {key: set() for key in scopes}
    material_keys: dict[str, set[str]] = {key: set() for key in by_id}
    for unit in units:
        material_keys[unit["evidenceId"]].add(unit["key"])
    groups: dict[str, list[ResearchClaimV3]] = {}
    finding_count = 0
    direct_refs = set()
    for row in claims:
        scope_key = _scope(row.hypothesisId, row.language, row.region)
        if scope_key not in scopes:
            continue
        scope = scopes[scope_key]
        try:
            claim = json.loads(row.data)
            matched_unit = by_key.get(claim.get("analysisWorkKey"))
            if not matched_unit or matched_unit["key"] not in processed:
                continue
            if (
                _scope(
                    matched_unit["hypothesis"]["id"],
                    matched_unit["market"]["language"],
                    matched_unit["market"].get("region"),
                )
                != scope_key
            ):
                continue
            if (
                "semanticReview" not in claim
                or "quoteFidelity" not in claim
                or matched_unit["evidenceId"] == unfinished_material
                or not material_keys[matched_unit["evidenceId"]] <= processed
            ):
                scope["pending_claims"] += 1
                continue  # Never include unreviewed candidate prose.
            groups.setdefault(matched_unit["evidenceId"], []).append(row)
        except (KeyError, TypeError, ValueError, AttributeError):
            scope["invalid_claims"] += 1

    for evidence_id, group in groups.items():
        for row, status, observations in _audit_group(
            group, by_id[evidence_id], plan, state, processed, admission_materials
        ):
            scope_key = _scope(row.hypothesisId, row.language, row.region)
            scope = scopes[scope_key]
            scope[status] += 1
            for item in observations:
                balances[scope_key].add(item["role"])
                if not full_corpus and (
                    len(scope["findings"]) == 4
                    or finding_count == 16
                    or len(item["ref"]) > 160
                ):
                    reasons.add("findings")
                    scope["truncated"] = True
                    continue
                if len(item["ref"]) > 160:
                    reasons.add("text")
                    scope["truncated"] = True
                    continue
                too_long = len(item["statement"]) > 480 or any(
                    len(text) > 160 for text in item["limitations"]
                )
                if too_long:
                    # Cutting a proposition/qualification may reverse its
                    # meaning. Omit the whole finding, never a qualified tail.
                    reasons.add("text")
                    scope["truncated"] = True
                    continue
                finding = {
                    "ref": item["ref"],
                    "statement": item["statement"],
                    "role": item["role"],
                    "limitations": item["limitations"],
                    "truncated": False,
                }
                if full_corpus:
                    original = by_id[evidence_id]
                    if item["hypothesisFit"] == "direct" and (
                        original.get("kind") == "survey"
                        or original.get("metadata", {}).get("directFeedbackVerified")
                        is True
                    ):
                        direct_refs.add(item["ref"])
                    _retain_finding(scope, finding, reasons, direct_refs)
                else:
                    scope["findings"].append(finding)
                finding_count += 1

    if full_corpus:
        _select_findings(scopes, reasons)

    expected_gaps = list(approval.gaps(plan))
    open_ids = set(
        ResearchGapV3.objects.filter(
            runId=run.pk,
            revision=state["revision"],
            status="open",
            gapKey__in=[gap["id"] for gap in expected_gaps],
        ).values_list("gapKey", flat=True)
    )
    for gap in expected_gaps:
        scope = scopes.get(
            _scope(gap["hypothesisId"], gap["language"], gap.get("region"))
        )
        if scope is not None:
            scope["gaps"].append(
                {
                    "id": gap["id"],
                    "kind": gap["kind"],
                    "status": "open" if gap["id"] in open_ids else "unknown",
                }
            )
    for key, scope in scopes.items():
        if scope["pending_units"]:
            scope["analysis_status"] = "in_progress"
        elif scope["analyzed_units"]:
            scope["analysis_status"] = "completed_in_window"
        pending = (
            scope["pending_claims"]
            + scope["invalid_claims"]
            + scope["technical_failures"]
        )
        scope["review_status"] = (
            "partial"
            if scope["reviewed_claims"] and pending
            else "reviewed"
            if scope["reviewed_claims"]
            else "invalid"
            if scope["invalid_claims"] or scope["technical_failures"]
            else "pending"
            if scope["pending_claims"]
            else "unknown"
        )
        roles = balances[key]
        scope["evidence_balance"] = (
            "support_and_oppose"
            if {"support", "oppose"} <= roles
            else "support_observed"
            if "support" in roles
            else "oppose_observed"
            if "oppose" in roles
            else "context_observed"
            if roles
            else "unknown"
        )
    recent = _recent(run, state, plan_row, by_id, reasons)
    if full_corpus:
        # Existing feedback counts are deliberately small. Saturation is an
        # explicit lower bound, never an assertion that the remaining work is
        # absent; evidence roles above still incorporate the complete scan.
        for scope in scopes.values():
            for count_name in (
                "analyzed_units",
                "pending_units",
                "reviewed_claims",
                "pending_claims",
                "invalid_claims",
                "technical_failures",
            ):
                if scope[count_name] > 512:
                    scope[count_name] = 512
                    scope["truncated"] = True
                    reasons.add("works" if count_name.endswith("units") else "claims")
    if reasons & {"materials", "claims", "works", "scopes"}:
        for scope in scopes.values():
            scope["truncated"] = True
    contract = CorpusResearchFeedback if full_corpus else ResearchFeedback
    result = contract.model_validate(
        {
            "protocol": "research-feedback-v2"
            if full_corpus
            else "research-feedback-v1",
            "coverage": "authorized_corpus_projection"
            if full_corpus
            else "bounded_current_records",
            "scopes": list(scopes.values()),
            "recent_actions": recent,
            "truncated": bool(reasons),
            "truncation_reasons": sorted(reasons),
        }
    ).model_dump()
    if len(stringify(result).encode("utf-8")) > MAX_FEEDBACK_BYTES:
        raise ResearchError("AGENT_OBSERVATION_LIMIT", 413)
    return result
