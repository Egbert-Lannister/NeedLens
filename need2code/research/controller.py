"""One durable decision or selected domain action; never an open-ended loop."""

import json
from copy import copy

from pydantic import ValidationError

from need2code.core.models import AgentDecision, ResearchGapV3, ResearchTask

from .agent_contracts import (
    ActionCandidate,
    ActionChoice,
    ActionReceipt,
    AgentObservationV2,
    AgentObservationV3,
    AgentObservationV4,
)
from .definition import prepare_model_work
from .identity import bound_hash, stringify
from .model_client import strict_json
from .persistence import ResearchError

PROTOCOL = "research-agent-v1"
DECISION = "research-agent-decision-v1"
HANDOFF = "research-agent-handoff-v1"
CONTROL_KINDS = {"request_input", "propose_revision"}


def enabled(state):
    return state.get("orchestrationProtocol") == PROTOCOL


def investigation_enabled(state, stage=None):
    from .agent_policy import INVESTIGATION_PROTOCOL

    return (
        enabled(state)
        and state.get("agentControl", {}).get("strategy") == INVESTIGATION_PROTOCOL
        and (stage is None or stage in {"executing", "analyzing", "evaluating"})
    )


def investigation_for(run, state, choices, feedback=None, *, full_corpus=None):
    if not investigation_enabled(state, run.currentStage):
        return None
    from . import investigation_priority

    if full_corpus is None:
        full_corpus = (
            feedback is None or feedback.get("protocol") == "research-feedback-v2"
        )
    result = investigation_priority.build(
        run, state, choices, feedback=feedback, full_corpus=full_corpus
    )
    from . import path_planning

    return (
        path_planning.relax_soft_ranking(result, choices)
        if path_planning.enabled(state)
        else result
    )


def assessment_for(investigation, candidate_id):
    if investigation is None:
        return None
    try:
        return next(
            item
            for item in investigation["assessments"]
            if item["candidate_id"] == candidate_id
        )
    except (KeyError, StopIteration, TypeError):
        raise ResearchError("AGENT_INVESTIGATION_CHANGED") from None


def investigation_receipt(investigation, candidate_id):
    if investigation is None:
        return {}
    return {
        "investigation": {
            "protocol": investigation["protocol"],
            "basis_hash": investigation["basis_hash"],
            "assessment": assessment_for(investigation, candidate_id),
        }
    }


def _investigation_projection(investigation):
    """Keep authority references in frozen work without spending prompt space."""
    if investigation is None:
        return None, None
    dependencies = investigation["dependencies"]
    return {
        **{key: value for key, value in investigation.items() if key != "dependencies"},
        "dependency_manifest": {
            "count": len(dependencies),
            "sha256": bound_hash(dependencies),
        },
    }, dependencies


def candidates(run, state):
    from . import agent_actions, collection, delivery_policy, planning

    choices = agent_actions.candidates(run, state)
    # Human handoffs are available only at evidence boundaries, not in place of
    # deterministic conversions or required review/approval steps.
    if (
        run.currentStage == "executing"
        and not delivery_policy.closure_requested(state)
        and (not choices or all(item["kind"] == "transition" for item in choices))
        and agent_actions.wait_until(run, state) is None
    ):
        failed = ResearchTask.objects.filter(
            runId=run, revision=state["revision"], status="failed"
        ).exists()
        gaps = list(
            ResearchGapV3.objects.filter(
                runId=run.pk, revision=state["revision"], status="open"
            ).values_list("gapKey", flat=True)
        )
        if (
            not choices
            or failed
            or gaps
            or not ResearchTask.objects.filter(
                runId=run, revision=state["revision"]
            ).exists()
        ):
            condition = bound_hash(
                {
                    "choices": choices,
                    "gaps": sorted(gaps),
                    "failed": failed,
                    "plan": collection.plan_row(run, state).data,
                    "planVersion": state["planVersion"],
                    "tasks": list(
                        ResearchTask.objects.filter(
                            runId=run, revision=state["revision"]
                        )
                        .order_by("pk")
                        .values("id", "spec", "status")
                    ),
                    "readiness": planning.readiness(
                        state["sourceIds"], run.projectId.userId_id
                    ),
                }
            )
            for kind, label in (
                ("request_input", "Request missing source material from the user"),
                (
                    "propose_revision",
                    "Ask the user to authorize a revised research plan",
                ),
            ):
                choices.append(
                    {
                        "id": bound_hash([run.pk, state["revision"], kind, condition]),
                        "kind": kind,
                        "ref": None,
                        "label": label,
                        "gap_ids": sorted(gaps),
                        "budget": "local",
                        "precondition_hash": condition,
                    }
                )
    return [ActionCandidate.model_validate(item).model_dump() for item in choices]


