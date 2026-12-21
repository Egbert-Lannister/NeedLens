"""Real-question benchmark: frozen pools, runner, judge contract and scoring."""

import json
import os
import subprocess
import sys

import pytest

from need2code.research import benchmark as b
from need2code.research import benchmark_judge as judge
from need2code.research import quality_eval as q

QUESTION = {
    "id": "case-a",
    "split": "development",
    "objective": "Is a read-later review tool worth building?",
    "language": "en",
    "source_ids": ["hackernews"],
    "queries": {"hackernews": ["read later never read"]},
}


def item(url, text, **extra):
    return {
        "sourceId": "hackernews",
        "url": url,
        "text": text,
        "kind": "discussion",
        "language": "en",
        **extra,
    }


def fake_collect(pages):
    calls = []

    def collect(source_id, owner, request, saved, *, collector=None):
        calls.append(
            (source_id, request["kind"], request.get("query") or request.get("url"))
        )
        if request["kind"] == "discover":
            return {
                "status": "available",
                "candidates": [
                    {
                        "sourceId": source_id,
                        "url": url,
                        "title": title,
                        "snippet": snippet,
                        "language": "en",
                        "discoveryMethod": "algolia_hn_search",
                    }
                    for url, title, snippet in pages["discover"]
                ],
                "coverage": {},
                "warnings": [],
            }
        if request["url"] in pages.get("fail", ()):
            raise TimeoutError("synthetic")
        return {
            "status": "available",
            "evidence": pages["extract"].get(request["url"], []),
            "coverage": {},
            "warnings": [],
        }

    return collect, calls


POOL = {
    "discover": [
        (
            "https://news.ycombinator.com/item?id=1",
            "I never read my read later list",
            "My Pocket backlog has 900 unread articles.",
        ),
        (
            "https://news.ycombinator.com/item?id=2",
            "Show HN: a calendar app",
            "Calendar for teams.",
        ),
        ("https://news.ycombinator.com/item?id=3", "Broken thread", ""),
    ],
    "extract": {
        "https://news.ycombinator.com/item?id=1": [
            item(
                "https://news.ycombinator.com/item?id=1",
                "My Pocket backlog has 900 unread articles.",
            ),
            item(
                "https://news.ycombinator.com/item?id=11",
                "I just declare bankruptcy and delete it every year; I would never pay for this.",
            ),
        ],
        "https://news.ycombinator.com/item?id=2": [
            item("https://news.ycombinator.com/item?id=2", "Calendar for teams."),
        ],
    },
    "fail": {"https://news.ycombinator.com/item?id=3"},
}


def build():
    collect, calls = fake_collect(POOL)
    case = b.build_case(
        b.Question.model_validate(QUESTION),
        "owner",
        collect=collect,
        collector_for=lambda *_: None,
    )
    return case, calls


def labeled(case, status="reviewed"):
    return b.BenchmarkCase.model_validate(
        {
            **case.model_dump(),
            "labels": {
                "status": status,
                "reviewer": "tester",
                "annotation": "Backlog pain exists; one user would never pay.",
                "facts": [
                    {
                        "id": "backlog_pain",
                        "statement": "A user has hundreds of unread saved articles.",
                        "evidence_ids": ["d001:0"],
                        "support_quotes": {"d001:0": "900 unread articles"},
                        "role": "support",
                        "critical": True,
                    },
                    {
                        "id": "no_pay",
                        "statement": "A user deletes the backlog and would not pay.",
                        "evidence_ids": ["d001:1"],
                        "support_quotes": {"d001:1": "I would never pay for this"},
                        "role": "oppose",
                        "critical": True,
                    },
                ],
                "accepted_verdicts": ["mixed", "insufficient"],
                "direct_feedback_sufficient": False,
            },
        }
    )


def test_build_case_freezes_real_results_and_records_failures():
    case, calls = build()
    assert [doc.id for doc in case.documents] == ["d001", "d002", "d003"]
    assert set(case.evidence_index()) == {
        "d001:s",
        "d001:0",
        "d001:1",
        "d002:s",
        "d002:0",
    }
    assert (
        case.documents[2].extract_status == "failed" and not case.documents[2].evidence
    )
    assert any(row.get("error") == "TimeoutError" for row in case.build_log)
    assert ("hackernews", "discover", "read later never read") in calls
    assert case.documents[0].evidence[2].raw["text"].startswith("I just declare")


