"""New-run source-bound evaluation: registered choices, review, sealed compile.

Model prose never becomes a factual report by itself: every report observation
selects an independently reviewed original quotation and grounded statement.
"""

import json
from typing import Literal

from django.utils import timezone
from pydantic import Field, ValidationError

from need2code.compat import iso_milliseconds, utf16_length, utf16_slice
from need2code.core.models import (
    AgentStep,
    ResearchEvaluation,
    ResearchGapV3,
    ResearchProcessedEvidenceV3,
    ResearchTask,
)

from . import (
    analysis,
    analysis_budget,
    decision_basis,
    evaluation_choices,
    investigation_calibration,
    material_routes,
    prediction_assessment,
)
from .analysis import Strict, Text
from .approval import enqueue, gaps
from .collection import plan_row
from .definition import prepare_model_work
from .delivery_policy import EVALUATION_DRAFT_KEYS, V6_PROTOCOL, supports
from .identity import bound_hash, stringify, text_hash
from .model_client import strict_json
from .persistence import ResearchError
from .plans import normalized, parse_plan

PROTOCOL = "python-bound-evaluation-v1"


class Judgment(Strict):
    gapId: str
    status: Literal["open", "answered", "user_required"]
    observationRefs: list[str] = Field(max_length=24)


class Omission(Strict):
    ref: str
    reason: Text


class DraftFields[T: Judgment](Strict):
    judgments: list[T] = Field(min_length=7, max_length=7)
    consideredRefs: list[str]
    omitted: list[Omission]
    opportunity: Literal["promising", "mixed", "unpromising", "unknown"]
    optionId: str
    needsPublicEvidence: bool
    needsUserEvidence: bool


class Draft(DraftFields[Judgment]):
    suggestedTasks: list[dict] = Field(max_length=4)


class SuggestedTask(Strict):
    kind: Literal["discover"]
    sourceId: str = Field(min_length=1)
    query: str = Field(min_length=1)
    language: Literal["zh", "en"]
    hypothesisIds: list[str] = Field(min_length=1)
    rationale: str = Field(min_length=1)


class DraftSchema(DraftFields[Judgment]):
    """Schema shown to a newly prepared draft. Stored replies stay loose dicts."""

    suggestedTasks: list[SuggestedTask] = Field(max_length=4)


class ClosedDraft(Draft):
    suggestedTasks: list[dict] = Field(
        max_length=0,
        description="Exploration is closed. This must be an empty array; retain outstanding needs in the gap judgments and needsPublicEvidence/needsUserEvidence fields.",
    )


class AssessedJudgment(Judgment):
    proposalStatus: Literal["open", "answered", "user_required"]
    admissionReason: Literal[
        "retained", "missing_directional_evidence", "missing_opposing_evidence"
    ]


class AssessedDraft(DraftFields[AssessedJudgment]):
    suggestedTasks: list[dict] = Field(max_length=4)


class ClosedAssessedDraft(AssessedDraft):
    suggestedTasks: list[dict] = Field(max_length=0)


def _closed_source(source):
    # V2 freezes even an empty failure report into admission. V1 inputs and
    # historical requests keep their original contract byte-for-byte.
    return "optionalFailureReport" in source.get("analysisAdmission", {})


class Witness(Strict):
    ref: str
    start: int = Field(ge=0)
    end: int = Field(gt=0)
    text: Text


class JudgmentReview(Strict):
    gapId: str
    verdict: Literal["passed", "rejected", "uncertain"]
    witnesses: list[Witness] = Field(max_length=24)
    reason: Text


class Review(Strict):
    judgments: list[JudgmentReview] = Field(min_length=7, max_length=7)
    omissionsAccepted: bool
    decisionAccepted: bool
    reason: Text


class ScopedDraft(ClosedAssessedDraft):
    judgments: list[AssessedJudgment] = Field(min_length=1, max_length=7)


class ScopedReview(Review):
    judgments: list[JudgmentReview] = Field(min_length=1, max_length=7)
    challengeBasis: Literal["opposition", "direct_test", "unresolved"]


