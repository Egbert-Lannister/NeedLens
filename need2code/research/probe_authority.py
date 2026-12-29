"""Constrain an already reviewed follow-up to authorized public vocabulary.

The host commits the reviewed observation and this derivation together. Only
one short public label may extend the approved terms. The review
digest and source receipts stay local. No quoted passage or private finding
goes into a public task, even as rationale or expected information.
"""

import json
import re
from dataclasses import dataclass

from django.db import connection

from need2code.compat import utf16_length, utf16_slice
from need2code.core.inquiry_models import ResearchDerivedTask
from need2code.core.models import (
    ResearchClaimV3,
    ResearchEvidence,
    ResearchGapV3,
    ResearchTask,
)
from need2code.sources.language import annotate
from need2code.sources.search_priority import _normal

from . import (
    agent_policy,
    analysis,
    analysis_budget,
    body_terms,
    capability_eval,
    delivery_policy,
    evaluation,
    gap_search,
    inquiries,
    query_planning,
    search_terms,
)
from .access import authorize_evidence
from .collection import plan_row
from .identity import bound_hash, text_hash
from .persistence import ResearchError
from .plans import normalized, public_search_phrase
from .reads import evidence_data
from .replacement_reads import RESTRICTED, blocked_hosts


@dataclass
class _Scope:
    plan: dict
    tasks: list
    roots: list
    vocabulary: list
    questions: dict
    gaps: list
    reviewed: dict


def _fresh(run, state, evidence, hypothesis_id, language, region):
    """The host audits the admission before handing off its latest observations.

    Check exact equality with the surviving dual-review output. A dict supplied
    by the proposing model, a different batch or another market cannot grant a term.
    """
    manifest = state.get("analysisAdmission") or {}
    if not evidence or not manifest.get("rounds"):
        return []
    latest = manifest["rounds"][-1]["keys"]
    candidates = {
        f["claimId"]
        for f in evidence
        if isinstance(f, dict)
        and isinstance(f.get("claimId"), str)
        and f.get("hypothesisId") == hypothesis_id
        and f.get("language") == language
        and normalized(f.get("region") or "") == normalized(region or "")
    }
    fresh: list[dict] = []
    for row in ResearchClaimV3.objects.filter(
        runId=run.pk, revision=state["revision"], pk__in=candidates
    ):
        claim = json.loads(row.data)
        key = claim["analysisWorkKey"]
        if key in latest and claim.get("analysisAdmission") == analysis_budget.binding(
            manifest, key
        ):
            fresh.extend(f for f in evaluation.observations([row]) if f in evidence)
    return fresh


