"""Deterministic, review-driven passage selection for newly opted-in runs.

A batch is immutable while any of its work is in flight.  New decisions are
made only at a controller boundary after replaying all existing review receipts.
Choosing a batch never invokes a model or extends source authorization.
"""

import json
from collections import defaultdict

from . import delivery_policy
from .identity import bound_hash
from .persistence import ResearchError

STOP_REASONS = {
    "budget_reserved": (
        "剩余额度需留给核验和最终评估。",
        "Remaining capacity is reserved for checks and final evaluation.",
    ),
    "evidence_sufficient": (
        "已有证据达到深读目标，结论仍以最终评估为准。",
        "The reading goal was met. The final assessment determines what the evidence supports.",
    ),
    "no_relevant_material": (
        "没有找到可继续深读的相关原文。",
        "No further relevant originals were available.",
    ),
    "candidates_exhausted": (
        "可供深读的候选内容已用完。",
        "No reading candidates remain.",
    ),
    "diminishing_returns": (
        "继续阅读对现有证据缺口的帮助有限。",
        "Further reading was unlikely to resolve the remaining gaps.",
    ),
}


def _require(ok):
    if not ok:
        raise ResearchError("ANALYSIS_ADMISSION_CHANGED")


def _outcomes(source, keys, *, local=False):
    """Bind both positive and negative results, including empty extractions."""
    by_key = {r["data"]["analysisWorkKey"]: r for r in source["claims"]}
    roles = defaultdict(set)
    for entry in source["observations"]:
        roles[entry["claimId"]].add(entry["role"])
    outcomes = [
        {
            "roles": sorted(roles[by_key[k]["id"]]),
            "claimHash": bound_hash(by_key[k]),
        }
        if k in by_key
        else {"roles": [], "claimHash": None}
        for k in keys
    ]
    if local:
        from .local_probes import compile_queries

        marked = {
            h["id"] for h in source["plan"]["hypotheses"] if h.get("evidenceTest")
        }
        for key, outcome in zip(keys, outcomes, strict=True):
            if key in by_key and by_key[key]["data"]["hypothesisId"] in marked:
                queries = compile_queries(
                    source["plan"], by_key[key], source["observations"]
                )
                if queries:
                    outcome["localSearch"] = queries
    return outcomes


def reviewed_outcomes(manifest, snapshot, *, local=False):
    """Use only after verifying the snapshot and its completed reviews."""
    if not manifest or not manifest["rounds"]:
        return []
    return _outcomes(snapshot, manifest["rounds"][-1]["keys"], local=local)


def checkpoint(run, state, plan, source=None):
    usage = delivery_policy.exploration_usage(run, state)
    loop = (state.get("deliveryPolicy") or {}).get("config", {}).get("reviewLoop")
    if loop in delivery_policy.REVIEW_VERSIONS:
        from . import agent_policy

        lifetime = agent_policy.usage(run, state)
        usage = {k: max(usage[k], lifetime[k]) for k in ("model_calls", "actions")}
    limits = state["agentControl"]["limits"]
    # Each scope still requires a draft and an independent review. Re-read
    # actual usage between batches so failed calls and retries count too.
    count = len(plan["hypotheses"]) * len(plan["markets"])
    reserve = 2 * count + delivery_policy.CONFIG["completionMargin"]
    headroom = min(limits[k] - usage[k] for k in ("model_calls", "actions"))
    return {
        "capacity": max(0, headroom - reserve) // 3,
        "outcomes": reviewed_outcomes(
            state["analysisAdmission"], source, local=loop == delivery_policy.BODY_LOOP
        )
        if source is not None
        else [],
    }


def verify_history(manifest, source):
    if manifest.get("selection") not in delivery_policy.READING_VERSIONS:
        return
    for batch, step in zip(manifest["rounds"], manifest["checkpoints"][1:]):
        local = any("localSearch" in o for o in step["outcomes"])
        _require(step["outcomes"] == _outcomes(source, batch["keys"], local=local))
        if "readTest" in step:
            from .reading_route import verify_trigger

            verify_trigger(batch, step, source)


def report_note(coverage, zh):
    if coverage.get("selection") not in delivery_policy.READING_VERSIONS:
        return []
    reason = STOP_REASONS[coverage["stopReason"]][0 if zh else 1]
    sizes = [str(len(r["keys"])) for r in coverage["rounds"]]
    if not sizes:
        return [reason]
    return [
        f"分 {len(sizes)} 批深读，各批选取 {'、'.join(sizes)} 个片段。{reason}"
        if zh
        else f"Passages read in each of {len(sizes)} batches: {', '.join(sizes)}. {reason}"
    ]


