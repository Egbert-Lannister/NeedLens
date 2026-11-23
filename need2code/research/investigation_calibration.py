"""Versioned, bounded research policy parameters and offline calibration.

Profiles change ranking preferences and may shorten the existing follow-up
window. They grant no authority, add no budget, and never alter sealed work.
Omitting a profile preserves the original policy and its serialized hashes.
"""

import math
from collections import defaultdict
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from . import quality_eval
from .identity import bound_hash

PROFILE_PROTOCOL = "research-investigation-profile-v1"
PROTOCOL = "research-investigation-calibration-v1"
HARD_MAX_ROUNDS = 3
HARD_NO_PROGRESS_ROUNDS = 2


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Weights(Contract):
    # Core gaps, mandatory review, and the cycle prerequisite tiers are fixed.
    # Even all maxima together cannot make collection outrank cycle analysis.
    counterevidence_bonus: int = Field(default=8, ge=0, le=24)
    disagreement_bonus: int = Field(default=8, ge=0, le=24)
    source_diversity_bonus: int = Field(default=18, ge=0, le=32)
    duplicate_collection_penalty: int = Field(default=25, ge=0, le=48)
    source_failure_penalty: int = Field(default=8, ge=0, le=24)


class Stopping(Contract):
    max_rounds: int = Field(default=HARD_MAX_ROUNDS, ge=1, le=HARD_MAX_ROUNDS)
    no_progress_rounds: int = Field(
        default=HARD_NO_PROGRESS_ROUNDS, ge=1, le=HARD_NO_PROGRESS_ROUNDS
    )


class Profile(Contract):
    protocol: Literal["research-investigation-profile-v1"] = (
        "research-investigation-profile-v1"
    )
    profile_id: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,79}$")
    weights: Weights = Field(default_factory=Weights)
    stopping: Stopping = Field(default_factory=Stopping)
    profile_hash: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


def normalize_profile(value):
    """Validate a user-selected profile and return its complete immutable form."""
    profile = Profile.model_validate(value).model_dump(exclude={"profile_hash"})
    digest = bound_hash(profile)
    supplied = value.get("profile_hash") if isinstance(value, dict) else None
    if supplied is not None and supplied != digest:
        raise ValueError("Investigation profile hash does not match its parameters")
    return {**profile, "profile_hash": digest}


def selected_profile(state):
    """Read only the normalized profile explicitly selected when creating a run."""
    from .persistence import ResearchError

    control = state.get("agentControl", {})
    if "policyProfile" not in control:
        return None
    try:
        profile = normalize_profile(control["policyProfile"])
    except (ValueError, TypeError):
        raise ResearchError("AGENT_POLICY_PROFILE_CHANGED") from None
    if (
        control["policyProfile"] != profile
        or state.get("orchestrationProtocol") != "research-agent-v1"
        or control.get("strategy") != "research-investigation-v1"
    ):
        raise ResearchError("AGENT_POLICY_PROFILE_CHANGED")
    return profile


def work_marker(state):
    profile = selected_profile(state)
    return {"agentPolicyProfileHash": profile["profile_hash"]} if profile else {}


def authorize_work(state, work):
    """Old runs have no profile; selected profiles must stay sealed on all work."""
    from .persistence import ResearchError

    profile = selected_profile(state)
    if profile is None and "agentPolicyProfileHash" not in work:
        return
    if profile is None or work.get("agentPolicyProfileHash") != profile["profile_hash"]:
        raise ResearchError("AGENT_POLICY_PROFILE_CHANGED")


def investigation_marker(state):
    """Optional addition to the existing evaluation progress/stop contract."""
    profile = selected_profile(state)
    return {"policyProfileHash": profile["profile_hash"]} if profile else {}


