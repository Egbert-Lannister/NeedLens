"""Bounded original-passage analysis and separate semantic/fidelity reviews.

The Python protocol is explicit on new runs. Nothing here reinterprets an old
analysis completion or relabels a historical review as newly verified.
"""

import json
import re
import unicodedata
from typing import Annotated, Literal

from django.utils import timezone
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, ValidationError

from need2code.compat import iso_milliseconds, utf16_length, utf16_slice
from need2code.core.models import (
    AgentStep,
    ResearchClaimV3,
    ResearchEvidence,
    ResearchProcessedEvidenceV3,
)

from . import model_client
from .access import authorize_evidence
from .collection import plan_row
from .definition import prepare_model_work
from .delivery_policy import CHAIN_VERSIONS, COMPACT_VERSIONS, FOCUSED, supports
from .identity import bound_hash, stringify
from .persistence import ResearchError
from .reads import evidence_data

PROTOCOL = "python-original-analysis-v1"


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


def bounded_text(value):
    if not value.strip() or utf16_length(value) > 4096:
        raise ValueError("Narrative must contain text and fit 4096 UTF-16 units")
    return value


Text = Annotated[
    str, Field(min_length=1, max_length=4096), AfterValidator(bounded_text)
]
Role = Literal["support", "oppose", "context", "irrelevant"]


class Candidate(Strict):
    semanticKey: Annotated[str, Field(min_length=1, max_length=100)]
    statement: Text
    stance: Literal["support", "oppose", "context"]
    passageRefs: list[str] = Field(min_length=1, max_length=8)
    limitations: list[Text] = Field(max_length=2)
    relation: Literal["new", "duplicate", "corroboration", "contradiction"]


class Extraction(Strict):
    claims: list[Candidate] = Field(max_length=8)
    reviewedPassageRefs: list[str]


class BoundedExtraction(Extraction):
    claims: list[Candidate] = Field(max_length=1)


class SemanticFinding(Strict):
    citationIndex: int = Field(ge=0)
    audienceFit: Literal["match", "mismatch", "uncertain", "not_required"]
    grounding: Literal["explicit", "qualified", "unsupported"]
    role: Role
    groundedStatement: Text
    reason: Text


class SemanticCitation(SemanticFinding):
    limitations: list[Text] = Field(max_length=6)


class Semantic(Strict):
    citations: list[SemanticCitation] = Field(min_length=1, max_length=8)


class SemanticNote(SemanticFinding):
    limitationNote: Text | None = Field(
        description="State all material qualifications in one concise paragraph, or null if none."
    )


class SemanticNotes(Strict):
    citations: list[SemanticNote] = Field(min_length=1, max_length=8)


class Span(Strict):
    start: int = Field(ge=0)
    end: int = Field(gt=0)
    text: Text


class FidelityCitation(Strict):
    citationIndex: int = Field(ge=0)
    verdict: Literal["passed", "rejected", "uncertain"]
    effectiveRole: Role
    audienceFit: Literal["match", "mismatch", "uncertain", "not_required"]
    hypothesisFit: Literal["direct", "contextual", "irrelevant", "uncertain"]
    reason: Text
    quoteSpans: list[Span] = Field(max_length=12)


class Fidelity(Strict):
    citations: list[FidelityCitation] = Field(min_length=1, max_length=8)


class QuoteRelativeFidelity(Fidelity):
    citations: list[FidelityCitation] = Field(
        min_length=1,
        max_length=8,
        description=(
            "Each quoteSpans entry uses offsets within that citationIndex's quote. "
            "Count UTF-16 code units from zero. The range [start, end) includes "
            "start and excludes end. For the whole quote use quoteStartUtf16 and "
            "quoteEndUtf16 from the same citation. For an excerpt use its exact "
            "substring and offsets within that quote. Verify each assertion and "
            "retain the required verdict, role and audience checks."
        ),
    )


def fidelity_input(state, claim):
    from .agent_policy import approved_first
    from .delivery_policy import PROTOCOL, V2_PROTOCOL, V3_PROTOCOL

    protocol = (state.get("deliveryPolicy") or {}).get("protocol")
    if protocol != V3_PROTOCOL and not (
        protocol in (PROTOCOL, V2_PROTOCOL) and approved_first(state)
    ):
        return claim, Fidelity
    # Keep document offsets in the frozen claim and review hash. The reviewer
    # needs quote-local coordinates matching the validator's UTF-16 slices.
    citations = [
        {
            "evidenceId": citation["evidenceId"],
            "quote": citation["quote"],
            "quoteStartUtf16": 0,
            "quoteEndUtf16": utf16_length(citation["quote"]),
        }
        for citation in claim["citations"]
    ]
    return {**claim, "citations": citations}, QuoteRelativeFidelity


