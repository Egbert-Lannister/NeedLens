import json
import secrets

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from need2code.agent_runs import services
from need2code.research import insights, reads
from need2code.research.persistence import ResearchError
from need2code.sources.catalog import source_catalog

from .models import Project


@login_required
@never_cache
@require_http_methods(["GET", "POST"])
def new_page(request, project_id):
    project = get_object_or_404(Project, pk=project_id, userId=request.user)
    error, status = "", 200
    if request.method == "POST":
        try:
            run_id = services.create(
                request.user.pk,
                project_id,
                {
                    "objective": request.POST.get("objective", ""),
                    "input_kind": request.POST.get("input_kind", "idea"),
                    "execution_mode": request.POST.get("execution_mode", "foreground"),
                    "source_ids": request.POST.getlist("source_ids"),
                    "idempotencyKey": request.POST.get("operation_key"),
                },
            )
            return redirect(f"/projects/{project_id}/research/{run_id}")
        except ResearchError as exc:
            error, status = exc.code, exc.status
    return render(
        request,
        "research/new.html",
        {
            "project": project,
            "sources": source_catalog(),
            "error": error,
            "operation_key": secrets.token_urlsafe(24),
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
        card = row["data"]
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
            elif action == "plan":
                body["plan"] = json.loads(request.POST.get("plan", "{}"))
                services.input(request.user.pk, project_id, run_id, action, body)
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
        # Read one SQLite snapshot so polling cannot combine an old run with a
        # completed job and stop before displaying the committed result.
        with transaction.atomic():
            run = reads.run_detail(request.user.pk, project_id, run_id)
            execution = services.execution(request.user.pk, project_id, run_id)
            research = run.get("research", {})
            if research.get("executionSupported") or research.get(
                "legacyReportSupported"
            ):
                insight_data = insights.read(request.user.pk, project_id, run_id)
    except ResearchError as exc:
        error = exc.code
        status = exc.status
    except ValueError:
        error = "INVALID_INPUT"
        status = 400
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
            "insights": insight_data,
            "execution": execution,
            "worker_active": bool(
                execution
                and execution["mode"] == "worker"
                and execution["status"] in ("queued", "running")
            ),
            "project_id": project_id,
            "run_id": run_id,
            "error": error,
            "operation_key": secrets.token_urlsafe(24),
            "plan_json": json.dumps(
                run["research"]["plan"], ensure_ascii=False, indent=2
            )
            if run and run.get("research", {}).get("plan")
            else "",
        },
        status=status,
    )