def legal(run, state, candidate):
    if candidate not in recovery_candidates(run, state):
        raise ResearchError("AGENT_ACTION_STALE")


def recovery_candidates(run, state):
    # A paused/failed frozen step still needs authorization before explicit
    # resume. This is only a read projection; it never makes the run runnable.
    if state.get("foregroundWork") and run.status in {"paused", "failed"}:
        run = copy(run)
        run.status = "running"
    return candidates(run, state)


def next_unit(run, state):
    """Choose a handler and action metadata without performing I/O."""
    from . import delivery_policy, path_planning

    control = state["agentControl"]
    delivery_policy.advance(run, state)
    pending = control.get("pendingAction")
    if pending:
        legal(run, state, pending["candidate"])
        return action_handler(pending["candidate"], run.currentStage, state), pending
    choices = candidates(run, state)
    if not choices:
        raise ResearchError("SOURCE_RETRY_NOT_BEFORE", 503)
    # Action, model-call and source-page quotas no longer stop a run.
    # public = agent_policy.public_state(run, state)
    # if (
    #     investigation_cycle.active(run, state)
    #     and any(item["kind"] in {"analyze", "semantic", "fidelity"} for item in choices)
    #     and public["used"]["model_calls"] >= public["limits"]["model_calls"]
    # ):
    #     raise ResearchError("AGENT_BUDGET_EXHAUSTED")
    # affordable = [
    #     item
    #     for item in choices
    #     if item["budget"] == "local"
    #     or public["used"][
    #         "source_pages" if item["budget"] == "source" else "model_calls"
    #     ]
    #     < public["limits"][
    #         "source_pages" if item["budget"] == "source" else "model_calls"
    #     ]
    # ]
    # if not affordable or public["used"]["actions"] >= public["limits"]["actions"]:
    #     raise ResearchError("AGENT_BUDGET_EXHAUSTED")
    affordable = choices
    direct = None
    if delivery_policy.enabled(state):
        eligible = set(path_planning.hard_eligible(affordable))
        required = [
            item
            for item in affordable
            if item["id"] in eligible
            and item["kind"]
            in {"analyze", "semantic", "fidelity", "evaluate_draft", "evaluate_review"}
        ]
        legal_choices = [item for item in affordable if item["id"] in eligible]
        if required:
            direct = required[0]
        else:
            direct = delivery_policy.preferred_source(run, state, legal_choices)
        if direct is None and len(legal_choices) == 1:
            direct = legal_choices[0]
    if (
        direct is not None
        or len(affordable) == 1
        and not (
            path_planning.enabled(state)
            and investigation_enabled(state, run.currentStage)
        )
    ):
        item = direct or affordable[0]
        investigation = investigation_for(run, state, affordable)
        pending = {
            "candidate": item,
            "summary": (
                "The delivery policy dispatches this ready, approved source task."
                if direct
                and item["kind"] == "collect_page"
                and delivery_policy.source_first(state)
                else "The delivery policy deterministically dispatches this required or sole authorized action."
                if direct
                else "Only one authorized action is available."
            ),
            "gap_ids": item["gap_ids"],
            "decision_sequence": control["decisionSequence"],
            **investigation_receipt(investigation, item["id"]),
        }
        control["pendingAction"] = pending
        return action_handler(item, run.currentStage, state), pending
    return __import__(__name__, fromlist=["prepare"]), None


def action_handler(candidate, stage, state=None):
    from . import agent_actions, investigation_cycle

    if candidate["kind"] in CONTROL_KINDS:
        return __import__(__name__, fromlist=["prepare"])
    return agent_actions.handler(
        candidate, stage, cycle=investigation_cycle.enabled(state or {})
    )