def originals(run, state):
    items = [
        evidence_data(row)
        for row in ResearchEvidence.objects.filter(
            runId=run, revision=state["revision"]
        ).order_by("createdAt", "id")
    ]
    active = [
        item
        for item in items
        if not any(
            item.get("metadata", {}).get(key) is True
            for key in ("excluded", "deleted", "superseded")
        )
    ]
    authorize_evidence(run.projectId.userId_id, run.projectId_id, active)
    return active


def region(value):
    return unicodedata.normalize("NFKC", value or "").strip().lower()


def eligible(item, plan, hypothesis, market):
    from .source_profile import discovery_only

    meta = item.get("metadata", {})
    return (
        item["kind"] != "search_snippet"
        and not discovery_only(item)
        and bool(item["text"].strip())
        and hypothesis["id"] in item["hypothesisIds"]
        and (
            item["sourceId"] in plan["sourceIds"]
            or bool(meta.get("memory", {}).get("versionId"))
            and meta.get("memory", {}).get("inheritedConclusion") is False
            or item.get("method") in ("existing_project_import", "existing_page_import")
            and meta.get("originProtocol") == "python-discovery-page-v1"
            and meta.get("imported") is True
            or (item["sourceId"], item["kind"], item.get("method"))
            in {
                ("manual", "manual", "existing_project_import"),
                ("manual", "manual", "user_supplement"),
                ("manual", "manual", "user_submitted_experiment"),
                ("survey", "survey", "survey_response"),
                ("web", "article", "existing_page_import"),
            }
        )
        and meta.get("languageVerified") is not False
        and item["language"] == market["language"]
        and (
            not market.get("region")
            or meta.get("marketVerified") is True
            and region(item.get("market")) == region(market["region"])
        )
    )


def works(run, state, plan, materials):
    from . import analysis_budget

    if analysis_budget.enabled(state):
        yield from analysis_budget.admitted(state, plan, materials)
    else:
        yield from all_works(plan, materials)


def all_works(plan, materials):
    # These are in-memory inputs to this enumeration, not cached authorization.
    # All generated passages share the same plan and each original's body.
    plan_hash = None
    for item in materials:
        source_hash = None
        for hypothesis in plan["hypotheses"]:
            for market in plan["markets"]:
                if not eligible(item, plan, hypothesis, market):
                    continue
                if plan_hash is None:
                    plan_hash = bound_hash(plan)
                if source_hash is None:
                    source_hash = bound_hash(item)
                for start in range(0, utf16_length(item["text"]), 3800):
                    chunk = utf16_slice(item["text"], start, start + 4000)
                    passages: list[dict] = []
                    at = 0
                    while at < utf16_length(chunk):
                        end = min(at + 800, utf16_length(chunk))
                        if end < utf16_length(chunk):
                            candidate = utf16_slice(chunk, at, end)
                            breaks = list(
                                re.finditer(r"[\n。！？.!?](?:\s|$)", candidate)
                            )
                            if (
                                breaks
                                and utf16_length(candidate[: breaks[-1].start()]) >= 200
                            ):
                                end = (
                                    at
                                    + utf16_length(candidate[: breaks[-1].start()])
                                    + 1
                                )
                        text = utf16_slice(chunk, at, end)
                        if text.strip():
                            passages.append(
                                {
                                    "ref": f"p{len(passages)}",
                                    "evidenceId": item["id"],
                                    "start": start + at,
                                    "end": start + end,
                                    "quote": text,
                                }
                            )
                        at = end
                    value = {
                        "protocol": PROTOCOL,
                        "evidenceId": item["id"],
                        "sourceHash": source_hash,
                        "hypothesis": hypothesis,
                        "market": market,
                        "planHash": plan_hash,
                        "start": start,
                        "passages": passages,
                    }
                    yield {**value, "key": "python-analysis:" + bound_hash(value)}