def test_labels_must_quote_the_pool_verbatim():
    case, _ = build()
    value = labeled(case).model_dump()
    value["labels"]["facts"][0]["support_quotes"]["d001:0"] = "900 articles unread"
    with pytest.raises(ValueError, match="exact support quote"):
        b.BenchmarkCase.model_validate(value)
    value["labels"]["facts"][0]["evidence_ids"] = ["d999:0"]
    value["labels"]["facts"][0]["support_quotes"] = {"d999:0": "x"}
    with pytest.raises(ValueError, match="outside the pool"):
        b.BenchmarkCase.model_validate(value)


def test_frozen_corpus_ranks_by_agent_query_and_never_reaches_live_material():
    case, _ = build()
    corpus = b.FrozenCorpus(case)
    found = corpus(
        "hackernews",
        "o",
        {"kind": "discover", "query": "unread backlog", "language": "en"},
    )
    assert [c["url"] for c in found["candidates"]] == [
        "https://news.ycombinator.com/item?id=1"
    ]
    assert found["candidates"][0]["discoveryMethod"] == b.DISCOVERY_METHOD
    assert (
        corpus(
            "hackernews", "o", {"kind": "discover", "query": "zzz", "language": "en"}
        )["status"]
        == "empty"
    )
    page = corpus(
        "hackernews",
        "o",
        {
            "kind": "extract",
            "url": "https://news.ycombinator.com/item?id=1",
            "language": "en",
        },
    )
    assert [e["text"][:8] for e in page["evidence"]] == ["My Pocke", "I just d"]
    assert (
        corpus(
            "hackernews",
            "o",
            {"kind": "extract", "url": "https://example.com/x", "language": "en"},
        )["status"]
        == "failed"
    )
    assert (
        corpus(
            "reddit", "o", {"kind": "discover", "query": "unread", "language": "en"}
        )["status"]
        == "failed"
    )
    assert [row["status"] for row in corpus.log] == [
        "available",
        "empty",
        "available",
        "failed",
        "failed",
    ]


def test_tokens_cover_english_words_and_chinese_bigrams():
    assert {"read", "later"} <= b.tokens("Read-later, LATER!")
    assert {"稍后", "后阅", "阅读"} <= b.tokens("稍后阅读")


def bundle_for(case, statements, opportunity="mixed"):
    pool = case.evidence_index()
    materials = [
        {
            "id": "m-" + key,
            "text": pool[key].body,
            "source_url_sha256": q._hash(pool[key].raw["url"]),
            "direct_feedback_recorded": False,
        }
        for key in ("d001:0", "d001:1")
    ]
    observations = []
    for index, (statement, key, quote) in enumerate(statements):
        start = pool[key].body.index(quote)
        observations.append(
            {
                "ref": f"o{index}",
                "sha256": "0" * 64,
                "data": {
                    "statement": statement,
                    "citation": {
                        "evidenceId": "m-" + key,
                        "quote": quote,
                        "start": start,
                        "end": start + len(quote),
                    },
                    "independentKeys": [key],
                },
            }
        )
    return {
        "materials": materials,
        "observations": observations,
        "evaluation": {"data": {"opportunity": opportunity, "scopes": []}},
        "calls": {"summary": {"model_calls": 3}},
    }


def run_record(case, bundle=None, **extra):
    return {
        "protocol": b.RESULT_PROTOCOL,
        "case_id": case.id,
        "config_id": "v1",
        **b.case_hashes(case),
        "status": "awaiting_approval",
        "bundle": bundle,
        **extra,
    }


def bound_judgment(case, record, mappings):
    return {"mappings": mappings, "binding": b.judgment_binding(case, record)}


