"""Small, owner-checked status projection. Never loads evidence or call bodies."""

import json
import re
from types import SimpleNamespace

from django.db import transaction
from django.db.models import Exists, OuterRef
from django.db.models.expressions import RawSQL
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import AgentStep, ResearchPlan, ResearchTask, ValidationRun
from need2code.research.identity import bound_hash
from need2code.research.persistence import ResearchError

from .models import AgentRunJob

STATE_PATHS = (
    "revision",
    "planVersion",
    "foregroundProtocol",
    "orchestrationProtocol",
    "agentControl.wait.reason",
    "purged",
    "foregroundWork.stepId",
    "agentControl.pendingAction.candidate.kind",
    "contentBlock",
)

# A rejected HTTP 400 is durably recorded as non-retryable. Keep transient
# failures and the explicit provider-quota recovery path eligible for resume.
RESTART_ERRORS = {
    "MODEL_RECOVERY_TERMINAL_FAILURE",
    "MODEL_RECOVERY_PHYSICAL_BUDGET_EXHAUSTED",
    "MODEL_HTTP_400",
}


def runtime_error_message(code, language="zh"):
    """Explain bounded-session failures without implying new execution authority."""
    messages = (
        (
            {"MODEL_RECOVERY_TERMINAL_FAILURE"},
            "本次模型请求已终止，无法重放或继续重试。已保存的研究记录和调用账本仍可查看。",
            "This model request is final and cannot be replayed or retried. Saved research records and the call ledger remain available.",
        ),
        (
            {"MODEL_RECOVERY_PHYSICAL_BUDGET_EXHAUSTED"},
            "该请求的重试次数已用尽，无法从此检查点继续。已保存的记录仍可查看。",
            "This request has exhausted its retries. The checkpoint cannot continue. Saved records remain available.",
        ),
        (
            {"MODEL_HTTP_400"},
            "模型服务拒绝了本次请求（HTTP 400）。请检查模型、服务地址和请求格式是否兼容。原请求无法重试。",
            "The provider rejected this request (HTTP 400). Check the model, endpoint and request format for compatibility. This request cannot be retried.",
        ),
        (
            {"ANALYSIS_COVERAGE_MISMATCH"},
            "模型返回的已读片段清单与本次指定的原文片段不一致。本次分析未通过完整性检查，未提交相关结论。",
            "The passages reported as read did not match the assigned originals. The analysis failed the coverage check and its findings were not committed.",
        ),
        (
            {"REVIEW_ROLE_ESCALATION"},
            "引文核验将依据不足的材料标为支持或反对证据。系统已拦截这次判断，请核对原文和研究问题。",
            "The review assigned a supporting or opposing role without sufficient grounding. The judgment was blocked. Check the original and the research question.",
        ),
        (
            {
                "REVIEW_COVERAGE_MISMATCH",
                "QUOTE_LOCATOR_MISMATCH",
                "UNWITNESSED_REVIEW",
            },
            "引文核验未能完整对应原文或定位引用片段，本次判断未通过核验。请核对原文和引用范围。",
            "The citation review could not match all required passages. Check the originals and the quoted ranges.",
        ),
        (
            {"AGENT_CHOICE_NOT_PRIORITIZED"},
            "助手选择未对应当前优先证据缺口，结果未提交。请检查保存的调查依据后重试。",
            "The choice did not address a current priority evidence gap, so it was not committed. Review the saved investigation basis before retrying.",
        ),
        (
            {
                "AGENT_INVESTIGATION_CHANGED",
                "AGENT_INVESTIGATION_STALE",
                "AGENT_STRATEGY_CHANGED",
                "AGENT_CYCLE_CHANGED",
                "INVESTIGATION_PROGRESS_CHANGED",
            },
            "调查依据或已核验进展已变化。请检查当前研究计划、材料权限和保存的检查点。",
            "The investigation basis or verified progress changed. Review the current research plan, material access, and saved checkpoint.",
        ),
        (
            {"AGENT_SESSION_TURN_LIMIT"},
            "这位助手已达到模型轮次上限。会话已保存，请检查任务后再决定下一步。",
            "This agent reached its model-turn limit. The session is saved; review the task before choosing the next step.",
        ),
        (
            {"AGENT_SESSION_TOOL_LIMIT"},
            "这次工具回复超出了本会话的轮次或调用上限，没有被保留。恢复后会重新请求模型。",
            "This tool reply exceeded the session turn or call limit and was not kept. Resuming asks the model again.",
        ),
        (
            {"AGENT_TOOL_CONTRACT_CHANGED", "AGENT_RUNTIME_CHANGED"},
            "保存的工具或运行配置与当前版本不一致。请检查配置并核对保存的检查点。",
            "The saved tools or runtime configuration no longer match. Check the configuration and saved checkpoint.",
        ),
        (
            {
                "SUBAGENT_MESSAGES_UNAVAILABLE",
                "SUBAGENT_NOT_ACTIVE",
                "AGENT_SESSION_INACTIVE",
                "AGENT_SESSION_COMPLETED",
                "AGENT_MESSAGE_TARGET_INVALID",
            },
            "这项任务当前不能接收后续指令。请刷新检查任务状态和未发送的草稿。",
            "This task cannot receive follow-up instructions now. Refresh to review its status and any unsent draft.",
        ),
        (
            {"AGENT_SESSION_CHANGED", "AGENT_MESSAGE_CHANGED", "AGENT_TURN_CHANGED"},
            "助手会话已变化。请刷新检查当前任务和未发送的指令。",
            "The agent session changed. Refresh to review the current task and any unsent instructions.",
        ),
        (
            {"AGENT_MESSAGES_PENDING"},
            "仍有后续指令等待处理，当前结果尚未提交。请查看会话状态。",
            "Follow-up instructions are still pending, so the result has not been committed. Review the session status.",
        ),
        (
            {"AGENT_MESSAGE_LIMIT"},
            "待处理指令已达上限。请等待现有指令处理后再添加。",
            "The pending-instruction limit was reached. Let existing instructions be processed before adding more.",
        ),
        (
            {
                "MEMORY_ACCESS_REVOKED",
                "CONTEXT_REFERENCE_UNAVAILABLE",
                "CONTEXT_EVIDENCE_CHANGED",
                "CONTEXT_SCOPE_CHANGED",
                "WORKING_MEMORY_CHANGED",
                "CONTEXT_PROJECTION_CHANGED",
                "CONTEXT_PROJECTION_HISTORY_CHANGED",
                "CONTEXT_HISTORY_UNAVAILABLE",
                "QUALITY_SESSION_TARGET_CHANGED",
                "CONTEXT_RETRIEVAL_CHANGED",
                "INQUIRY_SCOPE_CHANGED",
                "INQUIRY_APPROVAL_CHANGED",
                "DERIVED_QUERY_PROOF_CHANGED",
            },
            "本轮材料或授权范围已变化。请检查当前材料权限和研究计划。",
            "The material or authorized scope changed. Review current material access and the research plan.",
        ),
        (
            {
                "WORKING_MEMORY_LIMIT",
                "WORKING_MEMORY_RESULT_LIMIT",
                "CONTEXT_CORPUS_LIMIT",
                "CONTEXT_PROJECTION_LIMIT",
            },
            "材料或历史记录超过本次读取上限。已保存内容仍保留，请缩小查询范围或检查被省略的记录后继续。",
            "Material or history exceeded this read limit. Saved records are retained; narrow the query or inspect omitted records before continuing.",
        ),
        (
            {"CONTEXT_PROJECTION_REQUIRED_TOO_LARGE"},
            "本次任务必须保留的上下文超过预算，不能继续压缩。请拆分调查任务，或在新研究中提高上下文预算后重试。",
            "Required context exceeds this task's budget and cannot be compacted further. Split the investigation, or increase the context budget in a new run before retrying.",
        ),
        (
            {"CONTEXT_SKILL_NOT_ALLOWED"},
            "请求的研究方法不在本轮允许范围内。请检查任务配置。",
            "The requested research skill is outside this turn's allowed scope. Review the task configuration.",
        ),
        (
            {
                "DERIVED_QUERY_BUDGET_EXHAUSTED",
                "MISSION_BUDGET_EXHAUSTED",
                "MISSION_LIMIT",
            },
            "本次批准的调查子额度已用尽。请查看已保存的调查结果；若需继续，修订计划并重新确认范围与额度。",
            "An approved investigation sub-limit was reached. Review saved findings; revise and approve the plan and limits to continue.",
        ),
        (
            {
                "DERIVED_QUERY_OUTSIDE_APPROVAL",
                "DERIVED_QUERY_REQUIRES_APPROVED_ENDPOINT",
                "MISSION_OUTSIDE_APPROVAL",
                "INQUIRY_APPROVAL_REQUIRED",
            },
            "这项调查超出当前已批准范围，未执行。请检查研究问题、来源与市场范围，必要时修订计划。",
            "This investigation is outside the approved scope and was not executed. Review questions, sources and markets, and revise the plan if needed.",
        ),
        (
            {
                "MISSION_CHANGED",
                "MISSION_FOLLOWUP_NOT_READY",
                "MISSION_ALREADY_ASSIGNED",
            },
            "调查任务状态已变化。请刷新当前任务与已保存发现，再安排后续调查。",
            "The investigation mission changed. Refresh its state and saved findings before scheduling follow-up work.",
        ),
        (
            {
                "EMBEDDING_TARGET_CHANGED",
                "EMBEDDING_DIMENSIONS_CHANGED",
                "EMBEDDING_INDEX_INVALID",
                "EMBEDDING_RECEIPT_CHANGED",
            },
            "向量服务或检索索引已变化。请检查独立检索设置；旧索引不可继续使用，检索记录会标明实际模式与覆盖。",
            "The embedding service or index changed. Check retrieval settings; the old index cannot be reused. Retrieval records show the actual mode and coverage.",
        ),
    )
    for codes, chinese, english in messages:
        if code in codes:
            return english if language == "en" else chinese
    if isinstance(code, str) and code.startswith("CAPABILITY_"):
        return (
            "The capability evaluation could not complete under the current configuration. Check the local evaluation settings and saved diagnostics; no research authority was expanded."
            if language == "en"
            else "能力评测未能按当前配置完成。请检查本地评测设置和已保存诊断；研究授权范围没有扩大。"
        )
    return None


