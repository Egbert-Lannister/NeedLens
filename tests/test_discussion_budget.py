"""Only spend automatic comment pages on newly relevant material."""

import json

import pytest
from django.db import transaction
from test_gap_search_authority import _approved, _commit

from need2code.core.models import CollectionCheckpointV3, ResearchEvidence, ResearchTask
from need2code.research import collection, delivery_policy, discussion_budget
from need2code.sources import deep
from need2code.sources.transport import SourceError

PLAN = {
    "targetUsers": "冷库操作员",
    "hypotheses": [
        {"id": "h1", "question": "冷库的传感器报警能否减少夜间漏报？"},
        {"id": "h2", "question": "调度中心是否需要状态记录？"},
    ],
}
SPEC = {"query": "夜间 传感器报警 状态 记录", "hypothesisIds": ["h1"]}


@pytest.mark.parametrize(
    "text,reply,expected",
    [
        ("调度中心状态记录显示，连续三次调用失败。", False, False),
        ("夜间的传感器报警怎么调？", False, True),
        ("冷库实测，传感器断电后仍然会漏报。", False, True),
        ("夜间的传感器报警怎么调？", True, False),
        ("传感器报警仍然会漏报，我们发现了两例。", True, True),
        ("传感器报警仅限管理员确认。", True, True),
        ("去看 https://example.org/夜间/传感器报警 吧。", False, False),
        ("夜间数据" + "无关" * 130 + "请检查传感器报警。", False, False),
    ],
)
def test_approved_question_and_local_facets(text, reply, expected):
    assert discussion_budget.relevant(PLAN, SPEC, text, reply=reply) is expected


@pytest.mark.parametrize(
    "direct,fields,phase",
    [
        (True, {}, "replies"),
        (False, {"checkpointId": "resume"}, "replies"),
        (False, {}, "answers"),
        (False, {}, "repository_issues"),
        (False, {"query": ""}, "replies"),
    ],
)
def test_explicit_scope_and_other_cursor_types_keep_original_schedule(
    direct, fields, phase
):
    state = {
        "deliveryPolicy": delivery_policy.initial(
            delivery_policy.V6_PROTOCOL,
            adaptive=True,
            reading_version=delivery_policy.FOCUSED,
        )
    }
    spec = {**SPEC, "kind": "extract", "id": "post", **fields}
    plan = {**PLAN, "tasks": [spec] if direct else []}
    result = {
        "status": "partial",
        "continuation": {"phase": phase},
        "evidence": [{"kind": "discussion", "text": "Thanks!"}],
    }
    assert (
        discussion_budget.pause_reason(state, plan, spec, result, [], reply=True)
        is None
    )


DISCOVERY = {
    "id": "search",
    "kind": "discover",
    "sourceId": "github",
    "query": "library metadata export",
    "language": "en",
    "hypothesisIds": ["h1"],
    "rationale": "Look for reports of failed exports",
}
URL = "https://github.com/archivist/library/issues/1"


def _thread(version=delivery_policy.FOCUSED):
    run, state = _approved(extra=[DISCOVERY], reading_version=version)
    discovery = ResearchTask.objects.get(runId=run, spec__contains="github")
    _commit(
        run,
        state,
        "available",
        task=discovery,
        candidates=[
            {
                "sourceId": "github",
                "url": URL,
                "title": "Library metadata export failed",
            }
        ],
    )
    task = ResearchTask.objects.get(runId=run, spec__contains=URL)
    return run, state, task


def _page(run, state, task, text, *, invalid=False, **extra):
    work = collection.prepare(
        run, state, None, selection={"kind": "collect_page", "ref": task.pk}
    )
    request = work["request"]
    spec = request["task"]
    cursor = deep.checkpoint("github", request["owner"], spec, request["saved"])
    cursor.update(phase="replies", page=task.attempts + 2)
    if invalid:
        cursor["binding"] = "tampered"
    result = {
        "status": "partial",
        "coverage": {"replies": "partial", "body": "complete"},
        "warnings": ["Limited to public comments"],
        "evidence": [
            deep.evidence("github", spec, text, externalId=str(task.attempts))
        ],
        "continuation": cursor,
        **extra,
    }
    with transaction.atomic():
        collection.authorize(run, state, work)
        collection.commit(run, state, result, work=work)
    task.refresh_from_db()
    assert json.loads(task.result) == result
    assert result["warnings"] == ["Limited to public comments"]
    return cursor


@pytest.mark.django_db
def test_stops_irrelevant_root_with_original_receipt_and_validated_cursor():
    run, state, task = _thread()
    text = "Meanwhile we found that log rotation failed yesterday."
    with pytest.raises(SourceError, match="checkpoint"):
        _page(run, state, task, text, invalid=True)
    assert not CollectionCheckpointV3.objects.filter(runId=run.pk).exists()
    cursor = _page(run, state, task, text)
    assert task.status == "completed" and task.attempts == 1
    checkpoint = CollectionCheckpointV3.objects.get(runId=run.pk)
    assert checkpoint.status == "available" and json.loads(checkpoint.state) == cursor
    assert json.loads(ResearchEvidence.objects.get(runId=run).data)["text"] == text
    status = state["sourceStatuses"][-1]
    assert status["status"] == "partial" and status["continuationAvailable"]
    assert status["warnings"] == [
        "Limited to public comments",
        discussion_budget.PAUSED,
    ]
    assert collection.prepare(run, state, None)["request"]["sourceId"] == "web"


@pytest.mark.django_db
@pytest.mark.parametrize(
    "last", ["Thanks!", "We tested the export and still saw 3 errors."]
)
def test_continue_on_new_observation_then_pause_on_repetition_or_noise(last):
    run, state, task = _thread()
    for text in (
        "Can the library export metadata?",
        "We tested the export and still saw 3 errors.",
        "Metadata export must finish before the nightly backup.",
    ):
        _page(run, state, task, text)
        assert task.status == "pending"
    _page(run, state, task, last)
    assert task.status == "completed" and task.attempts == 4
    assert state["sourceStatuses"][-1]["pagesRead"] == 4


@pytest.mark.django_db
@pytest.mark.parametrize(
    "version,extra",
    [
        ("adaptive-evidence-v17", {}),
        (delivery_policy.FOCUSED, {"retryAfterMs": 30000}),
    ],
)
def test_old_schedule_and_retry_delay_are_preserved(version, extra):
    run, state, task = _thread(version)
    _page(run, state, task, "No research topic here.", **extra)
    assert task.status == "pending"
    assert bool(task.nextAttemptAt) == bool(extra)