def observations(claims):
    values = []
    for row in claims:
        claim = json.loads(row.data)
        if claim.get("protocol") != analysis.PROTOCOL:
            raise ResearchError("CLAIM_PROTOCOL_NOT_VERIFIED")
        semantic, fidelity = claim.get("semanticReview"), claim.get("quoteFidelity")
        if not semantic or not fidelity:
            raise ResearchError("REVIEW_INCOMPLETE")
        if semantic.get("status") == "technical_failed" or fidelity.get("status") in (
            "technical_failed",
            "blocked_by_semantic_failure",
        ):
            continue
        if len(semantic.get("citations", [])) != len(claim["citations"]) or len(
            fidelity.get("citations", [])
        ) != len(claim["citations"]):
            raise ResearchError("REVIEW_COVERAGE_MISMATCH")
        for index, citation in enumerate(claim["citations"]):
            first, second = semantic["citations"][index], fidelity["citations"][index]
            if (
                second["verdict"] != "passed"
                or second["effectiveRole"] == "irrelevant"
                or first["grounding"] == "unsupported"
            ):
                continue
            values.append(
                {
                    "ref": f"{row.pk}:{index}",
                    "claimId": row.pk,
                    "hypothesisId": claim["hypothesisId"],
                    "language": claim["language"],
                    "region": claim.get("region"),
                    "statement": first["groundedStatement"],
                    "role": second["effectiveRole"],
                    "audienceFit": second["audienceFit"],
                    "hypothesisFit": second["hypothesisFit"],
                    "citation": citation,
                    "limitations": first["limitations"],
                    "independentKeys": claim["independentKeys"],
                    "reviewHash": bound_hash([semantic, fidelity]),
                }
            )
    return values


def inputs(run, state, *, reading=False):
    plan = json.loads(plan_row(run, state).data)
    materials = analysis.originals(run, state)
    processed = set(
        ResearchProcessedEvidenceV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).values_list("evidenceId", flat=True)
    )
    admission = None
    if analysis_budget.enabled(state):
        # Evaluation always uses the complete authorized corpus. Replay once
        # before trusting its ordered work keys, including between reading batches.
        admission = analysis_budget.verify(
            state.get("analysisAdmission"), plan, materials, state=state
        )
        incomplete = any(key not in processed for key in admission["admittedKeys"])
    else:
        incomplete = any(
            work["key"] not in processed
            for work in analysis.works(run, state, plan, materials)
        )
    if incomplete:
        raise ResearchError("ANALYSIS_INCOMPLETE")
    claims = analysis.claim_rows(run, state)
    result = {
        "protocol": PROTOCOL,
        "runId": run.pk,
        "revision": state["revision"],
        "round": state["round"],
        "plan": plan,
        "evidence": materials,
        "claims": [{"id": row.pk, "data": json.loads(row.data)} for row in claims],
        "observations": observations(claims),
        "technicalReviewFailures": [
            {
                "claimId": row.pk,
                "hypothesisId": json.loads(row.data)["hypothesisId"],
                "phase": key,
                "errorCode": json.loads(row.data)[key]["errorCode"],
            }
            for row in claims
            for key in ("semanticReview", "quoteFidelity")
            if json.loads(row.data).get(key, {}).get("status") == "technical_failed"
        ],
        "sourceStatuses": state.get("sourceStatuses", []),
        "corrections": state.get("corrections", []),
        "processedKeys": sorted(processed),
    }
    if admission is not None:
        result["analysisAdmission"] = admission
        if (
            not reading
            and admission.get("selection") in analysis_budget.READING_VERSIONS
            and not admission["stopReason"]
        ):
            raise ResearchError("ANALYSIS_INCOMPLETE")
    from . import delivery_policy

    if "propositionReview" in state and (
        not reading or state["propositionReview"] == prediction_assessment.RELATIVE
    ):
        from . import query_planning

        if (
            state["propositionReview"] not in prediction_assessment.VERSIONS
            or state.get("evidencePlanning") != query_planning.VERSION
            or not admission
            or admission.get("deliveryContract") != V6_PROTOCOL
        ):
            raise ResearchError("EVALUATION_INPUT_CHANGED")
        result["propositionReview"] = state["propositionReview"]
    failure_report = delivery_policy.optional_failure_report(run, state)
    if (
        result.get("analysisAdmission", {}).get("optionalFailureReport")
        != failure_report
    ):
        raise ResearchError("EVALUATION_OPTIONAL_FAILURE_CHANGED")
    if failure_report is not None:
        result["optionalFailureReport"] = failure_report
    return result


def _draft_protocol(state, context):
    if (
        context.get("phase") == "draft"
        and context.get("analysisAdmission", {}).get("deliveryContract") == V6_PROTOCOL
    ):
        protocol = state.get("evaluationDraftProtocol")
        if protocol not in (None, EVALUATION_DRAFT_KEYS):
            raise ResearchError("EVALUATION_INPUT_CHANGED")
        return protocol
    return None