def handler_for_work(work):
    from . import analysis, investigation_cycle, missions, parallel
    from .tools import handler_for

    cycle = investigation_cycle.marker(work)
    if parallel.is_work(work):
        return parallel
    if work.get("context", {}).get("protocol") == missions.PROTOCOL:
        return missions
    if work.get("context", {}).get("protocol") in (DECISION, HANDOFF):
        return __import__(__name__, fromlist=["prepare"])
    if (
        cycle
        and work["stage"] in {"executing", "analyzing"}
        and work.get("context", {}).get("protocol") == analysis.PROTOCOL
    ):
        return analysis
    return handler_for(work["stage"])


def prepare_action(run, state, target, action):
    from . import agent_actions

    candidate = action["candidate"]
    legal(run, state, candidate)
    if candidate["kind"] in CONTROL_KINDS:
        return {
            "purpose": "agent_handoff",
            "context": {"protocol": HANDOFF, "action": action},
            "request": {"internal": True},
        }
    return agent_actions.prepare(run, state, target, candidate)


def prepare(run, state, target):
    from . import (
        agent_observation,
        agent_policy,
        path_planning,
        path_response_v2,
        planning,
    )

    choices = candidates(run, state)
    public = agent_policy.public_state(run, state)
    # choices = [
    #     item
    #     for item in choices
    #     if item["budget"] == "local"
    #     or public["used"][
    #         "source_pages" if item["budget"] == "source" else "model_calls"
    #     ]
    #     < public["limits"][
    #         "source_pages" if item["budget"] == "source" else "model_calls"
    #     ]
    # ]
    feedback = agent_observation.build(run, state, full_corpus=True)
    readiness = planning.readiness(state["sourceIds"], run.projectId.userId_id)
    investigation = investigation_for(run, state, choices, feedback)
    paths = (
        path_planning.freeze(run, state, choices, investigation)
        if investigation and path_planning.enabled(state)
        else None
    )
    investigation, investigation_dependencies = _investigation_projection(investigation)
    observation_contract = (
        AgentObservationV4
        if paths
        else AgentObservationV3
        if investigation
        else AgentObservationV2
    )
    observation = observation_contract.model_validate(
        {
            "protocol": PROTOCOL,
            "observation_version": 4 if paths else 3 if investigation else 2,
            "stage": run.currentStage,
            "revision": state["revision"],
            "plan_version": state["planVersion"],
            "decision_sequence": state["agentControl"]["decisionSequence"],
            "objective": run.objective[:4096],
            "candidates": choices,
            "gaps": [
                {
                    "gapKey": gap["id"],
                    "hypothesisId": scope["hypothesis_id"],
                    "kind": gap["kind"],
                    "language": scope["language"],
                    "region": scope["region"],
                }
                for scope in feedback["scopes"]
                for gap in scope["gaps"]
                if gap["status"] == "open"
            ],
            "source_statuses": readiness[:32],
            "budget": {"limits": public["limits"], "used": public["used"]},
            "feedback": feedback,
            **({"investigation": investigation} if investigation else {}),
            **(
                {"path_planning": path_planning.prompt_projection(paths)}
                if paths
                else {}
            ),
            "truncated": feedback["truncated"]
            or len(run.objective) > 4096
            or len(readiness) > 32,
        }
    ).model_dump()
    # Never drop or rewrite candidate identities to meet the request bound.
    # An oversized legal set fails before freezing work or reserving an attempt.
    if (
        len(stringify(observation).encode("utf-8"))
        > agent_observation.MAX_OBSERVATION_BYTES
    ):
        raise ResearchError("AGENT_OBSERVATION_LIMIT", 413)
    context = {"protocol": DECISION, "observation": observation}
    if investigation_dependencies is not None:
        context["investigationDependencies"] = investigation_dependencies
    if paths:
        context["pathPlanning"] = paths
    response_v2 = paths and paths.get("responseProtocol") == path_response_v2.PROTOCOL
    work = prepare_model_work(
        purpose="agent_decision",
        context=context,
        target=target,
        skill_name=path_response_v2.SKILL
        if response_v2
        else "research-path-selection"
        if paths
        else "research-investigation-selection"
        if investigation
        else "research-selection",
        payload=observation,
        contract=path_response_v2.response_contract(paths)
        if response_v2
        else path_planning.PathChoice
        if paths
        else ActionChoice,
    )
    if response_v2:
        path_response_v2.check_request_size(
            work, agent_observation.MAX_OBSERVATION_BYTES
        )
    return work