def present(code, language="zh"):
    values = {
        "completed": (
            "研究已完成",
            "Research complete",
            "已保存报告和历史记录。",
            "The report and history are saved.",
            "查看报告",
            "View report",
            False,
        ),
        "cancelled": (
            "研究已取消",
            "Research cancelled",
            "已停止后续执行，保存的历史仍可查看。",
            "Further execution has stopped; saved history remains available.",
            "查看记录",
            "View history",
            False,
        ),
        "purged": (
            "相关材料已清除",
            "Related material removed",
            "依赖这些材料的正文不可再读取。",
            "Content depending on these materials is no longer available.",
            "返回项目",
            "Return to project",
            False,
        ),
        "clarifying": (
            "等待补充信息",
            "Waiting for clarification",
            "请回答研究问题，保存后继续。",
            "Answer the research questions to continue.",
            "补充信息",
            "Provide answers",
            True,
        ),
        "awaiting_plan": (
            "等待确认计划",
            "Waiting for plan approval",
            "检查研究范围和来源后确认计划。",
            "Review the research scope and sources before approving the plan.",
            "检查并确认计划",
            "Review and approve plan",
            True,
        ),
        "awaiting_approval": (
            "等待确认报告",
            "Waiting for report approval",
            "请检查证据和报告，再选择下一步。",
            "Review the evidence and report, then choose the next step.",
            "检查报告",
            "Review report",
            True,
        ),
        "budget_exhausted": (
            "研究配额已用尽",
            "Research quota reached",
            "提高累计配额后可继续；已记录的用量会保留。",
            "Raise the cumulative quota to continue; recorded usage is retained.",
            "提高配额",
            "Raise quota",
            True,
        ),
        "step_limit": (
            "后台步骤上限已到",
            "Worker step limit reached",
            "检查保存进度后提高累计步骤上限并排队。",
            "Review saved progress, then raise the cumulative step limit and queue the run.",
            "提高步骤上限",
            "Raise step limit",
            True,
        ),
        "user_input": (
            "等待原始材料",
            "Waiting for original material",
            "补充原始观察或材料后，确认创建新研究版本。",
            "Add original observations or material and confirm a new revision.",
            "补充材料",
            "Add material",
            True,
        ),
        "plan_revision": (
            "等待确认重新规划",
            "Waiting for replanning confirmation",
            "确认新修订后会提出新计划，仍需再次审批。",
            "A new revision will propose a plan that still requires your approval.",
            "确认新修订",
            "Confirm new revision",
            True,
        ),
        "source_delay": (
            "等待来源重试时间",
            "Waiting for source retry",
            "到期后自动继续等待中的任务，不消耗等待步骤。",
            "Pending work resumes when due; waiting does not consume steps.",
            "查看保存进度",
            "View saved progress",
            False,
        ),
        "offline": (
            "已排队，等待后台服务",
            "Queued; waiting for a worker",
            "暂未检测到在线后台进程。启动后台服务后可继续。",
            "No recent worker heartbeat was detected. Start the worker service to continue.",
            "检查后台服务",
            "Check worker service",
            True,
        ),
        "degraded": (
            "后台服务正在恢复",
            "Worker service recovering",
            "检测到暂时的调度问题，后台正在有限退避；研究调用不会自动重试。",
            "A temporary scheduling issue is backing off. Research calls are not retried automatically.",
            "查看保存进度",
            "View saved progress",
            False,
        ),
        "queued": (
            "已排队",
            "Queued",
            "后台服务会领取可执行的下一步。",
            "A worker will claim the next eligible step.",
            "查看保存进度",
            "View saved progress",
            False,
        ),
        "running": (
            "正在研究",
            "Research in progress",
            "当前步骤完成后会保存结果，并在需要确认时暂停。",
            "The current step will save its result and stop when your input is needed.",
            "查看进度",
            "View progress",
            False,
        ),
        "foreground": (
            "由当前页面推进",
            "Advancing in this page",
            "保持页面可见即可继续；隐藏或关闭后停止发起新步骤。",
            "Keep this page visible to continue. Hiding or closing it stops new steps.",
            "打开研究页面",
            "Open research",
            False,
        ),
        "legacy_read_only": (
            "历史研究只读",
            "Historical research is read-only",
            "可查看已保存的内容；此版本不会自动继续执行。",
            "Saved content is available; this version does not advance automatically.",
            "查看保存记录",
            "View saved history",
            False,
        ),
        "paused": (
            "研究已暂停",
            "Research paused",
            "检查保存进度后可显式恢复。",
            "Review saved progress before explicitly resuming.",
            "检查并恢复",
            "Review and resume",
            True,
        ),
        "interrupted": (
            "执行已中断，需要处理",
            "Execution interrupted; attention needed",
            "先检查保存进度。恢复会核验冻结请求；结果未知的调用仍计入用量。",
            "Review saved progress first. Resume verifies frozen work; unknown calls still count as usage.",
            "检查并恢复",
            "Review and resume",
            True,
        ),
        "blocked": (
            "研究内容需要处理",
            "Research content needs attention",
            "检查提示并处理材料或核验问题后再继续。",
            "Review the notice and resolve material or verification issues before continuing.",
            "查看提示",
            "Review notice",
            True,
        ),
    }
    title_zh, title_en, message_zh, message_en, action_zh, action_en, attention = (
        values[code]
    )
    english = language == "en"
    return {
        "code": code,
        "title": title_en if english else title_zh,
        "message": message_en if english else message_zh,
        "action_label": action_en if english else action_zh,
        "attention": attention,
    }


