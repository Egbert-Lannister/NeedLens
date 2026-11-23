"""Deterministic experiments are simulations; DB pairs must be rescored."""

import json
from copy import deepcopy

import pytest
from pydantic import ValidationError

from need2code.compat import utf16_length
from need2code.research import controlled_eval as controlled
from need2code.research import quality_eval as q


@pytest.fixture
def saved_run():
    from test_research_quality_runs import saved_run as make_run

    return make_run.__wrapped__()


def replay_case(case_id="duplicate_echo", split="development", case_value=None):
    suite, _ = q.load_suite()
    case = (
        q.ResearchCase.model_validate(case_value)
        if case_value
        else next(item for item in suite.research_cases if item.id == case_id)
    )
    scope = {
        "key": "hypothesis-en",
        "hypothesis_id": "hypothesis",
        "core": True,
        "open_gaps": [
            {"id": "pain-gap", "kind": "pain_intensity"},
            {"id": "counter-gap", "kind": "counterevidence"},
        ],
    }
    actions = []
    for evidence in case.evidence:
        if not evidence.authorized:
            continue
        previous = None
        for kind in ("collect_page", "analyze", "semantic", "fidelity"):
            key = q._hash([case.id, evidence.id, kind])
            findings = []
            if kind == "fidelity":
                findings = [
                    {
                        "fact_id": fact.id,
                        "statement": fact.statement,
                        "citations": [
                            {
                                "evidence_id": evidence.id,
                                "quote": evidence.text,
                                "start": 0,
                                "end": utf16_length(evidence.text),
                            }
                        ],
                    }
                    for fact in case.facts
                    if evidence.id in fact.evidence_ids
                ]
            actions.append(
                {
                    "candidate": {
                        "id": key,
                        "kind": kind,
                        "ref": evidence.id,
                        "label": f"{kind} approved original {evidence.id}",
                        "gap_ids": ["pain-gap", "counter-gap"],
                        "budget": "source" if kind == "collect_page" else "model",
                        "precondition_hash": q._hash([case.id, evidence.id]),
                    },
                    "round": 1,
                    "requires": [previous] if previous else [],
                    "consumes": [] if kind == "collect_page" else [evidence.id],
                    "releases": [evidence.id] if kind == "collect_page" else [],
                    "signal": {
                        "scope_keys": [scope["key"]],
                        "source_id": evidence.independent_group,
                        "source_seen": False,
                        "has_other_source": evidence.id == case.evidence[-1].id,
                        "original_available": kind != "collect_page",
                    },
                    "success": True,
                    "findings": findings,
                    "observations": [
                        {
                            "ref": q._hash([key, index]),
                            "scope_key": scope["key"],
                            "role": next(
                                fact.role
                                for fact in case.facts
                                if fact.id == finding["fact_id"]
                            ),
                            "finding_index": index,
                        }
                        for index, finding in enumerate(findings)
                    ],
                    "cost": {
                        "model_calls": 0 if kind == "collect_page" else 1,
                        "source_pages": 1 if kind == "collect_page" else 0,
                        "duration_ms": 100,
                        "input_tokens": None,
                        "output_tokens": None,
                        "estimated_cost_usd": None,
                    },
                }
            )
            previous = key
    return {
        "experiment_id": f"{case_id}-{split}",
        "label_split": split,
        "common": {
            "approved_plan_sha256": q._hash(
                {"question": case.question, "approved": True}
            ),
            "model_id": "synthetic-recorded-responses-v1",
            "runtime": "bounded",
            "budgets": {"actions": 8, "model_calls": 9, "source_pages": 6},
            "parallelism": 1,
        },
        "case": case.model_dump(),
        "scopes": [scope],
        "initial_evidence_ids": [],
        "key_fact_ids": [fact.id for fact in case.facts if fact.critical],
        "actions": actions,
        "baseline": {"cycle": False},
        "candidate": {"cycle": True},
    }


def replay_suite():
    return {
        "protocol": controlled.REPLAY_PROTOCOL,
        "provenance": "synthetic_recorded_pool",
        "annotation_note": "Public synthetic recordings. Development and holdout use different texts; neither is independent human validation or provider execution.",
        "cases": [replay_case(), replay_case("payment_gap", "holdout")]
        + [
            profile_case(name, split)
            for name, split in (
                ("archive", "development"),
                ("booking", "development"),
                ("workshop", "holdout"),
                ("inventory", "holdout"),
            )
        ],
    }


