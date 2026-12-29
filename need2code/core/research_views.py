import json
import os
import secrets

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import Http404
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from need2code.agent_runs import services
from need2code.agent_runs import status as run_status
from need2code.research import (
    agent_messages,
    agent_policy,
    delivery_policy,
    insights,
    reads,
    workspace_view,
)
from need2code.research.canvas import build_canvas_snapshot
from need2code.research.model_client import configured_provider
from need2code.research.persistence import ResearchError
from need2code.sources.catalog import source_catalog
from need2code.sources.configuration import discovery_notice

from .insight_form_drafts import card_for_version, project_forms
from .models import Project
from .project_setup import (
    active_research,
    material_inventory,
    previous_setup,
    recommended_sources,
)


def _default_grounded_review(user):
    """Only preselect the form option. Explicit choices and frozen jobs win."""
    provider = configured_provider(user)
    return provider == "deepseek" or (
        provider == "custom"
        and os.environ.get("CUSTOM_GROUNDED_REVIEW") == "1"
        and not (user.llmApiKey or user.llmBaseUrl or user.llmModel)
    )


def agent_budgets(post, *, default=None):
    try:
        return {
            key: int(post.get("agent_budget_" + key, default))
            for key in ("actions", "model_calls", "source_pages")
        }
    except (ValueError, TypeError):
        raise ResearchError("INVALID_AGENT_BUDGET", 400) from None


def structured_plan(post, plan, *, validate=True):
    """Edit only surfaced fields; retain all approved source/task constraints."""
    value = json.loads(json.dumps(plan))
    value["objective"] = post.get("plan_objective", value.get("objective", ""))
    value["targetUsers"] = post.get("plan_target_users", value.get("targetUsers", ""))
    for index, hypothesis in enumerate(value.get("hypotheses", [])):
        before = hypothesis.copy()
        hypothesis["question"] = post.get(
            f"plan_question_{index}", hypothesis["question"]
        )
        hypothesis["importance"] = post.get(
            f"plan_importance_{index}", hypothesis["importance"]
        )
        field = f"plan_evidence_profile_{index}"
        if field in post:
            if post[field]:
                hypothesis["evidenceProfile"] = post[field]
            else:
                hypothesis.pop("evidenceProfile", None)
        if before.get("evidenceTest") and (
            before.get("evidenceProfile") != hypothesis.get("evidenceProfile")
            or before["question"] != hypothesis["question"]
            or value["objective"] != plan["objective"]
        ):
            hypothesis.pop("evidenceTest")
    if value.get("autonomy"):
        for field in ("maxDerivedQueries", "maxMissionSegments", "maxEmbeddingCalls"):
            raw = post.get("plan_" + field, value["autonomy"].get(field))
            try:
                value["autonomy"][field] = int(raw)
            except (TypeError, ValueError):
                if validate:
                    raise ResearchError("INVALID_INPUT", 400) from None
                value["autonomy"][field] = raw
    return value


def agent_profile_upload(upload):
    """Read an explicitly selected local configuration, never a server path."""

    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError("Duplicate policy profile key")
            result[key] = value
        return result

    if upload.size is None or upload.size > 32 * 1024:
        raise ResearchError("INVALID_AGENT_POLICY_PROFILE", 400)
    try:
        raw = upload.read(32 * 1024 + 1)
        if len(raw) > 32 * 1024:
            raise ValueError()
        value = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=pairs)
        if not isinstance(value, dict):
            raise TypeError()
    except (TypeError, ValueError, UnicodeError, RecursionError):
        raise ResearchError("INVALID_AGENT_POLICY_PROFILE", 400) from None
    return value


