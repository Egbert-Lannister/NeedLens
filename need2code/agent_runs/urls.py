from django.urls import path

from . import views

# Included after "api/projects/<str:project_id>/agent/".
urlpatterns = [
    path("runs", views.runs),
    path("runs/<str:run_id>", views.detail),
    path("runs/<str:run_id>/upgrade", views.upgrade),
    path("runs/<str:run_id>/insights", views.insight_api),
    path("runs/<str:run_id>/snapshots/<str:snapshot_id>", views.snapshot),
    path("runs/<str:run_id>/pause", views.stop, {"action": "pause"}),
    path("runs/<str:run_id>/cancel", views.stop, {"action": "cancel"}),
    path("runs/<str:run_id>/clarify", views.clarify),
    path("runs/<str:run_id>/plan", views.edit_plan),
    path("runs/<str:run_id>/approve-plan", views.approve_plan),
    path("runs/<str:run_id>/approve", views.approve),
    path("runs/<str:run_id>/advance", views.advance),
    path("runs/<str:run_id>/resume", views.resume),
    path("runs/<str:run_id>/queue", views.queue),
    path("runs/<str:run_id>/budget", views.budget),
    path("runs/<str:run_id>/subagents/<str:step_id>/messages", views.subagent_message),
    path("runs/<str:run_id>/execution", views.execution),
    path("runs/<str:run_id>/status", views.status_api),
]