def claim_rows(run, state):
    return list(
        ResearchClaimV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).order_by("createdAt", "id")
    )


def reference_requirements(context):
    """Derive instructions from the same frozen evidence checked by validate()."""
    if context["phase"] == "analysis":
        return {
            "requiredReviewedPassageRefs": [
                p["ref"] for p in context["work"]["passages"]
            ],
            "instruction": (
                "Return one object with claims and reviewedPassageRefs. Copy "
                "requiredReviewedPassageRefs exactly in order. Each claim may "
                "cite only a unique subset of these passage refs. Other evidence "
                "IDs, tool results, memory and adjacent passages are not citable "
                "in this unit. Do not relabel other evidence with an allowed ref. "
                "Omit unsupported claims. An empty claims array is valid."
            ),
        }
    from . import fidelity_choices

    reviews = context["claim"]["semanticReview"]["citations"]
    if _selection_review(context):
        return {
            "instruction": (
                "Choose only an allowed decision for each citation. Preserve "
                "uncertainty and use only the original witness IDs for that citation."
            ),
            "allowedDecisionsByCitationIndex": [
                list(fidelity_choices.decisions(item)) for item in reviews
            ],
        }
    return {
        "instruction": (
            "A directional effectiveRole requires verdict passed, exact quoteSpans, "
            "hypothesisFit direct, audienceFit match or not_required, and the "
            "identical supported semantic role. Otherwise use context or irrelevant. "
            "Never upgrade the verdict, audience fit, or hypothesis fit to keep "
            "a directional role. Preserve opposing evidence and uncertainty."
        ),
        "allowedRolesByCitationIndex": [
            ["context", "irrelevant"]
            + (
                [item["role"]]
                if item["role"] in ("support", "oppose")
                and item["grounding"] != "unsupported"
                else []
            )
            for item in reviews
        ],
    }


def _review_payload(phase, payload):
    """Project the request only. The sealed context retains all original offsets."""
    if phase == "analysis":
        passages = payload["passages"]
        projected = {
            **payload,
            "passages": [{"ref": p["ref"], "quote": p["quote"]} for p in passages],
        }
        # The opening may contain essential provenance for a later passage.
        # Omit it only when the same text is already the registered prefix.
        if (
            passages
            and passages[0]["start"] == 0
            and "".join(p["quote"] for p in passages).startswith(payload["opening"])
        ):
            projected.pop("opening")
        return projected
    if phase == "semantic":
        private = {"storageKey", "analysisWorkKey", "analysisAdmission", "protocol"}
        return {
            **payload,
            "claim": {k: v for k, v in payload["claim"].items() if k not in private},
        }
    return payload


