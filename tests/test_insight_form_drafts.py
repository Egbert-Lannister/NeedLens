"""Rejected insight page commands retain the exact, scoped user draft."""

import copy
import json
import uuid
from html.parser import HTMLParser

import pytest
from django.utils.html import escape
from test_insight_contracts import saved_run  # noqa: F401

from need2code.compat import iso_milliseconds
from need2code.core.models import ResearchExperimentV3, User
from need2code.research import experiments
from need2code.research.persistence import next_timestamp

pytestmark = pytest.mark.django_db


class Forms(HTMLParser):
    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.forms = []
        self.form = None
        self.field = None
        self.select = None
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "form":
            self.form = {}
            self.forms.append(self.form)
        if self.form is None:
            return
        name = attrs.get("name")
        if tag == "input" and name:
            if attrs.get("type") == "checkbox":
                self.form[name] = (
                    attrs.get("value", "on") if "checked" in attrs else None
                )
            else:
                self.form[name] = attrs.get("value", "")
        elif tag == "textarea" and name:
            self.field = name
            self.form[name] = ""
        elif tag == "select":
            self.select = name
        elif (
            tag == "option"
            and self.select
            and (self.select not in self.form or "selected" in attrs)
        ):
            self.form[self.select] = attrs.get("value", "")

    def handle_data(self, data):
        if self.field and self.form is not None:
            self.form[self.field] += data

    def handle_endtag(self, tag):
        if tag == "form":
            self.form = None
        elif tag == "textarea":
            self.field = None
        elif tag == "select":
            self.select = None


@pytest.fixture
def page_data(request, client):
    owner, _project, run, _plan, original, _snapshot = request.getfixturevalue(
        "saved_run"
    )
    client.force_login(owner)
    card = {
        "template": "interview",
        "title": "Saved trial",
        "hypothesisIds": ["h"],
        "audience": "Saved audience",
        "recruitment": "Saved recruitment",
        "steps": ["Observe a task"],
        "questions": [],
        "metrics": [
            {
                "name": "Original count",
                "definition": "Observed count",
                "decisionRule": "Saved rule",
                "proposed": True,
            }
        ],
        "risks": [],
        "materials": [],
        "features": [
            {
                "name": "Notes",
                "hypothesisId": "h",
                "kind": "experiment",
                "measurement": "Observe notes",
            }
        ],
        "limitations": [],
    }
    rows = []
    for title in ("First saved trial", "Second saved trial"):
        data = {**copy.deepcopy(card), "title": title}
        row = ResearchExperimentV3.objects.create(
            runId=run.pk, revision=1, version=1, status="ready", data=json.dumps(data)
        )
        experiments.save_version(row, True)
        rows.append(row)
    return run, rows, original


def post_body(run, action, **values):
    return {
        "action": action,
        "revision": "1",
        "updated_at": iso_milliseconds(run.updatedAt),
        "operation_key": uuid.uuid4().hex,
        **values,
    }


def post(client, run, body):
    return client.post(f"/projects/{run.projectId_id}/research/{run.pk}", body)


def form(response, action, experiment_id=None):
    return next(
        item
        for item in Forms(response.content.decode()).forms
        if item.get("action") == action
        and (experiment_id is None or item.get("experiment_id") == experiment_id)
    )


def assert_envelope(actual, body):
    for key in ("revision", "updated_at", "operation_key"):
        assert actual[key] == body[key]


def test_correction_retains_invalid_selection_long_text_and_escaped_markup(
    page_data, client
):
    run, _rows, original = page_data
    body = post_body(
        run,
        "draftCorrections",
        hypothesis_id="unknown-hypothesis",
        evidence_id=original.pk,
        kind="audience",
        reason="Draft <script>alert(1)</script>\n" + "long reason " * 380,
    )
    response = post(client, run, body)
    assert response.status_code == 400
    actual = form(response, "draftCorrections")
    for key in ("hypothesis_id", "evidence_id", "kind", "reason"):
        assert actual[key] == body[key]
    assert_envelope(actual, body)
    assert "<script>alert(1)</script>" not in response.content.decode()
    assert str(escape(body["reason"])) in response.content.decode()


