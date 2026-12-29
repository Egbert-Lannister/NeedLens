"""Alternate discovery, frozen one-window admission, double review and a probe.

Only the current window is active. During collection its completed checkpoint
lives in reviewBatches. Replay reconstructs exactly the admitted prefix before
any subsequent decision or final admission. Proposals never become claims.
"""

import json

from need2code.core.models import ResearchProcessedEvidenceV3, ResearchTask

from . import (
    adaptive_reading,
    agent_policy,
    analysis,
    analysis_budget,
    capability_eval,
    decision_value,
    evaluation,
    evaluation_audit,
    inquiries,
    page_transfer,
    prediction_review,
    probe_authority,
    query_planning,
    review_decision,
    review_schedule,
)
from . import (
    delivery_policy as delivery,
)
from .collection import plan_row
from .identity import bound_hash, stringify
from .persistence import ResearchError


def _require(condition):
    if not condition:
        raise ResearchError("RESEARCH_REVIEW_CHANGED", 409)


def _approved(run, state):
    policy = state["deliveryPolicy"]
    _require(
        delivery.enabled(state)
        and policy["config"].get("reviewLoop") in delivery.REVIEW_VERSIONS
        and agent_policy.approved_first(state)
        and state.get("evidencePlanning") == query_planning.VERSION
        and inquiries.enabled(state)
        and not state.get("purged")
        and not state.get("contentBlock")
        and inquiries.approved_scope(run, state).get("deliveryPolicy")
        == delivery.authority(state)
    )


def _room(run, state, used):
    """One decision, search and extraction, and a further independently reviewed read."""
    total = agent_policy.usage(run, state)
    limits = state["agentControl"]["limits"]
    free = {k: limit - max(used[k], total[k]) for k, limit in limits.items()}
    free["source_pages"] = min(
        free["source_pages"], delivery.CONFIG["maxSourceCalls"] - total["source_pages"]
    )
    reserve = delivery.reserve(state)
    progress = state["deliveryPolicy"]["progress"]
    free["source_pages"] = min(
        free["source_pages"],
        delivery.CONFIG["maxSourcesWithoutOriginal"]
        - (used["source_pages"] - progress["sourceCallsAtGain"]),
    )
    free["actions"] = min(
        free["actions"] - reserve,
        delivery.CONFIG["maxActionsWithoutOriginal"]
        - (used["actions"] - progress["actionsAtGain"]),
    )
    free["model_calls"] -= reserve + delivery.CONFIG["explorationTurnAllowance"]
    return total, free


def _costs(state, total, room, *, decision_pending):
    # The no-progress guard limits pages before the next gain. The ledger
    # must also cover every subsequent read and both reviews after that gain.
    available = dict(room)
    available["actions"] = (
        state["agentControl"]["limits"]["actions"]
        - total["actions"]
        - delivery.reserve(state)
    )
    for key in ("actions", "model_calls"):
        available[key] -= int(decision_pending)
    return decision_value.costs(available, delivery.CONFIG["maxExtractsPerDiscovery"])


def _fits(room, reading):
    cost = 3 if reading else 0
    return (
        room["source_pages"] >= 2
        and room["actions"] >= cost + 6
        and room["model_calls"] >= cost + 4
    )


def _manifest(run, state, plan, materials, checkpoints):
    policy = state["deliveryPolicy"]
    return analysis_budget.build(
        plan,
        materials,
        optional_failure_report=delivery.optional_failure_report(run, state),
        delivery_contract=policy["protocol"],
        selection=policy["config"]["analysisProfile"],
        checkpoints=checkpoints,
    )


def _verified(run, state, manifest):
    source = evaluation.inputs(
        run, dict(state, analysisAdmission=manifest), reading=True
    )
    evaluation_audit.verify_claims(source)
    adaptive_reading.verify_history(manifest, source)
    return source


def _history(run, state):
    batches = state["deliveryPolicy"]["reviewBatches"]
    plan = json.loads(plan_row(run, state).data)
    manifest = _manifest(
        run,
        state,
        plan,
        analysis.originals(run, state),
        [b["checkpoint"] for b in batches],
    )
    _require(len(manifest["rounds"]) == len(batches) and not manifest["stopReason"])
    source = _verified(run, state, manifest)
    for row, batch in zip(manifest["rounds"], batches, strict=True):
        _require(
            row["bindingHash"] == batch["bindingHash"]
            and batch["outcomes"]
            == adaptive_reading._outcomes(
                source,
                row["keys"],
                local=state["deliveryPolicy"]["config"]["reviewLoop"]
                == delivery.BODY_LOOP,
            )
        )
    return source