def prepare(run, state, target, *, selection=None):
    from . import analysis_budget, investigation_cycle

    cycle = investigation_cycle.active(run, state)
    if selection is not None and (
        not isinstance(selection, dict) or set(selection) != {"kind", "ref"}
    ):
        raise ResearchError("AGENT_ACTION_UNAVAILABLE")
    contract: type[Strict]
    if state.get("executionPolicyBundle") != "python-research-v1":
        raise ResearchError("ANALYSIS_PROTOCOL_NOT_VERIFIED")
    plan = json.loads(plan_row(run, state).data)
    materials = originals(run, state)
    completed = set(
        ResearchProcessedEvidenceV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).values_list("evidenceId", flat=True)
    )
    context = {
        "protocol": PROTOCOL,
        "plan": plan,
        "corrections": state.get("corrections", []),
        "phase": "transition",
    }
    if analysis_budget.enabled(state):
        context["analysisAdmission"] = analysis_budget.binding(
            state.get("analysisAdmission")
        )
        context["domainResponseRepair"] = "research-domain-response-repair-v1"
    pending_works = (
        work
        for work in works(run, state, plan, materials)
        if work["key"] not in completed
    )
    if selection is None:
        pending = next(pending_works, None)
    elif selection.get("kind") == "analyze":
        pending = next(
            (work for work in pending_works if work["key"] == selection.get("ref")),
            None,
        )
        if pending is None:
            raise ResearchError("AGENT_ACTION_UNAVAILABLE")
    else:
        if (
            not (cycle and selection.get("kind") in {"semantic", "fidelity"})
            and next(pending_works, None) is not None
        ):
            raise ResearchError("AGENT_ACTION_UNAVAILABLE")
        pending = None
    if pending:
        original = next(
            item for item in materials if item["id"] == pending["evidenceId"]
        )
        context.update(phase="analysis", work=pending, material=original)
        payload = {
            "goal": plan["objective"],
            "targetUsers": plan["targetUsers"],
            "hypothesis": pending["hypothesis"],
            "market": pending["market"],
            "passages": pending["passages"],
            "sourceContext": {
                key: original.get(key)
                for key in (
                    "title",
                    "url",
                    "sourceId",
                    "kind",
                    "completeness",
                    "metadata",
                )
            },
            "opening": utf16_slice(original["text"], 0, 1200),
            "corrections": context["corrections"],
        }
        if "analysisAdmission" in context:
            contract = BoundedExtraction
            payload["boundedSampling"] = {
                "maxClaims": 1,
                "instruction": "Return at most one most decision-relevant claim, or no claims. Preserve opposing evidence and qualifications in that claim and its limitations; never clip or silently drop a conflicting conclusion to fit this limit. Read every registered passage. Other windows remain unassessed.",
            }
        else:
            contract = Extraction
    else:
        for row in claim_rows(run, state):
            claim = json.loads(row.data)
            if claim.get("protocol") != PROTOCOL:
                raise ResearchError("CLAIM_PROTOCOL_NOT_VERIFIED")
            phase = (
                "semantic"
                if "semanticReview" not in claim
                else "fidelity"
                if "quoteFidelity" not in claim
                else None
            )
            if (
                selection is not None
                and phase
                and (selection.get("kind") != phase or selection.get("ref") != row.pk)
            ):
                if selection.get("kind") == "transition":
                    raise ResearchError("AGENT_ACTION_UNAVAILABLE")
                continue
            if phase:
                if cycle and any(
                    work["evidenceId"] in claim["evidenceIds"]
                    and work["key"] not in completed
                    for work in works(run, state, plan, materials)
                ):
                    if selection is not None:
                        raise ResearchError("AGENT_ACTION_UNAVAILABLE")
                    continue
                used = [
                    item for item in materials if item["id"] in claim["evidenceIds"]
                ]
                if {item["id"] for item in used} != set(claim["evidenceIds"]):
                    raise ResearchError("CLAIM_ORIGINAL_UNAVAILABLE")
                context.update(phase=phase, claimId=row.pk, claim=claim, materials=used)
                if (
                    "analysisAdmission" in context
                    and claim.get("analysisAdmission") != context["analysisAdmission"]
                ):
                    raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
                payload = {
                    "objective": plan["objective"],
                    "targetUsers": plan["targetUsers"],
                    "hypothesis": next(
                        h
                        for h in plan["hypotheses"]
                        if h["id"] == claim["hypothesisId"]
                    ),
                    "claim": claim,
                    "sourceContext": [
                        {
                            key: item.get(key)
                            for key in (
                                "id",
                                "url",
                                "title",
                                "kind",
                                "completeness",
                                "metadata",
                            )
                        }
                        for item in used
                    ],
                    "corrections": context["corrections"],
                }
                if phase == "fidelity" and _selection_review(context):
                    from . import fidelity_choices

                    payload["claim"] = fidelity_choices.project(claim)
                    contract = fidelity_choices.FidelityChoices
                elif phase == "fidelity":
                    payload["claim"], contract = fidelity_input(state, claim)
                else:
                    contract = SemanticNotes if _semantic_notes(context) else Semantic
                break
        else:
            if selection is not None and selection != {
                "kind": "transition",
                "ref": None,
            }:
                raise ResearchError("AGENT_ACTION_UNAVAILABLE")
            return {
                "purpose": "research_analysis_transition",
                "context": context,
                "request": {"internal": "evaluation"},
            }
    phase = context["phase"]
    if phase in {"analysis", "fidelity"}:
        payload["responseRequirements"] = reference_requirements(context)
    profile = context.get("analysisAdmission", {}).get("profile")
    if profile == FOCUSED and phase == "analysis":
        from .passage_focus import priority_refs

        # Hints refer to the sealed window. Never reorder it, preselect the
        # answer or reduce the required coverage/quotation checks.
        if refs := priority_refs(plan, context["work"]):
            payload["boundedSampling"]["instruction"] += (
                " Check " + ", ".join(refs) + " for specific steps, records or "
                "exceptions. These hints do not establish relevance or effect."
            )
    compact = profile in COMPACT_VERSIONS
    if compact:
        payload = _review_payload(phase, payload)
    prepared = prepare_model_work(
        purpose="research_" + phase,
        compact=compact,
        instructions=(
            "Use only the shortest complete set of refs for one relevant finding. "
            "Include all qualifications and contrary evidence. If only the topic "
            "matches, with no applicable observation, return no claims. Distinguish "
            "documented features, illustrations and measured outcomes."
            if profile in CHAIN_VERSIONS and phase == "analysis"
            else "Use concise explanations without repeating the task or quoting long passages. "
            + (
                "Prefer the smallest nonredundant set of passageRefs that fully "
                "grounds one atomic finding. Keep all contrary and qualifying passages. "
                "A hypothetical example is not a measured outcome."
                if phase == "analysis"
                else "Review every citation independently. Preserve all qualifications."
            )
            if compact
            else ""
        ),
        context=context,
        target=target,
        skill_name={
            "analysis": "research-analysis",
            "semantic": "research-semantic-review",
            "fidelity": "research-quotation-selection"
            if _selection_review(context)
            else "research-quotation-review",
        }[phase],
        payload=payload,
        contract=contract,
    )
    if phase in {"analysis", "fidelity"}:
        from . import domain_response_repair

        # This is a frozen execution policy, not part of the reviewed input.
        # Keep the historical evaluation audit's domain hash unchanged.
        prepared["agent"]["referenceRepair"] = domain_response_repair.REFERENCE_PROTOCOL
    if cycle:
        prepared["agentCycle"] = investigation_cycle.PROTOCOL
    return prepared


