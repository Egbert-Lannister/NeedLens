"""Revisit a weak web search before freezing the original-text reading pool.

The host checks returned documents before each branch. Only plans explicitly
authorizing result vocabulary can include new public labels in a query.
"""

import json
import re
import unicodedata
from collections import defaultdict
from itertools import chain

from need2code.core.inquiry_models import ResearchDerivedTask
from need2code.core.models import ResearchGapV3, ResearchTask
from need2code.sources.search_priority import _normal, _terms

from . import (
    analysis,
    capability_eval,
    delivery_policy,
    inquiries,
    publisher_discovery,
    search_quality,
    search_terms,
)
from .collection import plan_row
from .identity import bound_hash
from .persistence import ResearchError
from .plans import normalized, public_search_phrase
from .replacement_reads import RESTRICTED, blocked_hosts, restricted

PREFIXES = tuple(version + ":" for version in delivery_policy.SEARCH_VERSIONS)
# Match inquiries.validate_query without truncating a search expression.
_DERIVED_TEXT_LIMIT = 2048


def _key(spec, query):
    words = re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", query).casefold())
    return (
        spec["language"],
        normalized(spec.get("region", "")),
        tuple(sorted(set(words))),
    )


def _receipt(tasks):
    return bound_hash(sorted([t.pk, t.status, t.spec, t.result] for t in tasks))


def authorize(run, state, task, reference):
    """A follow-up must still point to exactly the responses that justified it."""
    trail = (state.get("deliveryPolicy") or {}).get("searchTrail", [])
    entry = next((row for row in trail if row["taskId"] == task.pk), None)
    if not entry and not str(reference).startswith(PREFIXES):
        return
    version = state["deliveryPolicy"]["config"].get("gapSearch")
    if entry and version in delivery_policy.SEARCH_VERSIONS:
        inputs = ResearchTask.objects.filter(
            runId=run, revision=state["revision"], pk__in=entry["inputs"]
        )
        data = {key: value for key, value in entry.items() if key != "taskId"}
        if (
            reference == version + ":" + bound_hash(data)
            and entry["query"] == json.loads(task.spec)["query"]
            and entry["receipt"] == _receipt(inputs)
        ):
            if entry["approach"] == "probe":
                from . import research_loop

                research_loop.verify_probe(run, state, task, entry)
            return
    raise ResearchError("DERIVED_QUERY_PROOF_CHANGED", 409)


def _narrow(query, question, articles):
    """Keep the original anchor and prioritize unanswered parts of the question.

    Only indices into the approved query leave this function. Neither an
    imported question nor a retrieved document can contribute a new word.
    """
    try:
        public_search_phrase(query)
    except ValueError:
        return ""
    words = list(dict.fromkeys(query.split()))
    if len(words) < 3:
        return query
    question = normalized(question)
    texts = [normalized(row["text"][:32000]) for row in articles]

    def priority(i):
        term = normalized(words[i])
        matches = sum(term in text for text in texts)
        return (term not in question, matches, i)

    # Keep a topic anchor even if that term was present in every result.
    keep = {
        0,
        next((i for i in range(1, len(words)) if normalized(words[i]) in question), 1),
    }
    for i in sorted(range(1, len(words)), key=priority):
        if len(keep) >= (len(words) + 1) // 2:
            break
        keep.add(i)
    return " ".join(words[i] for i in sorted(keep))


def _choices(spec, assessment, question, articles):
    """Use a publisher site actually seen, or change record/owner, or narrow."""
    pivot = spec.get("searchPivot", {})
    focus = pivot.get("focus") or _narrow(spec["query"], question, articles)
    if not focus:
        return
    if assessment["host"]:
        yield "site", f"site:{assessment['host']} {focus}"
    if pivot.get("alternative"):
        yield "alternative", pivot["alternative"]
    publisher = pivot.get("publisher", "")
    if publisher and normalized(publisher) not in normalized(focus):
        focus = f"{publisher} {focus}"
    if not pivot and len(focus.split()) == 1:
        return
    yield "focus", focus