def processed_prefix(run, state):
    _approved(run, state)
    return tuple(_history(run, state)["analysisAdmission"]["admittedKeys"])


def resume(run, state):
    """Bind the remaining full corpus without reading a single prefix key twice."""
    _approved(run, state)
    source = _history(run, state)
    prefix = source["analysisAdmission"]
    step = adaptive_reading.checkpoint(
        run, dict(state, analysisAdmission=prefix), source["plan"], source
    )
    if state["deliveryPolicy"]["config"]["reviewLoop"] == delivery.TEST_LOOP:
        prediction_review.attach(step, state["deliveryPolicy"]["reviewBatches"][-1])
    state["analysisAdmission"] = _manifest(
        run, state, source["plan"], source["evidence"], [*prefix["checkpoints"], step]
    )
    _require(
        state["analysisAdmission"]["rounds"][: len(prefix["rounds"])]
        == prefix["rounds"]
    )


def _scope(row):
    return (row["hypothesisId"], row["language"], row.get("region") or "")


def _targets(run, state, scope):
    from . import agent_actions

    h, lang, region = scope
    tasks = ResearchTask.objects.filter(
        runId=run,
        revision=state["revision"],
        status="pending",
        attempts=0,
        nextAttemptAt__isnull=True,
    ).order_by("createdAt", "pk")
    if state["deliveryPolicy"]["config"]["reviewLoop"] in delivery.VALUE_VERSIONS:
        tasks = agent_actions._ready_tasks(run, list(tasks))
    for task in tasks:
        spec = json.loads(task.spec)
        if (
            spec["kind"] == "discover"
            and h in spec["hypothesisIds"]
            and spec["language"] == lang
            and (spec.get("region") or "") == region
        ):
            if (
                state["deliveryPolicy"]["config"]["reviewLoop"]
                in delivery.VALUE_VERSIONS
            ):
                inquiries.authorize_task(run, state, task)
            yield {
                "id": task.pk,
                "source": spec["sourceId"],
                "intent": spec.get("intent", "context"),
                "query": spec["query"],
            }


def _latest_claims(source):
    manifest = source["analysisAdmission"]
    latest = set(manifest["rounds"][-1]["keys"])
    return {c["id"] for c in source["claims"] if c["data"]["analysisWorkKey"] in latest}


def _decision(run, state, source):
    """Only replayable findings, kept whole including limitations and independence."""
    policy = state["deliveryPolicy"]
    active = policy["activeReview"]
    manifest = source["analysisAdmission"]
    feedback = review_decision.feedback(source["observations"], _latest_claims(source))
    if not feedback:
        return None
    scope = feedback["scope"]
    h = next(h for h in source["plan"]["hypotheses"] if h["id"] == scope[0])
    if not h.get("evidenceTest"):
        return None
    if policy["config"]["reviewLoop"] != delivery.TEST_LOOP:
        review_decision.annotate_cues(feedback, source["claims"], source["plan"])
    pending = review_decision.order_pending(
        list(_targets(run, state, scope)), feedback["findings"]
    )
    fresh = [f for f in source["observations"] if f["ref"] in feedback["freshRefs"]]
    terms = probe_authority.menu(run, state, *scope, evidence=fresh)
    prior = [
        b["choice"]["proposal"]
        for b in policy.get("reviewBatches", [])
        if b.get("scope") == list(scope) and "proposal" in b["choice"]
    ]
    data = {
        "version": policy["config"]["reviewLoop"],
        "revision": state["revision"],
        "sequence": state["agentControl"]["decisionSequence"],
        "binding": manifest["rounds"][-1]["bindingHash"],
        **feedback,
        "question": h["question"],
        "objective": source["plan"]["objective"],
        "predictions": h["evidenceTest"],
        "priorProposals": prior,
        "pending": pending,
        "releasable": page_transfer.eligible(run, state, source, feedback),
        "publicTerms": terms,
        "room": active["room"],
    }
    if data["version"] == delivery.TEST_LOOP:
        from . import page_preference, reading_options

        data["pending"].extend(page_preference.options(run, state, source, feedback))
        # Do not buy an optional decision if there is nothing left to steer.
        if (
            not pending
            and not terms
            and not any(
                not u["admitted"]
                and [
                    u["hypothesisId"],
                    u["market"]["language"],
                    u["market"].get("region") or "",
                ]
                == scope
                for u in manifest["units"]
            )
        ):
            return None
        data["readingOptions"] = reading_options.options(run, state, source, feedback)
        data["priorTests"] = prediction_review.history(
            policy.get("reviewBatches", []), scope
        )
        schedule = policy["config"].get("reviewSchedule")
        if schedule in delivery.GUIDED_SCHEDULES:
            data["schedule"] = schedule
            if schedule == delivery.REVISIT_REVIEW:
                from . import deferred_leads

                data["pending"].extend(deferred_leads.options(run, state, source, data))
            # At most one unused, already booked optional page is transferable.
            # The decision itself and the whole follow-up still have to fit.
            pending_count = delivery._pending(run, state).count()
            head = review_schedule.headroom(
                state,
                active["reviewed"],
                active["room"],
                pending=pending_count - int(bool(data["releasable"])),
                before_read=False,
            )
            if not head["fitsWithoutTransfer"]:
                data["publicTerms"] = []
                data["releasable"] = []
                data["searchUnavailable"] = "preserve_outstanding_work_and_delivery"
                if (
                    not pending_count
                    and not any(p.get("kind") == "deferred" for p in data["pending"])
                    and not data["readingOptions"]
                    and not any(
                        not u["admitted"] and u["hypothesisId"] == scope[0]
                        for u in manifest["units"]
                    )
                ):
                    return None
    if data["version"] in delivery.VALUE_VERSIONS:
        data["costs"] = _costs(
            state, active["reviewed"], active["room"], decision_pending=True
        )
    # Skip this optional turn rather than truncate contrary evidence or limits.
    payload = stringify(data)
    if data["version"] in delivery.VALUE_VERSIONS:
        payload = stringify(payload)
    overhead = 12288 if data["version"] == delivery.TEST_LOOP else 8192
    return (
        data
        if len(payload.encode()) + overhead
        <= state["agentControl"]["contextBudgetBytes"]
        else None
    )