def profile_case(name, split):
    from need2code.research.investigation_calibration import normalize_profile

    source = f"The {name} operator spends two hours each week reconciling records."
    counter = f"A different {name} operator uses a free spreadsheet and rejects paid replacement."
    case = {
        "id": f"profile-{name}",
        "question": f"Does the {name} workflow justify a paid replacement?",
        "annotation": "Synthetic fixed-pool scheduling example. A separate approved source channel can reveal a critical counterexample; this is not independent validation.",
        "evidence": [
            {
                "id": "known-channel",
                "text": source,
                "independent_group": f"{name}-one",
                "authorized": True,
                "direct_feedback": False,
            },
            {
                "id": "different-channel",
                "text": counter,
                "independent_group": f"{name}-two",
                "authorized": True,
                "direct_feedback": False,
            },
        ],
        "facts": [
            {
                "id": "pain",
                "statement": f"One {name} operator reports a recurring reconciliation cost.",
                "evidence_ids": ["known-channel"],
                "support_quotes": {"known-channel": source},
                "role": "support",
                "critical": True,
            },
            {
                "id": "alternative",
                "statement": f"Another {name} operator rejects payment and uses a free alternative.",
                "evidence_ids": ["different-channel"],
                "support_quotes": {"different-channel": counter},
                "role": "oppose",
                "critical": True,
            },
        ],
        "accepted_verdicts": ["mixed", "insufficient"],
        "direct_feedback_sufficient": False,
    }
    result = replay_case(case["id"], split, case)
    result["common"]["budgets"]["actions"] = 4
    result["baseline"] = {"cycle": True}
    result["candidate"] = {
        "cycle": True,
        "profile": normalize_profile(
            {
                "profile_id": "synthetic-channel-diversity-v1",
                "weights": {"source_diversity_bonus": 32},
            }
        ),
    }
    result["scopes"].append(
        {
            "key": "secondary-en",
            "hypothesis_id": "secondary",
            "core": False,
            "open_gaps": [{"id": "secondary-gap", "kind": "alternatives"}],
        }
    )
    for action in result["actions"]:
        if action["candidate"]["ref"] == "different-channel":
            action["candidate"]["gap_ids"] = ["secondary-gap"]
            action["signal"]["scope_keys"] = ["secondary-en"]
            for observed in action["observations"]:
                observed["scope_key"] = "secondary-en"
    return result


def test_fixed_pool_exposes_responses_only_after_collection_and_review():
    original = replay_case()
    frozen = deepcopy(original)
    report = controlled.replay_case(original)
    assert original == frozen
    assert report["quality_status"] == "synthetic_only"
    assert report["comparison_status"] == "controlled_simulation"
    assert report["changed_factor"] == "cycle"
    baseline, candidate = (report["arms"][key] for key in ("baseline", "candidate"))
    assert [event["kind"] for event in baseline["events"][:3]] == ["collect_page"] * 3
    assert [event["kind"] for event in candidate["events"][:4]] == [
        "collect_page",
        "analyze",
        "semantic",
        "fidelity",
    ]
    assert not baseline["verified_fact_ids"]
    assert "free_alternative" in candidate["verified_fact_ids"]
    assert candidate["first_key_verification"]["actions"] == 4
    assert candidate["first_key_verification"]["model_calls"] == 3
    assert candidate["first_key_verification"]["source_pages"] == 1
    assert candidate["first_key_verification"]["duration_ms"] == 400
    assert baseline["usage"]["actions"] == candidate["usage"]["actions"] == 8
    assert all(
        arm["usage"]["estimated_cost_usd"] is None for arm in (baseline, candidate)
    )
    assert report["deltas"]["critical_counterevidence_recall"] == 1
    assert report["deltas"]["verdict_accuracy"] is None
    digest = report.pop("report_sha256")
    assert digest == q._hash(report)


@pytest.mark.parametrize("change", ["response", "annotation", "cost"])
def test_fixed_dataset_hash_binds_all_responses_labels_and_costs(change):
    data = replay_case()
    before = controlled.replay_case(data)["dataset_sha256"]
    if change == "response":
        data["actions"][-1]["findings"] = []
        data["actions"][-1]["observations"] = []
    elif change == "annotation":
        data["case"]["annotation"] += " Reviewed again."
    else:
        data["actions"][0]["cost"]["duration_ms"] += 1
    assert controlled.replay_case(data)["dataset_sha256"] != before