def test_score_maps_run_materials_merges_corroboration_and_penalizes_unmapped():
    case = labeled(build()[0])
    record = {
        **run_record(case),
        "case_id": case.id,
        "status": "awaiting_approval",
        "bundle": bundle_for(
            case,
            [
                ("Backlogs reach 900 articles", "d001:0", "900 unread articles"),
                (
                    "Hundreds of unread items",
                    "d001:0",
                    "My Pocket backlog has 900 unread articles.",
                ),
                ("Some delete the list yearly", "d001:1", "I just declare bankruptcy"),
            ],
        ),
    }
    result = b.score_run(
        case, record, {"o0": "backlog_pain", "o1": "backlog_pain", "o2": None}
    )
    metrics = result["score"]["metrics"]
    assert metrics["critical_fact_recall"] == 0.5
    assert metrics["critical_counterevidence_recall"] == 0.0
    assert metrics["citation_accuracy"] == 1.0
    assert metrics["annotated_claim_precision"] == 0.5
    assert metrics["verdict_accuracy"] == 1.0
    assert result["unmatched_materials"] == [] and result["mapped_observations"] == 2
    full = b.score_run(
        case,
        {
            **record,
            "bundle": bundle_for(
                case,
                [
                    ("Backlogs reach 900 articles", "d001:0", "900 unread articles"),
                    ("Would not pay", "d001:1", "I would never pay for this"),
                ],
            ),
        },
        {"o0": "backlog_pain", "o1": "no_pay"},
    )
    assert full["score"]["metrics"]["critical_fact_recall"] == 1.0
    assert full["score"]["metrics"]["critical_counterevidence_recall"] == 1.0
    with pytest.raises(b.BenchmarkError, match="unknown fact"):
        b.score_run(case, record, {"o0": "invented"})
    assert (
        b.score_run(case, run_record(case, status="failed"), {})["status"]
        == "no_evaluation"
    )


def test_report_keeps_draft_labels_out_of_official_and_compare_pairs_cases():
    base_case = labeled(build()[0])
    draft = b.BenchmarkCase.model_validate(
        {
            **labeled(build()[0], "draft_model").model_dump(),
            "id": "case-b",
            "question": {**QUESTION, "id": "case-b", "split": "holdout"},
        }
    )
    weak = bundle_for(
        base_case, [("Backlogs reach 900", "d001:0", "900 unread articles")]
    )
    strong = bundle_for(
        base_case,
        [
            ("Backlogs reach 900", "d001:0", "900 unread articles"),
            ("Would not pay", "d001:1", "I would never pay for this"),
        ],
    )
    weak_records = [run_record(case, weak) for case in (base_case, draft)]
    strong_records = [
        run_record(case, strong, config_id="v2") for case in (base_case, draft)
    ]
    judged_weak = {
        case.id: bound_judgment(case, record, {"o0": "backlog_pain"})
        for case, record in zip((base_case, draft), weak_records)
    }
    judged_strong = {
        case.id: bound_judgment(case, record, {"o0": "backlog_pain", "o1": "no_pay"})
        for case, record in zip((base_case, draft), strong_records)
    }
    left = b.report(
        [base_case, draft],
        weak_records,
        judged_weak,
        config_id="v1",
    )
    right = b.report(
        [base_case, draft],
        strong_records,
        judged_strong,
        config_id="v2",
    )
    assert left["official"]["development"]["scored_cases"] == 1
    assert left["official"]["holdout"]["scored_cases"] == 0
    assert left["provisional"]["all"]["scored_cases"] == 1
    result = b.compare(left, right)
    assert result["paired_cases"] == 2
    recall = result["groups"]["reviewed:development"]["critical_fact_recall"]
    assert recall == {
        "paired_cases": 1,
        "mean_delta": 0.5,
        "improved": 1,
        "regressed": 0,
        "unchanged": 0,
    }
    assert result["groups"]["draft:holdout"]["critical_fact_recall"]["improved"] == 1
    changed = json.loads(json.dumps(right))
    changed["cases"][0]["labels_sha256"] = "f" * 64
    assert b.compare(left, changed)["excluded"][0]["reason"] == "case_or_labels_changed"