def authorize(run, state, work):
    if not enabled(state):
        raise ResearchError("AGENT_PROTOCOL_CHANGED")
    context = work["context"]
    if context["protocol"] == HANDOFF:
        if state["agentControl"].get("pendingAction") != context["action"]:
            raise ResearchError("AGENT_ACTION_STALE")
        legal(run, state, context["action"]["candidate"])
    else:
        observed = context["observation"]
        # Absence is the frozen V1 contract. Never fill defaults or rebuild its
        # request. Unknown versions cannot silently downgrade to that branch.
        if "observation_version" in observed:
            if type(observed["observation_version"]) is not int or observed[
                "observation_version"
            ] not in (2, 3, 4):
                raise ResearchError("AGENT_OBSERVATION_VERSION_UNSUPPORTED")
            from . import agent_observation

            try:
                (
                    AgentObservationV4
                    if observed["observation_version"] == 4
                    else AgentObservationV3
                    if observed["observation_version"] == 3
                    else AgentObservationV2
                ).model_validate(observed)
            except ValidationError:
                raise ResearchError("AGENT_DECISION_STALE") from None
            # Frozen V2/V3 decisions keep their original feedback and ranking
            # algorithms. A new corpus projection cannot silently widen them.
            full_corpus = observed["feedback"]["protocol"] == "research-feedback-v2"
            if bound_hash(observed["feedback"]) != bound_hash(
                agent_observation.build(run, state, full_corpus=full_corpus)
            ):
                raise ResearchError("AGENT_DECISION_STALE")
            if observed["observation_version"] in (3, 4):
                current_investigation = investigation_for(
                    run,
                    state,
                    observed["candidates"],
                    observed["feedback"],
                    full_corpus=full_corpus,
                )
                if full_corpus:
                    current_investigation, dependencies = _investigation_projection(
                        current_investigation
                    )
                    if context.get("investigationDependencies") != dependencies:
                        raise ResearchError("AGENT_INVESTIGATION_CHANGED")
                if current_investigation is None or bound_hash(
                    current_investigation
                ) != bound_hash(observed["investigation"]):
                    raise ResearchError("AGENT_INVESTIGATION_CHANGED")
                if observed["observation_version"] == 4:
                    from . import path_planning, path_response_v2

                    path_planning.authorize(
                        run,
                        state,
                        context["pathPlanning"],
                        observed["candidates"],
                        current_investigation,
                    )
                    if context["pathPlanning"].get("responseProtocol") == (
                        path_response_v2.PROTOCOL
                    ) and not path_planning.matches_projection(context):
                        raise ResearchError("INQUIRY_DECISION_CHANGED", 409)
        if (
            observed["revision"] != state["revision"]
            or observed["plan_version"] != state["planVersion"]
            or observed["stage"] != run.currentStage
            or observed["decision_sequence"]
            != state["agentControl"]["decisionSequence"]
            or state["agentControl"].get("pendingAction")
        ):
            raise ResearchError("AGENT_DECISION_STALE")
        current = recovery_candidates(run, state)
        if any(item not in current for item in observed["candidates"]):
            raise ResearchError("AGENT_DECISION_STALE")