def authorize(run, state, work):
    from . import analysis_budget, investigation_cycle

    investigation_cycle.authorize(run, state, work)
    if run.currentStage == "executing" and not investigation_cycle.marker(work):
        raise ResearchError("AGENT_CYCLE_CHANGED")
    context = work["context"]
    if analysis_budget.enabled(state) != ("analysisAdmission" in context):
        raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
    if "analysisAdmission" in context:
        if not analysis_budget.enabled(state) or context[
            "analysisAdmission"
        ] != analysis_budget.binding(state.get("analysisAdmission")):
            raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
        plan = json.loads(plan_row(run, state).data)
        analysis_budget.verify(
            state["analysisAdmission"], plan, originals(run, state), state=state
        )
    if run.currentStage == "executing" and context.get("phase") == "transition":
        raise ResearchError("AGENT_ACTION_UNAVAILABLE")
    if (
        context["protocol"] != PROTOCOL
        or bound_hash(json.loads(plan_row(run, state).data))
        != bound_hash(context["plan"])
        or state.get("corrections", []) != context["corrections"]
    ):
        raise ResearchError("ANALYSIS_CONTEXT_CHANGED")
    current = {item["id"]: item for item in originals(run, state)}
    used = (
        [context["material"]]
        if context["phase"] == "analysis"
        else context.get("materials", [])
    )
    if any(bound_hash(current.get(item["id"])) != bound_hash(item) for item in used):
        raise ResearchError("ANALYSIS_ORIGINAL_CHANGED")
    if context.get("claimId"):
        row = ResearchClaimV3.objects.filter(
            pk=context["claimId"], runId=run.pk, revision=state["revision"]
        ).first()
        if not row or bound_hash(json.loads(row.data)) != bound_hash(context["claim"]):
            raise ResearchError("ANALYSIS_CLAIM_CHANGED")
        if "analysisAdmission" in context and (
            context["claim"].get("analysisAdmission") != context["analysisAdmission"]
            or context["claim"]["analysisWorkKey"]
            not in state["analysisAdmission"]["admittedKeys"]
            or not ResearchProcessedEvidenceV3.objects.filter(
                runId=run.pk,
                revision=state["revision"],
                evidenceId=context["claim"]["analysisWorkKey"],
            ).exists()
        ):
            raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
        if investigation_cycle.marker(work):
            completed = set(
                ResearchProcessedEvidenceV3.objects.filter(
                    runId=run.pk, revision=state["revision"]
                ).values_list("evidenceId", flat=True)
            )
            if any(
                item["evidenceId"] in context["claim"]["evidenceIds"]
                and item["key"] not in completed
                for item in works(run, state, context["plan"], list(current.values()))
            ):
                raise ResearchError("AGENT_ACTION_UNAVAILABLE")