def _covered(directions):
    # This is only a saturation signal for reading. It cannot grant an
    # affirmative evaluation, clear an open gap or lift the unread caveat.
    # Mixed evidence needs another independent perspective.
    keys = set().union(*directions.values())
    return len(keys) >= (3 if len(directions) > 1 else 2)


def _batch(
    rows,
    room,
    covered,
    unproductive,
    seen,
    total,
    all_covered,
    project_misses=None,
    *,
    alternatives=None,
):
    # Keep room for contrary evidence even after independent corroboration.
    useful = []
    for r in rows:
        scope = r["scope"]
        if scope in covered and not (r["counter"] or r["needed"]):
            continue
        # Keep room to discover synonyms in short imports. A long list of
        # unrelated project rows must not consume the entire model allowance.
        misses = unproductive if project_misses is None else project_misses
        if r["project"] and not r["score"] and misses[scope] >= 2:
            continue
        if not r["counter"] and not r["needed"] and not r["project"]:
            if r["score"] < 30 and seen[scope]:
                continue
            if unproductive[scope] >= 2 and (
                r["score"] < 55 or r["independentKey"] in seen[scope]
            ):
                continue
        useful.append(r)
    if not useful:
        if not total:
            return [], "no_relevant_material"
        if all_covered:
            return [], "evidence_sufficient"
        if not rows:
            return [], "candidates_exhausted"
        return [], "diminishing_returns"
    if not room:
        return [], "budget_reserved"
    if alternatives is not None:
        alternatives.extend(useful)
    # Each active question gets a turn before another result from that
    # question is admitted. Reassess before spending more on the same gap.
    order = []
    touched = set()
    for row in useful:
        if row["scope"] not in touched:
            order.append(row)
            touched.add(row["scope"])
    return order[:room], None


def _stable_originals(plan, materials, *, scoped=False):
    """Only append-stable originals can participate before collection closes."""
    from .analysis import eligible

    ids = {h["id"] for h in plan["hypotheses"]}
    _require(len({m["id"] for m in materials}) == len(materials))
    originals = {}
    for item in materials:
        meta = item.get("metadata") or {}
        # A later page may retire an external record or expand a legacy
        # registration or a partial hypothesis binding, invalidating its refs.
        if (
            item.get("externalId")
            or meta.get("memory")
            or "researchAnalysisV1" in meta
            or any(meta.get(k) for k in ("deleted", "superseded", "excluded"))
            or (
                set(item["hypothesisIds"]) != ids
                and not (
                    scoped
                    and item["sourceId"] == "web"
                    and item["kind"] == "article"
                    and item.get("method", "").startswith("python_public_page:")
                    and not meta.get("imported")
                    and any(
                        h["importance"] == "core"
                        and h.get("evidenceTest")
                        and h["id"] in item["hypothesisIds"]
                        for h in plan["hypotheses"]
                    )
                    and set(item["hypothesisIds"]) < ids
                )
            )
            or not any(
                eligible(item, plan, h, m)
                for h in plan["hypotheses"]
                if h.get("evidenceTest")
                for m in plan["markets"]
            )
        ):
            continue
        originals[item["id"]] = item
    return originals


def has_scoped_frontier(checkpoints):
    return any(
        isinstance(step, dict)
        and isinstance(step.get("frontier"), dict)
        and "initialScopes" in step["frontier"]
        for step in checkpoints or []
    )


def _frontier_plan(plan):
    return any(h.get("evidenceTest") for h in plan["hypotheses"]) and not any(
        h.get("readingStrategy") for h in plan["hypotheses"]
    )


def _failure_version(report, count):
    """Restore the failure receipts available before optional work closed."""
    _require(type(count) is int and 0 <= count <= len(report["failures"]))
    value = {k: v for k, v in report.items() if k != "reportHash"}
    value["failures"] = report["failures"][:count]
    if "explorationClosure" in value:
        value["explorationClosure"] = None
    return {**value, "reportHash": bound_hash(value)}


