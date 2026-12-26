"""Read-only graph of observed research work, never a predicted workflow.

The input is the owner-authorized projection from ``reads.run_detail``. The
canvas does not query around its content checks or manufacture a numerical
verdict. Sequence edges describe execution order; data edges require an actual
saved task/material reference.
"""

import json
import math
from collections import Counter, defaultdict
from urllib.parse import urlsplit
from uuid import UUID

from need2code.sources.catalog import source_catalog

from .evidence_coverage import evidence_coverage

TOOL_LABELS = {
    "research_state": ("查看状态", "Read state"),
    "research_find_evidence": ("查找证据", "Find evidence"),
    "research_read_evidence": ("读取证据", "Read evidence"),
    "research_list_skills": ("列出技能", "List skills"),
    "research_read_skill": ("读取技能", "Read skill"),
    "research_read_working_memory": ("读取工作记忆", "Read working memory"),
    "research_read_history": ("查阅历史", "Read history"),
    "research_list_subagents": ("查看研究助手", "List assistants"),
    "research_message_subagent": ("联系研究助手", "Message assistant"),
    "research_collect_page": ("采集页面", "Collect page"),
}


def _object(value):
    return value if isinstance(value, dict) else {}


def _items(value):
    return value if isinstance(value, list) else []


def _text(value, limit=1200):
    return value[:limit] if isinstance(value, str) else ""


def _number(value):
    return (
        value
        if isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
        else None
    )


def _url(value):
    value = _text(value, 4096)
    try:
        parsed = urlsplit(value)
        if (
            parsed.scheme in ("http", "https")
            and parsed.hostname
            and not parsed.username
            and not parsed.password
        ):
            return value
    except ValueError:
        pass
    return ""


def saved_step_metadata(rows, revision, evidence_ids, task_ids, hypothesis_ids=()):
    """Whitelist metadata from frozen work, never expose prompts or responses.

    A step without an explicit matching revision cannot safely be attributed
    to the current research. Unknown legacy checkpoints remain in their
    existing historical views, instead of being guessed into this graph.
    """
    from .session_store import MESSAGE_TOOL, SESSION_TOOL, TURN_TOOL

    result = []
    links = {}
    for row in rows:
        if row.__dict__.get("tool") in (SESSION_TOOL, TURN_TOOL, MESSAGE_TOOL):
            continue
        try:
            work = _object(json.loads(row.input))
        except (TypeError, ValueError):
            continue
        if type(work.get("revision")) is not int or work["revision"] != revision:
            continue
        context = _object(work.get("context"))
        candidates = [context.get("material")]
        for value in (
            context.get("materials"),
            context.get("evidence"),
            _object(context.get("inputs")).get("evidence"),
            _object(work.get("source")).get("evidence"),
        ):
            candidates.extend(_items(value))
        refs = [_object(item).get("id") for item in candidates]
        refs.extend(_items(context.get("evidenceIds")))
        refs.extend(_items(_object(context.get("claim")).get("evidenceIds")))
        refs.append(_object(context.get("work")).get("evidenceId"))
        refs = sorted(
            {ref for ref in refs if isinstance(ref, str) and ref in evidence_ids}
        )
        task_id = context.get("taskId") or work.get("taskId")
        hypothesis_id = context.get("hypothesisId")
        session = row.__dict__.get("session")
        action = {
            "research_agent_decision": "agent_decision",
            "research_request_input": "request_input",
            "research_propose_revision": "propose_revision",
        }.get(row.__dict__.get("tool"))
        result.append(
            {
                "id": row.pk,
                "sequence": row.sequence,
                "stage": row.stage,
                "status": row.status,
                "phase": action or _text(context.get("phase") or work.get("kind"), 100),
                **({"session": session} if session else {}),
                **({"hasAction": True} if work.get("hasAction") else {}),
                "attempt": max(1, row.retryCount + 1),
                "taskId": task_id
                if isinstance(task_id, str) and task_id in task_ids
                else None,
                "evidenceIds": refs,
                **(
                    {"hypothesisId": hypothesis_id}
                    if isinstance(hypothesis_id, str)
                    and hypothesis_id in hypothesis_ids
                    else {}
                ),
                **(
                    {"round": context["round"]}
                    if type(context.get("round")) is int
                    else {}
                ),
            }
        )
        # Retain only the identifiers needed for a second-pass parent check.
        # The caller loads runId_id with the other scalar columns. Reading the
        # instance dictionary avoids a deferred query for each historical row.
        stored_run = row.__dict__.get("runId_id", work.get("runId"))
        links[row.pk] = {
            "runId": work.get("runId")
            if isinstance(stored_run, str) and stored_run == work.get("runId")
            else None,
            "sequence": row.sequence,
            "protocol": context.get("protocol"),
            "parentStepId": context.get("parentStepId"),
            "batchId": context.get("batchId"),
            "delegation": {
                key: _object(work.get("delegation")).get(key)
                for key in ("protocol", "parentStepId", "batchId", "index")
            },
        }
    parents = {}
    for step_id, link in links.items():
        batch_id = link["batchId"]
        if (
            link["protocol"]
            in {"research-parallel-v1", "research-question-parallel-v1"}
            and link["parentStepId"] == step_id
            and link["runId"]
            and isinstance(batch_id, str)
        ):
            try:
                UUID(batch_id)
            except (ValueError, AttributeError):
                continue
            parents[step_id] = link
    children: dict[str, list[tuple[dict, int]]] = {}
    for item in result:
        link = links[item["id"]]
        delegation = link["delegation"]
        parent_id = delegation["parentStepId"]
        parent = parents.get(parent_id) if isinstance(parent_id, str) else None
        if (
            parent
            and delegation["protocol"] == "research-subagent-v1"
            and link["runId"] == parent["runId"]
            and delegation["batchId"] == parent["batchId"]
            and type(delegation["index"]) is int
            and 0 <= delegation["index"] < 4
            and link["sequence"] > parent["sequence"]
        ):
            children.setdefault(parent_id, []).append((item, delegation["index"]))
        if item["id"] in parents:
            item.update(batchId=parents[item["id"]]["batchId"], phase="parallel")
    for parent_id, group in children.items():
        if len(group) > 4 or len({index for _, index in group}) != len(group):
            continue
        for item, _ in group:
            item.update(parentStepId=parent_id, batchId=parents[parent_id]["batchId"])
    return result