def _diagnostic(value):
    return (
        value
        if isinstance(value, str) and re.fullmatch(r"[A-Z][A-Z0-9_]{0,127}", value)
        else None
    )


def _status_query(query):
    """The same scalar checkpoint/step projection backs detail and project cards."""
    paths = ",".join("'$." + path + "'" for path in STATE_PATHS)
    return query.annotate(
        checkpoint=RawSQL(
            f"CASE WHEN json_valid(researchState) THEN json_extract(researchState,{paths}) ELSE NULL END",
            [],
        ),
        frozen_step=RawSQL(
            'CASE WHEN json_valid("ValidationRun".researchState) THEN '
            "json_extract(\"ValidationRun\".researchState, '$.foregroundWork.stepId') END",
            [],
        ),
    ).annotate(
        frozen_interrupted=Exists(
            AgentStep.objects.filter(
                runId_id=OuterRef("pk"),
                pk=OuterRef("frozen_step"),
                status__in=("running", "failed", "interrupted"),
            )
        )
    )


def _foreground_due(owner, rows, states, jobs, now):
    """Batch source readiness using only approved-plan/task scheduling metadata."""
    from need2code.research.agent_actions import _ready_tasks

    eligible = {
        row["id"]: states[row["id"]]
        for row in rows
        if row["id"] in states
        and row["id"] not in jobs
        and row["status"] == "running"
        and row["engineVersion"] == 3
        and row["currentStage"] == "executing"
        and states[row["id"]]["orchestrationProtocol"] == "research-agent-v1"
        and not states[row["id"]]["foregroundWork.stepId"]
        and not states[row["id"]]["agentControl.pendingAction.candidate.kind"]
        and type(states[row["id"]]["revision"]) is int
        and states[row["id"]]["revision"] > 0
        and type(states[row["id"]]["planVersion"]) is int
        and states[row["id"]]["planVersion"] > 0
    }
    if not eligible:
        return {}
    approved_sources = {}
    for plan in (
        ResearchPlan.objects.filter(
            runId_id__in=eligible,
            revision__in={state["revision"] for state in eligible.values()},
            version__in={state["planVersion"] for state in eligible.values()},
            approvedAt__isnull=False,
        )
        .annotate(
            source_ids=RawSQL(
                "CASE WHEN json_valid(data) THEN json_extract(data, '$.sourceIds') END",
                [],
            )
        )
        .values("runId_id", "revision", "version", "source_ids")
    ):
        state = eligible[plan["runId_id"]]
        if (plan["revision"], plan["version"]) != (
            state["revision"],
            state["planVersion"],
        ):
            continue
        try:
            sources = json.loads(plan["source_ids"] or "null")
        except (TypeError, ValueError):
            continue
        if isinstance(sources, list) and all(isinstance(item, str) for item in sources):
            approved_sources[plan["runId_id"]] = set(sources)
    if not approved_sources:
        return {}
    pending, running = [], set()
    for task in (
        ResearchTask.objects.filter(
            runId_id__in=approved_sources,
            revision__in={eligible[run_id]["revision"] for run_id in approved_sources},
            status__in=("pending", "running"),
        )
        .annotate(
            selection=RawSQL(
                "CASE WHEN json_valid(spec) THEN json_extract(spec, '$.sourceId', '$.kind') END",
                [],
            ),
            configured_urls=RawSQL(
                "CASE WHEN json_valid(spec) THEN COALESCE(json_array_length(spec, '$.urls'), 0) > 0 ELSE 0 END",
                [],
            ),
        )
        .values(
            "id",
            "runId_id",
            "revision",
            "status",
            "nextAttemptAt",
            "selection",
            "configured_urls",
        )
    ):
        run_id = task["runId_id"]
        if task["revision"] != eligible[run_id]["revision"]:
            continue
        if task["status"] == "running":
            running.add(run_id)
            continue
        if not task["selection"]:
            continue
        source, kind = json.loads(task["selection"])
        if (
            not isinstance(source, str)
            or source not in approved_sources[run_id]
            or not isinstance(kind, str)
            or kind not in {"discover", "extract"}
        ):
            continue
        pending.append(
            SimpleNamespace(
                pk=task["id"],
                run_id=run_id,
                nextAttemptAt=task["nextAttemptAt"],
                spec=json.dumps(
                    {
                        "sourceId": source,
                        "kind": kind,
                        "urls": [True] if task["configured_urls"] else [],
                    }
                ),
            )
        )
    # Reuse the action enumerator's exact capability/registered-URL rules. One
    # owner-wide call avoids repeating readiness queries for every project.
    owner_context = SimpleNamespace(projectId=SimpleNamespace(userId_id=owner))
    due_by_run: dict[str, list] = {}
    for task in _ready_tasks(owner_context, pending):
        due_by_run.setdefault(task.run_id, []).append(task.nextAttemptAt)
    return {
        run_id: min(dates)
        for run_id, dates in due_by_run.items()
        if run_id not in running and all(due and due > now for due in dates)
    }


