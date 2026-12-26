"""Offline coverage of the live workspace and its existing access boundary."""

import json
from datetime import timedelta

import pytest
import test_research_page_errors
from django.template.loader import render_to_string
from django.utils import timezone
from test_research_page_errors import awaiting_plan, command, create_run

from need2code.core import models as m
from need2code.research import ledger
from need2code.research.canvas import build_canvas_snapshot
from need2code.research.investigation_outcomes import _cost

pytestmark = pytest.mark.django_db
project = test_research_page_errors.project


def test_review_queries_before_approving_the_saved_plan(project, client):
    run = awaiting_plan(project)
    row = m.ResearchPlan.objects.get(runId=run)
    plan = json.loads(row.data)
    plan["tasks"].append(
        {
            **plan["tasks"][0],
            "kind": "extract",
            "url": "https://github.com/example/repo",
        }
    )
    row.data = json.dumps(plan)
    row.save()
    url = f"/projects/{project.pk}/research/{run.pk}"
    body = client.get(url).content.decode()
    review, editors = body.split("data-approve-plan")
    assert "Manual  imports" in review and "https://github.com/example/repo" in review
    assert "GitHub" in review and "允许的市场" in review and "英文" in review
    assert "data-structured-plan" in editors and "research-plan-json" in editors
    plan.update(projectMaterialsOnly=True, tasks=[], sourceIds=[])
    row.data = json.dumps(plan)
    row.save()
    body = client.get(url, HTTP_HX_REQUEST="true").content.decode()
    assert "仅用项目内已授权材料" in body and "已授权的记忆" not in body
    assert "Manual  imports" not in body


def test_inflight_then_expired_lease_does_not_offer_duplicate_actions(project, client):
    run = create_run(project)
    step = m.AgentStep.objects.create(
        runId=run,
        sequence=55,
        stage="planning",
        tool="research_planning",
        status="running",
        input='{"revision":1}',
    )
    state = json.loads(run.researchState)
    state["foregroundWork"] = {"stepId": step.pk}
    run.status = "running"
    run.researchState = json.dumps(state)
    run.leaseUntil = timezone.now() + timedelta(minutes=5)
    run.leaseToken = "synthetic-token"
    run.save()
    ledger.begin(
        ledger.Call(
            project.userId_id, run.pk, 1, run.leaseToken, "a" * 64, 0, "research_test"
        ),
        "b" * 64,
        {"endpoint": "https://example.invalid/v1", "model": "synthetic"},
    )
    url = f"/projects/{project.pk}/research/{run.pk}"
    response = client.get(url, HTTP_HX_REQUEST="true")
    assert response.status_code == 200
    active = response.context["live_status"]
    assert active["status"]["code"] == "running"
    content = response.content.decode()
    assert "正在请求 1" in content and "未知结果调用 0" in content
    assert "data-advance-form" not in content and "核对检查点并恢复" not in content
    run.leaseUntil = timezone.now() - timedelta(seconds=1)
    run.save(update_fields=["leaseUntil"])
    response = client.get(url)
    expired = response.context["live_status"]
    assert expired["status"]["code"] == "interrupted"
    assert active["content_version"] != expired["content_version"]
    content = response.content.decode()
    assert "正在请求 0" in content and "未知结果调用 1" in content
    assert "核对检查点并恢复" in content and "data-advance-form" not in content


@pytest.mark.parametrize("error", ["MODEL_HTTP_400", "MODEL_RECOVERY_TERMINAL_FAILURE"])
def test_nonreplayable_run_requires_explicit_cancellation(project, client, error):
    run = create_run(project)
    run.status, run.error = "failed", error
    run.save()
    page = f"/projects/{project.pk}/research/{run.pk}"
    create = f"/projects/{project.pk}/research/new"
    content = client.get(page).content.decode()
    assert "核对检查点并恢复" not in content and "取消当前研究并保留记录" in content
    assert create not in content and error in content
    run.refresh_from_db()
    assert run.status == "failed"
    response = client.post(page, command(run, action="cancel"), follow=True)
    assert create in response.content.decode()
    run.refresh_from_db()
    assert run.status == "cancelled" and run.error == error