def prepare_review_work(context, target):
    """Build a signed scope request without reading another scope response."""
    previous = context["phase"] == "review"
    skill_name = "gap-evidence-review" if previous else "gap-evidence-draft"
    if evaluation_choices.adjudicates(context):
        skill_name += "-proposals"
    if evaluation_choices.profile(context):
        skill_name = "scope-review" if previous else "scope-draft"
    view = evaluation_choices.payload(context)
    contract, instructions = prediction_assessment.extend(
        context,
        view,
        evaluation_choices.contract(context),
        evaluation_choices.instructions(context, view),
    )
    return prepare_model_work(
        purpose="research_evaluation_" + context["phase"],
        context=context,
        target=target,
        skill_name=skill_name,
        instructions=instructions,
        compact=evaluation_choices.compact(context),
        payload=view,
        contract=contract,
    )


def prepare(run, state, target, *, selection=None):
    if selection is not None and (
        not isinstance(selection, dict) or set(selection) != {"kind", "ref"}
    ):
        raise ResearchError("AGENT_ACTION_UNAVAILABLE")
    if state.get("evaluationProtocol") != PROTOCOL:
        raise ResearchError("EVALUATION_PROTOCOL_NOT_VERIFIED")
    source = inputs(run, state)
    fingerprint = bound_hash(source)
    saved = state.get("pythonEvaluationScopes", {})
    if saved and saved.get("inputHash") != fingerprint:
        raise ResearchError("EVALUATION_INPUT_CHANGED")
    scopes = saved.get("scopes", [])
    required = [
        {"hypothesis": h, "market": m}
        for h in source["plan"]["hypotheses"]
        for m in source["plan"]["markets"]
    ]
    context = {
        "protocol": PROTOCOL,
        "inputs": source,
        "inputHash": fingerprint,
        "priorScopesHash": bound_hash(saved),
        "phase": "compile",
    }
    if "analysisAdmission" in source:
        context["analysisAdmission"] = analysis_budget.binding(
            source["analysisAdmission"]
        )
        context["domainResponseRepair"] = "research-domain-response-repair-v1"
    from . import controller

    if controller.investigation_enabled(state):
        # Only newly prepared work captures the new stop policy. Old frozen
        # evaluations continue with their original input and progress contract.
        context["investigation"] = {
            "protocol": state["agentControl"]["strategy"],
            "priorProgressHash": bound_hash(state.get("investigationProgress")),
            **investigation_calibration.investigation_marker(state),
        }
    for scope in required:
        key = bound_hash(scope)
        previous = next((entry for entry in scopes if entry["key"] == key), None)
        if previous and "review" in previous:
            continue
        if selection is not None:
            if selection.get("kind") == "transition":
                raise ResearchError("AGENT_ACTION_UNAVAILABLE")
            if selection.get("ref") != key:
                continue
            if selection.get("kind") != (
                "evaluate_review" if previous else "evaluate_draft"
            ):
                raise ResearchError("AGENT_ACTION_UNAVAILABLE")
        available = [
            item
            for item in source["observations"]
            if item["hypothesisId"] == scope["hypothesis"]["id"]
            and item["language"] == scope["market"]["language"]
            and analysis.region(item.get("region"))
            == analysis.region(scope["market"].get("region"))
        ]
        requirements = [
            gap
            for gap in gaps(source["plan"])
            if gap["hypothesisId"] == scope["hypothesis"]["id"]
            and gap["language"] == scope["market"]["language"]
            and analysis.region(gap.get("region"))
            == analysis.region(scope["market"].get("region"))
        ]
        context.update(
            phase="review" if previous else "draft",
            scope=scope,
            key=key,
            available=available,
            gaps=requirements,
            draft=previous["draft"] if previous else None,
        )
        if supports(
            context.get("analysisAdmission", {}).get("deliveryContract"),
            "evidenceReview",
        ):
            if material_routes.enabled(source):
                context["materialRoutes"] = material_routes.summary(
                    source, saved, scope
                )
            if protocol := _draft_protocol(state, context):
                context["evaluationDraftProtocol"] = protocol
            return prepare_review_work(context, target)
        payload = {
            "objective": source["plan"]["objective"],
            "targetUsers": source["plan"]["targetUsers"],
            "decisionFrame": source["plan"].get("decisionFrame"),
            "scope": scope,
            "requiredGaps": requirements,
            "observations": available,
            "sourceStatuses": source["sourceStatuses"],
            "corrections": source["corrections"],
            "draft": context["draft"],
        }
        if "analysisAdmission" in source:
            payload["analysisCoverage"] = source["analysisAdmission"]
        if "optionalFailureReport" in source:
            payload["optionalFailureReport"] = source["optionalFailureReport"]
        if _closed_source(source):
            payload["explorationClosed"] = True
            payload["collectionInstruction"] = (
                "Do not propose additional source tasks. Keep suggestedTasks empty; report unresolved gaps and evidence needs honestly."
            )
        return prepare_model_work(
            purpose="research_evaluation_" + context["phase"],
            context=context,
            target=target,
            skill_name="research-evaluation-review"
            if previous
            else "research-evaluation",
            payload=payload,
            contract=Review
            if previous
            else ClosedDraft
            if _closed_source(source)
            else DraftSchema,
        )
    if selection is not None and selection != {"kind": "transition", "ref": None}:
        raise ResearchError("AGENT_ACTION_UNAVAILABLE")
    return {
        "purpose": "research_evaluation_compile",
        "context": context,
        "request": {"internal": "compile"},
    }