class _Frontier:
    """Replay a growing set of immutable records and failure receipts."""

    def __init__(self, plan, materials, failures, *, scoped=False):
        from .optional_failure import verify_report

        _require(_frontier_plan(plan) and failures is not None)
        self.plan = plan
        self.failures = verify_report(failures)
        self.scoped = scoped
        self.remaining = _stable_originals(plan, materials, scoped=scoped)
        self.visible: list[dict] = []
        self.seal: str | None = None
        self.count = 0

    def _marker(self, added, outcomes, report):
        # Bind only the delta. The prior seal already covers older records.
        return {
            **(
                {"initialScopes": {m["id"]: m["hypothesisIds"] for m in added}}
                if self.scoped
                else {}
            ),
            "added": [m["id"] for m in added],
            "failureCount": len(report["failures"]),
            "seal": bound_hash([self.seal, self.plan, added, outcomes, report]),
        }

    def replay(self, step):
        _require(
            isinstance(step, dict)
            and set(step) - {"readTest", "publicPhraseCheck"}
            == {"capacity", "outcomes", "frontier"}
            and (
                "publicPhraseCheck" not in step
                or self.scoped
                and step["publicPhraseCheck"] is True
            )
            and type(step["capacity"]) is int
            and step["capacity"] == 1
        )
        marker = step["frontier"]
        _require(
            isinstance(marker, dict)
            and set(marker)
            == {"added", "failureCount", "seal"}
            | ({"initialScopes"} if self.scoped else set())
            and isinstance(marker["added"], list)
            and marker["added"]
            and type(marker["failureCount"]) is int
            and marker["failureCount"] >= self.count
        )
        added = []
        for key in marker["added"]:
            _require(isinstance(key, str) and key in self.remaining)
            item = self.remaining.pop(key)
            if self.scoped:
                # Duplicate collection may append question links. No other
                # field may change, including the body and the public receipt.
                mapping = marker["initialScopes"]
                _require(isinstance(mapping, dict))
                original = mapping.get(key)
                _require(
                    isinstance(original, list)
                    and original
                    and item["hypothesisIds"][: len(original)] == original
                )
                if item["hypothesisIds"] != original:
                    item = dict(item, hypothesisIds=original)
                    _require(key in _stable_originals(self.plan, [item], scoped=True))
            added.append(item)
        self.count = marker["failureCount"]
        report = _failure_version(self.failures, self.count)
        _require(marker == self._marker(added, step["outcomes"], report))
        self.seal = marker["seal"]
        self.visible.extend(added)
        return self.visible, report

    def propose(self, outcomes):
        _require(isinstance(outcomes, list) and len(outcomes) == int(bool(self.seal)))
        if not self.remaining:
            return None
        return {
            "capacity": 1,
            "outcomes": outcomes,
            "frontier": self._marker(
                list(self.remaining.values()), outcomes, self.failures
            ),
        }


def frontier_checkpoint(
    plan, materials, checkpoints, outcomes, failures, *, scoped=False
):
    """Offer one read on a growing V6 corpus. No change means no new step."""
    if not _frontier_plan(plan) or not failures or failures.get("explorationClosure"):
        return None
    frontier = _Frontier(plan, materials, failures, scoped=scoped)
    for step in checkpoints:
        frontier.replay(step)
    return frontier.propose(outcomes)


def _ranking(plan, materials, units, selection):
    from . import reading_priority

    features = reading_priority.features(plan, materials, units)
    focus = None
    if selection in delivery_policy.FOCUSED_VERSIONS:
        from .focused_reading import FocusedReading

        focus = FocusedReading(
            plan,
            materials,
            units,
            features,
            contextual=selection in delivery_policy.CONTEXTUAL_VERSIONS,
            task_context=selection in delivery_policy.TASK_VERSIONS,
            chain_context=selection in delivery_policy.CHAIN_VERSIONS,
            operation_context=selection in delivery_policy.OPERATION_VERSIONS,
            passage_context=selection in delivery_policy.PASSAGE_VERSIONS,
            distinct_background=selection in delivery_policy.WORKFLOW_VERSIONS,
            evidence_gaps=selection in delivery_policy.GAP_VERSIONS,
            process_context=selection in delivery_policy.PROCESS_VERSIONS,
            record_context=selection in delivery_policy.RECORD_VERSIONS,
            scene_priority=selection in delivery_policy.SCENE_PRIORITY_VERSIONS,
            filter_repetition=selection in delivery_policy.RECOVERY_VERSIONS,
            separate_setting=selection != "adaptive-evidence-v2",
            require_local_subject=selection
            in (
                "adaptive-evidence-v4",
                "adaptive-evidence-v5",
                *delivery_policy.CONTEXTUAL_VERSIONS,
            ),
            preserve_subject=selection
            in (
                "adaptive-evidence-v5",
                *delivery_policy.CONTEXTUAL_VERSIONS,
            ),
        )
    pairs = None
    if selection in delivery_policy.WORKFLOW_VERSIONS and any(
        h.get("readingStrategy") == "thread-contrast-v1" for h in plan["hypotheses"]
    ):
        from .thread_contrast import ReplyPairs

        pairs = ReplyPairs(plan, materials, units, selection)
    return features, focus, pairs