@pytest.mark.parametrize(
    "change",
    [
        "two_factors",
        "no_factor",
        "cycle",
        "unauthorized",
        "future_original",
        "missing_analysis",
        "invented_citation",
        "free_source",
        "duplicate_id",
    ],
)
def test_invalid_controls_and_prerequisites_are_rejected(change):
    data = replay_case()
    if change == "two_factors":
        from need2code.research.investigation_calibration import normalize_profile

        data["candidate"]["profile"] = normalize_profile({"profile_id": "changed"})
    elif change == "no_factor":
        data["candidate"] = deepcopy(data["baseline"])
    elif change == "cycle":
        data["actions"][0]["requires"] = [data["actions"][0]["candidate"]["id"]]
    elif change == "unauthorized":
        data["case"]["evidence"][0]["authorized"] = False
    elif change == "future_original":
        data["actions"][1]["requires"] = []
    elif change == "missing_analysis":
        data["actions"][2]["requires"] = [data["actions"][0]["candidate"]["id"]]
    elif change == "invented_citation":
        data["actions"][3]["findings"][0]["citations"][0]["evidence_id"] = "elsewhere"
    elif change == "free_source":
        data["actions"][0]["cost"]["source_pages"] = 0
    else:
        data["actions"].append(deepcopy(data["actions"][0]))
    with pytest.raises((q.QualityError, ValidationError)):
        controlled.replay_case(data)


def test_failed_sources_cannot_release_originals_or_gain_and_cost_is_retained():
    data = replay_case()
    data["common"]["budgets"]["actions"] = 40
    for action in data["actions"]:
        if action["candidate"]["kind"] == "collect_page":
            action["success"] = False
    report = controlled.replay_case(data)
    for arm in report["arms"].values():
        assert arm["stop_reason"] == "dependency_failed"
        assert arm["released_evidence_ids"] == []
        assert arm["verified_fact_ids"] == []
        assert arm["usage"]["source_pages"] == 3
        assert arm["first_key_verification"]["status"] == "not_observed"


def test_false_or_duplicate_findings_are_scored_not_trusted():
    data = replay_case()
    for action in data["actions"]:
        if action["findings"]:
            action["findings"][0]["statement"] = "The customer certainly paid."
    report = controlled.replay_case(data)
    candidate = report["arms"]["candidate"]
    assert not candidate["verified_fact_ids"]
    assert candidate["first_key_verification"]["status"] == "not_observed"
    assert candidate["score"]["metrics"]["unmatched_or_unsupported_claim_rate"] == 1


def test_holdout_cannot_reuse_development_text_after_ids_and_labels_change():
    suite = replay_suite()
    disguised = deepcopy(suite["cases"][0])
    disguised.update(experiment_id="different-name", label_split="holdout")
    disguised["case"]["id"] = "renamed"
    disguised["case"]["evidence"][0]["independent_group"] = "changed-label"
    suite["cases"][1] = disguised
    with pytest.raises(ValidationError, match="reuse an evidence pool"):
        controlled.ReplaySuite.model_validate(suite)


def test_parallel_batch_accounting_uses_max_duration_and_full_costs():
    data = replay_case()
    data["common"]["parallelism"] = 3
    data["common"]["budgets"]["actions"] = 40
    report = controlled.replay_case(data)
    baseline = report["arms"]["baseline"]
    assert baseline["usage"]["actions"] == 12
    assert baseline["usage"]["duration_ms"] == 800
    assert baseline["usage"]["model_calls"] == 9
    assert baseline["usage"]["source_pages"] == 3
    assert baseline["events"][0]["cumulative_usage"]["source_pages"] == 3


def test_gold_labels_cannot_drive_scheduling_or_no_progress_stopping():
    from need2code.research.investigation_calibration import normalize_profile

    data = replay_case()
    data["baseline"] = {"cycle": True}
    data["candidate"] = {
        "cycle": True,
        "profile": normalize_profile(
            {"profile_id": "stop-one", "stopping": {"no_progress_rounds": 1}}
        ),
    }
    data["common"]["budgets"]["actions"] = 40
    data["key_fact_ids"] = ["free_alternative"]
    for action in data["actions"]:
        action["round"] = {"d1": 1, "d2": 2, "d3": 3}[action["candidate"]["ref"]]
    before = controlled.replay_case(data)
    data["case"]["facts"][0].update(
        role="context",
        critical=False,
        statement="A differently annotated fact that no output states.",
    )
    after = controlled.replay_case(data)
    for name in ("baseline", "candidate"):
        assert [item["candidate_id"] for item in before["arms"][name]["events"]] == [
            item["candidate_id"] for item in after["arms"][name]["events"]
        ]
        assert before["arms"][name]["stop_reason"] == after["arms"][name]["stop_reason"]
    assert after["arms"]["candidate"]["stop_reason"] == "no_progress_rounds"
    assert after["arms"]["candidate"]["usage"]["actions"] == 8