def _directions(
    version,
    spec,
    result,
    question,
    articles,
    candidates,
    blocked,
    previous,
    used_terms,
    *,
    require_issuer=False,
    trace_documents=False,
    require_site_scene=False,
    chain_context=False,
    operation_context=False,
    chain_followup=False,
    scene_records=False,
    recover=False,
    history_candidates=(),
    history_articles=(),
    peers=(),
    used=(),
):
    pivot = spec.get("searchPivot", {})
    publisher = _normal(pivot.get("publisher", ""))
    named = trace_documents and previous == spec["query"] and bool(publisher)
    if require_site_scene and not named and result["host"]:
        # An unnamed site hint can be based on a single keyword. For a
        # multi-facet search only the scene-qualified publisher route below
        # should promote it. Keep direct lookups for single-topic searches.
        focus = pivot.get("focus") or spec["query"]
        if len(focus.split()) > 1:
            result = {**result, "host": None}
    fallback = _choices(spec, result, question, articles)
    if version == delivery_policy.GAP_SEARCH:
        named_site = named and result["host"]
        if chain_context and not named_site:
            choices = list(
                publisher_discovery.directions(
                    spec,
                    question,
                    candidates,
                    articles,
                    blocked,
                    used=used,
                    peers=peers,
                    operation_context=operation_context,
                    chain_followup=chain_followup,
                    scene_records=scene_records,
                    recover=recover,
                    history_candidates=history_candidates,
                    history_articles=history_articles,
                )
            )
            # Prefer a new, relevant issuer over another untargeted search.
            # A missing publisher is not permission to fetch a guessed URL.
            for query, approach in sorted(
                choices, key=lambda pair: pair[1] != "publisher"
            ):
                yield approach, query, ""
        # If the requested issuer is restricted, prefer the already approved
        # alternative to a generic query after exhausting new terms and sites.
        alternate = (
            require_site_scene
            and named
            and not named_site
            and pivot.get("alternative")
            and any(
                host
                and restricted(row["url"], blocked)
                and search_quality._publisher_match(
                    publisher, host, _normal(row.get("title", "")[:512])
                )
                for row in candidates
                for host, _ in [search_quality._location(row)]
            )
        )
        for approach, query, term in search_terms.directions(
            spec,
            candidates,
            articles,
            blocked,
            previous,
            used_terms=used_terms,
            require_issuer=require_issuer,
            trace_documents=trace_documents,
            require_site_scene=require_site_scene,
        ):
            # A named issuer's validated site is the first fallback. Keep
            # fresh field labels ahead of it, but not an unrelated guide.
            if (named_site and approach != "term") or (
                alternate and approach == "scene"
            ):
                preferred = next(fallback, None)
                if preferred:
                    yield *preferred, ""
                named_site = False
                alternate = False
            yield approach, query, term
    for approach, query in fallback:
        yield approach, query, ""


def _reuse_reads(tasks, edges):
    """Discovery can share an extraction. Reuse only that exact public URL."""
    lookup = defaultdict(list)
    for children in edges.values():
        for child in children:
            spec = json.loads(child.spec)
            if (
                child.status == "completed"
                and spec["sourceId"] == "web"
                and spec["kind"] == "extract"
            ):
                lookup[spec["url"]].append((child, spec))
    for row in tasks:
        spec = json.loads(row.spec)
        if (
            row.status != "completed"
            or spec["sourceId"] != "web"
            or spec["kind"] != "discover"
        ):
            continue
        for lead in json.loads(row.result or "{}").get("candidates", []):
            if lead.get("sourceId") != "web":
                continue
            for child, saved in lookup.get(lead["url"], ()):
                if (
                    saved["language"] == spec["language"]
                    and normalized(saved.get("region", ""))
                    == normalized(spec.get("region", ""))
                    and set(saved["hypothesisIds"]) & set(spec["hypothesisIds"])
                    and child not in edges[row.pk]
                ):
                    edges[row.pk].append(child)


def _articles(row, edges, originals, plan, hypothesis_id=None):
    evidence = []
    spec = json.loads(row.spec)
    for child in edges[row.pk]:
        if child.status != "completed":
            continue
        for raw in json.loads(child.result or "{}").get("evidence", []):
            if raw.get("sourceId") != "web" or raw.get("kind") != "article":
                continue
            item = originals.get((raw["url"], raw["text"]))
            if item and any(
                analysis.eligible(item, plan, hypothesis, spec)
                for hypothesis in plan["hypotheses"]
                if hypothesis["id"] in spec["hypothesisIds"]
                and (hypothesis_id is None or hypothesis["id"] == hypothesis_id)
            ):
                evidence.append(item)
    return evidence