def build_canvas_snapshot(run, language="zh"):
    """Project saved work into stable node identities for incremental updates."""
    english = language == "en"

    def tr(zh, en):
        return en if english else zh

    stages = {
        "clarifying": tr("澄清研究目标", "Clarify the objective"),
        "planning": tr("制定研究计划", "Research planning"),
        "executing": tr("采集来源材料", "Source collection"),
        "analyzing": tr("分析证据", "Evidence analysis"),
        "evaluating": tr("评估研究结论", "Research evaluation"),
        "replanning": tr("调整研究计划", "Research replanning"),
        "reporting": tr("整理研究报告", "Research reporting"),
        "experiment_design": tr("设计验证实验", "Experiment design"),
        "generating": tr("生成交付材料", "Generate documents"),
        "handoff": tr("生成交付材料", "Generate documents"),
    }
    phases = {
        "agent_decision": tr("选择下一步行动", "Choose next action"),
        "request_input": tr("请求补充原始材料", "Request original material"),
        "propose_revision": tr("提出计划修订", "Propose a revised plan"),
        "parallel": tr("并行研究任务", "Parallel research tasks"),
        "analysis": tr("提取证据信号", "Extract evidence signals"),
        "semantic": tr("检查语义依据", "Review semantic grounding"),
        "semantic_review": tr("检查语义依据", "Review semantic grounding"),
        "fidelity": tr("核对原文引用", "Check original quotations"),
        "quote_fidelity": tr("核对原文引用", "Check original quotations"),
        "report": tr("整理研究报告", "Research reporting"),
        "artifact_review": tr("审核交付材料", "Review generated documents"),
        "artifacts": tr("生成交付材料", "Generate documents"),
        "registered_experiment_handoff": tr(
            "整理实验交付材料", "Prepare experiment documents"
        ),
    }
    status_labels = {
        "succeeded": tr("已保存", "Saved"),
        "running": tr("处理中", "Processing"),
        "queued": tr("等待执行", "Queued"),
        "failed": tr("需要处理", "Needs attention"),
        "paused": tr("已暂停", "Paused"),
        "cancelled": tr("已取消", "Cancelled"),
        "waiting": tr("等待确认", "Awaiting input"),
    }

    def state(value):
        if value in (
            "completed",
            "succeeded",
            "success",
            "available",
            "partial",
            "empty",
        ):
            return "succeeded"
        if value in ("pending", "queued", "ready"):
            return "queued"
        if value in ("running", "retrying", "paused", "cancelled"):
            return value
        if value in ("failed", "interrupted", "blocked"):
            return "failed"
        return "waiting"

    def execution_state(value):
        if value in (
            "running",
            "pending",
            "queued",
            "response_saved",
            "interrupted",
        ) and run.get("status") in ("paused", "cancelled"):
            return run["status"]
        return state(value)

    research = _object(run.get("research"))
    revision = research.get("revision", 1)
    snapshot = {
        "runId": _text(run.get("id"), 200),
        "revision": revision,
        "updatedAt": _text(run.get("updated_at"), 100),
        "status": _text(run.get("status"), 100),
        "completed": run.get("status") == "completed",
        "nodes": [],
        "edges": [],
        "result": None,
        "questions": [],
    }
    nodes, edges = snapshot["nodes"], snapshot["edges"]
    known, edge_ids = {}, set()

    def add(node_id, kind, label, status="succeeded", **extra):
        if node_id in known:
            return
        known[node_id] = {
            "id": node_id,
            "kind": kind,
            "label": label,
            "status": status,
            "detail": status_labels.get(status, status),
            **extra,
        }
        nodes.append(known[node_id])

    def connect(source, target, relation="data"):
        edge_id = f"{source}>{target}:{relation}"
        if (
            source == target
            or source not in known
            or target not in known
            or edge_id in edge_ids
        ):
            return
        edge_ids.add(edge_id)
        edges.append(
            {
                "id": edge_id,
                "from": source,
                "to": target,
                "relation": relation,
                "label": {
                    "sequence": tr("执行顺序", "Execution order"),
                    "delegation": tr("委派任务", "Delegated task"),
                }.get(relation, tr("已保存关联", "Saved reference")),
            }
        )

    add(
        "idea",
        "idea",
        _text(run.get("objective"), 240) or tr("研究目标", "Research objective"),
    )
    # The same boundary applies even if a caller accidentally leaves stale
    # payloads in a purged/content-blocked response.
    if research.get("purged") or research.get("contentBlock"):
        snapshot["contentBlocked"] = True
        return snapshot

    snapshot["questions"] = [
        {"id": item["id"], "question": _text(item.get("question"), 160)}
        for item in map(
            _object, _items(_object(research.get("plan")).get("hypotheses"))
        )
        if isinstance(item.get("id"), str)
    ]
    questions = {item["id"]: item["question"] for item in snapshot["questions"]}
    catalog = {item["id"]: item["name"] for item in source_catalog()}
    catalog.update(
        manual=tr("项目材料", "Project material"),
        survey=tr("问卷回复", "Survey response"),
        web=tr("公开网页", "Public web pages"),
    )

    def source_name(source_id):
        return catalog.get(source_id, source_id) or tr(
            "来源待标注", "Unspecified source"
        )

    tasks = [_object(item) for item in _items(research.get("tasks"))]
    evidence = [
        _object(item)
        for item in _items(research.get("evidence"))
        if not any(
            _object(_object(item).get("metadata")).get(flag)
            for flag in ("excluded", "deleted", "superseded")
        )
        and not _object(item).get("purged")
        and _object(item).get("kind") != "excluded"
    ]
    snapshot["window"] = {
        "omitted_tasks": max(0, len(tasks) - 40),
        "omitted_evidence": max(0, len(evidence) - 80),
        "earlier_steps": _object(research.get("canvasWindow")).get(
            "has_earlier", False
        ),
    }
    snapshot["counts"] = {"evidence": len(evidence), "tasks": len(tasks)}
    tasks, evidence = tasks[-40:], evidence[-80:]
    hypothesis_refs = {
        item.get("id"): _items(item.get("hypothesisIds")) for item in evidence
    }
    task_ids, evidence_ids = {}, {}
    material_tasks: dict[tuple[str, ...], set[str]] = {}
    referenced_tasks: dict[str, set[str]] = {}

    def material_key(item):
        values = tuple(item.get(key) for key in ("sourceId", "url", "kind", "text"))
        return (
            values
            if all(isinstance(value, str) for value in values) and values[-1]
            else None
        )

    for index, task in enumerate(tasks):
        raw_id = _text(task.get("id"), 200)
        if not raw_id:
            continue
        node_id = "task:" + raw_id
        task_ids[raw_id] = node_id
        source = source_name(_text(task.get("sourceId"), 200))
        kind = _text(task.get("kind"), 100)
        label = _text(task.get("query") or task.get("title"), 160) or {
            "discover": tr("检索讨论与材料", "Discover source material"),
            "extract": tr("读取原始材料", "Read original material"),
        }.get(kind, kind or tr("来源任务", "Source task"))
        attempts = task.get("attempts", 0)
        add(
            node_id,
            "retrieval",
            label,
            execution_state(task.get("status")),
            source=source,
            ref=f"T{index + 1 + snapshot['window']['omitted_tasks']:02}",
            attempt=max(1, attempts) if type(attempts) is int else 1,
            url=_url(task.get("url")),
            input=_text(task.get("query")) or _url(task.get("url")),
            basis=_text(task.get("rationale"), 300),
            round=task.get("round"),
            hypothesisIds=_items(task.get("hypothesisIds")),
        )
        connect("idea", node_id)
        if task.get("nonPublicResolution"):
            known[node_id].update(
                output=tr("已拦截非公网地址", "Non-public address blocked"),
                limitations=tr(
                    "此请求未能获取公网原文，不能据此判断证据是否存在。",
                    "No original could be retrieved by this request. This does not establish an absence of evidence.",
                ),
            )
        response = _object(task.get("result"))
        references = list(_items(response.get("evidenceIds")))
        records = [_object(value) for value in _items(response.get("evidence"))]
        references.extend(record.get("id") for record in records)
        for reference in references:
            if isinstance(reference, str):
                referenced_tasks.setdefault(reference, set()).add(node_id)
        records.extend(
            {
                "sourceId": candidate.get("sourceId"),
                "url": candidate.get("url"),
                "kind": "search_snippet",
                "text": candidate.get("snippet"),
            }
            for candidate in map(_object, _items(response.get("candidates")))
        )
        for record in records:
            key = material_key(record)
            if key:
                material_tasks.setdefault(key, set()).add(node_id)

    linked_materials = defaultdict(list)
    material_index = {}
    for index, item in enumerate(evidence):
        raw_id = _text(item.get("id"), 200)
        if not raw_id:
            continue
        node_id = "evidence:" + raw_id
        evidence_ids[raw_id] = node_id
        material_index[raw_id] = item
        source = source_name(_text(item.get("sourceId"), 200))
        original = _text(item.get("text"), 260)
        add(
            node_id,
            "evidence",
            _text(item.get("title"), 180) or original.strip()[:40] or source,
            source=source,
            ref=f"E{index + 1 + snapshot['window']['omitted_evidence']:02}",
            snippet=original,
            originalRefs=[node_id],
            limitations=tr(
                "仅有检索摘要，不能作为原文证据。",
                "Only a search snippet is available. It is not an original source.",
            )
            if item.get("kind") == "search_snippet"
            else "",
            output=tr(
                "已保存检索摘要，需读取原文", "Search snippet saved. Original required."
            )
            if item.get("kind") == "search_snippet"
            else tr(
                "已收录材料，可对照原文核验",
                "Material saved for comparison with the original",
            ),
            url=_url(item.get("url")),
            hypothesisIds=_items(item.get("hypothesisIds")),
        )
        # Material associations come from the task's saved response, not just
        # a matching platform name or a guessed temporal neighbour.
        parents = referenced_tasks.get(raw_id, set()) | material_tasks.get(
            material_key(item), set()
        )
        for task_node in sorted(parents):
            connect(task_node, node_id)
            linked_materials[task_node].append(node_id)

    for task_node in task_ids.values():
        matched = linked_materials[task_node]
        task_node_data = known[task_node]
        if matched:
            task_node_data["originalRefs"] = matched[:4]
            task_node_data["output"] = tr(
                f"当前画布可核对 {len(matched)} 条关联材料",
                f"{len(matched)} linked materials visible on this canvas",
            )
        elif task_node_data["status"] == "succeeded":
            task_node_data["output"] = tr(
                "已执行，当前画布未找到关联材料",
                "Completed. No linked materials in the visible window.",
            )

    # Only show observations from accepted evaluation scopes that still match
    # currently readable text and a question bound to that source. Never use
    # the raw step response, stored prompt, or an old snapshot as an original.
    observations: dict[str, list[dict]] = defaultdict(list)
    evaluation = _object(research.get("evaluation"))
    for scope in map(_object, _items(evaluation.get("scopes"))):
        if scope.get("reviewAccepted") is not True:
            continue
        question_id = _object(scope.get("hypothesis")).get("id")
        if not isinstance(question_id, str) or question_id not in questions:
            continue
        for finding in map(_object, _items(scope.get("observations"))):
            citation = _object(finding.get("citation"))
            key = _text(citation.get("evidenceId"), 200)
            material = material_index.get(key)
            quote = citation.get("quote")
            statement = _text(finding.get("statement"), 220)
            if (
                material
                and material.get("kind") != "search_snippet"
                and question_id in _items(material.get("hypothesisIds"))
                and isinstance(quote, str)
                and quote.strip()
                and isinstance(material.get("text"), str)
                and quote in material["text"]
                and statement
                and len(observations[key]) < 4
            ):
                observations[key].append(
                    {
                        "question": question_id,
                        "finding": statement,
                        "basis": quote[:150],
                        "citationRef": evidence_ids[key],
                        "citationStart": citation.get("start")
                        if type(citation.get("start")) is int
                        else None,
                        "limitations": " · ".join(
                            _text(value, 140)
                            for value in _items(finding.get("limitations"))[:2]
                        ),
                    }
                )
    for key, findings in observations.items():
        if findings:
            node = known[evidence_ids[key]]
            node.update(
                {k: value for k, value in findings[0].items() if k != "question"}
            )

    steps = [
        _object(item)
        for item in _items(
            research.get("canvasSteps") if research else run.get("steps")
        )
    ]
    steps = [
        step
        for step in steps
        if isinstance(step.get("id"), str) and 1 <= len(step["id"]) <= 200
    ]
    by_id = {_text(step.get("id"), 200): step for step in steps}
    children_by_parent: dict[str, list[dict]] = {}
    child_ids = set()
    for step in steps:
        parent_id = step.get("parentStepId")
        parent = by_id.get(parent_id) if isinstance(parent_id, str) else None
        if (
            parent
            and parent_id != step.get("id")
            and not parent.get("parentStepId")
            and isinstance(step.get("batchId"), str)
            and step["batchId"]
            and parent.get("batchId") == step["batchId"]
        ):
            children_by_parent.setdefault(parent_id, []).append(step)
            child_ids.add(step.get("id"))
    agent = _object(research.get("agent"))

    def assistants(key):
        return {
            item["id"]: item
            for item in map(_object, _items(agent.get(key))[:4])
            if isinstance(item.get("id"), str) and 1 <= len(item["id"]) <= 200
        }

    sessions, subagents = assistants("sessions"), assistants("subagents")
    action = _object(agent.get("current_action"))
    wait = _object(agent.get("wait"))
    # Before dispatch the decision is queued. Once a real action is executing
    # attach its public summary to that step instead of showing a second task.
    executing_action = next(
        (
            step["id"]
            for step in reversed(steps)
            if step.get("hasAction")
            and not step.get("parentStepId")
            and step.get("status") in ("pending", "running")
        ),
        None,
    )
    previous = ["idea"]
    positions = {step.get("id"): index for index, step in enumerate(steps)}

    def session_fields(step):
        # Public sessions are keyed by the owning domain step, including each
        # parallel child. Older steps retain only their saved, scoped counters.
        session = sessions.get(step["id"]) or _object(step.get("session"))
        turns, calls = session.get("turn_count"), session.get("tool_count")
        if not all(type(n) is int and n >= 0 for n in (turns, calls)):
            return {}
        pending = session.get("pending_messages")
        pending = pending if type(pending) is int and pending >= 0 else 0
        summary = tr(
            f"模型 {turns} 轮 · 工具 {calls} 次", f"Turns {turns} · Tools {calls}"
        )
        if pending:
            summary += tr(f" · 待处理 {pending}", f" · Pending {pending}")
        return {
            "turnCount": turns,
            "toolCount": calls,
            "pendingMessages": pending,
            "snippet": summary,
        }

    def append_turns(step, node_id):
        # A count alone says nothing about the tools used on each turn.
        # Expand only saved turn records and keep parallel branches separate.
        session = _object(step.get("session")) if research else {}
        turns = _items(session.get("turns"))
        if session.get("turn_count", 0) > len(turns):
            snapshot["window"]["earlier_steps"] = True
        parent = known[node_id]
        for turn in turns:
            number, count = turn["number"], turn["tool_count"]
            names = [
                tr(*TOOL_LABELS[name]) for name in turn["tools"] if name in TOOL_LABELS
            ]
            summary = (
                tr(f"工具调用 {count} 次", f"Tool calls {count}")
                if count is not None
                else ""
            )
            if names:
                summary += " · " + " / ".join(names)
            turn_id = f"turn:{step['id']}:{number}"
            status = "succeeded" if turn["status"] == "completed" else parent["status"]
            if turn["status"] == "pending" and status == "succeeded":
                status = "waiting"
            add(
                turn_id,
                "agent",
                tr(f"模型第 {number} 轮", f"Model turn {number}"),
                status,
                ref=f"{parent['ref']}.{number}",
                activity=tr("模型调用", "Model calls"),
                turnNumber=number,
                toolCount=count,
                round=step.get("round"),
                hypothesisIds=parent["hypothesisIds"],
                originalRefs=parent.get("originalRefs", []),
                basis=parent.get("basis", ""),
                citationRef=parent.get("citationRef"),
                citationStart=parent.get("citationStart"),
                finding=parent.get("finding", ""),
                limitations=parent.get("limitations", ""),
                input=parent["label"],
                snippet=summary,
                output=summary,
            )
            connect(node_id, turn_id, "sequence")
            node_id = turn_id
        return node_id

    def add_step(step):
        raw_id = _text(step.get("id"), 200)
        if not raw_id:
            return None
        node_id = "step:" + raw_id
        stage, phase = _text(step.get("stage"), 100), _text(step.get("phase"), 100)
        child = subagents.get(raw_id, {})
        status = step.get("status")
        if status == "running" and child.get("status") == "response_saved":
            status = "response_saved"
        session = session_fields(step)
        active = action if raw_id == executing_action else {}
        assistant = _text(
            child.get("label") or sessions.get(raw_id, {}).get("label"), 160
        )
        if assistant == "Research coordinator":
            assistant = tr("研究协调助手", "Research coordinator")
        label = (
            _text(child.get("label"), 160)
            or phases.get(phase)
            or _text(active.get("label"), 160)
            or assistant
            or stages.get(stage)
            or stage
            or tr("Agent 任务", "Agent task")
        )
        task_node = (
            known.get(task_ids.get(step.get("taskId")), {})
            if isinstance(step.get("taskId"), str)
            else {}
        )
        refs = [
            key
            for key in _items(step.get("evidenceIds"))
            if isinstance(key, str) and key in evidence_ids
        ]
        originals = [evidence_ids[key] for key in refs[:4]] or task_node.get(
            "originalRefs", []
        )
        question = _text(step.get("hypothesisId"))
        question_ids = (
            [question]
            if question in questions
            else sorted(
                {
                    key
                    for ref in refs
                    for key in hypothesis_refs.get(ref, [])
                    if isinstance(key, str)
                }
            )
            or task_node.get("hypothesisIds", [])
        )
        summary = _text(active.get("summary"), 240) or task_node.get("input", "")
        if not summary:
            summary = " · ".join(
                questions[q] for q in question_ids[:2] if q in questions
            )
        basis = task_node.get("basis", "")
        finding = ""
        citation_ref = citation_start = None
        limitations = task_node.get("limitations", "")
        output = ""
        if status in ("completed", "succeeded"):
            output = task_node.get("output", "") or {
                "analysis": tr(
                    "已分析指定片段，候选观察需另行核验",
                    "Passage analyzed. Candidate observations require separate review.",
                ),
                "semantic": tr(
                    "已完成语义核验，仍需结合引文核验结果",
                    "Semantic review complete. Quotation review is also required.",
                ),
                "fidelity": tr("已完成原文引文检查", "Quotation review complete"),
                "agent_decision": tr("已保存本轮行动选择", "Action selection saved"),
                "transition": tr("已完成阶段切换", "Stage transition saved"),
            }.get(phase, "")
            if stage == "planning" and questions:
                output = tr(
                    f"当前计划含 {len(questions)} 个问题",
                    f"Current plan contains {len(questions)} questions",
                )
                summary = _text(run.get("objective"), 240)
            if phase in {"analysis", "semantic", "fidelity"}:
                related = next(
                    (
                        entry
                        for key in refs
                        for entry in observations.get(key, [])
                        if entry["question"] == question
                    ),
                    None,
                )
                if related:
                    finding = related["finding"]
                    basis = related["basis"]
                    citation_ref = related["citationRef"]
                    citation_start = related["citationStart"]
                    limitations = related["limitations"]
        sequence = step.get("sequence")
        add(
            node_id,
            "agent",
            label,
            execution_state(status),
            **session,
            activity=label,
            finding=finding,
            citationRef=citation_ref,
            citationStart=citation_start,
            limitations=limitations,
            ref=f"A{sequence if type(sequence) is int else positions[raw_id] + 1:02}",
            attempt=step.get("attempt", 1),
            round=step.get("round"),
            hypothesisIds=question_ids,
            originalRefs=originals,
            basis=basis,
            input=summary
            or tr(
                "执行元数据；未保存可展示的输入摘要",
                "Execution metadata; no displayable input summary recorded",
            ),
            output=output
            or session.get("snippet")
            or (
                tr(
                    "执行状态已保存；结论与引用请查看研究问题和证据面板",
                    "Execution status recorded; see research questions and evidence for findings and citations",
                )
                if status in ("completed", "succeeded", "response_saved")
                else tr("尚未提交研究产出", "Research output has not been committed")
            ),
            **(
                {
                    "detail": tr(
                        "结果已保存，等待汇总", "Response saved, awaiting consolidation"
                    )
                }
                if status == "response_saved"
                and run.get("status") not in ("paused", "cancelled")
                else {}
            ),
        )
        if isinstance(step.get("taskId"), str) and step["taskId"] in task_ids:
            connect(task_ids[step["taskId"]], node_id)
        for evidence_id in _items(step.get("evidenceIds")):
            if isinstance(evidence_id, str) and evidence_id in evidence_ids:
                connect(evidence_ids[evidence_id], node_id)
        return node_id

    for step in steps:
        if step.get("id") in child_ids:
            continue
        node_id = add_step(step)
        if not node_id:
            continue
        for predecessor in previous:
            connect(predecessor, node_id, "sequence")
        tail = append_turns(step, node_id)
        next_nodes = []
        for child in children_by_parent.get(step.get("id"), []):
            child_node = add_step(child)
            if child_node:
                connect(node_id, child_node, "delegation")
                next_nodes.append(append_turns(child, child_node))
        previous = next_nodes or [tail]

    # Public sessions can outlive the visible step window. Do not guess a
    # parent or a chronological position when its step is not available.
    for index, (raw_id, session) in enumerate(sessions.items(), 1):
        if raw_id not in by_id:
            add(
                "session:" + raw_id,
                "agent",
                _text(session.get("label"), 160)
                or tr("研究助手", "Research assistant"),
                execution_state(session.get("status")),
                ref=f"S{index:02}",
                **session_fields(session),
            )

    # Current stage is a server-reported state, not a forecast of future steps.
    stage = _text(run.get("current_stage"), 100)
    if (
        stage
        and not (
            action
            or wait
            or any(item.get("status") == "running" for item in sessions.values())
        )
        and run.get("status")
        in ("running", "clarifying", "awaiting_plan", "paused", "failed")
        and not any(step.get("stage") == stage for step in steps)
    ):
        node_id = "stage:" + stage
        add(
            node_id,
            "agent",
            stages.get(stage, stage),
            state(run.get("status")),
            ref="NOW",
        )
        for predecessor in previous:
            connect(predecessor, node_id, "sequence")
        previous = [node_id]

    if (wait or (action and not executing_action)) and run.get("status") in (
        "running",
        "paused",
        "failed",
    ):
        if wait:
            label = {
                "user_input": tr("等待补充原始材料", "Waiting for original material"),
                "plan_revision": tr("等待确认计划修订", "Review the revised plan"),
                "budget_exhausted": tr("研究配额已用尽", "Research limit reached"),
                "source_delay": tr("等待来源重试", "Waiting to retry source"),
            }.get(_text(wait.get("reason")), tr("等待处理", "Waiting for input"))
            add(
                "agent:wait",
                "agent",
                label,
                "waiting",
                ref="WAIT",
                snippet=_text(wait.get("wake_at"), 40),
                input=_text(wait.get("message"), 240),
            )
            current = "agent:wait"
        else:
            current = "agent:action"
            add(
                current,
                "agent",
                _text(action.get("label"), 160) or tr("当前行动", "Current action"),
                execution_state("pending"),
                ref="NEXT",
                input=_text(action.get("summary"), 240),
            )
        for predecessor in previous:
            connect(predecessor, current, "sequence")

    artifacts = _object(research.get("artifacts"))
    legacy_result = _object(run.get("result"))
    if evaluation or artifacts or legacy_result:
        result = evaluation or legacy_result
        content = _object(_object(artifacts.get("decisionBrief")).get("content"))
        recommendation = _object(content.get("recommendation"))
        title = _text(recommendation.get("headline"), 200) or tr(
            "已保存研究结论", "Saved research findings"
        )
        score = _number(result.get("score"))
        score_unit = ""
        if score is not None:
            score_label = _text(result.get("scoreLabel"), 100) or tr(
                "已保存评分", "Saved score"
            )
        elif coverage := evidence_coverage(evaluation):
            answered, total = coverage["answered"], coverage["total"]
            score, score_unit = coverage["score"], "%"
            score_label = tr(
                f"证据覆盖率 · 已核验并回答 {answered}/{total} 项",
                f"Evidence coverage · {answered}/{total} requirements verified and answered",
            )
        else:
            score_label = tr("未提供数值评分", "No numeric score supplied")
        rows = []
        values = {
            "sufficient": tr("充分", "Sufficient"),
            "insufficient": tr("仍需补充", "Insufficient"),
            "promising": tr("有潜力", "Promising"),
            "mixed": tr("存在分歧", "Mixed"),
            "unpromising": tr("暂不看好", "Unpromising"),
            "unknown": tr("尚不确定", "Unknown"),
        }
        for key, label in (
            ("sufficiency", tr("证据充分性", "Evidence sufficiency")),
            ("opportunity", tr("机会判断", "Opportunity")),
        ):
            if result.get(key):
                raw = _text(result[key], 100)
                rows.append(
                    [label, values.get(raw, raw), tr("已保存评估", "Saved evaluation")]
                )
        for finding in map(_object, _items(content.get("findings"))):
            rows.append(
                [
                    _text(finding.get("title")),
                    _text(finding.get("implication")),
                    tr("报告发现", "Report finding"),
                ]
            )
        if not rows and artifacts.get("report"):
            rows.append(
                [
                    tr("研究报告", "Research report"),
                    tr("已保存，可在下方查看", "Saved; available below"),
                    "",
                ]
            )
        snapshot["result"] = {
            "title": title,
            "score": score,
            "scoreUnit": score_unit,
            "scoreLabel": score_label,
            "rows": rows,
        }
        add(
            "result",
            "result",
            title,
            input=_text(run.get("objective"), 240),
            output=_text(recommendation.get("rationale"))
            or " · ".join(row[1] for row in rows[:2]),
            originalRefs=[
                evidence_ids[key] for key, values in observations.items() if values
            ][:4],
        )
        # The report/evaluation is an observed artifact. Its incoming edge is
        # execution order, not a fabricated claim that every source supports it.
        for predecessor in previous:
            connect(predecessor, "result", "sequence")
    # Put the saved reference first: titles can be truncated on small cards.
    labels = Counter(node["label"] for node in nodes)
    for node in nodes:
        if labels[node["label"]] > 1 and node.get("ref"):
            node["label"] = f"{node['ref']} · {node['label']}"
    return snapshot
