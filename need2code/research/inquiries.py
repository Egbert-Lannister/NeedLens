"""Approved question scopes, immutable derived-task proofs and safe projections."""

import json

from django.db import connection

from need2code.core.inquiry_models import (
    ResearchDerivedTask,
    ResearchInquiry,
    ResearchMission,
)
from need2code.core.models import ResearchTask

from .identity import bound_hash, stringify, text_hash
from .persistence import ResearchError
from .plans import ResearchAutonomy, normalized, parse_plan, task_key

PROTOCOL = "research-inquiries-v1"


def enabled(state):
    return state.get("inquiryProtocol") == PROTOCOL


def _authority(run, state, row):
    from . import delivery_policy

    plan = parse_plan(json.loads(row.data))
    if not plan.get("autonomy"):
        raise ResearchError("INQUIRY_APPROVAL_REQUIRED", 409)
    limits = ResearchAutonomy.model_validate(plan["autonomy"]).model_dump()
    return {
        "protocol": PROTOCOL,
        "ownerId": run.projectId.userId_id,
        "projectId": run.projectId_id,
        "runId": run.pk,
        "revision": state["revision"],
        "planId": row.pk,
        "planHash": text_hash(row.data),
        "hypotheses": plan["hypotheses"],
        "sourceIds": plan["sourceIds"],
        "markets": plan["markets"],
        "limits": limits,
        **(
            {"deliveryPolicy": delivery_policy.authority(state)}
            if delivery_policy.enabled(state)
            else {}
        ),
    }


def _question(hypothesis, market):
    from .approval import gaps

    return {
        "question": hypothesis["question"],
        "hypothesis_ids": [hypothesis["id"]],
        "language": market["language"],
        "region": market.get("region", ""),
        "gap_ids": sorted(
            gap["id"] for gap in gaps({"hypotheses": [hypothesis], "markets": [market]})
        ),
    }


def approve(run, state, row):
    """Called only inside the explicit plan approval transaction."""
    if not enabled(state):
        if json.loads(row.data).get("autonomy") is not None:
            raise ResearchError("PLAN_AUTONOMY_NOT_ENABLED", 409)
        return
    if not connection.in_atomic_block or not row.approvedAt:
        raise ResearchError("INQUIRY_APPROVAL_REQUIRED", 409)
    authority = _authority(run, state, row)
    digest = bound_hash(authority)
    state["inquiryAuthority"] = authority
    for hypothesis in authority["hypotheses"]:
        for market in authority["markets"]:
            scope = bound_hash(
                [
                    hypothesis["id"],
                    market["language"],
                    normalized(market.get("region", "")),
                ]
            )
            question = _question(hypothesis, market)
            inquiry, created = ResearchInquiry.objects.get_or_create(
                runId=run,
                revision=state["revision"],
                scopeKey=scope,
                defaults={
                    "id": bound_hash([run.pk, state["revision"], scope]),
                    "authorityHash": digest,
                    "data": stringify(question),
                },
            )
            if not created and (
                inquiry.authorityHash != digest or json.loads(inquiry.data) != question
            ):
                raise ResearchError("INQUIRY_APPROVAL_CHANGED", 409)
            from . import missions

            if created and missions.enabled(state):
                ResearchMission.objects.create(
                    id=bound_hash([inquiry.pk, "initial"]),
                    inquiry=inquiry,
                    role="investigate",
                    data=stringify(
                        {
                            "question": hypothesis["question"],
                            "summary": "",
                            "findings": [],
                            "evidence_refs": [],
                            "history": [],
                        }
                    ),
                )


def approved_scope(run, state):
    from .collection import plan_row

    if not enabled(state) or state.get("purged"):
        raise ResearchError("INQUIRY_APPROVAL_REQUIRED", 409)
    expected = _authority(run, state, plan_row(run, state))
    if state.get("inquiryAuthority") != expected:
        raise ResearchError("INQUIRY_APPROVAL_CHANGED", 409)
    return expected