def authorize(run, state, work):
    context = work["context"]
    source = inputs(run, state)
    if (
        context["protocol"] != PROTOCOL
        or context.get("evaluationDraftProtocol") != _draft_protocol(state, context)
        or bound_hash(source) != context["inputHash"]
        or bound_hash(state.get("pythonEvaluationScopes", {}))
        != context["priorScopesHash"]
    ):
        raise ResearchError("EVALUATION_INPUT_CHANGED")
    if material_routes.enabled(source) and context["phase"] in ("draft", "review"):
        expected = material_routes.summary(
            source, state.get("pythonEvaluationScopes"), context["scope"]
        )
        if (
            context.get("materialRoutes") != expected
            or bound_hash(context["inputs"]) != context["inputHash"]
        ):
            raise ResearchError("EVALUATION_INPUT_CHANGED")
    elif "materialRoutes" in context:
        raise ResearchError("EVALUATION_INPUT_CHANGED")
    if "investigation" in context:
        from . import controller

        if not controller.investigation_enabled(state) or context["investigation"] != {
            "protocol": state["agentControl"]["strategy"],
            "priorProgressHash": bound_hash(state.get("investigationProgress")),
            **(
                investigation_calibration.investigation_marker(state)
                if "policyProfileHash" in context["investigation"]
                else {}
            ),
        }:
            raise ResearchError("INVESTIGATION_PROGRESS_CHANGED")


execute = analysis.execute


def _quote_witness(citation, witness):
    """Keep a witness inside the quote, or translate its original-document range."""
    quote = citation["quote"]
    start, end, text = witness["start"], witness["end"], witness["text"]
    if (
        end <= utf16_length(quote)
        and start < end
        and utf16_slice(quote, start, end) == text
    ):
        return
    doc_start, doc_end = citation.get("start"), citation.get("end")
    if (
        type(doc_start) is int
        and type(doc_end) is int
        and doc_start <= start < end <= doc_end
    ):
        relative_start = start - doc_start
        relative_end = end - doc_start
        if (
            relative_end <= utf16_length(quote)
            and utf16_slice(quote, relative_start, relative_end) == text
        ):
            witness["start"], witness["end"] = relative_start, relative_end
            return
    raise ResearchError("QUOTE_LOCATOR_MISMATCH", 422)


def _discover_identity(task_key):
    if isinstance(task_key, str):
        try:
            task_key = json.loads(task_key)
        except ValueError:
            return None
    if (
        not isinstance(task_key, list)
        or len(task_key) != 5
        or any(type(item) is not str for item in task_key)
    ):
        return None
    return task_key


def _restore_suggested_task(task, plan, hypothesis_id):
    """Fill the task id for an approved discover task that omitted it."""
    if not isinstance(task, dict) or not hypothesis_id:
        return task
    if {
        "id",
        "kind",
        "sourceId",
        "language",
        "hypothesisIds",
        "rationale",
    } <= set(task):
        return task
    identity = _discover_identity(task.get("taskKey"))
    if identity is not None:
        kind, source_id, language, region, query = identity
        rationale = task.get("rationale") or task.get("purpose")
        if task.get("sourceId") not in (None, source_id):
            return task
    else:
        kind = task.get("kind")
        source_id = task.get("sourceId")
        language = task.get("language")
        region = task.get("region") or ""
        query = task.get("query")
        rationale = task.get("rationale")
    markets = {
        (market.get("language"), normalized(market.get("region") or ""))
        for market in plan.get("markets") or []
        if isinstance(market, dict)
    }
    if (
        kind != "discover"
        or type(query) is not str
        or not query
        or type(source_id) is not str
        or source_id not in set(plan.get("sourceIds") or [])
        or type(language) is not str
        or type(region) is not str
        or (language, normalized(region)) not in markets
        or type(rationale) is not str
        or not rationale.strip()
    ):
        return task
    restored = {
        "id": text_hash(
            stringify([kind, source_id, language, normalized(region), query])
        ),
        "kind": "discover",
        "sourceId": source_id,
        "query": query,
        "language": language,
        "hypothesisIds": [hypothesis_id],
        "rationale": rationale,
    }
    if region:
        restored["region"] = region
    return restored


