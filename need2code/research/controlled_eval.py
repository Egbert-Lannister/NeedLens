"""Fixed-pool policy experiments and reauthorized, observational run pairs.

Replay executes no providers, creates no research runs, and grants no authority.
Its recorded responses are visible to the scheduler only after selection. Real
run pairs are rescored from the database; matching final inputs is explicitly
not a prospective controlled experiment.
"""

from copy import deepcopy
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, ValidationError, model_validator

from . import quality_eval as q
from .agent_contracts import ActionCandidate
from .investigation_priority import Scope, Signal

PROTOCOL = "research-controlled-comparison-v1"
REPLAY_PROTOCOL = "research-controlled-replay-v1"
MATCH_PROTOCOL = "research-matched-runs-v1"
DEFAULT_REPLAY = Path(__file__).with_name("controlled_cases.json")
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
Identifier = q.Identifier


class Budget(q.Contract):
    actions: int = Field(ge=1, le=10000)
    model_calls: int = Field(ge=1, le=10000)
    source_pages: int = Field(ge=1, le=10000)


class Arm(q.Contract):
    cycle: bool
    profile: dict | None = None

    @model_validator(mode="after")
    def profile_contract(self):
        if self.profile is not None:
            from .investigation_calibration import normalize_profile

            self.profile = normalize_profile(self.profile)
        return self


class Common(q.Contract):
    approved_plan_sha256: Digest
    model_id: Identifier
    runtime: Literal["bounded", "tools"]
    budgets: Budget
    parallelism: int = Field(ge=1, le=4)


class Cost(q.Contract):
    model_calls: int = Field(ge=0, le=10000)
    source_pages: int = Field(ge=0, le=10000)
    duration_ms: int = Field(ge=0, le=10**9)
    input_tokens: int | None = Field(default=None, ge=0, le=10**9)
    output_tokens: int | None = Field(default=None, ge=0, le=10**9)
    estimated_cost_usd: float | None = Field(
        default=None, ge=0, le=10**6, allow_inf_nan=False
    )


_PHASE = {"collect_page": 0, "analyze": 1, "semantic": 2, "fidelity": 3}


class RecordedObservation(q.Contract):
    ref: Identifier
    scope_key: Identifier
    role: Literal["support", "oppose", "context"]
    finding_index: int = Field(ge=0, le=31)


class RecordedAction(q.Contract):
    candidate: ActionCandidate
    round: int = Field(ge=1, le=3)
    requires: list[Digest] = Field(default_factory=list, max_length=256)
    consumes: list[Identifier] = Field(default_factory=list, max_length=64)
    releases: list[Identifier] = Field(default_factory=list, max_length=64)
    signal: Signal
    success: bool = True
    findings: list[q.Finding] = Field(default_factory=list, max_length=32)
    observations: list[RecordedObservation] = Field(default_factory=list, max_length=32)
    cost: Cost

    @model_validator(mode="after")
    def boundary(self):
        kind = self.candidate.kind
        if kind not in _PHASE:
            raise ValueError("Replay supports only collect/analyze/semantic/fidelity")
        if any(
            len(items) != len(set(items))
            for items in (self.requires, self.consumes, self.releases)
        ):
            raise ValueError("Replay references must be unique")
        if kind == "collect_page":
            if self.candidate.budget != "source" or self.cost.source_pages < 1:
                raise ValueError("A source action must record its source-page cost")
            if self.consumes or self.findings:
                raise ValueError("Collection cannot emit verified findings")
        elif (
            self.candidate.budget != "model"
            or self.cost.model_calls < 1
            or self.cost.source_pages != 0
            or self.releases
            or not self.consumes
        ):
            raise ValueError("Model actions require originals and model-call cost")
        if self.findings and (kind != "fidelity" or not self.success):
            raise ValueError("Only successful verification can release findings")
        if (
            len({item.ref for item in self.observations}) != len(self.observations)
            or any(
                item.finding_index >= len(self.findings) for item in self.observations
            )
            or any(
                item.scope_key not in self.signal.scope_keys
                for item in self.observations
            )
        ):
            raise ValueError(
                "Recorded observations must bind unique refs to emitted findings and scopes"
            )
        return self