@pytest.mark.parametrize("confirmed", [False, True])
def test_save_experiment_retains_only_matching_draft_and_checkbox(
    page_data, client, confirmed
):
    run, rows, _original = page_data
    body = post_body(
        run,
        "saveExperiment",
        experiment_id=rows[0].pk,
        experiment_version="1",
        title="",
        audience="My <audience>\n" * 100,
        recruitment="Private recruitment notes",
        decision_rule_0="My unsaved decision rule",
    )
    if confirmed:
        body["thresholds_confirmed"] = "yes"
    response = post(client, run, body)
    assert response.status_code == 400
    actual = form(response, "saveExperiment", rows[0].pk)
    for key in (
        "title",
        "audience",
        "recruitment",
        "decision_rule_0",
        "experiment_version",
    ):
        assert actual[key] == body[key]
    assert actual["thresholds_confirmed"] == ("yes" if confirmed else None)
    assert_envelope(actual, body)
    assert form(response, "saveExperiment", rows[1].pk)["title"] == "Second saved trial"
    assert form(response, "submitExperimentResult", rows[0].pk)["observations"] == ""
    rows[0].refresh_from_db()
    assert rows[0].version == 1


@pytest.mark.parametrize("checked", [False, True])
def test_result_retains_every_field_including_invalid_sample_and_options(
    page_data, client, checked
):
    run, rows, _original = page_data
    body = result_body(run, rows[0])
    if checked:
        body.update(direct_observation="yes", attested="yes")
    response = post(client, run, body)
    assert response.status_code == 400
    actual = form(response, "submitExperimentResult", rows[0].pk)
    for key, value in body.items():
        assert actual[key] == value
    for key in ("direct_observation", "attested"):
        assert actual[key] == ("yes" if checked else None)
    assert form(response, "submitExperimentResult", rows[1].pk)["observations"] == ""
    assert form(response, "saveExperiment", rows[0].pk)["title"] == "First saved trial"
    assert "<script>alert(1)</script>" not in response.content.decode()


def result_body(run, row):
    return post_body(
        run,
        "submitExperimentResult",
        experiment_id=row.pk,
        experiment_version="1",
        result_kind="observed",
        observations="Original <script>alert(1)</script>\n" + "long notes " * 3000,
        metric_name_0="Original count",
        metric_value_0="7 < 10",
        sample_size_0="invalid count",
        language="en",
        region="ZZ",
        source_label="Original material <label>",
        limitations="First line\nSecond line",
    )


def test_version_conflict_uses_original_metric_schema_and_all_retry_tokens(
    page_data, client
):
    run, rows, _original = page_data
    row = rows[0]
    body = post_body(
        run,
        "saveExperiment",
        experiment_id=row.pk,
        experiment_version="1",
        title="My title",
        audience="My audience",
        recruitment="My recruitment",
        decision_rule_0="Old count rule",
        thresholds_confirmed="yes",
    )
    changed = json.loads(row.data)
    changed["metrics"][0]["name"] = "Different current metric"
    changed["metrics"].append({**changed["metrics"][0], "name": "Added metric"})
    row.data, row.version = json.dumps(changed), 2
    row.save()
    experiments.save_version(row, True)
    run.updatedAt = next_timestamp(run.updatedAt)
    run.save(update_fields=["updatedAt"])
    response = post(client, run, body)
    assert response.status_code == 409
    actual = form(response, "saveExperiment", row.pk)
    assert_envelope(actual, body)
    assert actual["experiment_version"] == "1"
    assert actual["decision_rule_0"] == body["decision_rule_0"]
    assert "decision_rule_1" not in actual
    draft = next(
        item
        for item in response.context["insights"]["experiments"]
        if item["id"] == row.pk
    )["edit_form"]
    assert draft["metrics"][0]["name"] == "Original count"
    # Retrying the preserved draft must not overwrite the newer card.
    assert post(client, run, actual).status_code == 409
    row.refresh_from_db()
    assert json.loads(row.data) == changed