def _finish(
    state, source, choice, status, total, *, data=None, selected=None, proof=None
):
    policy = state["deliveryPolicy"]
    active = policy.pop("activeReview")
    manifest = state.pop("analysisAdmission")
    policy.setdefault("reviewBatches", []).append(
        {
            "checkpoint": manifest["checkpoints"][-1],
            "bindingHash": manifest["rounds"][-1]["bindingHash"],
            "outcomes": adaptive_reading.reviewed_outcomes(
                manifest,
                source,
                local=policy["config"]["reviewLoop"] == delivery.BODY_LOOP,
            ),
            "before": active["before"],
            "reviewed": active["reviewed"],
            "decided": total,
            **({"timing": active["timing"]} if "timing" in active else {}),
            "scope": data["scope"] if data else None,
            "choice": choice,
            "status": status,
            "selected": selected,
            "reviewHash": proof,
        }
    )


def _review(run, state, used, ready):
    policy = state["deliveryPolicy"]
    active = policy["activeReview"]
    if active.get("decide"):
        return True
    manifest = state["analysisAdmission"]
    processed = ResearchProcessedEvidenceV3.objects.filter(
        runId=run.pk, revision=state["revision"]
    ).values_list("evidenceId", flat=True)
    if not set(manifest["admittedKeys"]).issubset(processed) or any(
        "quoteFidelity" not in json.loads(row.data)
        for row in analysis.claim_rows(run, state)
    ):
        return True
    source = _verified(run, state, manifest)
    total, room = _room(run, state, used)
    active.update(reviewed=total, room=room)
    can_probe = _fits(room, False)
    data = _decision(run, state, source) if can_probe else None
    if review_schedule.enabled(state):
        active["timing"]["after"] = review_schedule.boundary(
            run, state, total, room, ready, before_read=False
        )
        active["timing"]["releasable"] = sorted(
            {item["task"] for item in data["releasable"]} if data else set()
        )
        ids = _latest_claims(source)
        active["timing"]["verified"] = [
            f["ref"] for f in source["observations"] if f["claimId"] in ids
        ]
        active["timing"]["offered"] = list(data["freshRefs"]) if data else []
    if data:
        active["decide"] = bound_hash(data)
        return True
    _finish(
        state,
        source,
        {"decision": "continue"},
        "no_eligible_feedback" if can_probe else "reserve",
        total,
    )
    return False