def questions(run, state):
    authority = approved_scope(run, state)
    digest = bound_hash(authority)
    rows = list(
        ResearchInquiry.objects.filter(runId=run, revision=state["revision"]).order_by(
            "id"
        )
    )
    expected = {
        bound_hash(
            [h["id"], m["language"], normalized(m.get("region", ""))]
        ): _question(h, m)
        for h in authority["hypotheses"]
        for m in authority["markets"]
    }
    if (
        len(rows) > 96
        or {row.scopeKey for row in rows} != set(expected)
        or any(
            row.authorityHash != digest
            or json.loads(row.data) != expected[row.scopeKey]
            for row in rows
        )
    ):
        raise ResearchError("INQUIRY_SCOPE_CHANGED", 409)
    return rows


def segment_count(run):
    # Run-wide across revisions: a new mission or revised plan does not reset work.
    from django.db.models import Sum

    return (
        ResearchMission.objects.filter(inquiry__runId=run).aggregate(
            total=Sum("segment")
        )["total"]
        or 0
    )


def derived_count(run):
    return ResearchDerivedTask.objects.filter(inquiry__runId=run, kind="query").count()


def validate_query(proposal, question, authority, plan):
    required = {
        "question_id",
        "source_id",
        "query",
        "intent",
        "gap_id",
        "expected_information",
        "rationale",
    }
    if not isinstance(proposal, dict) or set(proposal) != required:
        raise ResearchError("INVALID_DERIVED_QUERY", 422)
    data = json.loads(question.data)
    if (
        proposal["question_id"] != question.pk
        or proposal["source_id"] not in authority["sourceIds"]
        or proposal["gap_id"] not in data["gap_ids"]
        or proposal["intent"] not in {"support", "challenge", "context"}
        or any(
            not isinstance(proposal[key], str)
            or not proposal[key].strip()
            or len(proposal[key]) > 2048
            for key in ("query", "expected_information", "rationale")
        )
    ):
        raise ResearchError("DERIVED_QUERY_OUTSIDE_APPROVAL", 422)
    spec = {
        "id": "derived-" + bound_hash(proposal)[:24],
        "kind": "discover",
        "sourceId": proposal["source_id"],
        "query": proposal["query"],
        "language": data["language"],
        "hypothesisIds": data["hypothesis_ids"],
        "rationale": proposal["rationale"],
        "intent": proposal["intent"],
        "gapId": proposal["gap_id"],
        "expectedInformation": proposal["expected_information"],
        **({"region": data["region"]} if data["region"] else {}),
    }
    # URL-only feeds/forums remain pinned to exact approved endpoints. A query
    # capability does not allow a model to introduce another feed or forum.
    if spec["sourceId"] in {"rss", "discourse"}:
        originals = [
            task
            for task in plan["tasks"]
            if task["sourceId"] == spec["sourceId"] and task.get("urls")
        ]
        if len(originals) != 1:
            raise ResearchError("DERIVED_QUERY_REQUIRES_APPROVED_ENDPOINT", 422)
        spec["urls"] = originals[0]["urls"]
    return parse_plan({**plan, "tasks": [spec]})["tasks"][0]