def execute(call, request, **kwargs):
    if request.get("internal"):
        kwargs["authorize"]()
        return {"value": None, "attemptId": None, "replayed": False}
    from . import domain_response_repair

    return domain_response_repair.execute(call, request, **kwargs)


def isolate_failure(run, state, work, error):
    """Known technical failures with a durable attempt never become observations."""
    from need2code.core.models import ResearchMemoryOperation

    from . import ledger

    context = work["context"]
    if context["phase"] not in ("semantic", "fidelity") or error.status not in (
        422,
        502,
    ):
        return False
    if ledger.pending_unknown_ids(
        run.projectId.userId_id, run.pk, state["revision"], unresolved_only=True
    ):
        return False
    scope = f"research-model:v1:{run.pk}:{state['revision']}:{work['logicalTaskKey']}"
    attempts = list(
        ResearchMemoryOperation.objects.filter(
            userId=run.projectId.userId_id, scope__in=[scope + ":0", scope + ":1"]
        ).order_by("scope", "key")
    )
    if not attempts or any(
        json.loads(row.result)["status"] in ("started", "response_discarded")
        for row in attempts
    ):
        return False
    row = ResearchClaimV3.objects.get(
        pk=context["claimId"], runId=run.pk, revision=state["revision"]
    )
    claim = json.loads(row.data)
    failure = {
        "protocol": PROTOCOL,
        "status": "technical_failed",
        "errorCode": error.code,
        "inputHash": bound_hash(context),
        "requestSha256": work["requestSha256"],
        "logicalTaskKey": work["logicalTaskKey"],
        "attemptIds": [a.pk for a in attempts],
        "citations": [],
        "reviewedAt": iso_milliseconds(timezone.now()),
        "retryRequiresNewRevision": True,
    }
    claim["semanticReview" if context["phase"] == "semantic" else "quoteFidelity"] = (
        failure
    )
    if context["phase"] == "semantic":
        claim["quoteFidelity"] = {
            "protocol": PROTOCOL,
            "status": "blocked_by_semantic_failure",
            "citations": [],
        }
    row.data = stringify(claim)
    row.save(update_fields=["data"])
    return True


def _selection_review(context):
    return supports(
        context.get("analysisAdmission", {}).get("deliveryContract"), "evidenceReview"
    )


def _semantic_notes(context):
    return supports(
        context.get("analysisAdmission", {}).get("deliveryContract"),
        "semanticReviewFormat",
    )


def validate(raw, context):
    if context["phase"] == "semantic" and _semantic_notes(context):
        try:
            notes = SemanticNotes.model_validate(model_client.strict_json(raw))
        except (ValueError, ValidationError):
            raise ResearchError("INVALID_ANALYSIS_OUTPUT", 422) from None
        raw = stringify(
            {
                "citations": [
                    {
                        **note.model_dump(exclude={"limitationNote"}),
                        "limitations": [note.limitationNote]
                        if note.limitationNote
                        else [],
                    }
                    for note in notes.citations
                ]
            }
        )
    if context["phase"] == "fidelity" and _selection_review(context):
        from . import fidelity_choices

        try:
            choice = fidelity_choices.FidelityChoices.model_validate(
                model_client.strict_json(raw)
            ).model_dump()
        except (ValueError, ValidationError):
            raise ResearchError("INVALID_ANALYSIS_OUTPUT", 422) from None
        result = fidelity_choices.resolve(choice, context["claim"])
        raw = stringify(result)
    return validate_canonical(raw, context)