def _changed_factor(baseline, candidate):
    changed = [
        key
        for key in ("cycle", "profile")
        if getattr(baseline, key) != getattr(candidate, key)
    ]
    profiles = (
        getattr(baseline, "capability_profiles", None),
        getattr(candidate, "capability_profiles", None),
    )
    if any(value is not None for value in profiles):
        if any(value is None for value in profiles):
            raise q.QualityError(
                "Both run arms must declare all four capability profiles"
            )
        assert profiles[0] is not None and profiles[1] is not None
        changed.extend(
            key for key in profiles[0] if profiles[0][key] != profiles[1][key]
        )
    if len(changed) != 1:
        raise q.QualityError(
            "A comparison must change exactly one of cycle/profile or one capability profile"
        )
    return changed[0]


class ReplayCase(q.Contract):
    experiment_id: Identifier
    label_split: Literal["development", "holdout"]
    common: Common
    case: q.ResearchCase
    scopes: list[Scope] = Field(min_length=1, max_length=24)
    initial_evidence_ids: list[Identifier] = Field(default_factory=list, max_length=64)
    key_fact_ids: list[Identifier] = Field(min_length=1, max_length=32)
    actions: list[RecordedAction] = Field(min_length=1, max_length=256)
    baseline: Arm
    candidate: Arm

    @model_validator(mode="after")
    def identities(self):
        _changed_factor(self.baseline, self.candidate)
        actions = {item.candidate.id: item for item in self.actions}
        evidence = {item.id: item for item in self.case.evidence if item.authorized}
        facts = {item.id: item for item in self.case.facts}
        scopes = {scope.key for scope in self.scopes}
        if len(actions) != len(self.actions) or len(scopes) != len(self.scopes):
            raise ValueError("Duplicate replay action or scope")
        if sum(len(action.findings) for action in self.actions) > 64:
            raise ValueError("Recorded findings exceed the scorer's 64-finding limit")
        if (
            not set(self.initial_evidence_ids) <= evidence.keys()
            or len(set(self.initial_evidence_ids)) != len(self.initial_evidence_ids)
            or len(set(self.key_fact_ids)) != len(self.key_fact_ids)
            or not set(self.key_fact_ids) <= facts.keys()
            or any(not facts[key].critical for key in self.key_fact_ids)
        ):
            raise ValueError(
                "Initial evidence and preregistered critical facts must resolve"
            )
        for action in self.actions:
            if (
                not set(action.requires) <= actions.keys()
                or not set(action.consumes + action.releases) <= evidence.keys()
                or not set(action.signal.scope_keys) <= scopes
                or any(dep == action.candidate.id for dep in action.requires)
            ):
                raise ValueError("Unknown replay dependency or evidence")
            if any(
                actions[key].round > action.round
                or actions[key].round == action.round
                and _PHASE[actions[key].candidate.kind] > _PHASE[action.candidate.kind]
                for key in action.requires
            ):
                raise ValueError(
                    "Dependencies must respect round and domain prerequisites"
                )
            if (
                self.common.runtime == "tools"
                and action.candidate.kind == "collect_page"
                and action.cost.model_calls < 2
            ):
                raise ValueError(
                    "Tools source work must include its coordinator/subagent costs"
                )
        ancestors = {}
        visiting = set()

        def visit(key):
            if key in visiting:
                raise ValueError("Cyclic replay dependency")
            if key not in ancestors:
                visiting.add(key)
                ancestors[key] = set(actions[key].requires)
                for previous in actions[key].requires:
                    ancestors[key].update(visit(previous))
                visiting.remove(key)
            return ancestors[key]

        for key, action in actions.items():
            prior = visit(key)
            available = set(self.initial_evidence_ids)
            for previous in prior:
                available.update(actions[previous].releases)
            if not set(action.consumes) <= available:
                raise ValueError(
                    "Each consumed original needs an initial or ancestor source"
                )
            needed = {"semantic": "analyze", "fidelity": "semantic"}.get(
                action.candidate.kind
            )
            if needed and not any(
                actions[previous].candidate.kind == needed
                and set(action.consumes) <= set(actions[previous].consumes)
                for previous in prior
            ):
                raise ValueError(
                    "Verification needs analysis and semantic prerequisites"
                )
            if any(
                citation.evidence_id not in action.consumes
                for finding in action.findings
                for citation in finding.citations
            ):
                raise ValueError(
                    "A recorded finding cannot cite an unconsumed original"
                )
        return self