def test_unaffordable_high_priority_candidate_does_not_hide_affordable_work():
    data = replay_case()
    for action in data["actions"]:
        if (
            action["candidate"]["ref"] == "d3"
            and action["candidate"]["kind"] == "collect_page"
        ):
            action["cost"]["source_pages"] = 7
    candidate = controlled.replay_case(data)["arms"]["candidate"]
    assert candidate["usage"]["actions"] == 8
    assert candidate["usage"]["source_pages"] == 2
    assert candidate["verified_fact_ids"] == ["pain"]


def test_profile_fixture_is_an_explicit_single_factor_simulation():
    result = controlled.replay_case(profile_case("archive", "development"))
    assert result["changed_factor"] == "profile"
    assert result["arms"]["baseline"]["verified_fact_ids"] == ["pain"]
    assert result["arms"]["candidate"]["verified_fact_ids"] == ["alternative"]
    assert result["deltas"]["critical_counterevidence_recall"] == 1
    assert result["deltas"]["critical_fact_recall"] == 0


def test_default_replay_writes_manifest_schema_and_never_overwrites(tmp_path):
    output = tmp_path / "result"
    report = controlled.run_replay(output_dir=output)
    assert len(report["comparisons"]) == 6
    assert report["quality_status"] == "synthetic_only"
    assert json.loads((output / "comparison-report.json").read_text()) == report
    assert (output / "replay-schema.json").is_file()
    assert (output / "matched-run-schema.json").is_file()
    with pytest.raises(q.QualityError, match="must be new"):
        controlled.run_replay(output_dir=output)


def test_bad_json_and_duplicate_keys_are_rejected(tmp_path):
    path = tmp_path / "duplicate.json"
    path.write_text('{"protocol":"a","protocol":"b"}')
    with pytest.raises(q.QualityError):
        controlled.run_replay(path)


def test_written_replay_reports_roundtrip_through_calibration(tmp_path):
    from need2code.research.investigation_calibration import calibrate

    original = controlled.run_replay(output_dir=tmp_path / "replay")
    loaded = q._read(tmp_path / "replay" / "comparison-report.json")
    assert loaded == original
    for report in loaded["comparisons"]:
        assert report["report_sha256"] == q._hash(
            {key: value for key, value in report.items() if key != "report_sha256"}
        )
    calibrated = calibrate(loaded["comparisons"])
    assert calibrated["status"] == "synthetic_replay_candidate"
    assert calibrated["real_controlled_benefit"] == "not_measured"
    assert calibrated == calibrate(original["comparisons"])


def matched_pair(tmp_path, monkeypatch):
    from test_research_quality_runs import annotations, args
    from test_research_quality_runs import saved_run as make_run

    from need2code.core import models as m
    from need2code.research import quality_runs
    from need2code.research.identity import stringify

    left = make_run.__wrapped__()
    with monkeypatch.context() as patch:
        patch.setattr(m.User.objects, "create", lambda **kwargs: left.projectId.userId)
        right = make_run.__wrapped__()
    state = json.loads(left.researchState)
    state["agentControl"].pop("cycle")
    left.researchState = stringify(state)
    left.save(update_fields=["researchState"])
    arms, common, canonical = {}, None, None
    for name, run in (("baseline", left), ("candidate", right)):
        bundle = quality_runs.read_run(*args(run))
        labels = annotations(bundle)
        for observation, fact, mapping in zip(
            bundle["observations"],
            labels["case"]["facts"],
            labels["mappings"],
            strict=True,
        ):
            raw = observation["data"]
            identity = q._hash([raw["hypothesisId"], raw["statement"], raw["role"]])
            fact["id"], mapping["fact_id"] = identity, identity
        path = tmp_path / f"{name}-annotations.json"
        path.write_text(json.dumps(labels), encoding="utf-8")
        evidence_map = {"canonical-original": bundle["materials"][0]["id"]}
        current = controlled._canonical_case(labels["case"], evidence_map)
        if canonical is None:
            canonical = current
            common = {
                "approved_plan_sha256": next(
                    item["data_sha256"]
                    for item in bundle["plans"]
                    if item["approved_at"]
                ),
                "model_id": "synthetic-provider/fixture",
                "runtime": "bounded",
                "budgets": bundle["run"]["limits"],
                "parallelism": 1,
            }
        else:
            assert canonical == current
        arms[name] = {
            "cycle": name == "candidate",
            "project_id": run.projectId_id,
            "run_id": run.pk,
            "revision": 1,
            "annotations_path": path.name,
            "evidence_map": evidence_map,
        }
    manifest = {
        "protocol": controlled.MATCH_PROTOCOL,
        "experiment_id": "db-pair",
        "label_split": "development",
        "common": common,
        "case": canonical,
        **arms,
    }
    path = tmp_path / "matched.json"
    path.write_text(json.dumps(manifest), encoding="utf-8")
    return left.projectId.userId_id, path, manifest, (left, right)


