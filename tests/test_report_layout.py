"""Exercise layout planning against real evaluation receipts and the saved reader."""

import json
from copy import deepcopy

import pytest
from test_agent_actions import TARGET
from test_analysis_admission import admitted_run, extract_all
from test_investigation_evaluation import commit as commit_evaluation
from test_investigation_progress import saved_for

from need2code.core import models as m
from need2code.research import (
    agent_actions,
    evaluation,
    model_client,
    reads,
    report_layout,
    reporting,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


@pytest.fixture
def ready():
    run, state, plan = admitted_run(text="Researchers lose original notes.")
    extract_all(run, state, plan)
    run.currentStage = "evaluating"
    state["pythonEvaluationScopes"] = saved_for(
        evaluation.inputs(run, state), answered={"audience"}
    )
    commit_evaluation(run, state, evaluation.prepare(run, state, TARGET))
    work = reporting.prepare(run, state, TARGET)
    reporting.authorize(run, state, work)
    return run, state, work


def panel(dataset, chart, width="full"):
    return {"dataset": dataset, "chart": chart, "width": width}


LAYOUT = {
    "sections": [
        panel("metrics", "metrics"),
        panel("decision", "callout"),
        panel("gaps", "donut", "half"),
        panel("roles", "columns", "half"),
        panel("observations", "quotes"),
    ]
}


def store(ready, layout):
    run, state, work = ready
    step = m.AgentStep.objects.create(
        runId=run,
        sequence=m.AgentStep.objects.filter(runId=run).count() + 1,
        stage="reporting",
        tool="report",
        input=stringify(work),
    )
    state["foregroundWork"] = {"stepId": step.pk}
    reporting.commit(run, state, layout)
    state.pop("foregroundWork")
    run.researchState = stringify(state)
    run.save()
    return m.ResearchSnapshot.objects.get(runId=run)


def test_agent_chooses_order_chart_and_width_for_the_same_evaluation(ready):
    run, state, work = ready
    assert work["agent"]["skills"][0]["name"] == "research-report-layout"
    assert agent_actions.candidates(run, state)[0]["budget"] == "model"
    payload = json.loads(work["request"]["messages"][1]["content"])
    assert "donut" in payload["availableDatasets"]["gaps"]["charts"]
    assert "Researchers lose original notes." not in stringify(payload)
    context = work["context"]
    result = context["evaluation"]
    before = deepcopy(result)
    other = {
        "sections": [
            panel("decision", "callout"),
            panel("observations", "quotes"),
            panel("scopes", "cards"),
            panel("gaps", "bars"),
        ]
    }
    for value in (LAYOUT, other):
        checked = reporting.validate(stringify(value), context)
        saved = report_layout.seal(context["plan"], result, "report", 1, checked)
        for english in (True, False):
            blocks = report_layout.render(
                context["plan"], result, 1, saved, english=english
            )["sections"]
            assert [
                {k: b[k] for k in ("dataset", "chart", "width")} for b in blocks
            ] == value["sections"]
            gaps = next(b for b in blocks if b["dataset"] == "gaps")
            assert sum(r["value"] for r in gaps["rows"]) == len(result["gaps"])
            if gaps["chart"] == "donut":
                assert gaps["total"] == len(result["gaps"])
                assert gaps["gradient"].startswith("conic-gradient(var(--vr-")
    assert result == before
    old = dict(state)
    old.pop("reportLayoutPolicy")
    assert reporting.prepare(run, old, TARGET)["request"] == {"internal": "report"}
    assert agent_actions.candidates(run, old)[0]["budget"] == "local"


def test_no_model_content_and_no_hiding_contrary_evidence(ready):
    context = ready[2]["context"]
    for change in (
        {"dataset": "unknown"},
        {"chart": "<script>"},
        {"chart": "donut"},
        {"width": "url(never)"},
        {"value": 999},
        {"rows": []},
        {"title": "Verified payments"},
    ):
        invalid = deepcopy(LAYOUT)
        invalid["sections"][1].update(change)
        with pytest.raises(ResearchError, match="INVALID_REPORT_LAYOUT"):
            reporting.validate(stringify(invalid), context)
    catalog = report_layout.datasets(context["plan"], context["evaluation"])
    for sections in (LAYOUT["sections"][:-1], LAYOUT["sections"] * 2):
        with pytest.raises(ResearchError, match="INVALID_REPORT_LAYOUT"):
            report_layout.validate({"sections": sections}, catalog)
    catalog["opposition"] = catalog["observations"]
    with pytest.raises(ResearchError, match="INVALID_REPORT_LAYOUT"):
        report_layout.validate(LAYOUT, catalog)
    with pytest.raises(ResearchError, match="MODEL_DUPLICATE_JSON_KEYS"):
        reporting.validate('{"sections":[],"sections":[]}', context)


def test_saved_reader_revalidates_before_render_and_leaves_markdown_intact(
    ready, client, monkeypatch, settings
):
    settings.ALLOWED_HOSTS = ["testserver"]
    run, state, work = ready
    snapshot = store(ready, reporting.validate(stringify(LAYOUT), work["context"]))
    owner = run.projectId.userId
    client.force_login(owner)
    url = f"/projects/{run.projectId_id}/research/{run.pk}/artifacts/report"
    monkeypatch.setattr(
        model_client, "execute", lambda *a, **kw: pytest.fail("reader called provider")
    )
    response = client.get(url)
    assert response.status_code == 200
    assert b'data-origin="agent"' in response.content
    assert b'data-chart="donut"' in response.content
    assert b"Researchers lose original notes." in response.content
    assert client.get(url + "/download").content == snapshot.report.encode()
    assert client.get(url + "?snapshot=stale").status_code == 409
    artifacts = json.loads(snapshot.artifacts)
    modified = deepcopy(artifacts)
    modified["reportLayout"]["sections"][0]["title"] = "forged"
    snapshot.artifacts = stringify(modified)
    snapshot.save()
    assert b"data-visual-report" not in client.get(url).content
    exported = reads.snapshot_export(owner.pk, run.projectId_id, run.pk, snapshot.pk)
    assert exported["artifactVerification"]["reportLayout"]["status"] == "unverified"
    artifacts.pop("reportLayout")
    snapshot.artifacts = stringify(artifacts)
    snapshot.save()
    assert b'data-origin="adaptive"' in client.get(url).content
    snapshot.refresh_from_db()
    assert "reportLayout" not in json.loads(snapshot.artifacts)
    result = json.loads(snapshot.evaluation)
    result["gaps"][0]["status"] = "user_required"
    snapshot.evaluation = stringify(result)
    snapshot.save()
    assert b"data-visual-report" not in client.get(url).content
    run.researchState = stringify({**state, "contentBlock": "FORBIDDEN"})
    run.save()
    assert client.get(url).status_code == 409