class ReplaySuite(q.Contract):
    protocol: Literal["research-controlled-replay-v1"]
    provenance: Literal["synthetic_recorded_pool"]
    annotation_note: q.Text
    cases: list[ReplayCase] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def split_integrity(self):
        if len({item.experiment_id for item in self.cases}) != len(self.cases):
            raise ValueError("Experiment IDs must be unique")
        by_pool: dict[str, str] = {}
        by_original: dict[str, str] = {}
        for item in self.cases:
            digest = _pool_hash(item.case)
            if digest in by_pool and by_pool[digest] != item.label_split:
                raise ValueError(
                    "Development and holdout cannot reuse an evidence pool"
                )
            by_pool[digest] = item.label_split
            for original in item.case.evidence:
                digest = q._hash(original.text)
                if digest in by_original and by_original[digest] != item.label_split:
                    raise ValueError(
                        "Development and holdout cannot reuse any original text"
                    )
                by_original[digest] = item.label_split
        return self


def _pool_hash(case):
    # Labels/IDs are not corpus content. Renaming documents or reannotating
    # independence cannot turn a development corpus into an unseen holdout.
    return q._hash(sorted(item.text for item in case.evidence))


def _common(case):
    return {
        **case.common.model_dump(),
        "case_sha256": q._hash(case.case.model_dump()),
        "pool_sha256": _pool_hash(case.case),
        "evidence_content_sha256s": sorted(
            {q._hash(item.text) for item in case.case.evidence}
        ),
    }


def _grounded(case, findings):
    result = set()
    for finding in findings:
        output = q.Output(
            findings=[finding],
            verdict="insufficient",
            independent_source_count=0,
            direct_feedback_sufficient=None,
        )
        if q.score_output(case, output)["counts"]["grounded_facts"]:
            result.add(finding.fact_id)
    return result


def _totals(actions, duration_ms):
    result = {
        "actions": len(actions),
        "model_calls": sum(action.cost.model_calls for action in actions),
        "source_pages": sum(action.cost.source_pages for action in actions),
        "duration_ms": duration_ms,
    }
    for field in ("input_tokens", "output_tokens", "estimated_cost_usd"):
        values = [getattr(action.cost, field) for action in actions]
        result[field] = (
            sum(values) if all(value is not None for value in values) else None
        )
    return result