def test_unpriced_ledger_preserves_attempt_count_and_localizes_status():
    event = {
        "execution_step_ids": ["step"],
        "execution_work_keys": ["work"],
        "event_id": "event",
        "coverage": "recorded",
    }
    data = {
        "usage_records": [
            {
                "id": "usage",
                "estimated_cost_usd": None,
                "input_tokens": 1,
                "output_tokens": 2,
                "duration_ms": 10,
            }
        ],
        "attempts": [
            {
                "id": "attempt",
                "kind": "model",
                "bound_step_ids": ["step"],
                "logical_task_key": "work",
                "usage_id": "usage",
            }
        ],
    }

    def body():
        return render_to_string(
            "research/trace_panel.html",
            {
                "section": "quality",
                "panel": {
                    "ledger": data,
                    "outcomes": {
                        "events": [
                            {
                                **event,
                                "outcome": "pending_verification",
                                "cost": _cost([event], data),
                            }
                        ]
                    },
                },
            },
        )

    content = body()
    assert "待核验" in content and "pending_verification" not in content
    assert "未定价 1" in content and "1 次调用" in content and "美元" not in content
    data["usage_records"][0]["estimated_cost_usd"] = 0.004
    assert "已计价 1" in body() and "0.004" in body()


def test_only_nonpublic_resolution_gets_specific_dns_advice(project, client):
    run = create_run(project)
    url = f"/projects/{project.pk}/research/{run.pk}"
    task = m.ResearchTask.objects.create(
        runId=run,
        revision=1,
        taskKey="t",
        status="failed",
        spec='{"sourceId":"web","query":"refund"}',
        result='{"status":"blocked","error":"Invalid public URL"}',
        error="Invalid public URL",
    )
    assert "data-source-dns-block" not in client.get(url).content.decode()
    task.error = "Source resolved to a non-public address"
    task.result = json.dumps({"status": "blocked", "error": task.error})
    task.save()
    content = client.get(url).content.decode()
    assert "1 项采集任务" in content and "代理的 DNS 设置" in content
    assert "不代表相关证据不存在" in content and "已拦截非公网地址" in content


def test_consecutive_calls_group_but_different_status_stays_separate(project, client):
    run = create_run(project)
    for index, status in enumerate(("completed", "completed", "failed"), start=16):
        m.AgentStep.objects.create(
            runId=run,
            sequence=index,
            stage="analyzing",
            tool="research_analysis",
            status=status,
            input='{"revision":1,"context":{"phase":"semantic"}}',
        )
    content = client.get(
        f"/projects/{project.pk}/research/{run.pk}/content/events"
    ).content.decode()
    assert content.count("data-activity-group") == 1
    assert "已完成 × 2" in content and "执行失败" in content


def test_canvas_only_links_visible_originals_and_matching_reviewed_quotes():
    data = {
        "plan": {"hypotheses": [{"id": "h", "question": "退款遗漏？"}]},
        "evidence": [
            {"id": "e", "text": "次日才发现两笔申请。", "hypothesisIds": ["h"]}
        ],
        "canvasSteps": [
            {
                "id": str(index),
                "phase": "semantic",
                "sequence": index,
                "status": "completed",
                "evidenceIds": ["e"],
                "hypothesisId": "h",
            }
            for index in (3, 9)
        ],
        "evaluation": {
            "scopes": [
                {
                    "hypothesis": {"id": "h"},
                    "reviewAccepted": True,
                    "observations": [
                        {
                            "citation": {"evidenceId": "e", "quote": "两笔申请"},
                            "statement": "可能存在延误",
                            "limitations": ["无订单总量"],
                        },
                        {
                            "citation": {"evidenceId": "e", "quote": "不在原文"},
                            "statement": "错误匹配",
                        },
                    ],
                }
            ]
        },
    }
    graph = build_canvas_snapshot({"research": data})
    nodes = {n["id"]: n for n in graph["nodes"]}
    assert nodes["step:3"]["label"] != nodes["step:9"]["label"]
    assert nodes["step:9"]["originalRefs"] == ["evidence:e"]
    assert "可能存在延误" in nodes["step:9"]["finding"]
    assert "无订单总量" in nodes["step:9"]["limitations"]
    assert "两笔申请" in nodes["step:9"]["basis"]
    assert "错误匹配" not in str(graph)
    data["evidence"][0]["metadata"] = {"excluded": True}
    blocked = str(build_canvas_snapshot({"research": data}))
    assert all(
        text not in blocked for text in ("两笔申请", "可能存在延误", "evidence:e")
    )
    data["contentBlock"] = "MEMORY_ACCESS_REVOKED"
    assert "退款遗漏" not in str(build_canvas_snapshot({"research": data}))