def validate(raw, context):
    if supports(
        context.get("analysisAdmission", {}).get("deliveryContract"), "evidenceReview"
    ):
        draft = context["phase"] == "draft"
        contract = evaluation_choices.contract(context)
        try:
            data, extra = prediction_assessment.detach(
                strict_json(raw), context, wire=True
            )
            choice = contract.model_validate(data)
        except (ValueError, ValidationError):
            raise ResearchError("INVALID_EVALUATION_OUTPUT", 422) from None
        canonical = (
            evaluation_choices.canonical_draft(choice, context)
            if draft
            else evaluation_choices.canonical_review(choice, context)
        )
        return validate_canonical({**canonical, **extra}, context)
    return validate_canonical(strict_json(raw), context)


def validate_canonical(value, context):
    value, extra = prediction_assessment.detach(value, context, wire=False)
    contract: type[Strict] = Review
    assessed = evaluation_choices.adjudicates(context)
    if context["phase"] == "draft":
        closed = _closed_source(context.get("inputs", {}))
        if assessed:
            contract = ClosedAssessedDraft if closed else AssessedDraft
        else:
            contract = ClosedDraft if closed else Draft
    profile = evaluation_choices.profile(context)
    if profile:
        if not assessed:
            raise ResearchError("EVIDENCE_PROFILE_NOT_SUPPORTED", 422)
        contract = ScopedDraft if context["phase"] == "draft" else ScopedReview
    try:
        result = contract.model_validate(value).model_dump()
    except (ValueError, ValidationError):
        raise ResearchError("INVALID_EVALUATION_OUTPUT", 422) from None
    expected = [gap["id"] for gap in context["gaps"]]
    if [gap["gapId"] for gap in result["judgments"]] != expected:
        raise ResearchError("EVALUATION_SCOPE_COVERAGE", 422)
    available = {item["ref"]: item for item in context["available"]}
    if profile:
        _check_challenge(result, context, available)
    if context["phase"] == "draft":
        if result["consideredRefs"] != list(available):
            raise ResearchError("EVALUATION_OMISSION_COVERAGE", 422)
        used = set()
        for judgment, requirement in zip(
            result["judgments"], context["gaps"], strict=True
        ):
            refs = judgment["observationRefs"]
            if len(refs) != len(set(refs)) or any(ref not in available for ref in refs):
                raise ResearchError("EVALUATION_REFERENCE_CHANGED", 422)
            if evaluation_choices.separates_opposition(context) and any(
                not evaluation_choices.eligible_for(requirement["kind"], available[ref])
                for ref in refs
            ):
                raise ResearchError("EVALUATION_ADJUDICATION_CHANGED", 422)
            used.update(refs)
            if assessed:
                expected_status, reason = evaluation_choices.assess_proposal(
                    requirement["kind"],
                    judgment["proposalStatus"],
                    {available[ref]["role"] for ref in refs},
                )
                if (judgment["status"], judgment["admissionReason"]) != (
                    expected_status,
                    reason,
                ):
                    raise ResearchError("EVALUATION_ADJUDICATION_CHANGED", 422)
            relevant = [
                available[ref]
                for ref in refs
                if available[ref]["role"] in ("support", "oppose")
            ]
            if judgment["status"] == "answered" and not relevant:
                raise ResearchError("EVALUATION_UNGROUNDED_ANSWER", 422)
            if (
                requirement["kind"] == "counterevidence"
                and judgment["status"] == "answered"
                and not any(item["role"] == "oppose" for item in relevant)
            ):
                raise ResearchError("COUNTEREVIDENCE_NOT_COLLECTED", 422)
        if result["opportunity"] != evaluation_choices.admitted_opportunity(
            context, result["opportunity"], (available[ref] for ref in used)
        ):
            raise ResearchError("EVALUATION_ADJUDICATION_CHANGED", 422)
        omitted = [item["ref"] for item in result["omitted"]]
        if len(set(omitted)) != len(omitted) or set(omitted) != set(available) - used:
            raise ResearchError("EVALUATION_OMISSION_COVERAGE", 422)
        plan = context["inputs"]["plan"]
        options = [
            option["id"] for option in plan.get("decisionFrame", {}).get("options", [])
        ]
        if result["optionId"] not in (options or [""]):
            raise ResearchError("DECISION_OPTION_CHANGED", 422)
        hypothesis_id = context.get("scope", {}).get("hypothesis", {}).get("id")
        result["suggestedTasks"] = [
            _restore_suggested_task(task, plan, hypothesis_id)
            for task in result["suggestedTasks"]
        ]
        tasks = parse_plan({**plan, "tasks": result["suggestedTasks"]})["tasks"]
        known_urls = {item["url"] for item in context["inputs"]["evidence"]}
        if any(
            task["kind"] == "extract" and task["url"] not in known_urls
            for task in tasks
        ):
            raise ResearchError("PLANNER_INVENTED_URL", 422)
        result["suggestedTasks"] = tasks
    else:
        for item, draft in zip(
            result["judgments"], context["draft"]["judgments"], strict=True
        ):
            if evaluation_choices.separates_opposition(context):
                _check_registered_witnesses(item, draft, available)
                continue
            witnessed = set()
            kept = []
            for witness in item["witnesses"]:
                if witness["ref"] not in draft["observationRefs"]:
                    # An empty user_required gap stays unresolved. A passed
                    # review may mention another gap's quotation; that quotation
                    # is not evidence for this gap, so drop it.
                    if (
                        item["verdict"] == "passed"
                        and draft["status"] == "user_required"
                        and not draft["observationRefs"]
                    ):
                        continue
                    raise ResearchError("UNREGISTERED_REVIEW_WITNESS", 422)
                _quote_witness(available[witness["ref"]]["citation"], witness)
                kept.append(witness)
                witnessed.add(witness["ref"])
            item["witnesses"] = kept
            if (
                item["verdict"] == "passed"
                and (profile or draft["status"] == "answered")
                and witnessed != set(draft["observationRefs"])
            ):
                raise ResearchError("UNWITNESSED_GAP_ANSWER", 422)
    return {**result, **extra}