def derive_queries(run, state, proposals, *, decision_ref):
    if not connection.in_atomic_block:
        raise ResearchError("INQUIRY_COMMIT_REQUIRES_TRANSACTION", 500)
    if not proposals:
        return []
    from . import capability_eval

    capability_eval.guard_query(run, state)
    from .collection import plan_row

    authority = approved_scope(run, state)
    registered = {row.pk: row for row in questions(run, state)}
    plan = json.loads(plan_row(run, state).data)
    created = []
    for proposal in proposals:
        question = registered.get(proposal.get("question_id"))
        if question is None:
            raise ResearchError("DERIVED_QUERY_OUTSIDE_APPROVAL", 422)
        spec = validate_query(proposal, question, authority, plan)
        existing = ResearchTask.objects.filter(
            runId=run, revision=state["revision"], taskKey=task_key(spec)
        ).first()
        if existing:
            # A completed or failed identical query is not a fresh opportunity.
            continue
        from . import delivery_policy

        if not delivery_policy.admit_query(run, state, spec):
            continue
        if derived_count(run) >= authority["limits"]["maxDerivedQueries"]:
            raise ResearchError("DERIVED_QUERY_BUDGET_EXHAUSTED", 409)
        task = ResearchTask.objects.create(
            runId=run,
            revision=state["revision"],
            taskKey=task_key(spec),
            spec=stringify(spec),
            round=state["round"],
        )
        proof = {
            "proposal": proposal,
            "decision_ref": decision_ref,
            "authorityHash": bound_hash(authority),
            "taskId": task.pk,
            "specHash": text_hash(task.spec),
        }
        ResearchDerivedTask.objects.create(
            task=task,
            inquiry=question,
            authorityHash=bound_hash(authority),
            specHash=text_hash(task.spec),
            data=stringify(proof),
        )
        created.append(task.pk)
    return created


def enqueue_suggestions(run, state, tasks, *, decision_ref):
    """Convert reviewed evaluation suggestions into the same bounded query proofs."""
    authority = approved_scope(run, state)
    registered = questions(run, state)
    result = []
    for task in tasks:
        if derived_count(run) >= authority["limits"]["maxDerivedQueries"]:
            break
        # Arbitrary new extraction URLs are not part of the query capability;
        # only existing approved tasks and observed discovery followups allow them.
        if task.get("kind") != "discover" or not task.get("query"):
            continue
        question = next(
            (
                row
                for row in registered
                if set(json.loads(row.data)["hypothesis_ids"])
                & set(task["hypothesisIds"])
                and json.loads(row.data)["language"] == task["language"]
                and normalized(json.loads(row.data)["region"])
                == normalized(task.get("region", ""))
            ),
            None,
        )
        if question is None:
            continue
        data = json.loads(question.data)
        gap = task.get("gapId") or data["gap_ids"][0]
        proposal = {
            "question_id": question.pk,
            "source_id": task["sourceId"],
            "query": task["query"],
            "intent": task.get("intent", "context"),
            "gap_id": gap,
            "expected_information": task.get("expectedInformation")
            or task["rationale"],
            "rationale": task["rationale"],
        }
        try:
            result.extend(
                derive_queries(run, state, [proposal], decision_ref=decision_ref)
            )
        except ResearchError as error:
            if error.code not in {
                "DERIVED_QUERY_OUTSIDE_APPROVAL",
                "DERIVED_QUERY_REQUIRES_APPROVED_ENDPOINT",
                "INVALID_DERIVED_QUERY",
            }:
                raise
            # The compiled evaluation retains every suggestion for explicit review.
    return result