def _gap(spec, questions, gaps, plan):
    from .evidence_needs import search_kind

    search = spec.get("searchPivot", {})
    pivot = search.get("target") or search.get("gapKind")
    # Multiple questions can share a first search. Prefer the question that
    # actually calls for the targeted record; core importance breaks ties.
    goal = _terms(
        _normal(
            " ".join(
                [
                    spec["query"],
                    spec.get("rationale", ""),
                    spec.get("expectedInformation", ""),
                ]
            )
        )
    )

    def priority(hyp):
        matches = len(goal & _terms(_normal(hyp["question"])))
        return (-matches, hyp["importance"] != "core")

    for hyp in sorted(plan["hypotheses"], key=priority):
        if hyp["id"] not in spec["hypothesisIds"]:
            continue
        kind = search_kind(hyp, pivot, spec.get("intent") == "challenge")
        for gap in gaps:
            if (
                gap.hypothesisId == hyp["id"]
                and gap.language == spec["language"]
                and normalized(gap.region or "") == normalized(spec.get("region", ""))
                and (
                    gap.gapKey == spec["gapId"]
                    if spec.get("gapId")
                    else gap.kind == kind
                )
                and gap.gapKey in questions
            ):
                return gap, questions[gap.gapKey], hyp
    return None


def _intent(spec, gap):
    # A scoped challenge is still a search for a rival observation, even
    # when an inherited business pivot was attached to a support query.
    return (
        "challenge" if gap.kind == "challenge_test" else spec.get("intent", "context")
    )


def _leads(search):
    result = json.loads(search.result or "{}")
    if search.status != "completed" or result.get("status") not in (
        "available",
        "partial",
    ):
        return []
    return [row for row in result.get("candidates", []) if row.get("sourceId") == "web"]


def _history(searches, latest, inputs, edges, documents, plan, hypothesis_id):
    """Re-use discovery windows, binding every consulted search and extraction."""
    candidates, articles = [], []
    for search in searches:
        if search.pk == latest.pk or search.status != "completed":
            continue
        for task in (search, *edges[search.pk]):
            inputs[task.pk] = task
        candidates.extend(_leads(search))
        articles.extend(_articles(search, edges, documents, plan, hypothesis_id))
    return candidates, articles


def _new_record(approach, query, previous, used):
    """Do not spend another search on a permutation, broader wording or a used site."""
    if approach == "publisher":
        site = _normal(query).split()[0]
        return site.startswith("site:") and not any(
            site in _normal(old).split() for old in used
        )
    if approach != "explore":
        return False
    parts = set(_normal(query).split())
    return bool(parts - set(_normal(previous).split())) and not any(
        parts <= set(_normal(old).split()) for old in used
    )