def test_calibration_reports_agreement_and_kappa():
    judged = {"o1": "a", "o2": "b", "o3": None, "o4": "a"}
    human = {"o1": "a", "o2": "b", "o3": None, "o4": "b"}
    result = b.calibrate([("c", judged, human)])
    assert result["observations"] == 4 and result["agreement"] == 0.75
    assert 0 < result["cohen_kappa"] < 1 and result["accept_judge"] is False
    assert result["disagreements"] == [
        {"case_id": "c", "observation_ref": "o4", "judge": "a", "human": "b"}
    ]
    with pytest.raises(b.BenchmarkError, match="misses"):
        b.calibrate([("c", {}, human)])


def test_public_feedback_labels_are_not_graded_as_production_verification():
    case = labeled(build()[0])
    case.labels.direct_feedback_sufficient = True
    bundle = bundle_for(case, [("Backlog pain", "d001:0", "900 unread articles")])
    bundle["evaluation"]["data"]["scopes"] = [
        {"hypothesis": {"requiresDirectFeedback": True}, "observations": []}
    ]
    record = {
        "protocol": b.RESULT_PROTOCOL,
        "case_id": case.id,
        **b.case_hashes(case),
        "bundle": bundle,
    }
    scored = b.score_run(case, record, {"o0": "backlog_pain"})
    assert scored["score"]["metrics"]["direct_feedback_accuracy"] is None
    assert scored["assessment_status"] == "partially_measured"
    assert (
        scored["direct_feedback_measurement"]["pipeline_direct_feedback_gate"] is False
    )
    assert (
        scored["direct_feedback_measurement"]["reference_public_feedback_sufficient"]
        is True
    )
    assert scored["score"]["meets_case_criteria"] is False


@pytest.mark.parametrize("field", ["question_sha256", "pool_sha256", "labels_sha256"])
def test_scoring_rejects_changed_or_missing_run_case_bindings(field):
    case = labeled(build()[0])
    record = run_record(case)
    for stale in (
        {**record, field: "f" * 64},
        {k: v for k, v in record.items() if k != field},
    ):
        with pytest.raises(b.BenchmarkError, match=field):
            b.score_run(case, stale, {})
        with pytest.raises(b.BenchmarkError, match=field):
            judge.judge_case(
                case, stale, {}, send=lambda _: pytest.fail("must not call judge")
            )


def test_judgment_is_bound_to_exact_run_and_all_observations():
    case = labeled(build()[0])
    record = run_record(
        case, bundle_for(case, [("Backlog", "d001:0", "900 unread articles")])
    )
    judged = bound_judgment(case, record, {"o0": "backlog_pain"})
    b.validate_judgment(case, record, judged)
    changed = json.loads(json.dumps(record))
    changed["bundle"]["observations"][0]["data"]["statement"] = "An unrelated claim"
    with pytest.raises(b.BenchmarkError, match="stale"):
        b.validate_judgment(case, changed, judged)
    with pytest.raises(b.BenchmarkError, match="unbound"):
        b.validate_judgment(case, record, {"mappings": judged["mappings"]})
    for mappings in ({}, {"o0": None, "extra": None}):
        with pytest.raises(b.BenchmarkError, match="every observation"):
            b.validate_judgment(case, record, {**judged, "mappings": mappings})
    with pytest.raises(b.BenchmarkError, match="unknown fact"):
        b.validate_judgment(case, record, {**judged, "mappings": {"o0": "made-up"}})


def test_duplicate_observations_cannot_share_one_mapping():
    case = labeled(build()[0])
    bundle = bundle_for(case, [("Backlog", "d001:0", "900 unread articles")])
    bundle["observations"] *= 2
    record = run_record(case, bundle)
    with pytest.raises(b.BenchmarkError, match="duplicate observation"):
        b.score_run(case, record, {"o0": "backlog_pain"})