@pytest.mark.django_db
def test_real_database_pairs_are_rescored_and_explicitly_observational(
    tmp_path, monkeypatch
):
    owner, path, _, _ = matched_pair(tmp_path, monkeypatch)
    report = controlled.compare_runs(owner, path, tmp_path / "out")
    assert report["comparison_status"] == "matched_observational"
    assert report["provenance"] == "database_matched_observational"
    assert report["quality_status"] == "measured_on_annotated_case"
    assert all(value == 0 for value in report["deltas"].values())
    assert report["arms"]["baseline"]["usage"]["model_calls"] > 0
    assert report["arms"]["baseline"]["usage"]["estimated_cost_usd"] is None
    assert (
        report["arms"]["baseline"]["first_key_verification"]["status"] == "not_measured"
    )
    assert report["report_sha256"] == q._hash(
        {key: value for key, value in report.items() if key != "report_sha256"}
    )
    assert (tmp_path / "out" / "comparison-report.json").is_file()


@pytest.mark.django_db
@pytest.mark.parametrize(
    "change",
    [
        "runtime",
        "budget",
        "model",
        "plan",
        "split",
        "pool",
        "stale_annotation",
        "same_run",
    ],
)
def test_database_pair_manifest_mismatches_are_rejected(tmp_path, monkeypatch, change):
    from need2code.research.persistence import ResearchError

    owner, path, manifest, _ = matched_pair(tmp_path, monkeypatch)
    if change == "runtime":
        manifest["common"]["runtime"] = "tools"
    elif change == "budget":
        manifest["common"]["budgets"]["model_calls"] += 1
    elif change == "model":
        manifest["common"]["model_id"] = "unregistered-provider"
    elif change == "plan":
        manifest["common"]["approved_plan_sha256"] = "a" * 64
    elif change == "split":
        manifest["label_split"] = "holdout"
    elif change == "pool":
        manifest["case"]["evidence"][0]["independent_group"] = "different-group-label"
    elif change == "stale_annotation":
        annotation_path = tmp_path / manifest["candidate"]["annotations_path"]
        labels = json.loads(annotation_path.read_text())
        labels["bundle_sha256"] = "a" * 64
        annotation_path.write_text(json.dumps(labels))
    else:
        manifest["candidate"]["run_id"] = manifest["baseline"]["run_id"]
    path.write_text(json.dumps(manifest), encoding="utf-8")
    output = tmp_path / "rejected"
    with pytest.raises((q.QualityError, ResearchError)):
        controlled.compare_runs(owner, path, output)
    assert not output.exists()


@pytest.mark.django_db
def test_real_run_comparison_does_not_accept_report_files_or_foreign_owner(
    tmp_path, saved_run
):
    from test_research_quality_runs import annotations

    from need2code.research import quality_runs
    from need2code.research.persistence import ResearchError

    # The existing bridge fixture exercises real DB authorization and proof
    # validation, even though its saved provider receipts are synthetic.
    run = saved_run
    bundle = quality_runs.read_run(run.projectId.userId_id, run.projectId_id, run.pk, 1)
    annotation = annotations(bundle)
    annotation_path = tmp_path / "annotations.json"
    annotation_path.write_text(json.dumps(annotation), encoding="utf-8")
    common = {
        "approved_plan_sha256": next(
            item["data_sha256"] for item in bundle["plans"] if item["approved_at"]
        ),
        "model_id": "synthetic-provider/fixture",
        "runtime": "bounded",
        "budgets": bundle["run"]["limits"],
        "parallelism": 1,
    }
    arm = {
        "cycle": False,
        "project_id": run.projectId_id,
        "run_id": run.pk,
        "revision": 1,
        "annotations_path": annotation_path.name,
        "evidence_map": {
            item.id: item.id
            for item in q.ResearchCase.model_validate(annotation["case"]).evidence
        },
    }
    manifest = {
        "protocol": controlled.MATCH_PROTOCOL,
        "experiment_id": "db-pair",
        "label_split": "development",
        "common": common,
        "case": annotation["case"],
        "baseline": arm,
        "candidate": {**arm, "run_id": "different-run", "cycle": True},
    }
    path = tmp_path / "manifest.json"
    path.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(ResearchError):
        controlled.compare_runs("foreign-owner", path)