def _runtime(row, job, due, now):
    expired = bool(row["leaseUntil"] and row["leaseUntil"] <= now)
    interrupted = bool(
        (row["frozen_interrupted"] and (not row["leaseUntil"] or expired))
        or job
        and (
            job["status"] in {"interrupted", "failed"}
            or job["status"] == "running"
            and job["claim_until"]
            and job["claim_until"] <= now
        )
    )
    wake_at = (
        job["available_at"]
        if job and job["status"] == "queued" and job["available_at"] > now
        else due
    )
    return wake_at, expired, interrupted


def read(owner, project_id, run_id, *, language="zh", worker_health=None):
    from . import health, read_versions

    with transaction.atomic():
        # JSON1 returns only the scalar projection, never the potentially large
        # frozen request, conversation, report or model configuration.
        row = (
            _status_query(
                ValidationRun.objects.filter(
                    pk=run_id, projectId_id=project_id, projectId__userId_id=owner
                )
            )
            .values(
                "id",
                "status",
                "currentStage",
                "engineVersion",
                "updatedAt",
                "error",
                "leaseUntil",
                "checkpoint",
                "frozen_interrupted",
            )
            .first()
        )
        if row is None:
            raise ResearchError("NOT_FOUND", 404)
        if row["checkpoint"] is None:
            raise ResearchError("INVALID_CHECKPOINT")
        state = dict(zip(STATE_PATHS, json.loads(row["checkpoint"]), strict=True))
        job = (
            AgentRunJob.objects.filter(run_id=run_id)
            .values(
                "id",
                "status",
                "steps",
                "step_limit",
                "error",
                "available_at",
                "claim_until",
            )
            .first()
        )
        worker_health = health.summary() if worker_health is None else worker_health
        content_epoch, access_epoch = read_versions.versions(owner, run_id)
        if content_epoch <= 0 or access_epoch <= 0:
            # A missing generation cannot safely authorize reuse of cached bodies.
            # Never repair clocks on GET: clients must discard protected content.
            raise ResearchError("READ_VERSION_UNAVAILABLE", 410)
        now = timezone.now()
        due = _foreground_due(
            owner, [row], {run_id: state}, {run_id: job} if job else {}, now
        )
        wake_at, expired, interrupted = _runtime(row, job, due.get(run_id), now)
        display = display_for(
            row,
            state,
            job,
            worker_health,
            now,
            language=language,
            wake_at=wake_at,
            interrupted=interrupted,
        )
        access_token = bound_hash([owner, project_id, run_id, access_epoch])
        token = bound_hash(
            [
                owner,
                project_id,
                run_id,
                content_epoch,
                access_epoch,
                iso_milliseconds(row["updatedAt"]),
                {key: str(value) for key, value in job.items()} if job else None,
                bool(wake_at),
                expired,
                interrupted,
            ]
        )
        return {
            "content_version": token,
            "access_version": access_token,
            "status": display,
            "worker": worker_health,
            "poll_ms": 2000
            if job and job["status"] in {"queued", "running"}
            else 10000,
            "refresh_at": iso_milliseconds(wake_at) if wake_at else None,
            "revision": state["revision"],
            "run_status": row["status"],
            "execution_mode": "worker" if job else "foreground",
        }