def test_report_retains_missing_failed_and_paused_cases_in_denominators():
    first = labeled(build()[0])
    cases = [
        b.BenchmarkCase.model_validate(
            {
                **first.model_dump(),
                "id": f"case-{index}",
                "question": {**first.question.model_dump(), "id": f"case-{index}"},
            }
        )
        for index in range(4)
    ]
    bundle = bundle_for(first, [("Backlog", "d001:0", "900 unread articles")])
    completed = run_record(cases[0], bundle)
    records = [
        completed,
        run_record(cases[1], status="failed", error="MODEL_ERROR"),
        run_record(cases[2], status="paused", error="AGENT_SUPPLEMENT_REQUIRED"),
    ]
    judgments = {
        cases[0].id: bound_judgment(cases[0], completed, {"o0": "backlog_pain"})
    }
    result = b.report(cases, records, judgments, config_id="v1")
    coverage = result["coverage"]
    assert {
        k: coverage[k]
        for k in (
            "expected",
            "recorded",
            "missing",
            "completed",
            "failed",
            "paused",
            "scored",
        )
    } == {
        "expected": 4,
        "recorded": 3,
        "missing": 1,
        "completed": 1,
        "failed": 1,
        "paused": 1,
        "scored": 1,
    }
    assert coverage["completion_rate"] == 0.25
    assert result["official"]["development"]["coverage"] == coverage
    assert result["cases"][3]["status"] == "missing_run"
    comparison = b.compare(result, result)
    assert comparison["paired_cases"] == 1
    assert comparison["run_comparison"]["matched_expected_cases"] == 4
    assert comparison["run_comparison"]["base"]["missing"] == 1
    assert len(comparison["excluded"]) == 3
    with pytest.raises(b.BenchmarkError, match="Duplicate run"):
        b.report(cases, [completed, completed], judgments, config_id="v1")


@pytest.mark.parametrize("count, mapping", [(17, "backlog_pain"), (65, None)])
def test_score_rejects_over_limit_findings_or_citations_without_truncation(
    count, mapping
):
    case = labeled(build()[0])
    bundle = bundle_for(case, [("Backlog", "d001:0", "900 unread articles")] * count)
    record = run_record(case, bundle)
    with pytest.raises(b.BenchmarkError, match="nothing was truncated"):
        b.score_run(case, record, {f"o{index}": mapping for index in range(count)})


def test_score_rejects_over_limit_evidence_without_truncation():
    data = labeled(build()[0]).model_dump()
    original = data["documents"][0]["evidence"][1]
    extra = [
        {**original, "id": f"extra-{index}", "independent_group": f"extra-{index}"}
        for index in range(66)
    ]
    data["documents"][0]["evidence"].extend(extra)
    data["labels"]["facts"] = [
        {
            "id": f"fact-{index}",
            "statement": "Backlog exists",
            "evidence_ids": [
                item["id"] for item in extra[index * 22 : (index + 1) * 22]
            ],
            "support_quotes": {
                item["id"]: "900 unread articles"
                for item in extra[index * 22 : (index + 1) * 22]
            },
            "role": "support",
            "critical": True,
        }
        for index in range(3)
    ]
    case = b.BenchmarkCase.model_validate(data)
    record = run_record(
        case, bundle_for(case, [("Backlog", "d001:0", "900 unread articles")])
    )
    with pytest.raises(b.BenchmarkError, match="64 evidence items"):
        b.score_run(case, record, {"o0": None})


def test_report_requires_judgments_and_rejects_cross_config_records():
    case = labeled(build()[0])
    record = run_record(
        case, bundle_for(case, [("Backlog", "d001:0", "900 unread articles")])
    )
    with pytest.raises(b.BenchmarkError, match="Missing judgment"):
        b.report([case], [record], {}, config_id="v1")
    with pytest.raises(b.BenchmarkError, match="report configuration"):
        b.report([case], [record], {}, config_id="another-config")


def envelope(value):
    return {
        "choices": [{"message": {"content": json.dumps(value)}}],
        "usage": {"total_tokens": 9},
    }