def _replay_arm(case, arm):
    from .investigation_priority import rank, select_batch

    profile = arm.profile
    stopping = (
        profile["stopping"] if profile else {"max_rounds": 3, "no_progress_rounds": 2}
    )
    actions = {item.candidate.id: item for item in case.actions}
    done: set[str] = set()
    succeeded: set[str] = set()
    released = set(case.initial_evidence_ids)
    findings: list[q.Finding] = []
    executed: list[RecordedAction] = []
    events: list[dict] = []
    grounded: set[str] = set()
    first, no_progress = None, 0
    elapsed, stop_reason = 0, "pool_exhausted"
    scope_refs = {scope.key: set(scope.reviewed_refs) for scope in case.scopes}
    scope_roles: dict[str, set[str]] = {scope.key: set() for scope in case.scopes}
    core_scopes = {scope.key for scope in case.scopes if scope.core}
    core_milestones: set[tuple[str, str]] = set()
    budgets = case.common.budgets.model_dump()
    rounds = sorted({action.round for action in case.actions})
    for round_number in rounds:
        before_round = set(core_milestones)
        if round_number > stopping["max_rounds"]:
            stop_reason = "max_rounds"
            break
        while True:
            pending = [
                item
                for key, item in actions.items()
                if key not in done and item.round == round_number
            ]
            legal = [
                item
                for item in pending
                if set(item.requires) <= succeeded and set(item.consumes) <= released
            ]
            if not legal:
                if pending:
                    stop_reason = "dependency_failed"
                break
            if not arm.cycle:
                phase = min(_PHASE[item.candidate.kind] for item in pending)
                legal = [item for item in legal if _PHASE[item.candidate.kind] == phase]
                if not legal:
                    stop_reason = "dependency_failed"
                    break
            used = _totals(executed, elapsed)
            legal = [
                item
                for item in legal
                if used["actions"] + 1 <= budgets["actions"]
                and used["model_calls"] + item.cost.model_calls
                <= budgets["model_calls"]
                and used["source_pages"] + item.cost.source_pages
                <= budgets["source_pages"]
            ]
            if not legal:
                stop_reason = "budget_exhausted"
                break
            scopes = [scope.model_dump() for scope in case.scopes]
            for scope in scopes:
                key = scope["key"]
                roles = scope_roles[key]
                scope["reviewed_refs"] = sorted(scope_refs[key])
                if roles:
                    scope["evidence_balance"] = (
                        "support_and_oppose"
                        if {"support", "oppose"} <= roles
                        else "oppose_observed"
                        if "oppose" in roles
                        else "support_observed"
                        if "support" in roles
                        else "context_observed"
                    )
            ranked = rank(
                [item.candidate.model_dump() for item in legal],
                scopes,
                {item.candidate.id: item.signal.model_dump() for item in legal},
                tools_runtime=case.common.runtime == "tools",
                cycle=arm.cycle,
                **({"profile": profile} if profile is not None else {}),
            )
            seed = ranked["ordered_ids"][0]
            kind = actions[seed].candidate.kind
            batch = select_batch(
                ranked,
                [item.candidate.id for item in legal if item.candidate.kind == kind],
                seed_id=seed,
                limit=case.common.parallelism
                if kind in {"collect_page", "analyze"}
                else 1,
            )
            chosen: list[RecordedAction] = []
            for key in batch:
                attempt = chosen + [actions[key]]
                expected = _totals(executed + attempt, 0)
                if any(expected[name] > limit for name, limit in budgets.items()):
                    break
                chosen = attempt
            if not chosen:
                stop_reason = "budget_exhausted"
                break
            elapsed += max(item.cost.duration_ms for item in chosen)
            batch_id = q._hash([item.candidate.id for item in chosen])
            executed.extend(chosen)
            current = _totals(executed, elapsed)
            for action in chosen:
                key = action.candidate.id
                done.add(key)
                if action.success:
                    succeeded.add(key)
                    released.update(action.releases)
                    findings.extend(action.findings)
                verified = _grounded(case.case, findings)
                new = verified - grounded
                grounded = verified
                new_milestones = set()
                if action.success:
                    for observed in action.observations:
                        scope_refs[observed.scope_key].add(observed.ref)
                        scope_roles[observed.scope_key].add(observed.role)
                        milestone = (observed.scope_key, observed.role)
                        if (
                            observed.scope_key in core_scopes
                            and observed.role in {"support", "oppose"}
                            and milestone not in core_milestones
                        ):
                            core_milestones.add(milestone)
                            new_milestones.add(milestone)
                event = {
                    "candidate_id": key,
                    "round": round_number,
                    "batch_id": batch_id,
                    "kind": action.candidate.kind,
                    "assessment_basis_hash": ranked["basis_hash"],
                    "response_sha256": q._hash(action.model_dump()),
                    "new_verified_fact_ids": sorted(new),
                    "observed_core_milestones": [
                        list(item) for item in sorted(new_milestones)
                    ],
                    "audited_observation_refs": [
                        item.ref for item in action.observations
                    ]
                    if action.success
                    else [],
                    "released_evidence_ids": action.releases if action.success else [],
                    "status": "new_verified_information"
                    if new
                    else "completed_without_new_verification"
                    if action.success
                    else "failed",
                    "cost": action.cost.model_dump(),
                    "cumulative_usage": current,
                }
                events.append(event)
                if first is None and set(case.key_fact_ids) & new:
                    first = {
                        "status": "recorded_simulation",
                        "candidate_id": key,
                        "fact_ids": sorted(set(case.key_fact_ids) & new),
                        **current,
                    }
            if stop_reason == "budget_exhausted":
                break
        if stop_reason in {"budget_exhausted", "dependency_failed"}:
            break
        no_progress = 0 if core_milestones - before_round else no_progress + 1
        if no_progress >= stopping["no_progress_rounds"]:
            stop_reason = "no_progress_rounds"
            break
    output = q.Output(
        findings=findings,
        verdict="insufficient",
        independent_source_count=0,
        direct_feedback_sufficient=None,
    )
    score = q.score_output(case.case, output)
    # A scheduling replay has no evaluation-model judgment. Do not score its
    # placeholder output verdict or direct-feedback sufficiency as a prediction.
    score["metrics"]["verdict_accuracy"] = None
    score["metrics"]["independence_accuracy"] = None
    score["criteria"]["verdict_matches_annotations"] = None
    score["criteria"]["independent_sources_counted_correctly"] = None
    score["criteria"]["direct_feedback_gate_respected"] = None
    score["meets_case_criteria"] = None
    return {
        **arm.model_dump(),
        "score": score,
        "usage": _totals(executed, elapsed),
        "stop_reason": stop_reason,
        "first_key_verification": first or {"status": "not_observed"},
        "events": events,
        "released_evidence_ids": sorted(released),
        "verified_fact_ids": sorted(grounded),
        "unexecuted_action_ids": sorted(set(actions) - done),
        "normalized_findings": [item.model_dump() for item in findings],
    }