@login_required
@never_cache
@require_http_methods(["GET", "POST"])
def new_page(request, project_id):
    project = get_object_or_404(Project, pk=project_id, userId=request.user)
    error, status = "", 200
    values: dict[str, str | list[str] | bool] = {
        "objective": project.ideaDescription,
        "input_kind": "idea",
        "execution_mode": "foreground",
        "source_ids": ["hackernews", "stackoverflow"],
    }
    strategy_values = {
        "orchestration_mode": request.POST.get(
            "orchestration_mode", "workflow" if request.method == "POST" else "agent"
        ),
    }
    parallelism_value = request.POST.get("agent_parallelism", "1")
    parallelism_options = ("1", "2", "3", "4")
    runtime_value = request.POST.get(
        "agent_runtime", "bounded" if request.method == "POST" else "tools"
    )
    runtime_options = ("bounded", "tools")
    if request.method == "POST":
        values = {
            "objective": request.POST.get("objective", ""),
            "input_kind": request.POST.get("input_kind", "idea"),
            "execution_mode": request.POST.get("execution_mode", "foreground"),
            "source_ids": request.POST.getlist("source_ids"),
        }
        if request.POST.get("project_materials_only") == "true":
            # Without JavaScript the default source checkboxes still submit.
            values.update(project_materials_only=True, source_ids=[])
        try:
            if not values["source_ids"] and not values.get("project_materials_only"):
                raise ResearchError("SOURCE_SELECTION_REQUIRED", 400)
            strategy = {}
            if "orchestration_mode" in request.POST:
                strategy["orchestration_mode"] = strategy_values["orchestration_mode"]
            if strategy_values["orchestration_mode"] == "agent":
                strategy["agent_dispatch"] = agent_policy.APPROVED_FIRST
                if parallelism_value not in parallelism_options:
                    raise ResearchError("INVALID_AGENT_PARALLELISM", 400)
                # Preserve the hash of older forms replayed without this field.
                if "agent_parallelism" in request.POST:
                    strategy["agent_parallelism"] = int(parallelism_value)
                if runtime_value not in runtime_options:
                    raise ResearchError("INVALID_AGENT_RUNTIME", 400)
                if "agent_runtime" in request.POST:
                    strategy["agent_runtime"] = runtime_value
                if (
                    request.POST.get("agent_research") == "true"
                    and runtime_value == "tools"
                ):
                    strategy["agent_research"] = True
                    if (
                        request.POST.get("agent_delivery_policy")
                        in delivery_policy.CONFIGS
                    ):
                        strategy["agent_reading"] = (
                            request.POST["agent_reading"]
                            if request.POST["agent_delivery_policy"]
                            == delivery_policy.V6_PROTOCOL
                            and request.POST.get("agent_reading")
                            in delivery_policy.FOCUSED_VERSIONS
                            else delivery_policy.ADAPTIVE
                        )
                        strategy["agent_delivery_policy"] = (
                            "research-delivery-v2"
                            if request.POST.get("agent_native_reply") == "true"
                            and request.POST["agent_delivery_policy"]
                            == "research-delivery-v1"
                            else request.POST["agent_delivery_policy"]
                        )
            if request.POST.get("agent_evidence_planning"):
                strategy["agent_evidence_planning"] = request.POST[
                    "agent_evidence_planning"
                ]
            if request.POST.get("agent_review_loop"):
                if request.POST["agent_review_loop"] != delivery_policy.REVIEW_LOOP:
                    raise ResearchError("INVALID_DELIVERY_POLICY", 400)
                strategy["agent_review_loop"] = request.POST["agent_review_loop"]
            if request.POST.get("agent_body_loop"):
                if (
                    request.POST["agent_body_loop"]
                    not in delivery_policy.VALUE_VERSIONS
                    or strategy.get("agent_review_loop") != delivery_policy.REVIEW_LOOP
                ):
                    raise ResearchError("INVALID_DELIVERY_POLICY", 400)
                strategy["agent_review_loop"] = request.POST["agent_body_loop"]
            if request.POST.get("agent_review_schedule"):
                strategy["agent_review_schedule"] = request.POST[
                    "agent_review_schedule"
                ]
            if request.POST.get("agent_proposition_review"):
                from need2code.research.prediction_assessment import SHARED

                if request.POST["agent_proposition_review"] != SHARED:
                    raise ResearchError("INVALID_DELIVERY_POLICY", 400)
                strategy["agent_proposition_review"] = SHARED
            if request.FILES.get("agent_policy_profile"):
                strategy["agent_policy_profile"] = agent_profile_upload(
                    request.FILES["agent_policy_profile"]
                )
            run_id = services.create(
                request.user.pk,
                project_id,
                {
                    **values,
                    **strategy,
                    "idempotencyKey": request.POST.get("operation_key"),
                },
            )
            return redirect(f"/projects/{project_id}/research/{run_id}")
        except ResearchError as exc:
            error, status = exc.code, exc.status
    active = active_research(project)
    sources = source_catalog()
    if active:
        active["display"] = run_status.list_summaries(
            request.user.pk,
            [active["id"]],
            language=request.session.get("language", "zh"),
        ).get(active["id"])
    return render(
        request,
        "research/new.html",
        {
            "project": project,
            "active_research": active,
            "materials": material_inventory(project),
            "sources": sources,
            "discovery_notice": discovery_notice(),
            "previous_setup": None if active else previous_setup(project, sources),
            "recommended_sources": recommended_sources(project, sources),
            "error": error,
            "form_values": values,
            "strategy_values": strategy_values,
            "parallelism_value": parallelism_value,
            "parallelism_options": parallelism_options,
            "runtime_value": runtime_value,
            "runtime_options": runtime_options,
            "research_enabled": request.method != "POST"
            or request.POST.get("agent_research") == "true",
            "delivery_enabled": request.method != "POST"
            or request.POST.get("agent_delivery_policy") in delivery_policy.CONFIGS,
            "grounded_review_enabled": (
                _default_grounded_review(request.user)
                if request.method == "GET"
                else request.POST.get("agent_delivery_policy")
                == delivery_policy.V6_PROTOCOL
            ),
            "previous_grounded_review": request.POST.get("agent_delivery_policy")
            == delivery_policy.V5_PROTOCOL,
            "guided_review_enabled": request.POST.get("agent_delivery_policy")
            == delivery_policy.V4_PROTOCOL,
            "source_first_enabled": request.POST.get("agent_delivery_policy")
            == "research-delivery-v3",
            "native_reply_enabled": request.POST.get("agent_native_reply") == "true"
            or request.POST.get("agent_delivery_policy") == "research-delivery-v2",
            "operation_key": request.POST.get("operation_key")
            or secrets.token_urlsafe(24),
        },
        status=status,
    )