def display_for(
    row,
    state,
    job,
    worker_health,
    now,
    *,
    language="zh",
    wake_at=None,
    interrupted=False,
):
    status = row["status"]
    wait = state["agentControl.wait.reason"]
    if state["purged"]:
        code = "purged"
    elif row["engineVersion"] < 3 and status not in {"completed", "cancelled"}:
        code = "legacy_read_only"
    elif status in {
        "completed",
        "cancelled",
        "clarifying",
        "awaiting_plan",
        "awaiting_approval",
    }:
        code = status
    elif state["contentBlock"]:
        code = "blocked"
    elif status == "paused":
        code = (
            wait
            if wait in {"budget_exhausted", "user_input", "plan_revision"}
            else "paused"
        )
    elif status == "failed" or interrupted:
        code = "interrupted"
    elif job and job["error"] == "AGENT_STEP_LIMIT_REACHED":
        code = "step_limit"
    elif wake_at:
        code = "source_delay"
    elif job and job["status"] == "queued":
        code = {"offline": "offline", "degraded": "degraded"}.get(
            worker_health["availability"], "queued"
        )
    elif status == "running" and row.get("leaseUntil") and row["leaseUntil"] > now:
        code = "running"
    else:
        code = "running" if job else "foreground" if status == "running" else "paused"
    display = present(code, language)
    display["diagnostic"] = _diagnostic(row["error"]) or _diagnostic(
        job["error"] if job else None
    )
    explanation = runtime_error_message(display["diagnostic"], language)
    if explanation and code in {"paused", "interrupted", "blocked"}:
        display["message"] = explanation
        if display["diagnostic"] in RESTART_ERRORS:
            display["restart_required"] = True
            display["action_label"] = (
                "Cancel this run before starting a new one in this project"
                if language == "en"
                else "先取消当前研究，再在此项目中发起新研究"
            )
    return display