def _deltas(baseline, candidate):
    return {
        key: candidate["score"]["metrics"][key] - value
        if value is not None and candidate["score"]["metrics"][key] is not None
        else None
        for key, value in baseline["score"]["metrics"].items()
    }


def replay_case(case):
    """Replay both arms against one immutable response pool without model calls."""
    try:
        case = ReplayCase.model_validate(case)
    except ValidationError as error:
        raise q.QualityError("Invalid controlled replay case") from error
    arms = {
        name: _replay_arm(case, getattr(case, name))
        for name in ("baseline", "candidate")
    }
    dataset = case.model_dump(
        exclude={"baseline", "candidate", "label_split", "experiment_id"}
    )
    report = {
        "protocol": PROTOCOL,
        "experiment_id": case.experiment_id,
        "label_split": case.label_split,
        "dataset_sha256": q._hash(dataset),
        "provenance": "synthetic_recorded_pool_replay",
        "comparison_status": "controlled_simulation",
        "quality_status": "synthetic_only",
        "changed_factor": _changed_factor(case.baseline, case.candidate),
        "common": _common(case),
        "arms": arms,
        "deltas": _deltas(arms["baseline"], arms["candidate"]),
        "limitations": [
            "Responses and costs are prerecorded synthetic fixtures, not new model/provider measurements.",
            "The scheduler sees authorized legal candidates and completed observations; fact labels and future responses are reserved for scoring.",
            "A fixed response per action cannot model output changes caused by different preceding conversation context.",
            "Elapsed time is a deterministic fixture makespan; it is not real latency. Tokens or cost remain null when any selected response lacks them.",
            "Affordability uses the manifest's fixed per-action costs; production can know only lower bounds before a provider responds.",
            "Scheduling and no-progress stopping use recorded audited scope/role observations, never the independent fact or criticality labels used by the scorer.",
            "No verdict, source-independence, or direct-feedback judgment is generated; these quality metrics remain unmeasured.",
        ],
    }
    return {**report, "report_sha256": q._hash(report)}


def _write(output_dir, artifacts):
    output = Path(output_dir)
    if output.exists():
        raise q.QualityError("Comparison output directory must be new")
    encoded = {name: q._canonical(value) for name, value in artifacts.items()}
    if sum(len(value.encode("ascii")) for value in encoded.values()) > 32 * 1024 * 1024:
        raise q.QualityError("Comparison output exceeds 32 MiB")
    output.mkdir(parents=True)
    for name, value in encoded.items():
        (output / name).write_text(value, encoding="utf-8")


def run_replay(input_path=None, output_dir=None):
    try:
        suite = ReplaySuite.model_validate(q._read(input_path or DEFAULT_REPLAY))
    except ValidationError as error:
        raise q.QualityError("Invalid controlled replay suite") from error
    report = {
        "protocol": "research-controlled-replay-report-v1",
        "suite_sha256": q._hash(suite.model_dump()),
        "provenance": suite.provenance,
        "quality_status": "synthetic_only",
        "annotation_note": suite.annotation_note,
        "comparisons": [replay_case(case) for case in suite.cases],
    }
    if output_dir is not None:
        _write(
            output_dir,
            {
                "comparison-report.json": report,
                "replay-manifest.json": suite.model_dump(),
                "replay-schema.json": ReplaySuite.model_json_schema(),
                "matched-run-schema.json": MatchedRuns.model_json_schema(),
            },
        )
    return report