def insight_form(request, project_id, run_id, body, action):
    body["action"] = action
    if action == "draftCorrections":
        item = {
            "kind": request.POST.get("kind"),
            "hypothesisId": request.POST.get("hypothesis_id"),
            "reason": request.POST.get("reason"),
        }
        if request.POST.get("evidence_id"):
            item["evidenceId"] = request.POST["evidence_id"]
        body["items"] = [item]
    elif action == "applyCorrections":
        body["draftId"] = request.POST.get("draft_id")
    elif action == "saveExperiment":
        current = insights.read(request.user.pk, project_id, run_id)
        row = next(
            (
                item
                for item in current["experiments"]
                if item["id"] == request.POST.get("experiment_id")
            ),
            None,
        )
        if not row:
            raise ResearchError("NOT_FOUND", 404)
        card = card_for_version(row, request.POST.get("experiment_version"))
        if card is None:
            raise ResearchError("EXPERIMENT_VERSION_CONFLICT")
        card.update(
            title=request.POST.get("title", ""),
            audience=request.POST.get("audience", ""),
            recruitment=request.POST.get("recruitment", ""),
        )
        for index, metric in enumerate(card["metrics"]):
            metric["decisionRule"] = request.POST.get(f"decision_rule_{index}", "")
        body.update(
            experimentId=row["id"],
            expectedExperimentVersion=int(request.POST.get("experiment_version", "0")),
            card=card,
            thresholdsConfirmed=request.POST.get("thresholds_confirmed") == "yes",
        )
    elif action == "submitExperimentResult":
        body.update(
            experimentId=request.POST.get("experiment_id"),
            experimentVersion=int(request.POST.get("experiment_version", "0")),
            directObservationConfirmed=request.POST.get("direct_observation") == "yes",
        )
        if request.POST.get("language"):
            body["language"] = request.POST["language"]
        if request.POST.get("region"):
            body["region"] = request.POST["region"]
        metrics = []
        for key, value in request.POST.items():
            if key.startswith("metric_value_") and value.strip():
                index = key.removeprefix("metric_value_")
                metric = {
                    "name": request.POST.get("metric_name_" + index, ""),
                    "value": value,
                }
                if request.POST.get("sample_size_" + index):
                    metric["sampleSize"] = int(request.POST["sample_size_" + index])
                metrics.append(metric)
        body["result"] = {
            "kind": request.POST.get("result_kind"),
            "observations": request.POST.get("observations", ""),
            "metrics": metrics,
            "sources": [{"label": request.POST["source_label"]}]
            if request.POST.get("source_label")
            else [],
            "limitations": request.POST.get("limitations", "").splitlines(),
            "attested": request.POST.get("attested") == "yes",
        }
    return services.insight(request.user.pk, project_id, run_id, body)