def list_summaries(owner, run_ids, *, language="zh"):
    """Batch the project list's state, without evidence, history or N+1 reads."""
    from . import health

    rows = list(
        _status_query(
            ValidationRun.objects.filter(pk__in=run_ids, projectId__userId_id=owner)
        ).values(
            "id",
            "projectId_id",
            "status",
            "error",
            "checkpoint",
            "leaseUntil",
            "currentStage",
            "engineVersion",
            "frozen_interrupted",
        )
    )
    jobs = {
        row["run_id"]: row
        for row in AgentRunJob.objects.filter(
            run_id__in=[row["id"] for row in rows]
        ).values("run_id", "status", "error", "available_at", "claim_until")
    }
    worker_health, now = health.summary(), timezone.now()
    states = {
        row["id"]: dict(zip(STATE_PATHS, json.loads(row["checkpoint"]), strict=True))
        for row in rows
        if row["checkpoint"] is not None
    }
    due = _foreground_due(owner, rows, states, jobs, now)
    result = {}
    for row in rows:
        if row["checkpoint"] is None:
            result[row["id"]] = present("blocked", language)
            continue
        state = states[row["id"]]
        job = jobs.get(row["id"])
        wake_at, _expired, interrupted = _runtime(row, job, due.get(row["id"]), now)
        result[row["id"]] = display_for(
            row,
            state,
            job,
            worker_health,
            now,
            language=language,
            wake_at=wake_at,
            interrupted=interrupted,
        )
    return result