def _check_registered_witnesses(item, draft, available):
    # The registered review never chooses substrings, reorders references or
    # skips evidence on an open gap. Replay exactly what its verdict binds.
    if item["gapId"] != draft["gapId"]:
        raise ResearchError("EVALUATION_SCOPE_COVERAGE", 422)
    refs = draft["observationRefs"]
    if any(ref not in available for ref in refs):
        raise ResearchError("EVALUATION_REFERENCE_CHANGED", 422)
    expected = evaluation_choices.review_witnesses(item["verdict"], refs, available)
    if item["witnesses"] == expected:
        return
    actual = [w["ref"] for w in item["witnesses"]]
    if not expected or any(ref not in refs for ref in actual):
        raise ResearchError("UNREGISTERED_REVIEW_WITNESS", 422)
    if actual != refs:
        raise ResearchError("UNWITNESSED_GAP_ANSWER", 422)
    raise ResearchError("QUOTE_LOCATOR_MISMATCH", 422)


def _check_challenge(result, context, available):
    """A missing objection is never a passed challenge test."""
    index = next(
        i for i, gap in enumerate(context["gaps"]) if gap["kind"] == "challenge_test"
    )
    reviewing = context["phase"] == "review"
    draft = context["draft"] if reviewing else result
    check = draft["judgments"][index]
    refs = set(check["observationRefs"])
    opposed = {ref for ref, item in available.items() if item["role"] == "oppose"}
    if not reviewing:
        # The wire allows 24 citations per question. Overflow must remain
        # unresolved, with the remaining objections retained in the omission
        # audit and the full decision brief.
        if len(opposed & refs) < min(len(opposed), 24) or (
            check["status"] == "answered" and not opposed <= refs
        ):
            raise ResearchError("COUNTEREVIDENCE_NOT_COLLECTED", 422)
        return
    passed = result["judgments"][index]["verdict"] == "passed"
    if not passed or check["status"] != "answered":
        expected = "unresolved"
    else:
        expected = "opposition" if opposed & refs else "direct_test"
    if result["challengeBasis"] != expected:
        raise ResearchError("EVALUATION_CHALLENGE_CHANGED", 422)


def commit(run, state, value):
    context = json.loads(
        AgentStep.objects.get(pk=state["foregroundWork"]["stepId"]).input
    )["context"]
    saved = state.setdefault(
        "pythonEvaluationScopes", {"inputHash": context["inputHash"], "scopes": []}
    )
    if context["phase"] == "draft":
        saved["scopes"].append(
            {"key": context["key"], "scope": context["scope"], "draft": value}
        )
    elif context["phase"] == "review":
        scope = next(item for item in saved["scopes"] if item["key"] == context["key"])
        scope["review"] = value
    else:
        compile_result(
            run,
            state,
            context["inputs"],
            saved,
            investigation=context.get("investigation"),
        )