def _labels(run, state, plan, root, child, finding, blocked):
    """One cited term from a public extraction of this exact root."""
    spec = json.loads(root.spec)
    task = json.loads(child.spec)
    result = json.loads(child.result or "{}")
    citation = finding["citation"]
    if (
        spec not in plan["tasks"]
        or spec["sourceId"] != "web"
        or spec["kind"] != "discover"
        or root.status != "completed"
        or json.loads(root.result or "{}").get("status") not in ("available", "partial")
        or task["kind"] != "extract"
        or task["sourceId"] != "web"
        or child.status != "completed"
        or result.get("status") not in ("available", "partial")
        or finding["hypothesisId"] not in task["hypothesisIds"]
        or finding["language"] != task["language"]
        or normalized(finding.get("region") or "") != normalized(task.get("region", ""))
    ):
        return
    row = ResearchEvidence.objects.filter(
        pk=citation["evidenceId"],
        runId=run,
        revision=state["revision"],
        sourceId="web",
        kind="article",
    ).first()
    if not row:
        return
    item = evidence_data(row)
    info = item.get("metadata", {})
    original = json.loads(row.data)
    if (
        not item.get("method", "").startswith("python_public_page:")
        or item["kind"] != "article"
        or item["sourceId"] != "web"
        or any(
            info.get(k)
            for k in (
                "memory",
                "private",
                "imported",
                "deleted",
                "excluded",
                "superseded",
            )
        )
        or info.get("requestedUrl") != task["url"]
        or not any(
            raw.get("text") == item["text"] and annotate(raw) == original
            for raw in result.get("evidence", [])
        )
        or not any(
            h["id"] == finding["hypothesisId"]
            and analysis.eligible(item, plan, h, task)
            for h in plan["hypotheses"]
        )
    ):
        return
    inquiries.authorize_task(run, state, child)
    authorize_evidence(run.projectId.userId_id, run.projectId_id, [item])
    text = item["text"]
    start, stop = citation["start"], citation["end"]
    quote = citation["quote"]
    if utf16_slice(text, start, stop) != quote or search_terms._UNSAFE.search(
        _normal(quote)
    ):
        return
    # One source only, no corroboration inferred from multiple snippets. The
    # existing extractor therefore requires an approved anchor + a field suffix.
    # Require the whole label to be the whole heading inside the reviewed quote.
    headings = {
        m[1].casefold()
        for m in search_terms._HEADING.finditer(text, 0, 32001)
        if m.end() <= 32000
        and start <= utf16_length(text[: m.start()])
        and utf16_length(text[: m.end()]) <= stop
    }
    seal = [finding["ref"], finding["reviewHash"], citation, text_hash(text)]
    if headings:
        for kind, _, term in search_terms.directions(
            spec,
            [],
            [item],
            blocked,
            spec["query"],
            require_issuer=True,
            trace_documents=True,
            require_site_scene=True,
        ):
            if kind == "term" and term in headings and _public(term):
                yield term, bound_hash([*seal, term]), ()
    # Passage terms have their own opt-in. Keep original heading receipts and
    # the same public-page, site access, title and promotion checks intact.
    version = state["deliveryPolicy"]["config"].get("reviewLoop")
    if version not in delivery_policy.VALUE_VERSIONS:
        return
    window = next(search_terms._windows([], [item], blocked, require_issuer=True), None)
    if not window:
        return
    claim = ResearchClaimV3.objects.filter(
        runId=run.pk, revision=state["revision"], pk=finding["claimId"]
    ).first()
    if claim is None or finding not in evaluation.observations([claim]):
        return
    index = int(finding["ref"].rsplit(":", 1)[1])
    anchors: dict[str, list[str]] = {}
    data = json.loads(claim.data)
    if (
        window[1]
        and state["deliveryPolicy"]["config"].get("reviewSchedule")
        in delivery_policy.GUIDED_SCHEDULES
    ):
        from . import public_phrase

        attested = public_phrase.bound(spec, data, index)
        if attested:
            phrase, linked = attested
            yield (
                phrase,
                bound_hash([public_phrase.PROTOCOL, *seal, phrase, list(linked)]),
                linked,
            )
    for term, anchor in body_terms.matches(spec, data, index):
        if _public(term):
            anchors.setdefault(term, []).append(anchor)
    for term, words in anchors.items():
        yield (
            term,
            bound_hash([version, *seal, term, words]),
            tuple(words),
        )


def _result_terms(run, state, scope, findings):
    if not findings:
        return
    roots = {r.pk: (r, s) for r, s, _ in scope.roots}
    blocked = blocked_hosts(
        ResearchTask.objects.filter(runId=run, revision=state["revision"])
    )
    referenced = set(
        ResearchEvidence.objects.filter(
            runId=run,
            revision=state["revision"],
            sourceId="web",
            kind="article",
            pk__in=[f["citation"]["evidenceId"] for f in findings],
        ).values_list("url", flat=True)
    )
    if not referenced:
        return
    for proof in (
        ResearchDerivedTask.objects.filter(
            task__runId=run,
            task__revision=state["revision"],
            kind="source_followup",
            task__status="completed",
        )
        .select_related("task")
        .order_by("task_id")
    ):
        parent = json.loads(proof.data)["parentTaskId"]
        if parent not in roots or not any(
            item.get("url") in referenced
            for item in json.loads(proof.task.result or "{}").get("evidence", [])
        ):
            continue
        root, spec = roots[parent]
        for f in findings:
            for term, binding, anchors in _labels(
                run, state, scope.plan, root, proof.task, f, blocked
            ):
                key = parent, f["ref"], term
                if key in scope.reviewed:
                    continue
                scope.reviewed[key] = (proof.task, binding, anchors)
                slot = next(v for v in scope.vocabulary if v["query"] == spec["query"])
                slot.setdefault("resultTerms", []).append(
                    {
                        "term": term,
                        "trigger": f["ref"],
                        **({"anchors": list(anchors)} if anchors else {}),
                    }
                )


def verify_term(run, state, entry, finding):
    """Recheck the original and current access even after the batch has closed."""
    if "term" not in entry and "termBinding" not in entry:
        return
    rows = ResearchTask.objects.filter(runId=run, revision=state["revision"])
    root = rows.filter(pk=entry["root"]).first()
    children = list(rows.filter(pk__in=entry["inputs"]).exclude(pk=entry["root"]))
    if not root or len(children) != 1 or not isinstance(entry.get("term"), str):
        raise ResearchError("DERIVED_QUERY_PROOF_CHANGED", 409)
    (child,) = children
    plan = json.loads(plan_row(run, state).data)
    if not any(
        entry.get("term") == term
        and entry.get("termBinding") == binding
        and (not anchors or set(entry["query"].split()).intersection(anchors))
        for term, binding, anchors in _labels(
            run, state, plan, root, child, finding, blocked_hosts(rows)
        )
    ):
        raise ResearchError("DERIVED_QUERY_PROOF_CHANGED", 409)