class RunArm(Arm):
    project_id: Identifier
    run_id: Identifier
    revision: int = Field(ge=1, le=10000)
    annotations_path: str = Field(min_length=1, max_length=4096)
    evidence_map: dict[Identifier, Identifier]
    capability_profiles: dict[str, str] | None = None
    embedding_model_id: Identifier | None = None

    @model_validator(mode="after")
    def capability_contract(self):
        if self.capability_profiles is not None:
            from .agent_policy import RESEARCH_PROFILES

            if set(self.capability_profiles) != set(RESEARCH_PROFILES) or any(
                value not in RESEARCH_PROFILES[key]
                for key, value in self.capability_profiles.items()
            ):
                raise ValueError(
                    "Run arms must specify exactly four supported capability profiles"
                )
        return self


class RunPair(q.Contract):
    experiment_id: Identifier
    label_split: Literal["development", "holdout"]
    common: Common
    case: q.ResearchCase
    baseline: RunArm
    candidate: RunArm

    @model_validator(mode="after")
    def identity(self):
        _changed_factor(self.baseline, self.candidate)
        if self.baseline.run_id == self.candidate.run_id:
            raise ValueError("Paired arms must be independent runs")
        evidence = {item.id for item in self.case.evidence}
        for arm in (self.baseline, self.candidate):
            if set(arm.evidence_map) != evidence or len(
                set(arm.evidence_map.values())
            ) != len(evidence):
                raise ValueError(
                    "Each arm needs a complete one-to-one canonical evidence map"
                )
        return self


class MatchedRuns(RunPair):
    protocol: Literal["research-matched-runs-v1"]


def _canonical_case(case, mapping):
    result = deepcopy(case)
    reverse = {value: key for key, value in mapping.items()}
    if {item["id"] for item in result["evidence"]} != set(reverse):
        raise q.QualityError("Matched-run evidence map does not cover annotations")
    for item in result["evidence"]:
        item["id"] = reverse[item["id"]]
    result["evidence"].sort(key=lambda item: item["id"])
    for fact in result["facts"]:
        fact["evidence_ids"] = sorted(reverse[key] for key in fact["evidence_ids"])
        fact["support_quotes"] = {
            reverse[key]: value for key, value in fact["support_quotes"].items()
        }
    result["facts"].sort(key=lambda item: item["id"])
    result["accepted_verdicts"].sort()
    return result


