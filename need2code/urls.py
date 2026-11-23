from django.http import JsonResponse
from django.urls import include, path
from django.views.decorators.http import require_GET, require_http_methods

from .core import (
    business_ai,
    discovery,
    evidence_board,
    imports,
    memory_views,
    pages,
    projects,
    research_views,
    share,
    signals,
    source_views,
    surveys,
    views,
)
from .core.settings_api import embedding_probe_api, settings_api
from .research import artifact_views


@require_GET
def health(request):
    return JsonResponse(
        {"service": "need2code-python", "phase": "foundation", "readyForCutover": False}
    )


@require_http_methods(["GET", "POST"])
def retired_queue(request):
    return JsonResponse(
        {
            "error": "BACKGROUND_RESEARCH_DISABLED",
            "code": "BACKGROUND_RESEARCH_DISABLED",
            "message": "This legacy cron endpoint is retired. Background runs use the explicit agent worker.",
        },
        status=410,
    )


urlpatterns = [
    path("health", health),
    path("api/cron/agent-advance", retired_queue),
    path("", views.dashboard),
    path("dashboard", views.dashboard),
    path("login", views.sign_in),
    path("logout", views.sign_out),
    path("signup", pages.signup_page),
    path("language", pages.language),
    path("projects/new", pages.new_project),
    path("settings", pages.settings_page),
    path("sources", source_views.page),
    path("api/research/sources", source_views.catalog),
    path("api/research/sources/<str:source_id>/session", source_views.session),
    path("api/settings/api-keys", settings_api),
    path("api/settings/embedding-probe", embedding_probe_api),
    path("api/auth/signup", views.signup),
    path("api/projects", projects.collection),
    path("api/projects/<str:project_id>", projects.detail),
    path("api/hypotheses", projects.hypotheses),
    path("api/ai/status", business_ai.status),
    path("api/ai/<str:feature>", business_ai.api),
    path("projects/<str:project_id>/tools", business_ai.page),
    path(
        "api/projects/<str:project_id>/evidence-board/summarize",
        business_ai.api,
        {"feature": "summarize"},
    ),
    path(
        "api/projects/<str:project_id>/public-signals/analyze",
        business_ai.api,
        {"feature": "public-signals"},
    ),
    path(
        "api/projects/<str:project_id>/discovery/generate-keywords",
        business_ai.api,
        {"feature": "generate-keywords"},
    ),
    path(
        "api/projects/<str:project_id>/discovery/analyze-search-demand",
        business_ai.api,
        {"feature": "analyze-search-demand"},
    ),
    path(
        "api/projects/<str:project_id>/discovery/extract-alternatives",
        business_ai.api,
        {"feature": "extract-alternatives"},
    ),
    path("api/research/groups", memory_views.groups),
    path("api/research/groups/<str:group_id>", memory_views.group),
    path("api/research/memory", memory_views.api),
    path("projects/<str:project_id>/memory", memory_views.page),
    path("projects/<str:project_id>", views.workspace),
    path("projects/<str:project_id>/evidence-board", evidence_board.page),
    path("api/projects/<str:project_id>/evidence-board", evidence_board.api),
    path("projects/<str:project_id>/share-copy", share.page),
    path("api/projects/<str:project_id>/share-copy", share.api),
    path("projects/<str:project_id>/survey", surveys.editor),
    path("projects/<str:project_id>/imports", imports.page),
    path("projects/<str:project_id>/public-signals", signals.page),
    path("projects/<str:project_id>/discovery", discovery.page),
    path("projects/<str:project_id>/research/new", research_views.new_page),
    path("api/projects/<str:project_id>/discovery", discovery.detail),
    path(
        "api/projects/<str:project_id>/discovery/github",
        discovery.acquisition_api,
        {"feature": "github"},
    ),
    path(
        "api/projects/<str:project_id>/discovery/search",
        discovery.acquisition_api,
        {"feature": "search"},
    ),
    path(
        "api/projects/<str:project_id>/discovery/extract",
        discovery.acquisition_api,
        {"feature": "extract"},
    ),
    path("api/projects/<str:project_id>/discovery/sources", discovery.sources),
    path(
        "api/projects/<str:project_id>/discovery/sources/<str:source_id>",
        discovery.source,
    ),
    path(
        "api/projects/<str:project_id>/discovery/queries/<str:query_id>",
        discovery.query,
    ),
    path("api/projects/<str:project_id>/public-signals", signals.collection),
    path("api/projects/<str:project_id>/public-signals/import", signals.upload),
    path(
        "api/projects/<str:project_id>/public-signals/import/preview",
        signals.upload,
        {"preview": True},
    ),
    path(
        "api/projects/<str:project_id>/public-signals/import/confirm", signals.confirm
    ),
    path("api/imports/responses", imports.upload),
    path("api/imports/<str:import_id>/preview", imports.preview),
    path("api/imports/<str:import_id>/confirm", imports.confirm),
    path("s/<str:public_id>", surveys.public_page),
    path(
        "api/projects/<str:project_id>/agent/",
        include("need2code.agent_runs.urls"),
    ),
    path("projects/<str:project_id>/research/<str:run_id>", research_views.page),
    path(
        "projects/<str:project_id>/research/<str:run_id>/artifacts",
        artifact_views.reader,
        name="artifact-index",
    ),
    path(
        "projects/<str:project_id>/research/<str:run_id>/artifacts/<str:kind>",
        artifact_views.reader,
        name="artifact-reader",
    ),
    path(
        "projects/<str:project_id>/research/<str:run_id>/artifacts/<str:kind>/download",
        artifact_views.download,
        name="artifact-download",
    ),
    path(
        "projects/<str:project_id>/research/<str:run_id>/content/<str:section>",
        research_views.content,
    ),
    path(
        "projects/<str:project_id>/research/<str:run_id>/content/<str:section>/<str:evidence_id>",
        research_views.content,
    ),
    path("api/surveys/<str:survey_id>", surveys.detail),
    path("api/surveys/<str:survey_id>/publish", surveys.publish),
    path("api/surveys/<str:survey_id>/close", surveys.close),
    path("api/surveys/<str:survey_id>/export", surveys.export),
    path("api/surveys/<str:survey_id>/responses/export", surveys.export_responses),
    path("api/public/surveys/<str:public_id>", surveys.public),
    path("api/public/surveys/<str:public_id>/responses", surveys.respond),
]