def advance(run, state, ready, used):
    policy = state["deliveryPolicy"]
    if (
        state.get("foregroundWork")
        or state["agentControl"].get("pendingAction")
        or "pythonEvaluationScopes" in state
    ):
        return True
    _approved(run, state)
    if policy.get("activeReview"):
        return _review(run, state, used, ready)
    batches = policy.get("reviewBatches", [])
    if policy["config"]["reviewLoop"] in delivery.VALUE_VERSIONS and batches:
        newest = batches[-1]
        if (
            newest["choice"]["decision"] == "prefer"
            and newest.get("selected")
            and not newest.get("dispatch")
            and not any(r.pk == newest["selected"] for r in ready)
        ):
            # A preference never owns a booking. Leave the task untouched,
            # preserve the requested id in choice and let later reviews run.
            newest.update(status="preference_unavailable", selected=None)
    if (
        policy.get("optionalFailureClosure")
        or capability_eval.fixed_corpus(run, state)
        or any(b["choice"]["decision"] == "stop" for b in batches)
        or any(b.get("selected") and not b.get("dispatch") for b in batches)
        or not policy["progress"]["originalCount"]
    ):
        return False
    total, room = _room(run, state, used)
    if not _fits(room, True):
        return False
    plan = json.loads(plan_row(run, state).data)
    materials = analysis.originals(run, state)
    previous = [b["checkpoint"] for b in batches]
    outcomes = batches[-1]["outcomes"] if batches else []
    step = adaptive_reading.frontier_checkpoint(
        plan,
        materials,
        previous,
        outcomes,
        delivery.optional_failure_report(run, state),
        scoped=review_schedule.enabled(state),
    )
    if step is None:
        return False
    if policy["config"].get("reviewSchedule") in delivery.GUIDED_SCHEDULES:
        step["publicPhraseCheck"] = True
    if batches and policy["config"]["reviewLoop"] == delivery.TEST_LOOP:
        prediction_review.attach(step, batches[-1])
    if batches:
        _history(run, state)
    manifest = _manifest(run, state, plan, materials, [*previous, step])
    if manifest["stopReason"] or len(manifest["rounds"]) != len(previous) + 1:
        return False
    _require("analysisAdmission" not in state)
    policy["activeReview"] = {
        "before": total,
        "reserved": page_transfer.reserve(ready, room),
    }
    if review_schedule.enabled(state):
        policy["activeReview"]["timing"] = {
            "before": review_schedule.boundary(
                run, state, total, room, ready, before_read=True
            )
        }
    state["analysisAdmission"] = manifest
    return True


def _current(run, state):
    _approved(run, state)
    active = state["deliveryPolicy"].get("activeReview") or {}
    _require(
        active.get("decide")
        and run.currentStage == "executing"
        and not delivery.closure_requested(state)
        and not state["agentControl"].get("pendingAction")
    )
    source = _verified(run, state, state["analysisAdmission"])
    data = _decision(run, state, source)
    _require(data and bound_hash(data) == active["decide"])
    return source, data


def prepare(run, state, target):
    _, data = _current(run, state)
    return review_decision.prepare(run, state, target, data)


def authorize(run, state, context):
    from .controller import DECISION

    _, data = _current(run, state)
    _require(context == {"protocol": DECISION, "reviewDecision": data})


def validate(raw, context):
    return review_decision.validate(raw, context)


def _proof(binding, scope, choice, outcomes, version):
    return bound_hash([version, binding, scope, choice, outcomes])