@pytest.mark.parametrize(
    "action", ["draftCorrections", "saveExperiment", "submitExperimentResult"]
)
@pytest.mark.parametrize("change", ["running", "deleted"])
def test_unavailable_form_keeps_safe_readonly_draft(page_data, client, action, change):
    run, rows, original = page_data
    if action == "submitExperimentResult":
        body = result_body(run, rows[0])
        text = body["observations"]
    elif action == "saveExperiment":
        body = post_body(
            run,
            action,
            experiment_id=rows[0].pk,
            experiment_version="1",
            title="Unsaved title",
            audience="Unsaved audience <x>",
            recruitment="Unsaved recruitment",
            decision_rule_0="Unsaved rule",
        )
        text = body["audience"]
    else:
        body = post_body(
            run,
            action,
            hypothesis_id="h",
            evidence_id=original.pk,
            kind="interpretation",
            reason="Unsaved correction <x>",
        )
        text = body["reason"]
    if change == "running" or action == "draftCorrections":
        run.status = "running"
        run.save(update_fields=["status"])
    else:
        rows[0].delete()
    response = post(client, run, body)
    assert response.status_code in (400, 404, 409)
    html = response.content.decode()
    assert "data-insight-unsaved-draft" in html
    assert str(escape(text)) in html
    matching = [
        item
        for item in Forms(html).forms
        if item.get("action") == action
        and item.get("experiment_id") == body.get("experiment_id")
    ]
    assert matching == []
    assert "data-advance-form" not in html
    assert 'data-worker-active="true"' not in html


def test_no_longer_ready_result_is_readonly_and_foreign_owner_sees_no_draft(
    page_data, client
):
    run, rows, _original = page_data
    body = result_body(run, rows[0])
    rows[0].status = "draft"
    rows[0].save(update_fields=["status"])
    response = post(client, run, body)
    assert response.status_code == 400
    assert "data-insight-unsaved-draft" in response.content.decode()
    assert str(escape(body["observations"])) in response.content.decode()
    other = User.objects.create(email="foreign-draft@example.invalid")
    client.force_login(other)
    response = post(client, run, body)
    assert response.status_code == 404
    assert response.context["submitted"] is None
    assert "Original &lt;script&gt;" not in response.content.decode()
    assert "data-insight-unsaved-draft" not in response.content.decode()


def test_correction_and_experiment_draft_can_be_corrected_and_replayed(
    page_data, client
):
    run, rows, original = page_data
    body = post_body(
        run,
        "draftCorrections",
        hypothesis_id="h",
        evidence_id=original.pk,
        kind="interpretation",
        reason="",
    )
    response = post(client, run, body)
    assert response.status_code == 400
    retry = form(response, "draftCorrections")
    retry["reason"] = "Corrected explanation"
    assert post(client, run, retry).status_code == 302
    assert post(client, run, retry).status_code == 302
    run.refresh_from_db()
    body = post_body(
        run,
        "saveExperiment",
        experiment_id=rows[0].pk,
        experiment_version="1",
        title="",
        audience="My audience",
        recruitment="My recruitment",
        decision_rule_0="My decision rule",
        thresholds_confirmed="yes",
    )
    response = post(client, run, body)
    assert response.status_code == 400
    retry = form(response, "saveExperiment", rows[0].pk)
    retry["title"] = "Corrected title"
    assert post(client, run, retry).status_code == 302
    assert post(client, run, retry).status_code == 302
    rows[0].refresh_from_db()
    assert rows[0].version == 2
    assert json.loads(rows[0].data)["metrics"][0]["decisionRule"] == "My decision rule"


def test_result_domain_error_retains_empty_attestation_and_old_revision(
    page_data, client
):
    run, rows, _original = page_data
    body = result_body(run, rows[0])
    body["sample_size_0"] = "4"
    response = post(client, run, body)
    assert response.status_code == 400
    actual = form(response, "submitExperimentResult", rows[0].pk)
    assert actual["attested"] is None
    assert actual["observations"] == body["observations"]
    body["revision"] = "2"
    response = post(client, run, body)
    assert response.status_code == 409
    assert_envelope(form(response, "submitExperimentResult", rows[0].pk), body)