def select(
    plan,
    materials,
    units,
    checkpoints,
    contract,
    failures,
    *,
    selection=delivery_policy.ADAPTIVE,
):
    from . import reading_priority

    _require(isinstance(checkpoints, list) and 0 < len(checkpoints) <= len(units) + 1)
    _require(selection in delivery_policy.READING_VERSIONS)
    testing = selection in delivery_policy.PROCESS_VERSIONS and any(
        h.get("evidenceTest") for h in plan["hypotheses"]
    )
    count = sum(isinstance(s, dict) and "frontier" in s for s in checkpoints)
    if count:
        _require(testing and contract == delivery_policy.V6_PROTOCOL)
        scoped = has_scoped_frontier(checkpoints)
        frontier = _Frontier(plan, materials, failures, scoped=scoped)
        by_id: dict[str, list[dict]] = defaultdict(list)
        for unit in units:
            by_id[unit["evidenceId"]].append(unit)
    expected = len(plan["hypotheses"]) * len(plan["markets"])
    feedback_required = sum(
        bool(h.get("requiresDirectFeedback")) for h in plan["hypotheses"]
    ) * len(plan["markets"])
    root = None
    reviewed: list[tuple[dict, list[str]]] = []
    rounds: list[dict] = []
    reasons = {}
    chosen: list[str] = []
    last: list[dict] = []
    directions: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    seen = defaultdict(set)
    feedback_seen = set()
    unproductive = defaultdict(int)
    covered = set()
    reason = None
    maximum = 0
    routes: dict[str, dict] = {}
    for index, step in enumerate(checkpoints):
        _require(
            reason is None
            and isinstance(step, dict)
            and (index < count or set(step) - {"readTest"} == {"capacity", "outcomes"})
        )
        if index <= count:
            # A prefix is immutable. Only a new batch sees a larger pool.
            # The first ordinary checkpoint switches to the full corpus.
            if index < count:
                current, report = frontier.replay(step)
                visible = [
                    u
                    for m in current
                    for u in by_id[m["id"]]
                    if not scoped or u["hypothesis"]["id"] in m["hypothesisIds"]
                ]
            else:
                current, visible, report = materials, units, failures
            stage = bound_hash([selection, plan, current, contract, report])
            root = bound_hash([root, stage]) if root else stage
            features, focus, pairs = _ranking(plan, current, visible, selection)
            by_key = {u["key"]: u for u in visible} if testing else {}
            for row, roles in reviewed:
                focus.review(row, roles)
        room = step["capacity"]
        _require(type(room) is int and 0 <= room <= 10000)
        results = step["outcomes"]
        searches = {}
        _require(isinstance(results, list) and len(results) == len(last))
        for row, outcome in zip(last, results, strict=True):
            _require(isinstance(outcome, dict))
            fields = {"roles", "claimHash"}
            if "localSearch" in outcome:
                from .local_probes import valid

                _require(
                    testing
                    and contract == delivery_policy.V6_PROTOCOL
                    and outcome.get("claimHash")
                    and valid(outcome["localSearch"])
                )
                fields.add("localSearch")
                searches[row["scope"]] = outcome["localSearch"]
            _require(set(outcome) == fields)
            roles = outcome["roles"]
            _require(
                isinstance(roles, list)
                and all(r in ("support", "oppose", "context") for r in roles)
            )
            scope, independent = row["scope"], row["independentKey"]
            seen[scope].add(independent)
            if row["direct"] and roles:
                feedback_seen.add(scope)
            if focus is not None:
                focus.review(row, roles)
                if index < count:
                    reviewed.append((row, roles))
            directional = set(roles) & {"support", "oppose"}
            if directional:
                for role in directional:
                    directions[scope][role].add(independent)
                unproductive[scope] = 0
            else:
                unproductive[scope] += 1
        if "readTest" in step:
            from .reading_route import register

            _require(0 < index <= count and testing and not pairs)
            register(routes, step, last, rounds)
        covered = {scope for scope, counts in directions.items() if _covered(counts)}
        rows = reading_priority.rank(
            plan,
            current,
            visible,
            admitted=chosen,
            sufficient=covered,
            feedback_seen=feedback_seen,
            features=features
            if focus is None
            else focus.eligible(features, unproductive, feedback_seen, covered),
        )
        if focus is not None:
            rows = focus.prioritize(rows)
            if pairs is not None:
                rows = [r for r in rows if r["key"] not in pairs.retired]
        if index < count:
            # Rank the shared passage for all scopes first. Filtering earlier
            # could take an unmarked question's only passage and then exclude
            # its digest from the final round as already read.
            rows = [
                r for r in rows if by_key[r["key"]]["hypothesis"].get("evidenceTest")
            ]
        maximum = min(len(units), len(chosen) + room)
        alternatives: list[dict] = []
        last, reason = _batch(
            rows,
            room,
            covered,
            unproductive,
            seen,
            len(chosen),
            len(covered) == expected and len(feedback_seen) == feedback_required,
            project_misses=focus.project_misses if focus is not None else None,
            alternatives=alternatives if routes else None,
        )
        if not last:
            _require(len(checkpoints) == len(rounds) + 1)
            break
        if testing and focus is not None:
            from .query_planning import select_window

            last = [
                select_window(
                    row,
                    rows,
                    by_key,
                    focus.fit,
                    directions,
                    queries=searches.get(row["scope"]),
                )
                for row in last
            ]
        if pairs is not None and focus is not None:
            selected = set(chosen).union(row["key"] for row in last)
            for index, row in enumerate(last):
                fit = focus.fit[row["key"]]
                if fit.kind != "context" or fit.process or fit.practices or fit.detail:
                    continue
                alternate = pairs.pick(row, selected, focus.skipped)
                if alternate is not None:
                    key = alternate["key"]
                    focus.register_reply(key)
                    features = reading_priority.include_read_reply(
                        features,
                        alternate,
                        row["scope"],
                        pairs.docs[alternate["evidenceId"]],
                    )
                    selected.add(key)
                    last[index] = {
                        **row,
                        "key": key,
                        "evidenceId": alternate["evidenceId"],
                        "independentKey": pairs.docs[alternate["evidenceId"]][
                            "independentKey"
                        ],
                        "reason": "thread_contrast",
                    }
        changes = []
        if routes:
            from .reading_route import apply

            changes = apply(routes, last, alternatives, by_key, focus, seen)
        keys = [r["key"] for r in last]
        root = bound_hash([root, step, keys])
        rounds.append(
            {"keys": keys, "bindingHash": root, "coveredScopes": sorted(covered)}
        )
        if changes:
            rounds[-1]["readTests"] = changes
        for row in last:
            reasons[row["key"]] = row["reason"]
        chosen.extend(keys)
    if focus is not None:
        reasons.update(focus.unread_reasons(chosen))
        if pairs is not None:
            reasons.update(dict.fromkeys(pairs.retired, "thread_deferred"))
    return (
        chosen,
        reasons,
        {
            "selection": selection,
            "profile": selection,
            "selectionRule": focus.rule
            if focus is not None
            else "Rank eligible originals by research question and market. Reassess independent evidence, contrary signals and remaining calls after dual review.",
            "rounds": rounds,
            "checkpoints": checkpoints,
            "maxUnits": maximum,
            "stopReason": reason,
        },
    )


def advance(run, state):
    from need2code.core.models import ResearchProcessedEvidenceV3

    from . import analysis, analysis_budget, evaluation, evaluation_audit

    manifest = state.get("analysisAdmission") or {}
    analysis_budget.check_profile(state, manifest)
    _require(manifest.get("selection") in delivery_policy.READING_VERSIONS)
    if manifest["stopReason"]:
        return
    keys = manifest["admittedKeys"]
    processed = set(
        ResearchProcessedEvidenceV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).values_list("evidenceId", flat=True)
    )
    if not set(keys).issubset(processed):
        return
    if any(
        "quoteFidelity" not in json.loads(row.data)
        for row in analysis.claim_rows(run, state)
    ):
        return
    source = evaluation.inputs(run, state, reading=True)
    evaluation_audit.verify_claims(source)
    step = checkpoint(run, state, source["plan"], source)
    state["analysisAdmission"] = analysis_budget.build(
        source["plan"],
        source["evidence"],
        optional_failure_report=manifest.get("optionalFailureReport"),
        delivery_contract=manifest.get("deliveryContract"),
        selection=manifest["selection"],
        checkpoints=[*manifest["checkpoints"], step],
    )