def commit(run, state, context, value):
    from .controller import DECISION

    source, data = _current(run, state)
    _require(context == {"protocol": DECISION, "reviewDecision": data})
    choice = review_decision.validate(stringify(value), context, resolve=True)
    total, room = _room(run, state, delivery.exploration_usage(run, state))
    action = choice["decision"]
    selected, status = None, action
    transfer = None
    extended = data["version"] in delivery.VALUE_VERSIONS
    if data["version"] == delivery.TEST_LOOP and action == "prefer":
        from .page_preference import bind

        pair = bind(choice, data)
        if pair:
            choice["pagePair"] = pair
        if data.get("schedule") == delivery.REVISIT_REVIEW:
            for lead in data["pending"]:
                if lead.get("kind") == "deferred" and lead["id"] == choice["task"]:
                    choice["lead"] = {
                        k: lead[k] for k in ("id", "specHash", "parent", "receipt")
                    }
    refusal = (
        decision_value.assess(data, choice) if extended and action == "search" else None
    )
    proof = _proof(
        data["binding"],
        data["scope"],
        choice,
        adaptive_reading.reviewed_outcomes(
            source["analysisAdmission"],
            source,
            local=data["version"] == delivery.BODY_LOOP,
        ),
        data["version"],
    )
    if action == "search":
        prop = choice["proposal"]
        h, lang, region = data["scope"]
        donor = next(
            (
                t
                for t in data["releasable"]
                if t["task"] == choice.get("releaseTask")
                and t["trigger"] == choice["trigger"]
            ),
            None,
        )
        pending = delivery._pending(run, state).count()
        needed = 1 + delivery.CONFIG["maxExtractsPerDiscovery"]
        available = min(room["source_pages"], room["actions"] - 3)
        if extended:
            costs = _costs(state, total, room, decision_pending=False)
            if any(
                costs["available"][k]
                < n + (pending - int(donor is not None) if k != "model_calls" else 0)
                for k, n in costs["proposed"].items()
            ):
                refusal = "reserve"
        # At most one booked discovery page is exchanged. No credit towards
        # follow-up extraction, reading, either review or the final report.
        if refusal:
            status = refusal
        elif (
            available < pending + needed - int(donor is not None)
            or room["model_calls"] < 3
        ):
            status = "reserve"
        else:

            def enqueue():
                return probe_authority.enqueue(
                    run,
                    state,
                    hypothesis_id=h,
                    language=lang,
                    region=region,
                    query=prop["query"],
                    source_id=prop["sourceId"],
                    intent=prop["intent"],
                    review_hash=proof,
                    trigger=choice["trigger"],
                    evidence=[
                        f
                        for f in source["observations"]
                        if f["ref"] == choice["trigger"]
                    ],
                )

            if donor:
                selected, status, transfer = page_transfer.exchange(
                    run, state, donor, enqueue
                )
            else:
                selected, status = enqueue()
    if action == "prefer":
        if choice.get("lead"):
            from . import deferred_leads

            selected, status = deferred_leads.enqueue(
                run, state, choice["lead"], total, room
            )
        else:
            selected = choice["task"]
    _finish(
        state, source, choice, status, total, data=data, selected=selected, proof=proof
    )
    if transfer:
        state["deliveryPolicy"]["reviewBatches"][-1]["transfer"] = transfer
    state["agentControl"]["decisionSequence"] += 1


def verify_probe(run, state, task, entry):
    _approved(run, state)
    batches = state["deliveryPolicy"].get("reviewBatches", [])
    batch = next((b for b in batches if b["selected"] == task.pk), None)
    if not batch or batch["status"] != "queued":
        raise ResearchError("RESEARCH_REVIEW_CHANGED", 409)
    choice = batch["choice"]
    _require(
        choice["decision"] == "search"
        and entry.get("reviewHash")
        == batch["reviewHash"]
        == _proof(
            batch["bindingHash"],
            batch["scope"],
            choice,
            batch["outcomes"],
            state["deliveryPolicy"]["config"]["reviewLoop"],
        )
        and choice["proposal"]["query"] == entry["query"]
    )
    # The original trigger must still be a passing citation of this very batch.
    claim = next(
        (
            c
            for c in analysis.claim_rows(run, state)
            if str(c.pk) == choice["trigger"].rsplit(":", 1)[0]
        ),
        None,
    )
    if claim is None:
        raise ResearchError("DERIVED_QUERY_PROOF_CHANGED", 409)
    value = json.loads(claim.data)
    _require(
        bound_hash({"id": claim.pk, "data": value}) == batch["outcomes"][0]["claimHash"]
        and value["analysisAdmission"]["manifestHash"] == batch["bindingHash"]
    )
    matches = [
        f
        for f in evaluation.observations([claim])
        if f["ref"] == choice["trigger"] and list(_scope(f)) == batch["scope"]
    ]
    _require(len(matches) == 1)
    probe_authority.verify_term(run, state, entry, matches[0])
    if choice.get("releaseTask"):
        donor = ResearchTask.objects.filter(
            runId=run, revision=state["revision"], pk=choice["releaseTask"]
        ).first()
        _require(donor and page_transfer.retired(state, donor))


def choose(run, state, choices, default):
    batch = state["deliveryPolicy"]["reviewBatches"][-1]
    if not batch["selected"] or "dispatch" in batch:
        return default
    chosen = next((c for c in choices if c["ref"] == batch["selected"]), None)
    if not chosen:
        return default
    _require(
        batch["reviewHash"]
        == _proof(
            batch["bindingHash"],
            batch["scope"],
            batch["choice"],
            batch["outcomes"],
            state["deliveryPolicy"]["config"]["reviewLoop"],
        )
    )
    pair = batch["choice"].get("pagePair")
    if pair and default["ref"] not in {chosen["ref"], pair["other"]}:
        batch.update(status="protected_queue_head", selected=None)
        return default
    batch["dispatch"] = {
        "task": chosen["ref"],
        "paused": default["ref"] if chosen != default else None,
        "pages": 1,
        "before": agent_policy.usage(run, state),
    }
    return chosen