@login_required
@never_cache
@require_http_methods(["GET", "POST"])
def page(request, project_id, run_id):
    error = ""
    status = 200
    run = None
    insight_data = None
    execution = None
    live_status = None
    try:
        reads.owned_run(request.user.pk, project_id, run_id)
        if request.method == "POST":
            body = {
                "expectedRevision": int(request.POST.get("revision", "0")),
                "expectedUpdatedAt": request.POST.get("updated_at"),
                "idempotencyKey": request.POST.get("operation_key"),
            }
            action = request.POST.get("action")
            if action == "clarify":
                body["answers"] = {
                    key[7:]: value
                    for key, value in request.POST.items()
                    if key.startswith("answer_") and value.strip()
                }
                body["message"] = request.POST.get("message", "")
                services.input(request.user.pk, project_id, run_id, action, body)
            elif action in ("plan", "plan-structured"):
                if action == "plan-structured":
                    detail = reads.run_detail(request.user.pk, project_id, run_id)
                    body["plan"] = structured_plan(
                        request.POST, detail["research"]["plan"]
                    )
                else:
                    body["plan"] = json.loads(request.POST.get("plan", "{}"))
                services.input(request.user.pk, project_id, run_id, "plan", body)
            elif action == "approve-plan":
                body["version"] = int(request.POST.get("plan_version", "0"))
                services.approve_plan(request.user.pk, project_id, run_id, body)
            elif action == "approve":
                body.update(
                    snapshotId=request.POST.get("snapshot_id"),
                    mode=request.POST.get("mode"),
                    approved=True,
                )
                services.approve_conclusion(request.user.pk, project_id, run_id, body)
            elif action in ("advance", "resume"):
                if action == "resume" and request.POST.get("step_limit"):
                    body["step_limit"] = int(request.POST["step_limit"])
                if action == "resume" and request.POST.get("research_again") == "true":
                    body.update(
                        research_again=True,
                        supplement=request.POST.get("supplement", ""),
                        direct_feedback_confirmed=request.POST.get(
                            "direct_feedback_confirmed"
                        )
                        == "true",
                    )
                getattr(services, action)(request.user.pk, project_id, run_id, body)
            elif action == "queue":
                if request.POST.get("step_limit"):
                    body["step_limit"] = int(request.POST["step_limit"])
                services.enqueue(request.user.pk, project_id, run_id, body)
            elif action == "agent-budget":
                body["agent_budgets"] = agent_budgets(request.POST)
                services.extend_budget(request.user.pk, project_id, run_id, body)
            elif action == "subagent-message":
                body.update(
                    expectedSubagentVersion=int(
                        request.POST.get("subagent_version", "-1")
                    ),
                    message=request.POST.get("message", ""),
                )
                agent_messages.enqueue(
                    request.user.pk,
                    project_id,
                    run_id,
                    request.POST.get("subagent_id"),
                    body,
                )
            elif action in (
                "draftCorrections",
                "applyCorrections",
                "draftExperiments",
                "saveExperiment",
                "submitExperimentResult",
                "retryQuoteChecks",
            ):
                insight_form(request, project_id, run_id, body, action)
            else:
                services.stop(request.user.pk, project_id, run_id, action, body)
            if request.headers.get("HX-Request") != "true":
                return redirect(request.path)
    except ResearchError as exc:
        error = exc.code
        status = exc.status
    except ValueError:
        error = "INVALID_INPUT"
        status = 400
    try:
        # Read the saved snapshot even when a mutation was rejected. Assign it
        # only after every owner/content check succeeds, so errors cannot expose
        # a partially authorized result.
        # Read one SQLite snapshot so polling cannot combine an old run with a
        # completed job and stop before displaying the committed result.
        with transaction.atomic():
            saved_run = reads.run_detail(
                request.user.pk,
                project_id,
                run_id,
                request.session.get("language", "zh"),
            )
            saved_execution = services.execution(request.user.pk, project_id, run_id)
            saved_insights = None
            research = saved_run.get("research", {})
            if research.get("executionSupported") or research.get(
                "legacyReportSupported"
            ):
                saved_insights = insights.read(request.user.pk, project_id, run_id)
            saved_status = run_status.read(
                request.user.pk,
                project_id,
                run_id,
                language=request.session.get("language", "zh"),
            )
        run, execution, insight_data = saved_run, saved_execution, saved_insights
        live_status = saved_status
    except ResearchError as exc:
        error = exc.code
        status = exc.status
    except ValueError:
        error = "INVALID_INPUT"
        status = 400
    submitted = request.POST if request.method == "POST" and error and run else None
    operation_key = (
        submitted.get("operation_key") if submitted else None
    ) or secrets.token_urlsafe(24)
    insight_forms = project_forms(run, insight_data, submitted, operation_key)
    if submitted and run is not None and submitted.get("action") == "clarify":
        for question in run.get("research", {}).get("questions", []):
            question["answer"] = submitted.get("answer_" + question["id"], "")
    agent = run.get("research", {}).get("agent") if run else None
    wait = agent.get("wait") if agent else None
    agent_waiting = bool(wait)
    wake_at = None
    if wait and wait.get("reason") == "source_delay" and wait.get("wake_at"):
        try:
            wake = parse_datetime(wait["wake_at"])
        except (ValueError, TypeError):
            wake = None
        if wake is not None and timezone.is_aware(wake):
            agent_waiting = wake > timezone.now()
            if (
                agent_waiting
                and not error
                and execution
                and execution["mode"] == "foreground"
            ):
                wake_at = wait["wake_at"]
    template = (
        "research/progress.html"
        if request.headers.get("HX-Request") == "true"
        else "research/run.html"
    )
    return render(
        request,
        template,
        {
            "run": run,
            "canvas_snapshot": build_canvas_snapshot(
                run, request.session.get("language", "zh")
            )
            if run
            else None,
            "insights": insight_data,
            "workspace": workspace_view.build(run, insight_data) if run else None,
            "structured_plan": structured_plan(
                submitted, run["research"]["plan"], validate=False
            )
            if submitted
            and submitted.get("action") == "plan-structured"
            and run
            and run.get("research", {}).get("plan")
            else (run or {}).get("research", {}).get("plan"),
            "execution": execution,
            "live_status": live_status,
            "lazy_bodies": True,
            "agent_waiting": agent_waiting,
            "agent_wake_at": wake_at,
            "agent_input_wait": bool(
                wait and wait.get("reason") in ("user_input", "plan_revision")
            ),
            "worker_active": bool(
                execution
                and not error
                and execution["mode"] == "worker"
                and execution["status"] in ("queued", "running")
            ),
            "project_id": project_id,
            "run_id": run_id,
            "error": error,
            "submitted": submitted,
            "error_message": run_status.runtime_error_message(
                error, request.session.get("language", "zh")
            ),
            "operation_key": operation_key,
            **insight_forms,
            "plan_json": submitted.get("plan", "")
            if submitted and submitted.get("action") == "plan"
            else json.dumps(run["research"]["plan"], ensure_ascii=False, indent=2)
            if run and run.get("research", {}).get("plan")
            else "",
        },
        status=status,
    )