def stopping_policy(state, investigation=None):
    from .persistence import ResearchError

    # An old frozen evaluation must not acquire a newly configured stop policy.
    if not investigation or "policyProfileHash" not in investigation:
        return Stopping().model_dump()
    profile = selected_profile(state)
    if profile is None or investigation["policyProfileHash"] != profile["profile_hash"]:
        raise ResearchError("AGENT_POLICY_PROFILE_CHANGED")
    return dict(profile["stopping"])


_METRICS = (
    "critical_fact_recall",
    "critical_counterevidence_recall",
    "annotated_claim_precision",
    "unmatched_or_unsupported_claim_rate",
    "citation_accuracy",
    "independence_accuracy",
    "verdict_accuracy",
    "direct_feedback_accuracy",
)
_REQUIRED = {
    "critical_fact_recall",
    "critical_counterevidence_recall",
    "unmatched_or_unsupported_claim_rate",
    "citation_accuracy",
}


def _digest(value):
    return (
        isinstance(value, str)
        and len(value) == 64
        and all(char in "0123456789abcdef" for char in value)
    )


def _checked_report(value):
    """Check artifact integrity, not a provider signature or permission grant."""
    from .controlled_eval import Common

    if (
        not isinstance(value, dict)
        or value.get("protocol") != "research-controlled-comparison-v1"
        or value.get("report_sha256")
        != quality_eval._hash(
            {key: item for key, item in value.items() if key != "report_sha256"}
        )
        or value.get("label_split") not in {"development", "holdout"}
        or value.get("changed_factor") not in {"cycle", "profile"}
        or not _digest(value.get("dataset_sha256"))
    ):
        raise ValueError("Calibration requires sealed single-factor comparison reports")
    provenance = (
        value.get("provenance"),
        value.get("comparison_status"),
        value.get("quality_status"),
    )
    if provenance not in {
        ("synthetic_recorded_pool_replay", "controlled_simulation", "synthetic_only"),
        (
            "database_matched_observational",
            "matched_observational",
            "measured_on_annotated_case",
        ),
    }:
        raise ValueError("Unknown comparison provenance cannot validate calibration")
    common = value.get("common")
    if not isinstance(common, dict) or not all(
        _digest(common.get(key)) for key in ("case_sha256", "pool_sha256")
    ):
        raise ValueError("Calibration requires case and content-pool identities")
    contents = common.get("evidence_content_sha256s")
    if (
        not isinstance(contents, list)
        or not 1 <= len(contents) <= 64
        or any(not _digest(value) for value in contents)
        or contents != sorted(set(contents))
    ):
        raise ValueError("Calibration requires individual original-content identities")
    Common.model_validate(
        {
            key: item
            for key, item in common.items()
            if key not in {"case_sha256", "pool_sha256", "evidence_content_sha256s"}
        }
    )
    arms = value.get("arms")
    if not isinstance(arms, dict) or set(arms) != {"baseline", "candidate"}:
        raise ValueError("Calibration requires exactly two independent comparison arms")
    for name, arm in arms.items():
        if not isinstance(arm, dict) or type(arm.get("cycle")) is not bool:
            raise ValueError("Calibration arm configuration is incomplete")
        chosen = arm.get("profile")
        if (
            name == "candidate"
            and value["changed_factor"] == "profile"
            and chosen is None
        ) or (chosen is not None and normalize_profile(chosen) != chosen):
            raise ValueError("Calibration candidates need a complete versioned profile")
        metrics = arm.get("score", {}).get("metrics", {})
        if set(metrics) != set(_METRICS) or any(
            metric is not None
            and (
                type(metric) not in (int, float)
                or not math.isfinite(metric)
                or not 0 <= metric <= 1
            )
            for metric in metrics.values()
        ):
            raise ValueError("Calibration quality metrics must be finite rates or null")
        for key in ("model_calls", "source_pages"):
            count = arm.get("usage", {}).get(key)
            if type(count) is not int or not 0 <= count <= common["budgets"][key]:
                raise ValueError(
                    "Calibration requires measured calls within the same budget"
                )
        if "actions" in arm["usage"] and (
            type(arm["usage"]["actions"]) is not int
            or not 0 <= arm["usage"]["actions"] <= common["budgets"]["actions"]
        ):
            raise ValueError("Calibration action counts exceed the fixed budget")
        first = arm.get("first_key_verification")
        if not isinstance(first, dict) or first.get("status") not in {
            "recorded_simulation",
            "not_observed",
            "not_measured",
        }:
            raise ValueError(
                "Calibration requires explicit first-key measurement coverage"
            )
        if first["status"] == "recorded_simulation":
            if value["provenance"] != "synthetic_recorded_pool_replay":
                raise ValueError(
                    "Simulated key-event timing is not a real-run measurement"
                )
            for key in ("model_calls", "source_pages", "duration_ms"):
                count, total = first.get(key), arm["usage"].get(key)
                if (
                    type(count) is not int
                    or type(total) is not int
                    or not 0 <= count <= total
                ):
                    raise ValueError(
                        "First-key event costs must fit inside recorded run costs"
                    )
    differences = [
        key
        for key in ("cycle", "profile")
        if arms["baseline"].get(key) != arms["candidate"].get(key)
    ]
    if differences != [value["changed_factor"]]:
        raise ValueError("Comparison must change exactly its registered single factor")
    # Deltas are recomputed from arm measurements. An altered summary is never
    # silently trusted, even if an artifact has been re-hashed after editing.
    delta = {
        key: arms["candidate"]["score"]["metrics"][key]
        - arms["baseline"]["score"]["metrics"][key]
        if arms["candidate"]["score"]["metrics"][key] is not None
        and arms["baseline"]["score"]["metrics"][key] is not None
        else None
        for key in _METRICS
    }
    if value.get("deltas") != delta:
        raise ValueError("Comparison deltas differ from paired arm measurements")
    return value