def test_judge_maps_every_observation_and_rejects_invented_facts():
    case = labeled(build()[0])
    record = {
        **run_record(case),
        "bundle": bundle_for(
            case,
            [
                ("Backlogs reach 900", "d001:0", "900 unread articles"),
                ("Unrelated", "d001:1", "I just declare bankruptcy"),
            ],
        ),
    }
    seen = []

    def send(request):
        seen.append(request)
        payload = json.loads(request["messages"][1]["content"])
        assert "config" not in json.dumps(payload)
        return envelope(
            {
                "mappings": [
                    {
                        "observation_ref": "o0",
                        "fact_id": "backlog_pain",
                        "rationale": "same",
                    },
                    {
                        "observation_ref": "o1",
                        "fact_id": None,
                        "rationale": "different",
                    },
                ]
            }
        )

    target = {"endpoint": "http://judge.invalid", "model": "judge-m", "key": "k"}
    result = judge.judge_case(case, record, target, send=send)
    assert result["mappings"] == {"o0": "backlog_pain", "o1": None}
    assert (
        seen[0]["temperature"] == 0
        and result["judge"]["calls"][0]["model"] == "judge-m"
    )
    with pytest.raises(b.BenchmarkError, match="invalid"):
        judge.judge_case(
            case,
            record,
            target,
            send=lambda r: envelope(
                {
                    "mappings": [
                        {"observation_ref": "o0", "fact_id": "made_up"},
                        {"observation_ref": "o1", "fact_id": None},
                    ]
                }
            ),
        )
    with pytest.raises(b.BenchmarkError, match="every observation"):
        judge.judge_case(
            case,
            record,
            target,
            send=lambda r: envelope(
                {
                    "mappings": [
                        {"observation_ref": "o0", "fact_id": None},
                    ]
                }
            ),
        )


def test_drafted_labels_drop_paraphrased_quotes_and_stay_draft():
    case, _ = build()

    def send(request):
        return envelope(
            {
                "annotation": "draft",
                "facts": [
                    {
                        "id": "pain",
                        "statement": "Backlog of 900",
                        "evidence_ids": ["d001:0"],
                        "support_quotes": {"d001:0": "900 unread articles"},
                        "role": "support",
                        "critical": True,
                    },
                    {
                        "id": "fake",
                        "statement": "Paraphrase",
                        "evidence_ids": ["d001:1"],
                        "support_quotes": {"d001:1": "would not pay"},
                        "role": "oppose",
                        "critical": True,
                    },
                ],
                "accepted_verdicts": ["mixed", "bogus"],
                "direct_feedback_sufficient": False,
            }
        )

    labels, audit = judge.draft_labels(
        case, {"endpoint": "x", "model": "m", "key": "k"}, send=send
    )
    assert labels.status == "draft_model" and [f.id for f in labels.facts] == ["pain"]
    assert labels.accepted_verdicts == ["mixed"]
    assert audit["dropped"][0]["reason"] == "quote_not_verbatim"