def authorize_task(run, state, task, *, depth=0):
    """New runs require a literal approved task or a sealed derivation proof."""
    if not enabled(state):
        return
    if depth > 8:
        raise ResearchError("DERIVED_QUERY_PROOF_CHANGED", 409)
    from .collection import plan_row

    authority = approved_scope(run, state)
    plan = json.loads(plan_row(run, state).data)
    spec = json.loads(task.spec)
    if any(original == spec for original in plan["tasks"]):
        return
    proof = (
        ResearchDerivedTask.objects.filter(
            task=task, inquiry__runId=run, inquiry__revision=state["revision"]
        )
        .select_related("inquiry")
        .first()
    )
    if (
        proof is None
        or proof.authorityHash != bound_hash(authority)
        or proof.specHash != text_hash(task.spec)
    ):
        raise ResearchError("DERIVED_QUERY_PROOF_CHANGED", 409)
    saved = json.loads(proof.data)
    if saved.get("specHash") != proof.specHash or saved.get("taskId") != task.pk:
        raise ResearchError("DERIVED_QUERY_PROOF_CHANGED", 409)
    if proof.kind == "source_followup":
        parent = ResearchTask.objects.filter(
            pk=saved.get("parentTaskId"), runId=run, revision=state["revision"]
        ).first()
        if (
            parent is None
            or text_hash(parent.spec) != saved.get("parentSpecHash")
            or text_hash(parent.result or "") != saved.get("parentResultHash")
        ):
            raise ResearchError("DERIVED_QUERY_PROOF_CHANGED", 409)
        authorize_task(run, state, parent, depth=depth + 1)
        if not any(
            item.get("url") == spec.get("url")
            and item.get("sourceId") == spec["sourceId"]
            for item in json.loads(parent.result or "{}").get("candidates", [])[:6]
        ):
            raise ResearchError("DERIVED_QUERY_PROOF_CHANGED", 409)
    elif (
        proof.kind != "query"
        or validate_query(saved.get("proposal"), proof.inquiry, authority, plan) != spec
    ):
        raise ResearchError("DERIVED_QUERY_PROOF_CHANGED", 409)
    elif authority.get("deliveryPolicy", {}).get("config", {}).get("gapSearch"):
        from . import gap_search

        gap_search.authorize(run, state, task, saved.get("decision_ref"))


def _approved_seed(run, state, parent):
    """Recover separated task terms for local ordering of a derived search."""
    from .collection import plan_row

    trail = state["deliveryPolicy"].get("searchTrail", [])
    entry = next((e for e in trail if e["taskId"] == parent.pk), None)
    if entry is None:
        return None
    # The derived query and its supporting receipts must still be bound.
    authorize_task(run, state, parent)
    root = ResearchTask.objects.filter(
        pk=entry["root"], runId=run, revision=state["revision"]
    ).first()
    if root is None:
        return None
    seed = json.loads(root.spec)
    if (
        seed.get("sourceId") == "web"
        and seed in json.loads(plan_row(run, state).data)["tasks"]
    ):
        return seed
    return None