def _public(value):
    if not isinstance(value, str) or not value or len(value) > 120:
        return False
    try:
        public_search_phrase(value)
    except ValueError:
        return False
    return " ".join(value.split()) == value


def _scope(run, state, hypothesis_id, language, region, evidence):
    if (
        run.currentStage != "executing"
        or state.get("purged")
        or state.get("contentBlock")
        or not inquiries.enabled(state)
        or not agent_policy.approved_first(state)
        or state.get("evidencePlanning") != query_planning.VERSION
        or not delivery_policy.enabled(state)
        or delivery_policy.closure_requested(state)
        or state["deliveryPolicy"]["config"].get("reviewLoop")
        not in delivery_policy.REVIEW_VERSIONS
        or state["deliveryPolicy"]["config"].get("gapSearch")
        != delivery_policy.GAP_SEARCH
        or state["deliveryPolicy"].get("optionalFailureClosure") is not None
    ):
        return None, "exploration_closed"
    capability_eval.guard_query(run, state)
    auth = inquiries.approved_scope(run, state)
    if "web" not in auth["sourceIds"]:
        return None, "source_not_approved"
    if inquiries.derived_count(run) >= auth["limits"]["maxDerivedQueries"]:
        return None, "derived_query_limit"
    plan = json.loads(plan_row(run, state).data)
    questions = {}
    for q in inquiries.questions(run, state):
        data = json.loads(q.data)
        if (
            data["hypothesis_ids"] == [hypothesis_id]
            and data["language"] == language
            and normalized(data["region"]) == normalized(region or "")
        ):
            questions.update(dict.fromkeys(data["gap_ids"], q.pk))
    if not questions:
        return None, "scope_not_approved"
    scope = {"runId": run.pk, "revision": state["revision"]}
    gaps = [
        g
        for g in ResearchGapV3.objects.filter(
            **scope,
            status="open",
            gapKey__in=questions,
            hypothesisId=hypothesis_id,
            language=language,
        )
        if normalized(g.region or "") == normalized(region or "")
    ]
    if not gaps:
        return None, "no_open_gap"
    tasks = []
    roots = []
    vocabulary = []
    for row in ResearchTask.objects.filter(**scope).order_by("createdAt", "id"):
        task = json.loads(row.spec)
        if task["kind"] != "discover" or task["sourceId"] != "web":
            continue
        status = json.loads(row.result or "{}").get("status")
        if status in RESTRICTED:
            return None, "source_restricted"
        if task["language"] != language or normalized(
            task.get("region", "")
        ) != normalized(region or ""):
            continue
        tasks.append(task)
        if (
            task not in plan["tasks"]
            or hypothesis_id not in task["hypothesisIds"]
            or not _public(task["query"])
        ):
            continue
        pivot = task.get("searchPivot", {})
        phrases = [
            task["query"],
            *(pivot.get(k, "") for k in ("focus", "publisher", "alternative")),
        ]
        terms = list(
            dict.fromkeys(term for p in phrases if _public(p) for term in p.split())
        )
        anchors = []
        if row.status == "completed" and status in ("available", "partial"):
            anchors = (pivot.get("focus") or task["query"]).split()
            roots.append((row, task, anchors))
        vocabulary.append(
            {
                "sourceId": "web",
                "query": task["query"],
                "intent": task.get("intent", "context"),
                "anchors": anchors,
                "terms": terms,
            }
        )
    if not roots:
        return None, "no_completed_root"
    result = _Scope(plan, tasks, roots, vocabulary, questions, gaps, {})
    _result_terms(
        run,
        state,
        result,
        _fresh(run, state, evidence, hypothesis_id, language, region),
    )
    return result, ""


def menu(run, state, hypothesis_id, language, region, *, evidence=()):
    """Keep the frozen decision reproducible during pause/resume authorization."""
    try:
        scope, _ = _scope(run, state, hypothesis_id, language, region, evidence)
    except ResearchError:
        return []
    return scope.vocabulary if scope else []