def validate_canonical(raw, context):
    contracts: dict[str, type[Strict]] = {
        "analysis": Extraction,
        "semantic": Semantic,
        "fidelity": Fidelity,
    }
    contract = (
        BoundedExtraction
        if context["phase"] == "analysis" and "analysisAdmission" in context
        else contracts[context["phase"]]
    )
    try:
        value = contract.model_validate(model_client.strict_json(raw)).model_dump()
    except (ValueError, ValidationError):
        raise ResearchError("INVALID_ANALYSIS_OUTPUT", 422) from None

    # Pydantic lengths count Unicode code points; persisted contracts count JS
    # UTF-16 units. The resource bound is checked recursively after parsing.
    def bounded(item):
        if isinstance(item, str) and utf16_length(item) > 4096:
            raise ResearchError("ANALYSIS_TEXT_LIMIT", 422)
        if isinstance(item, dict):
            for child in item.values():
                bounded(child)
        if isinstance(item, list):
            for child in item:
                bounded(child)

    bounded(value)
    if context["phase"] == "analysis":
        allowed = [p["ref"] for p in context["work"]["passages"]]
        if value["reviewedPassageRefs"] != allowed:
            raise ResearchError("ANALYSIS_COVERAGE_MISMATCH", 422)
        for claim in value["claims"]:
            refs = claim["passageRefs"]
            if len(refs) != len(set(refs)) or any(ref not in allowed for ref in refs):
                raise ResearchError("UNREGISTERED_QUOTE", 422)
    else:
        claim = context["claim"]
        if [item["citationIndex"] for item in value["citations"]] != list(
            range(len(claim["citations"]))
        ):
            raise ResearchError("REVIEW_COVERAGE_MISMATCH", 422)
        if context["phase"] == "fidelity":
            for item in value["citations"]:
                quote = claim["citations"][item["citationIndex"]]["quote"]
                for span in item["quoteSpans"]:
                    if (
                        span["end"] > utf16_length(quote)
                        or span["start"] >= span["end"]
                        or utf16_slice(quote, span["start"], span["end"])
                        != span["text"]
                    ):
                        raise ResearchError("QUOTE_LOCATOR_MISMATCH", 422)
                semantic = claim["semanticReview"]["citations"][item["citationIndex"]]
                if item["verdict"] == "passed" and (
                    not item["quoteSpans"] or semantic["grounding"] == "unsupported"
                ):
                    raise ResearchError("UNWITNESSED_REVIEW", 422)
                if item["effectiveRole"] in ("support", "oppose") and (
                    item["verdict"] != "passed"
                    or semantic["role"] != item["effectiveRole"]
                    or semantic["grounding"] == "unsupported"
                    or item["hypothesisFit"] != "direct"
                    or item["audienceFit"] not in ("match", "not_required")
                ):
                    raise ResearchError("REVIEW_ROLE_ESCALATION", 422)
    return value


def commit(run, state, value, *, work=None):
    if work is None:
        work = json.loads(
            AgentStep.objects.get(pk=state["foregroundWork"]["stepId"]).input
        )
    context = work["context"]
    phase = context["phase"]
    if phase == "transition":
        run.currentStage = "evaluating"
        return
    if phase == "analysis":
        original = context["material"]
        unit = context["work"]
        for candidate in value["claims"]:
            citations = [
                {
                    "evidenceId": original["id"],
                    "quote": p["quote"],
                    "start": p["start"],
                    "end": p["end"],
                }
                for p in unit["passages"]
                if p["ref"] in candidate["passageRefs"]
            ]
            claim = {
                key: item for key, item in candidate.items() if key != "passageRefs"
            }
            claim.update(
                protocol=PROTOCOL,
                hypothesisId=unit["hypothesis"]["id"],
                language=unit["market"]["language"],
                region=unit["market"].get("region"),
                citations=citations,
                evidenceIds=[original["id"]],
                independentKeys=[original["independentKey"]],
                analysisWorkKey=unit["key"],
            )
            if "analysisAdmission" in context:
                claim["analysisAdmission"] = context["analysisAdmission"]
            storage = "python-claim:" + bound_hash(claim)
            claim["storageKey"] = storage
            ResearchClaimV3.objects.get_or_create(
                runId=run.pk,
                revision=state["revision"],
                hypothesisId=claim["hypothesisId"],
                language=claim["language"],
                semanticKey=storage,
                defaults={
                    "region": claim["region"],
                    "statement": claim["statement"],
                    "data": stringify(claim),
                },
            )
        ResearchProcessedEvidenceV3.objects.create(
            runId=run.pk, revision=state["revision"], evidenceId=unit["key"]
        )
    else:
        row = ResearchClaimV3.objects.get(pk=context["claimId"])
        claim = json.loads(row.data)
        key = "semanticReview" if phase == "semantic" else "quoteFidelity"
        claim[key] = {
            "protocol": PROTOCOL,
            "inputHash": bound_hash(context),
            **value,
            "reviewedAt": iso_milliseconds(timezone.now()),
        }
        row.data = stringify(claim)
        row.save(update_fields=["data"])