def _aggregate(reports):
    sums: dict[str, list[float]] = {key: [] for key in _METRICS}
    savings: dict[str, list[int]] = {key: [] for key in ("model_calls", "source_pages")}
    failures = []
    first_keys: dict[str, list[int]] = {
        key: [] for key in ("model_calls", "source_pages", "duration_ms")
    }
    first_observed = {"baseline": 0, "candidate": 0}
    for report in reports:
        baseline, candidate = (
            report["arms"][name] for name in ("baseline", "candidate")
        )
        for key in _METRICS:
            left, right = (
                arm["score"]["metrics"][key] for arm in (baseline, candidate)
            )
            if left is None or right is None:
                if key in _REQUIRED or left != right:
                    failures.append(
                        {
                            "report_sha256": report["report_sha256"],
                            "reason": "unmeasured_quality",
                            "metric": key,
                        }
                    )
                continue
            delta = right - left
            sums[key].append(delta)
            if delta > 0 if key == "unmatched_or_unsupported_claim_rate" else delta < 0:
                failures.append(
                    {
                        "report_sha256": report["report_sha256"],
                        "reason": "quality_regression",
                        "metric": key,
                    }
                )
        for key, saved in savings.items():
            saved.append(baseline["usage"][key] - candidate["usage"][key])
        first = {
            name: report["arms"][name].get("first_key_verification", {})
            for name in first_observed
        }
        for name in first_observed:
            first_observed[name] += int(
                first[name].get("status") == "recorded_simulation"
            )
        if all(item.get("status") == "recorded_simulation" for item in first.values()):
            for key, saved in first_keys.items():
                left, right = first["baseline"].get(key), first["candidate"].get(key)
                if type(left) is int and type(right) is int and min(left, right) >= 0:
                    saved.append(right - left)
    metrics = {
        key: {
            "mean_delta": sum(values) / len(values) if values else None,
            "pairs": len(values),
        }
        for key, values in sums.items()
    }
    call_savings = {
        key: sum(values) / len(values) if values else None
        for key, values in savings.items()
    }
    objective = [
        metrics["critical_counterevidence_recall"]["mean_delta"],
        metrics["critical_fact_recall"]["mean_delta"],
        -metrics["unmatched_or_unsupported_claim_rate"]["mean_delta"]
        if metrics["unmatched_or_unsupported_claim_rate"]["mean_delta"] is not None
        else None,
        metrics["citation_accuracy"]["mean_delta"],
        call_savings["model_calls"],
        call_savings["source_pages"],
    ]
    comparable = (
        bool(reports) and not failures and all(value is not None for value in objective)
    )
    # No gain is inferred from missing metrics or unchanged outcomes. Different
    # priorities that tie on every registered outcome remain inconclusive.
    improved = comparable and next(
        (value > 0 for value in objective if value is not None and value != 0), False
    )
    return {
        "cases": len(reports),
        "metrics": metrics,
        "mean_calls_saved": call_savings,
        "first_key_verification": {
            "observed": first_observed,
            "metrics": {
                key: {
                    "mean_delta": sum(values) / len(values) if values else None,
                    "pairs": len(values),
                }
                for key, values in first_keys.items()
            },
            "role": "diagnostic_only_not_used_for_selection",
        },
        "objective": objective,
        "quality_gates_passed": comparable,
        "improved": improved,
        "failures": failures,
        "reports": sorted(report["report_sha256"] for report in reports),
    }