@login_required
@never_cache
@require_http_methods(["GET"])
def content(request, project_id, run_id, section, evidence_id=None):
    if section not in {
        "report",
        "evidence",
        "events",
        "quality",
        "context",
        "memory",
        "retrieval",
    }:
        raise Http404
    error, status_code, detail, material = "", 200, None, None
    live_status = None
    panel = None
    try:
        with transaction.atomic():
            live_status = run_status.read(
                request.user.pk,
                project_id,
                run_id,
                language=request.session.get("language", "zh"),
            )
            expected = request.headers.get("X-Research-Content-Version")
            if expected and expected != live_status["content_version"]:
                raise ResearchError("RESEARCH_CONTENT_CHANGED")
            detail = reads.run_detail(
                request.user.pk,
                project_id,
                run_id,
                request.session.get("language", "zh") if section == "report" else None,
            )
            if detail.get("research", {}).get("purged"):
                raise ResearchError("SOURCE_PURGED", 410)
            if detail.get("research", {}).get("contentBlock"):
                raise ResearchError("MEMORY_ACCESS_REVOKED", 403)
            if section == "evidence":
                material = next(
                    (
                        item
                        for item in detail.get("research", {}).get("evidence", [])
                        if item["id"] == evidence_id
                        and item.get("metadata", {}).get("excluded") is not True
                    ),
                    None,
                )
                if material is None:
                    raise ResearchError("NOT_FOUND", 404)
            elif section == "events":
                try:
                    before = (
                        int(request.GET["before"]) if "before" in request.GET else None
                    )
                except ValueError:
                    raise ResearchError("INVALID_INPUT", 400) from None
                panel = workspace_view.timeline(detail, before=before)
            elif section == "quality":
                from need2code.research.quality_runs import read_run

                quality = read_run(
                    request.user.pk, project_id, run_id, detail["research"]["revision"]
                )
                panel = {
                    "outcomes": quality.get("investigation_outcomes"),
                    "ledger": quality.get("calls"),
                }
            elif section == "context":
                from need2code.research.context_projection import public_records

                saved = reads.owned_run(request.user.pk, project_id, run_id)
                panel = {
                    "records": public_records(saved, json.loads(saved.researchState))
                }
            elif section == "memory":
                from need2code.research import working_memory

                saved = reads.owned_run(request.user.pk, project_id, run_id)
                state = json.loads(saved.researchState)
                memory = working_memory.freeze(saved, state)
                expected_hash = request.GET.get("memory_hash")
                if expected_hash and expected_hash != memory["memoryHash"]:
                    raise ResearchError("WORKING_MEMORY_CHANGED", 409)
                panel = working_memory.read_page(
                    saved, state, memory, cursor=request.GET.get("cursor")
                )
            elif section == "retrieval":
                from need2code.research.embedding_index import public_receipts

                saved = reads.owned_run(request.user.pk, project_id, run_id)
                panel = public_receipts(saved, json.loads(saved.researchState))
    except ResearchError as exc:
        error, status_code, detail, material = exc.code, exc.status, None, None
    response = render(
        request,
        "research/content.html",
        {
            "run": detail,
            "evidence": material,
            "section": section,
            "error": error,
            "panel": panel,
            "project_id": project_id,
            "run_id": run_id,
            "error_message": run_status.runtime_error_message(
                error, request.session.get("language", "zh")
            ),
        },
        status=status_code,
    )
    if live_status:
        response["X-Research-Content-Version"] = live_status["content_version"]
        response["X-Research-Access-Version"] = live_status["access_version"]
    return response