def pursue(run, state, originals, room, *, inactive=()):
    """Enqueue a single search, then inspect its actual documents before another."""
    if (
        room < 2
        or not inquiries.enabled(state)
        or state.get("analysisAdmission")
        or state.get("contentBlock")
        or state.get("purged")
        or delivery_policy.closure_requested(state)
        or state["deliveryPolicy"]["config"].get("gapSearch")
        not in delivery_policy.SEARCH_VERSIONS
        or capability_eval.fixed_corpus(run, state)
    ):
        return False
    authority = inquiries.approved_scope(run, state)
    if (
        "web" not in authority["sourceIds"]
        or inquiries.derived_count(run) >= authority["limits"]["maxDerivedQueries"]
    ):
        return False
    # ResearchGapV3 stores a text run id. ResearchTask accepts the same pk.
    scope = {"runId": run.pk, "revision": state["revision"]}
    tasks = {
        t.pk: t
        for t in ResearchTask.objects.filter(**scope).order_by("createdAt", "id")
    }
    from . import page_transfer

    tasks = {k: t for k, t in tasks.items() if not page_transfer.retired(state, t)}
    if any(
        t.status not in {"completed", "failed"}
        and not (
            t.pk in inactive
            and t.status == "pending"
            and json.loads(t.spec)["sourceId"] != "web"
        )
        for t in tasks.values()
    ):
        return False
    plan = json.loads(plan_row(run, state).data)
    roots = []
    seen = set()
    for row in tasks.values():
        spec = json.loads(row.spec)
        if spec["kind"] != "discover" or spec["sourceId"] != "web":
            continue
        if json.loads(row.result or "{}").get("status") in RESTRICTED:
            return False
        seen.add(_key(spec, spec["query"]))
        if spec in plan["tasks"] and row.status == "completed":
            roots.append(row)
    if not roots:
        return False
    blocked = blocked_hosts(tasks.values())
    edges = defaultdict(list)
    for proof in ResearchDerivedTask.objects.filter(
        task__in=tasks, kind="source_followup"
    ):
        edges[json.loads(proof.data)["parentTaskId"]].append(tasks[proof.task_id])
    documents = {
        (e.get("url"), e["text"]): e
        for e in originals
        if e["sourceId"] == "web"
        and e["kind"] == "article"
        and e.get("method") != "existing_page_import"
        and not e.get("metadata", {}).get("memory")
    }
    gaps = list(ResearchGapV3.objects.filter(**scope, status="open"))
    questions = {
        gid: q.pk
        for q in inquiries.questions(run, state)
        for gid in json.loads(q.data)["gap_ids"]
    }
    policy = state["deliveryPolicy"]
    version = policy["config"]["gapSearch"]
    profile = policy["config"].get("analysisProfile")
    require_issuer = (
        version == delivery_policy.GAP_SEARCH
        and profile in delivery_policy.CONTEXTUAL_VERSIONS
    )
    trace_documents = require_issuer and profile in delivery_policy.COMPACT_VERSIONS
    require_site_scene = require_issuer and profile in delivery_policy.TASK_VERSIONS
    chain_context = require_issuer and profile in delivery_policy.CHAIN_VERSIONS
    chain_followup = chain_context and profile in delivery_policy.PASSAGE_VERSIONS
    used_terms = {
        entry["term"] for entry in policy.get("searchTrail", []) if entry.get("term")
    }
    if version == delivery_policy.GAP_SEARCH:
        _reuse_reads(tasks.values(), edges)
    options = []
    for root in roots:
        spec = json.loads(root.spec)
        target = _gap(spec, questions, gaps, plan)
        if not target:
            continue
        gap, question_id, hyp = target
        prior = [e for e in policy.get("searchTrail", []) if e["root"] == root.pk]
        # Only new, observed issuers can extend an exhausted V11 branch.
        if len(prior) >= 2 and not chain_followup:
            continue
        searches = [root] + [tasks[e["taskId"]] for e in prior]
        # Bind the whole decision chain, but evaluate only the latest return.
        # Relaxing the publisher for an alternative must not turn an earlier
        # third-party article into the publisher's own documentation.
        inputs = {
            task.pk: task for search in searches for task in (search, *edges[search.pk])
        }
        articles = _articles(
            searches[-1],
            edges,
            documents,
            plan,
            hyp["id"] if version == delivery_policy.GAP_SEARCH else None,
        )
        candidates = _leads(searches[-1])
        probe = spec
        if prior and prior[-1]["approach"] in (
            "alternative",
            "publisher",
            "scene",
            "term",
            "explore",
        ):
            # A new publisher may answer the same question on a different site.
            probe = {
                **spec,
                "searchPivot": {**spec.get("searchPivot", {}), "publisher": ""},
            }
        result = search_quality.assess(
            probe,
            articles,
            candidates,
            blocked,
            require_scene=version == delivery_policy.GAP_SEARCH,
            require_issuer=require_issuer,
        )
        trace_stages = (
            chain_followup
            and profile in delivery_policy.WORKFLOW_VERSIONS
            and gap.kind in ("alternatives", "comparison", "record")
            and publisher_discovery._operation_seed(spec)
        )
        if not result["gap"] and not trace_stages:
            continue
        previous = json.loads(searches[-1].spec)["query"]
        peers = []
        used = []
        history = []
        partners = []
        if chain_context:
            # Public vocabulary comes from approved seeds, never from an
            # arbitrary earlier derived query or another question/market.
            for other in roots:
                seed = json.loads(other.spec)
                if (
                    seed["language"] == spec["language"]
                    and normalized(seed.get("region", ""))
                    == normalized(spec.get("region", ""))
                    and hyp["id"] in seed["hypothesisIds"]
                ):
                    peers.append(seed)
                    used.append(seed["query"])
                    if chain_followup and gap.kind in (
                        "alternatives",
                        "comparison",
                        "record",
                    ):
                        other_target = _gap(seed, questions, gaps, plan)
                        if (
                            other_target
                            and other_target[0].gapKey == gap.gapKey
                            and seed.get("intent") != "challenge"
                        ):
                            partners.append(seed)
                            history.append(other)
                            history.extend(
                                tasks[entry["taskId"]]
                                for entry in policy.get("searchTrail", [])
                                if entry["root"] == other.pk
                                and json.loads(tasks[entry["taskId"]].spec).get("gapId")
                                == gap.gapKey
                            )
            used.extend(
                entry["query"]
                for entry in policy.get("searchTrail", [])
                if entry["language"] == spec["language"]
                and entry["question"] == hyp["question"]
            )
        older_candidates, older_articles = _history(
            history, searches[-1], inputs, edges, documents, plan, hyp["id"]
        )
        # Only react to a missing original after the fetch/retry loop has
        # settled. A failed site lookup may still have returned other leads.
        recover = (
            trace_stages
            and profile in delivery_policy.GAP_VERSIONS
            and bool(result["gap"])
            and (
                (
                    not articles
                    and (previous.startswith("site:") or bool(edges[searches[-1].pk]))
                )
                or any(
                    child.status == "failed"
                    or json.loads(child.result or "{}").get("status") in RESTRICTED
                    for child in edges[searches[-1].pk]
                )
            )
        )
        tried = publisher_discovery.tried_owners(used, blocked) if recover else set()
        if (
            tried
            and result["host"]
            and publisher_discovery._owner(result["host"]) in tried
        ):
            # An unusable sibling must not suppress independent alternatives
            # by winning the named-site preference inside _directions.
            result = {**result, "host": None}
        choices = _directions(
            version,
            spec,
            result,
            hyp["question"],
            articles,
            candidates,
            blocked,
            previous,
            used_terms,
            require_issuer=require_issuer,
            trace_documents=trace_documents,
            require_site_scene=require_site_scene,
            chain_context=chain_context,
            operation_context=profile in delivery_policy.OPERATION_VERSIONS,
            chain_followup=chain_followup,
            scene_records=profile in delivery_policy.SCENE_VERSIONS,
            recover=recover,
            history_candidates=older_candidates,
            history_articles=older_articles,
            used=used,
            peers=peers,
        )
        operator_queries: set[str] = set()
        if trace_stages:
            # Completing one step is not evidence that another publisher's
            # record exists. Require a witnessed, still-missing step to go
            # further. A miss on that step must not restart a covered root.
            if (
                not result["gap"]
                or (
                    prior
                    and older_articles
                    and not search_quality.assess(
                        spec,
                        older_articles,
                        [],
                        blocked,
                        require_scene=True,
                        require_issuer=True,
                    )["gap"]
                )
                or (
                    recover
                    and publisher_discovery.replacement_covers(
                        spec, [*articles, *older_articles], blocked
                    )
                )
            ):
                choices = ()
            elif (
                profile in delivery_policy.SCENE_PRIORITY_VERSIONS
                and not recover
                and not hyp.get("evidenceTest")
            ):
                from .workflow_publishers import directions

                # All candidate publishers and same-gap peers are already
                # covered by the history receipt. Never widen the scope.
                operators = list(
                    directions(
                        spec,
                        partners,
                        hyp["question"],
                        plan["targetUsers"],
                        [*candidates, *older_candidates],
                        [*articles, *older_articles],
                        blocked,
                        used,
                    )
                )
                operator_queries.update(query for _, query, _ in operators)
                choices = chain(operators, choices)
            if (
                profile in delivery_policy.FLOW_VERSIONS
                and not hyp.get("evidenceTest")
                and (result["gap"] or prior)
                and not (
                    not prior
                    and result["host"]
                    and (spec.get("searchPivot") or {}).get("publisher")
                )
            ):
                from . import record_handoff

                routes = record_handoff.directions(
                    spec,
                    [*candidates, *older_candidates],
                    [*articles, *older_articles],
                    blocked,
                    used,
                )
                choices = chain(routes, choices)
                if profile in delivery_policy.RECOVERY_VERSIONS and result["gap"]:
                    # After a settled miss on a named site, a different
                    # approved manual can be better than a generic rewrite.
                    if recover and previous.startswith("site:"):
                        other = record_handoff.alternative(spec, used)
                        if other:
                            operator_queries.add(other)
                            choices = chain([("alternative", other, "")], choices)
                    elif not recover and not spec.get("searchPivot", {}).get(
                        "publisher"
                    ):
                        short = record_handoff.narrow_stage(spec, partners, used)
                        if short:
                            operator_queries.add(short)
                            choices = chain([("explore", short, "")], choices)
            choices = chain(
                publisher_discovery.adjacent(
                    spec,
                    [*candidates, *older_candidates],
                    [*articles, *older_articles],
                    blocked,
                    peers=partners,
                    used=used,
                    scene_records=profile in delivery_policy.SCENE_VERSIONS,
                ),
                choices,
            )
        pivot = spec.get("searchPivot") or {}
        if pivot and hyp.get("evidenceTest") and not prior and not pivot.get("target"):
            from .query_planning import prefer_probe

            choices = prefer_probe(spec, hyp["evidenceTest"], iter(choices))
        if pivot.get("target") == gap.kind and hyp.get("evidenceProfile") and not prior:
            from .contrast_search import prefer_alternative

            choices = prefer_alternative(pivot, iter(choices))
        for approach, query, term in choices:
            if (
                tried
                and query.startswith("site:")
                and publisher_discovery._owner(query.split()[0][5:]) in tried
            ):
                continue
            novel = chain_followup and _new_record(approach, query, previous, used)
            if len(prior) >= 2 and not (novel and approach == "publisher"):
                continue
            if (
                prior
                and version == delivery_policy.LEGACY_GAP_SEARCH
                and ((approach == "site") == (prior[0]["approach"] == "site"))
            ):
                continue
            if (
                prior
                and version == delivery_policy.GAP_SEARCH
                and not novel
                and (
                    approach == prior[0]["approach"]
                    and approach != "term"
                    or approach in ("publisher", "site")
                    and prior[0]["approach"] in ("publisher", "site")
                    or approach == "focus"
                )
            ):
                continue
            if len(query) > _DERIVED_TEXT_LIMIT or _key(spec, query) in seen:
                continue
            # An exhausted issuer can otherwise lose the last read slots to
            # successive generic refinements of unrelated search paths.
            recovery = recover and (
                approach in ("publisher", "explore") or query in operator_queries
            )
            priority = (
                not recovery,
                not (
                    profile in delivery_policy.SCENE_PRIORITY_VERSIONS
                    and hyp["importance"] == "core"
                    and (approach in ("publisher", "site") or query in operator_queries)
                ),
                len(prior),
                hyp["importance"] != "core",
                approach not in ("term", "site", "publisher", "explore"),
                result["gap"] != "missing",
            )
            entry = {
                "root": root.pk,
                "inputs": sorted(inputs),
                "receipt": _receipt(inputs.values()),
                "reason": result["gap"] or "indirect",
                "query": query,
                "previous": previous,
                "approach": approach,
                **({"term": term} if term else {}),
                "question": hyp["question"],
                "language": spec["language"],
            }
            rationale = (
                "根据首轮证据缺口追查原始记录"
                if spec["language"] == "zh"
                else "Trace the missing original record"
            )
            expected = spec.get("expectedInformation", "").strip() or rationale
            proposal = {
                "question_id": question_id,
                "source_id": "web",
                "query": query,
                "intent": _intent(spec, gap),
                "gap_id": gap.gapKey,
                "expected_information": expected[:_DERIVED_TEXT_LIMIT],
                "rationale": rationale,
            }
            options.append((priority, entry, proposal))
            break
    if not options:
        return False
    _, entry, proposal = min(options, key=lambda o: o[0])
    for key in entry["inputs"]:
        inquiries.authorize_task(run, state, tasks[key])
    created = inquiries.derive_queries(
        run, state, [proposal], decision_ref=version + ":" + bound_hash(entry)
    )
    if created:
        policy.setdefault("searchTrail", []).append({**entry, "taskId": created[0]})
    return bool(created)