def calibrate(reports, *, min_development_cases=2, min_holdout_cases=2):
    """Select on development labels, then evaluate that one policy on holdout.

    This is a deterministic paired acceptance rule, not a statistical claim.
    Synthetic replay and observational DB pairs remain separate evidence kinds;
    neither establishes real controlled benefit or auto-applies a profile.
    """
    if (
        not isinstance(reports, list)
        or len(reports) > 256
        or any(
            type(count) is not int or not 1 <= count <= 100
            for count in (min_development_cases, min_holdout_cases)
        )
    ):
        raise ValueError(
            "Calibration requires at most 256 reports and explicit bounded sample minima"
        )
    try:
        checked = [_checked_report(value) for value in reports]
    except (KeyError, TypeError, AttributeError):
        raise ValueError("Malformed calibration comparison report") from None
    if len({value["report_sha256"] for value in checked}) != len(checked):
        raise ValueError("Duplicate comparison reports cannot increase sample size")
    contents = {
        split: {
            digest
            for value in checked
            if value["label_split"] == split
            for digest in value["common"]["evidence_content_sha256s"]
        }
        for split in ("development", "holdout")
    }
    if contents["development"] & contents["holdout"]:
        raise ValueError("Development and holdout may not reuse any original content")
    excluded = [
        {
            "report_sha256": value["report_sha256"],
            "reason": "cycle_comparison_is_not_profile_calibration",
        }
        for value in checked
        if value["changed_factor"] == "cycle"
    ]
    values = [value for value in checked if value["changed_factor"] == "profile"]
    contexts = {
        quality_eval._hash(
            {
                "provenance": value["provenance"],
                "model_id": value["common"]["model_id"],
                "runtime": value["common"]["runtime"],
                "budgets": value["common"]["budgets"],
                "parallelism": value["common"]["parallelism"],
                "baseline": {
                    key: value["arms"]["baseline"].get(key)
                    for key in ("cycle", "profile")
                },
            }
        )
        for value in values
    }
    if len(contexts) > 1:
        raise ValueError(
            "Calibrate different runtimes, models, budgets, baselines, or provenance separately"
        )
    development = [value for value in values if value["label_split"] == "development"]
    holdout = [value for value in values if value["label_split"] == "holdout"]
    for key in ("case_sha256", "pool_sha256"):
        if {value["common"][key] for value in development} & {
            value["common"][key] for value in holdout
        }:
            raise ValueError(
                "Development and holdout may not reuse cases or original content pools"
            )
    groups: dict[str, list] = defaultdict(list)
    profiles = {}
    for value in development:
        profile = value["arms"]["candidate"]["profile"]
        profiles[profile["profile_hash"]] = profile
        groups[profile["profile_hash"]].append(value)
    case_sets = set()
    for group in groups.values():
        cases = {
            (value["common"]["case_sha256"], value["dataset_sha256"]) for value in group
        }
        if len(cases) != len(group) or len(
            {value["common"]["pool_sha256"] for value in group}
        ) != len(group):
            raise ValueError(
                "Repeated development cases or content pools cannot increase sample size"
            )
        case_sets.add(tuple(sorted(cases)))
    if len(case_sets) > 1:
        raise ValueError(
            "Development candidates must be compared on the same fixed datasets"
        )
    summaries = {key: _aggregate(group) for key, group in sorted(groups.items())}
    eligible = [
        key
        for key, summary in summaries.items()
        if summary["cases"] >= min_development_cases and summary["improved"]
    ]
    best = max((summaries[key]["objective"] for key in eligible), default=None)
    selected = [key for key in eligible if summaries[key]["objective"] == best]
    chosen = selected[0] if len(selected) == 1 else None
    held = [
        value
        for value in holdout
        if value["arms"]["candidate"]["profile"]["profile_hash"] == chosen
    ]
    if len({value["common"]["pool_sha256"] for value in held}) != len(held):
        raise ValueError("Repeated holdout content pools cannot increase sample size")
    held_summary = _aggregate(held)
    passed = (
        bool(chosen) and len(held) >= min_holdout_cases and held_summary["improved"]
    )
    synthetic = (
        bool(values) and values[0]["provenance"] == "synthetic_recorded_pool_replay"
    )
    result = {
        "protocol": PROTOCOL,
        "status": (
            "synthetic_replay_candidate" if synthetic else "observational_candidate"
        )
        if passed
        else "inconclusive",
        "quality_status": "synthetic_only"
        if synthetic
        else "observational_only"
        if values
        else "not_measured",
        "real_controlled_benefit": "not_measured",
        "automatic_application": False,
        "recommended_profile": profiles[chosen] if passed else None,
        "selected_development_profile": profiles[chosen] if chosen else None,
        "selection": {
            "basis": "development_only",
            "objective_order": [
                "critical_counterevidence_recall",
                "critical_fact_recall",
                "lower_unsupported_claim_rate",
                "citation_accuracy",
                "fewer_model_calls",
                "fewer_source_pages",
            ],
            "minimum_cases": min_development_cases,
            "candidates": summaries,
            "tied_profile_hashes": selected if len(selected) > 1 else [],
        },
        "holdout": {
            "status": "passed" if passed else "not_measured" if not held else "failed",
            "minimum_cases": min_holdout_cases,
            "summary": held_summary,
            "ignored_other_profile_reports": len(holdout) - len(held),
        },
        "input_report_sha256s": sorted(value["report_sha256"] for value in checked),
        "excluded_reports": excluded,
        "limitations": [
            "Per-case non-regression and paired means are an acceptance rule, not statistical significance or generalization evidence.",
            "Holdout labels never select among profiles; tied or insufficient development evidence remains inconclusive.",
            "Unknown quality values are not zeros, and unknown token/currency costs do not establish savings.",
            "First-key verification is a diagnostic; synthetic makespan and missing real key-event records are not used to optimize latency.",
            "Local report hashes detect changes but do not attest provider execution, current source authorization, or human annotation correctness.",
            "Split leakage checks compare exact original text hashes; independently reviewing label splits remains necessary for paraphrases or closely related sources.",
            "Synthetic replay and matched observational runs cannot establish a measured causal benefit in real research. Applying a suggested profile requires explicit selection on a new run.",
        ],
    }
    return {**result, "calibration_sha256": quality_eval._hash(result)}