def enqueue_followups(run, state, parent, specs, result):
    """Keep source-discovered URLs tied to one authorized discovery response."""
    from . import delivery_policy

    authority = approved_scope(run, state)
    parent_spec = json.loads(parent.spec)
    complementary = None
    contrast = None
    low_signal = None
    if (
        specs
        and parent_spec["sourceId"] != "web"
        and authority.get("deliveryPolicy", {}).get("config", {}).get("analysisProfile")
        in delivery_policy.DISCUSSION_VERSIONS
    ):
        from . import discussion_leads
        from .collection import plan_row

        if parent_spec["sourceId"] in discussion_leads.THREAD_SOURCES | {"github"}:
            specs, low_signal = discussion_leads.prioritize(
                json.loads(plan_row(run, state).data), parent_spec, specs, result
            )
    if parent_spec["sourceId"] == "web" and authority.get("deliveryPolicy", {}).get(
        "config", {}
    ).get("gapSearch"):
        from .replacement_reads import blocked_hosts, restricted

        tasks = ResearchTask.objects.filter(runId=run, revision=state["revision"])
        blocked = blocked_hosts(tasks)
        specs = [spec for spec in specs if not restricted(spec["url"], blocked)]
        if (
            authority["deliveryPolicy"]["config"]["analysisProfile"]
            in delivery_policy.CHAIN_VERSIONS
        ):
            from . import primary_leads
            from .collection import plan_row

            profile = authority["deliveryPolicy"]["config"]["analysisProfile"]
            if profile in delivery_policy.SCENE_PRIORITY_VERSIONS:
                # Compare only originals that could actually claim a slot.
                # Never mutate an existing URL's owner, scope or retry state.
                existing = {t.taskKey for t in tasks}
                specs = [s for s in specs if task_key(s) not in existing]
            if profile in delivery_policy.PASSAGE_VERSIONS:
                scene_records = profile in delivery_policy.SCENE_VERSIONS
                seed = (
                    _approved_seed(run, state, parent)
                    if scene_records and len(specs) > 1
                    else None
                )
                specs, complementary = primary_leads.by_record(
                    parent_spec,
                    specs,
                    result,
                    scene_records=scene_records,
                    process_context=profile in delivery_policy.RECORD_VERSIONS,
                    diversify=profile in delivery_policy.FLOW_VERSIONS,
                    match_stage=profile == delivery_policy.FOCUSED,
                    prior=tuple(
                        json.loads(t.spec)
                        for t in tasks
                        if t.status == "completed"
                        and json.loads(t.result or "{}").get("evidence")
                        and json.loads(t.spec)["kind"] == "extract"
                    )
                    if profile in delivery_policy.FLOW_VERSIONS
                    else (),
                    seed=seed,
                    scene_plan=json.loads(plan_row(run, state).data)
                    if profile in delivery_policy.SCENE_PRIORITY_VERSIONS
                    and len(specs) > 1
                    else None,
                )
                root = seed or parent_spec
                if (root.get("searchPivot") or {}).get("target"):
                    contrast = (root, result["candidates"])
            else:
                specs = primary_leads.prioritize(parent_spec, specs, result)
    specs = delivery_policy.admit_followups(
        run,
        state,
        specs,
        complementary=complementary,
        contrast=contrast,
        low_signal=low_signal,
    )
    question = next(
        (
            row
            for row in questions(run, state)
            if set(json.loads(row.data)["hypothesis_ids"])
            & set(parent_spec["hypothesisIds"])
            and json.loads(row.data)["language"] == parent_spec["language"]
            and normalized(json.loads(row.data)["region"])
            == normalized(parent_spec.get("region", ""))
        ),
        None,
    )
    if question is None:
        raise ResearchError("DERIVED_QUERY_OUTSIDE_APPROVAL", 409)
    for spec in specs:
        # The first discovered immutable task owns this URL. Repeated discovery
        # does not rewrite an already frozen query or reset its attempt budget.
        task, created = ResearchTask.objects.get_or_create(
            runId=run,
            revision=state["revision"],
            taskKey=task_key(spec),
            defaults={"spec": stringify(spec), "round": state["round"]},
        )
        if not created:
            continue
        proof = {
            "taskId": task.pk,
            "specHash": text_hash(task.spec),
            "parentTaskId": parent.pk,
            "parentSpecHash": text_hash(parent.spec),
            "parentResultHash": text_hash(stringify(result)),
        }
        ResearchDerivedTask.objects.create(
            task=task,
            inquiry=question,
            kind="source_followup",
            authorityHash=bound_hash(authority),
            specHash=text_hash(task.spec),
            data=stringify(proof),
        )


def public_projection(run, state):
    if not enabled(state):
        return None
    if not state.get("inquiryAuthority"):
        return {
            "protocol": PROTOCOL,
            "questions": [],
            "current_path": None,
            "approval_required": True,
        }
    from . import missions

    authority = approved_scope(run, state)
    result = []
    for row in questions(run, state):
        result.append(
            {
                "id": row.pk,
                **json.loads(row.data),
                "status": "open",
                "missions": missions.public_for(row, run, state),
            }
        )
    path = state.get("inquiryLastPath")
    if path and path.get("corpus"):
        from . import evidence_corpus

        evidence_corpus.verify(
            run, state, path["corpus"]["evidence"], path["corpus"]["dependencies"]
        )
    return {
        "protocol": PROTOCOL,
        "authority": authority,
        "questions": result,
        "current_path": {key: value for key, value in path.items() if key != "corpus"}
        if path
        else None,
        "usage": {
            "derived_queries": derived_count(run),
            "mission_segments": segment_count(run),
        },
    }


def purge_run_content(run_ids):
    """Called by the existing owner-authorized purge transaction, never by agents."""
    if not connection.in_atomic_block:
        raise ResearchError("INQUIRY_COMMIT_REQUIRES_TRANSACTION", 500)
    ResearchInquiry.objects.filter(runId_id__in=run_ids).delete()