def _derive(run, state, scope, query, intent, review_hash, trigger):
    policy = state["deliveryPolicy"]
    trail = policy.get("searchTrail", [])
    if any(t.get("reviewHash") == review_hash for t in trail):
        return None, "review_already_used"
    words = query.split()
    parts = set(words)
    known = {term for row in scope.vocabulary for term in row["terms"]}
    if (
        len(words) < 2
        or len(parts) != len(words)
        or (parts - known and not scope.reviewed)
    ):
        return None, "unapproved_terms"
    # A permutation, subset, or repeated expression cannot spend another slot.
    new = set(gap_search._key(scope.roots[0][1], query)[2])
    for task in scope.tasks:
        pivot = task.get("searchPivot", {})
        if any(
            new.issubset(gap_search._key(task, p)[2])
            for p in (
                task["query"],
                pivot.get("focus", ""),
                pivot.get("alternative", ""),
                pivot.get("publisher", ""),
            )
            if p
        ):
            return None, "duplicate_query"
    for root, spec, anchors in scope.roots:
        if not parts.intersection(anchors):
            continue
        if sum(t["root"] == root.pk for t in trail) >= 2:
            continue
        inputs = [root]
        extra = {}
        if parts - known:
            # New labels are indivisible. The remaining words must be approved
            # and include a second anchor from this very search.
            for (origin, ref, term), (child, binding, linked) in scope.reviewed.items():
                if (
                    origin == root.pk
                    and ref == trigger
                    and f" {term} " in f" {query} "
                    and parts - known <= set(term.split())
                    and (parts - set(term.split())).intersection(linked or anchors)
                ):
                    inputs.append(child)
                    extra = {"term": term, "termBinding": binding}
                    break
            if not extra:
                continue
        # Fix the requested hypothesis/market before mapping its existing gap.
        target = gap_search._gap(spec, scope.questions, scope.gaps, scope.plan)
        if not target:
            continue
        gap, qid, _ = target
        if intent == "challenge":
            gap = next(
                (
                    g
                    for g in scope.gaps
                    if g.kind in ("challenge_test", "counterevidence")
                ),
                None,
            )
            if gap is None:
                continue
        elif (
            gap.kind in ("challenge_test", "counterevidence")
            and spec.get("intent") == "challenge"
        ):
            continue
        inquiries.authorize_task(run, state, root)
        entry = {
            "root": root.pk,
            "inputs": sorted(t.pk for t in inputs),
            "receipt": gap_search._receipt(inputs),
            "reason": "indirect",
            "query": query,
            "previous": spec["query"],
            "approach": "probe",
            "reviewHash": review_hash,
            "question": spec["query"],
            "language": spec["language"],
            **extra,
        }
        label = (
            "查找独立原始记录"
            if spec["language"] == "zh"
            else "Check an independent original record"
        )
        proposal = {
            "question_id": qid,
            "source_id": "web",
            "query": query,
            "intent": intent,
            "gap_id": gap.gapKey,
            "expected_information": label,
            "rationale": label,
        }
        created = inquiries.derive_queries(
            run,
            state,
            [proposal],
            decision_ref=delivery_policy.GAP_SEARCH + ":" + bound_hash(entry),
        )
        if not created:
            return None, "query_not_admitted"
        policy.setdefault("searchTrail", []).append({**entry, "taskId": created[0]})
        return created[0], "queued"
    return None, "no_matching_root"


def enqueue(
    run,
    state,
    *,
    hypothesis_id,
    language,
    region,
    query,
    source_id,
    intent,
    review_hash,
    evidence=(),
    trigger=None,
):
    """Enqueue one new combination in the host's locked review transaction."""
    if not connection.in_atomic_block:
        return None, "transaction_required"
    if run.status != "running":
        return None, "run_inactive"
    if source_id != "web" or intent not in ("support", "challenge", "context"):
        return None, "invalid_proposal"
    if not isinstance(review_hash, str) or not re.fullmatch(
        "[0-9a-f]{64}", review_hash
    ):
        return None, "invalid_review_hash"
    if not _public(query):
        return None, "invalid_query"
    try:
        scope, reason = _scope(run, state, hypothesis_id, language, region, evidence)
        if scope is None:
            return None, reason
        if (
            delivery_policy._pending(run, state).count()
            >= delivery_policy.CONFIG["maxPendingTasks"]
        ):
            return None, "pending_task_limit"
        # As in gap_search.pursue, leave room for both discovery and a read.
        used = agent_policy.usage(run, state)
        limits = state["agentControl"]["limits"]
        reserve = delivery_policy.reserve(state)
        if (
            min(limits["source_pages"], delivery_policy.CONFIG["maxSourceCalls"])
            - used["source_pages"]
            < 2
            or limits["actions"] - used["actions"] - reserve < 2
            or limits["model_calls"] - used["model_calls"]
            <= reserve + delivery_policy.CONFIG["explorationTurnAllowance"]
        ):
            return None, "exploration_budget"
        return _derive(run, state, scope, query, intent, review_hash, trigger)
    except ResearchError:
        return None, "approval_unavailable"