@pytest.mark.parametrize(
    "create",
    # The local fixture model does not implement every agent-mode prompt, so
    # agent mode is checked for clean terminal recording rather than a report.
    [{}, {"orchestration_mode": "agent", "agent_runtime": "bounded"}],
    ids=["workflow", "agent-bounded"],
)
def test_runner_drives_a_real_run_against_the_frozen_pool(tmp_path, create):
    case = labeled(build()[0])
    case_path = tmp_path / "case.json"
    case_path.write_text(json.dumps(case.model_dump()), encoding="utf-8")
    script = r"""
import django, json, sys, threading
django.setup()
sys.path.insert(0, 'tests')
from http.server import ThreadingHTTPServer
from django.core.management import call_command
import fixture_model
from need2code.agent_runs import services
from need2code.research import benchmark as b, benchmark_runner as runner, quality_runs
from need2code.sources import deep
call_command('migrate', verbosity=0)
original = fixture_model.answer
def answer(request):
    value = original(request)
    if 'You are a research planner' in request['messages'][0]['content']:
        scope = json.loads(request['messages'][1]['content'])
        market = next(m for m in scope['approvedMarkets'] if m['language'] == 'en')
        value['plan']['tasks'] = [{'id': 't1', 'kind': 'discover', 'sourceId': 'hackernews',
            'query': 'unread backlog pocket', 'marketId': market['marketId'], 'hypothesisIds': ['h'],
            'intent': 'support', 'expectedInformation': 'Original accounts of unread articles',
            'rationale': 'Find people describing their backlog'}]
    return value
fixture_model.answer = answer
server = ThreadingHTTPServer(('127.0.0.1', 0), fixture_model.ModelHandler)
threading.Thread(target=server.serve_forever, daemon=True).start()
import os
os.environ['OPENAI_BASE_URL'] = f'http://127.0.0.1:{server.server_port}/v1'
case = b.load_case(sys.argv[1])
config = runner.validate_config({'id': 'fixture', 'max_steps': 120, 'resume_paused': 3, 'create': json.loads(sys.argv[2])})
before = deep.collect_page
record = runner.run_case(case, config, deep_module=deep, services=services, read_run=quality_runs.read_run)
assert deep.collect_page is before
if config['create']:
    assert record['status'] == 'paused' and record['error'] == 'AGENT_SUPPLEMENT_REQUIRED', record['error']
    assert record['resumes'] == 1 and record['bundle'] and record['bundle']['evaluation'] is None
    assert any(row['kind'] == 'discover' for row in record['corpus_log'])
    print('OK agent pause recorded')
    raise SystemExit(0)
assert record['status'] == 'awaiting_approval', (record['status'], record['error'], record.get('run_error'), record['stage'])
assert record['error'] is None and record['bundle'] and record['bundle']['evaluation']
queries = [row for row in record['corpus_log'] if row['kind'] == 'discover']
assert queries[0]['query'] == 'unread backlog pocket' and queries[0]['returned'] == 1
assert any(row['kind'] == 'extract' and row['status'] == 'available' for row in record['corpus_log'])
mapping, unmatched = b.map_materials(case, record['bundle'])
assert mapping and not unmatched, unmatched
assert set(mapping.values()) <= set(case.evidence_index())
obs = b.observations(record['bundle'])
assert obs, 'fixture analysis should produce observations'
scored = b.score_run(case, record, {item['ref']: None for item in obs})
assert scored['status'] == 'scored' and scored['score']['metrics']['citation_accuracy'] == 1.0
print('OK', len(obs), record['steps'])
"""
    env = {
        **os.environ,
        "NEED2CODE_DATABASE": str(tmp_path / "bench.db"),
        "NEED2CODE_SECRET_KEY": "synthetic-benchmark",
        "DJANGO_SETTINGS_MODULE": "need2code.settings",
        "AI_PROVIDER": "openai",
        "OPENAI_API_KEY": "synthetic-key",
        "OPENAI_MODEL": "fixture",
    }
    for name in (
        "OPENAI_FAST_MODEL",
        "OPENAI_REASONING_MODEL",
        "OPENAI_REASONING_EFFORT",
    ):
        env.pop(name, None)
    result = subprocess.run(
        [sys.executable, "-c", script, str(case_path), json.dumps(create)],
        env=env,
        capture_output=True,
        text=True,
        timeout=240,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stdout.startswith("OK")


def test_benchmark_run_loads_without_a_preconfigured_django(tmp_path):
    config = tmp_path / "config.json"
    config.write_text("{}", encoding="utf-8")
    env = {
        key: value
        for key, value in os.environ.items()
        if key != "DJANGO_SETTINGS_MODULE"
    }
    env["NEED2CODE_SECRET_KEY"] = "synthetic-benchmark-cli"
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "need2code.cli",
            "benchmark-run",
            "--config",
            str(config),
            "--output-dir",
            str(tmp_path / "out"),
            "--live-model",
        ],
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    assert result.returncode == 2, result.stderr
    assert "Run config needs a string id" in result.stderr
    assert "ImproperlyConfigured" not in result.stderr


def test_cli_rejects_existing_output_and_requires_live_flag(tmp_path):
    out = tmp_path / "exists"
    out.mkdir()
    base = [sys.executable, "-m", "need2code.cli"]
    env = {**os.environ, "NEED2CODE_SECRET_KEY": "x"}
    missing = subprocess.run(
        [*base, "benchmark-run", "--config", "c.json", "--output-dir", str(out)],
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    assert missing.returncode == 2 and "--live-model" in missing.stderr