def validate(raw, context):
    path_version = context["observation"].get("observation_version") == 4
    if len(raw.encode("utf-8")) > (65536 if path_version else 16384):
        raise ResearchError("MODEL_RESPONSE_LIMIT", 413)
    if path_version:
        from . import path_planning

        recoverable = {
            "MODEL_INVALID_JSON",
            "INVALID_INVESTIGATION_PATH",
            "INVESTIGATION_PATH_COMPARISON_REQUIRED",
            "INVESTIGATION_PATH_OUTSIDE_APPROVAL",
            "INVALID_AGENT_CHOICE",
        }
        try:
            parsed = strict_json(raw)
            try:
                return path_planning.validate(parsed, context)
            except ResearchError as error:
                if error.code != "DERIVED_QUERY_BUDGET_EXHAUSTED":
                    raise
                return path_planning.validate(
                    path_planning.within_query_budget(parsed, context), context
                )
        except ResearchError as error:
            # A legacy frozen observation can lack the server ranking. Never
            # manufacture a fallback choice from the rejected model reply.
            investigation = context["observation"].get("investigation")
            if (
                error.code not in recoverable
                or not isinstance(investigation, dict)
                or not investigation.get("ordered_ids")
                or not investigation.get("assessments")
            ):
                raise
            return path_planning.fallback(context, error.code)
    try:
        choice = ActionChoice.model_validate(strict_json(raw))
    except ValidationError:
        raise ResearchError("INVALID_AGENT_CHOICE", 422) from None
    candidate = next(
        (
            item
            for item in context["observation"]["candidates"]
            if item["id"] == choice.candidate_id
        ),
        None,
    )
    if (
        not candidate
        or not choice.summary.strip()
        or len(set(choice.gap_ids)) != len(choice.gap_ids)
        or not set(choice.gap_ids) <= set(candidate["gap_ids"])
    ):
        raise ResearchError("INVALID_AGENT_CHOICE", 422)
    investigation = context["observation"].get("investigation")
    if context["observation"].get("observation_version") == 3:
        if not isinstance(investigation, dict):
            raise ResearchError("AGENT_INVESTIGATION_CHANGED")
        assessment = assessment_for(investigation, choice.candidate_id)
        if (
            choice.candidate_id not in investigation["eligible_ids"]
            or assessment["target_gap_ids"]
            and not set(choice.gap_ids) & set(assessment["target_gap_ids"])
        ):
            raise ResearchError("AGENT_CHOICE_NOT_PRIORITIZED", 422)
    return choice.model_dump()


def execute(call, request, *, target, authorize, validate, cancelled):
    from . import model_client

    if request.get("internal"):
        authorize()
        return {"value": {}, "attemptId": None, "replayed": False}
    return model_client.execute(
        call,
        request,
        target=target,
        authorize=authorize,
        validate=validate,
        cancelled=cancelled,
    )


def commit(run, state, value):
    from need2code.core.models import AgentStep

    work = json.loads(AgentStep.objects.get(pk=state["foregroundWork"]["stepId"]).input)
    context = work["context"]
    control = state["agentControl"]
    if context["protocol"] == HANDOFF:
        action = context["action"]
        run.status = "paused"
        control["wait"] = {
            "reason": "user_input"
            if action["candidate"]["kind"] == "request_input"
            else "plan_revision",
            "message": action["summary"],
            "gap_ids": action["gap_ids"],
        }
        return
    choice = (
        validate(stringify(value), context)
        if context["observation"].get("observation_version") in (3, 4)
        else ActionChoice.model_validate(value).model_dump()
    )
    candidate = next(
        item
        for item in context["observation"]["candidates"]
        if item["id"] == choice["candidate_id"]
    )
    legal(run, state, candidate)
    if context["observation"].get("observation_version") == 4:
        from . import path_planning

        path_planning.commit(
            run, state, choice, context, decision_ref=state["foregroundWork"]["stepId"]
        )
    control["pendingAction"] = {
        "candidate": candidate,
        "summary": choice["summary"],
        "gap_ids": choice["gap_ids"],
        "decision_sequence": control["decisionSequence"],
        **investigation_receipt(
            context["observation"].get("investigation"), candidate["id"]
        ),
    }
    control["decisionSequence"] += 1
    AgentDecision.objects.create(
        runId=run,
        decision="agent_action_selected",
        rationale=stringify({"protocol": PROTOCOL, **control["pendingAction"]}),
        requiresApproval=candidate["kind"] in CONTROL_KINDS,
    )


def completed(state, work, result, *, isolated=False):
    action = work.get("agentAction")
    if not action:
        return
    candidate = action["candidate"]
    state["agentControl"]["lastReceipt"] = ActionReceipt.model_validate(
        {
            "candidate_id": candidate["id"],
            "label": candidate["label"],
            "summary": action["summary"],
            "gap_ids": action["gap_ids"],
            "status": "isolated_failure" if isolated else "completed",
            "attempt_id": result.get("attemptId"),
        }
    ).model_dump()
    if action.get("investigation"):
        state["agentControl"]["lastReceipt"]["investigation"] = action["investigation"]
    state["agentControl"]["pendingAction"] = None


def isolate_failure(run, state, work, error):
    from . import optional_failure

    return optional_failure.isolate_failure(run, state, work, error)