def _matched_arm(owner_id, manifest, name, base_dir):
    from . import quality_runs

    arm = getattr(manifest, name)
    path = Path(arm.annotations_path)
    annotations = q._read(path if path.is_absolute() else base_dir / path)
    # Rescore before inspecting exported data: permissions, exact original text,
    # current review hashes, and all selected physical-call proofs are required.
    score = quality_runs.score_annotations(
        owner_id, arm.project_id, arm.run_id, arm.revision, annotations
    )
    bundle = quality_runs.read_run(owner_id, arm.project_id, arm.run_id, arm.revision)
    if score["bundle_sha256"] != bundle["bundle_sha256"]:
        raise q.QualityError("Run changed while preparing matched comparison")
    expected_case = _canonical_case(
        manifest.case.model_dump(),
        {item.id: item.id for item in manifest.case.evidence},
    )
    normalized_case = q.ResearchCase.model_validate(annotations["case"]).model_dump()
    if _canonical_case(normalized_case, arm.evidence_map) != expected_case:
        raise q.QualityError(
            "Matched runs must use identical canonical facts, labels, and evidence"
        )
    if annotations["label_split"] != manifest.label_split:
        raise q.QualityError("Development and holdout labels cannot be mixed")
    run, common = bundle["run"], manifest.common
    profile = run.get("policy_profile")
    if profile is not None:
        from .investigation_calibration import normalize_profile

        profile = normalize_profile(profile)
    if (
        run["current_revision"] != arm.revision
        or run["runtime"] != common.runtime
        or run["parallelism"] != common.parallelism
        or run["limits"] != common.budgets.model_dump()
        or bool(run["cycle"]) != arm.cycle
        or profile != arm.profile
        or run["strategy"] != "research-investigation-v1"
        or (
            arm.capability_profiles is not None
            and run.get("capability_profiles") != arm.capability_profiles
        )
    ):
        raise q.QualityError("Matched run configuration differs from the manifest")
    approved = [item for item in bundle["plans"] if item["approved_at"]]
    if (
        not approved
        or max(approved, key=lambda item: item["version"])["data_sha256"]
        != common.approved_plan_sha256
    ):
        raise q.QualityError("Matched runs require the same approved plan content hash")
    models = {
        row["model"]
        for row in bundle["calls"]["usage_records"]
        if row["kind"] == "model" and row.get("category") != "embedding"
    }
    if models != {common.model_id}:
        raise q.QualityError(
            "Matched runs require exactly the registered model identity"
        )
    embedding_models = {
        row["model"]
        for row in bundle["calls"]["usage_records"]
        if row.get("category") == "embedding"
    }
    if embedding_models and embedding_models != {arm.embedding_model_id}:
        raise q.QualityError(
            "Embedding model identity must be registered separately from chat models"
        )
    usage = bundle["calls"]["summary"]
    totals = {
        "model_calls": usage["model"]["total_calls"],
        "embedding_calls": usage.get("embedding", {}).get("total_calls", 0),
        "source_pages": usage["source"]["total_calls"],
    }
    for field in ("input_tokens", "output_tokens", "duration_ms", "estimated_cost_usd"):
        kinds = (
            ("model",)
            if field in {"input_tokens", "output_tokens"}
            else ("model", "source")
        )
        values = [usage[kind][field]["total"] for kind in kinds]
        totals[field] = (
            sum(values) if all(value is not None for value in values) else None
        )
    return {
        "cycle": arm.cycle,
        "profile": arm.profile,
        "capability_profiles": arm.capability_profiles,
        "run": run,
        "score": score["score"],
        "usage": totals,
        "bundle_sha256": bundle["bundle_sha256"],
        "annotations_sha256": score["annotations_sha256"],
        "provenance": score["provenance"],
        "first_key_verification": {
            "status": "not_measured",
            "reason": "No prospectively registered key event or fixed initial response pool.",
        },
    }


def compare_runs(owner_id, manifest_path, output_dir=None):
    """Compare current DB runs; never treat matching final pools as controlled."""
    from django.db import transaction

    try:
        manifest = MatchedRuns.model_validate(q._read(manifest_path))
    except ValidationError as error:
        raise q.QualityError("Invalid matched-run manifest") from error
    base = Path(manifest_path).resolve().parent
    # Both authorization/ledger views belong to one database read snapshot.
    with transaction.atomic():
        arms = {
            name: _matched_arm(owner_id, manifest, name, base)
            for name in ("baseline", "candidate")
        }
    dataset = {
        "common": manifest.common.model_dump(),
        "case": manifest.case.model_dump(),
    }
    report = {
        "protocol": PROTOCOL,
        "experiment_id": manifest.experiment_id,
        "label_split": manifest.label_split,
        "dataset_sha256": q._hash(dataset),
        "manifest_sha256": q._hash(manifest.model_dump()),
        "provenance": "database_matched_observational",
        "comparison_status": "matched_observational",
        "quality_status": "measured_on_annotated_case",
        "changed_factor": _changed_factor(manifest.baseline, manifest.candidate),
        "common": _common(manifest),
        "arms": arms,
        "deltas": _deltas(arms["baseline"], arms["candidate"]),
        "limitations": [
            "The database was reauthorized and rescored; imported report JSON is not accepted as a measurement.",
            "Identical final evidence and current settings do not prove an identical initial pool or randomized assignment. This pair is observational, not a controlled causal experiment.",
            "Database receipts bind responses to local runs, but do not independently attest provider authenticity or human label correctness.",
            "Usage covers the full selected revision, including preparation; duration is summed recorded call duration, not wall-clock time to a verified finding.",
        ],
    }
    report["report_sha256"] = q._hash(report)
    if output_dir is not None:
        _write(
            output_dir,
            {
                "comparison-report.json": report,
                "matched-manifest.json": manifest.model_dump(),
            },
        )
    return report