def compile_result(run, state, source, saved, *, investigation=None):
    material_ids = {item["id"] for item in source["evidence"]}
    observation_map = {item["ref"]: item for item in source["observations"]}
    results = []
    suggested = []
    required_gaps = []
    for scope in saved["scopes"]:
        draft, review = scope["draft"], scope["review"]
        valid = (
            review["omissionsAccepted"]
            and review["decisionAccepted"]
            and all(item["verdict"] == "passed" for item in review["judgments"])
        )
        judgments = []
        for item, checked in zip(draft["judgments"], review["judgments"], strict=True):
            status = (
                item["status"] if valid and checked["verdict"] == "passed" else "open"
            )
            gap = {**item, "status": status}
            judgments.append(gap)
            row = ResearchGapV3.objects.get(
                runId=run.pk, revision=state["revision"], gapKey=item["gapId"]
            )
            data = {
                **json.loads(row.data),
                "status": status,
                "observationRefs": item["observationRefs"],
                "reviewVerdict": checked["verdict"],
            }
            if "proposalStatus" in item:
                data.update(
                    proposalStatus=item["proposalStatus"],
                    admissionReason=item["admissionReason"],
                )
            row.status, row.data, row.updatedAt = (
                status,
                stringify(data),
                timezone.now(),
            )
            row.save(update_fields=["status", "data", "updatedAt"])
            required_gaps.append(data)
        selected = [
            observation_map[ref]
            for ref in dict.fromkeys(
                ref for item in judgments for ref in item["observationRefs"]
            )
        ]
        if any(item["citation"]["evidenceId"] not in material_ids for item in selected):
            raise ResearchError("EVALUATION_ORIGINAL_CHANGED")
        sufficient = valid and all(item["status"] == "answered" for item in judgments)
        sufficient &= not analysis_budget.scope_limited(
            source, scope["scope"]["hypothesis"], scope["scope"]["market"]
        )
        if scope["scope"]["hypothesis"]["requiresDirectFeedback"]:
            direct = {
                item["id"]
                for item in source["evidence"]
                if item["kind"] == "survey"
                or item.get("metadata", {}).get("directFeedbackVerified") is True
            }
            sufficient &= any(
                item["citation"]["evidenceId"] in direct for item in selected
            )
        results.append(
            {
                **scope["scope"],
                **prediction_assessment.result(draft, review),
                "judgments": judgments,
                "observations": selected,
                "sufficiency": "sufficient" if sufficient else "insufficient",
                "opportunity": decision_basis.opportunity(
                    scope["scope"]["hypothesis"],
                    draft["opportunity"],
                    selected,
                    reading=source.get("analysisAdmission"),
                )
                if valid
                else "unknown",
                "optionId": draft["optionId"] if valid else None,
                "needsPublicEvidence": draft["needsPublicEvidence"] if valid else False,
                "needsUserEvidence": draft["needsUserEvidence"] or not sufficient,
                "reviewAccepted": valid,
            }
        )
        if valid and draft["needsPublicEvidence"]:
            suggested.extend(draft["suggestedTasks"])
    sufficient = bool(results) and all(
        item["sufficiency"] == "sufficient"
        for item in results
        if item["hypothesis"]["importance"] == "core"
    )
    opportunities = {
        item["opportunity"]
        for item in results
        if item["hypothesis"]["importance"] == "core"
    }
    opportunity = (
        "promising"
        if opportunities == {"promising"}
        else "unpromising"
        if opportunities == {"unpromising"}
        else "unknown"
        if opportunities <= {"unknown"}
        else "mixed"
    )
    evaluation = {
        "protocol": PROTOCOL,
        "sufficiency": "sufficient" if sufficient else "insufficient",
        "opportunity": decision_basis.aggregate(
            results, opportunity, reading=source.get("analysisAdmission")
        ),
        "scopes": results,
        "gaps": required_gaps,
        "needsPublicEvidence": any(item["needsPublicEvidence"] for item in results),
        "needsUserEvidence": any(item["needsUserEvidence"] for item in results),
        "suggestedTasks": suggested,
        "sourceStatuses": source["sourceStatuses"],
        "createdAt": iso_milliseconds(timezone.now()),
        "inputHash": bound_hash(source),
        "planHash": bound_hash(source["plan"]),
        "evidenceHash": bound_hash(source["evidence"]),
        "reviews": saved,
        "technicalReviewFailures": source["technicalReviewFailures"],
        "auditProtocol": "python-evaluation-audit-v1",
        "inputSnapshot": source,
    }
    if material_routes.enabled(source):
        evaluation["materialRoutesHash"] = bound_hash(
            material_routes.rows(source, saved)
        )
    if "analysisAdmission" in source:
        evaluation["analysisCoverage"] = source["analysisAdmission"]
    if "optionalFailureReport" in source:
        from . import optional_failure

        optional_failure.verify_report(source["optionalFailureReport"])
        evaluation["optionalFailureReport"] = source["optionalFailureReport"]
    progress = None
    if investigation is not None:
        from . import controller, investigation_progress

        if not controller.investigation_enabled(state) or investigation != {
            "protocol": state["agentControl"]["strategy"],
            "priorProgressHash": bound_hash(state.get("investigationProgress")),
            **(
                investigation_calibration.investigation_marker(state)
                if "policyProfileHash" in investigation
                else {}
            ),
        }:
            raise ResearchError("INVESTIGATION_PROGRESS_CHANGED")
        progress = investigation_progress.advance(
            source,
            saved,
            state.get("investigationProgress"),
            owner_id=run.projectId.userId_id,
        )
        evaluation["investigationProgress"] = progress
    stopping = investigation_calibration.stopping_policy(state, investigation)
    if investigation and "policyProfileHash" in investigation:
        evaluation["investigationPolicy"] = {
            "profileHash": investigation["policyProfileHash"],
            "stopping": stopping,
        }
    evaluation["compileHash"] = bound_hash(evaluation)
    new_count = max(
        0,
        len(
            {
                item["contentHash"]
                for item in source["evidence"]
                if item["kind"] != "search_snippet"
            }
        )
        - state.get("lastEvidenceCount", 0),
    )
    evaluation_row = ResearchEvaluation.objects.create(
        runId=run,
        revision=state["revision"],
        round=state["round"],
        data=stringify(evaluation),
        newEvidenceCount=new_count,
    )
    state["lastEvidenceCount"] += new_count
    if progress is not None:
        state["investigationProgress"] = progress
        state["noProgressRounds"] = progress["noProgressRounds"]
    else:
        state["noProgressRounds"] = (
            0 if new_count else state.get("noProgressRounds", 0) + 1
        )
    from . import capability_eval, delivery_policy, inquiries

    fixed_corpus = capability_eval.fixed_corpus(run, state)
    if (
        evaluation["needsPublicEvidence"]
        and delivery_policy.can_explore(state)
        and not fixed_corpus
        and suggested
        and state["round"] < stopping["max_rounds"]
        and state["noProgressRounds"] < stopping["no_progress_rounds"]
    ):
        count = ResearchTask.objects.filter(
            runId=run, revision=state["revision"]
        ).count()
        state["round"] += 1
        tasks = parse_plan({**source["plan"], "tasks": suggested[:48]})["tasks"]
        if inquiries.enabled(state):
            inquiries.enqueue_suggestions(
                run, state, tasks, decision_ref=evaluation_row.pk
            )
        else:
            enqueue(run, state, tasks)
        if (
            ResearchTask.objects.filter(runId=run, revision=state["revision"]).count()
            > count
        ):
            state.pop("pythonEvaluationScopes", None)
            run.currentStage = "executing"
            return
        state["round"] -= 1
    state["stopReason"] = (
        "bounded_research_complete"
        if delivery_policy.closure_requested(state)
        else "questions_answered"
        if sufficient and not evaluation["needsPublicEvidence"]
        else "fixed_corpus_exhausted"
        if fixed_corpus
        else ("no_verified_progress" if progress is not None else "no_new_evidence")
        if state["noProgressRounds"] >= stopping["no_progress_rounds"]
        else "foreground_round_limit"
        if state["round"] >= stopping["max_rounds"]
        else "user_evidence_required"
    )
    run.currentStage = "reporting"


def verify(value, plan, materials, *, expected_admission=None):
    from . import evaluation_audit

    if (
        not isinstance(value, dict)
        or value.get("protocol") != PROTOCOL
        or value.get("compileHash")
        != bound_hash(
            {key: item for key, item in value.items() if key != "compileHash"}
        )
        or value.get("planHash") != bound_hash(plan)
        or value.get("evidenceHash") != bound_hash(materials)
    ):
        raise ResearchError("EVALUATION_SEAL_MISMATCH")
    if expected_admission is not None and (
        value.get("analysisCoverage") != expected_admission
        or not isinstance(value.get("inputSnapshot"), dict)
        or value["inputSnapshot"].get("analysisAdmission") != expected_admission
    ):
        raise ResearchError("EVALUATION_ADMISSION_CHANGED")
    return evaluation_audit.verify(value, plan, materials)
