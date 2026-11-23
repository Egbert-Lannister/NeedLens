"""Saved artifact reading uses the current authorization and display projection."""

import json
import uuid
from types import SimpleNamespace

import pytest
from django.db import connection, transaction
from django.test.utils import CaptureQueriesContext

from need2code.core import models as m
from need2code.research import memory, memory_deletion, reads
from need2code.research.identity import stringify

pytestmark = pytest.mark.django_db
KINDS = ("report", "prd", "prompt", "actionPlan")
BODY = (
    "\r\n# 已保存的研究 🔎\r\n\r\n  Keep indentation and **Markdown**.\r\n\tcode  \r\n"
)


@pytest.fixture
def saved(client, settings, monkeypatch):
    settings.ALLOWED_HOSTS = ["testserver"]
    owner = m.User.objects.create(email=f"reader-{uuid.uuid4().hex}@example.invalid")
    project = m.Project.objects.create(userId=owner, title="Synthetic reader project")
    run = m.ValidationRun.objects.create(
        projectId=project,
        objective="Synthetic research objective",
        engineVersion=3,
        status="awaiting_approval",
        currentStage="reporting",
        researchState=stringify(
            {"revision": 7, "foregroundProtocol": "python-foreground-v1"}
        ),
    )
    snapshot = m.ResearchSnapshot.objects.create(
        runId=run,
        revision=7,
        plan="{}",
        evidence="[]",
        evaluation="{}",
        report=BODY,
        artifacts=stringify({kind: BODY + kind for kind in KINDS}),
    )
    from need2code.research import model_client

    def forbidden(*args, **kwargs):
        pytest.fail("Reading or downloading a saved artifact must never call a model")

    monkeypatch.setattr(model_client, "_request", forbidden)
    client.force_login(owner)
    return SimpleNamespace(
        owner=owner,
        project=project,
        run=run,
        snapshot=snapshot,
        client=client,
        url=f"/projects/{project.pk}/research/{run.pk}/artifacts",
    )


def no_store(response):
    assert "no-store" in response.headers.get("Cache-Control", "")
    assert "private" in response.headers.get("Cache-Control", "")


def state(saved, **changes):
    data = json.loads(saved.run.researchState)
    data.update(changes)
    saved.run.researchState = stringify(data)
    saved.run.save(update_fields=["researchState"])


def artifacts(saved, value):
    saved.snapshot.artifacts = stringify(value)
    saved.snapshot.save(update_fields=["artifacts"])


@pytest.mark.parametrize("kind", KINDS)
def test_owner_reads_and_downloads_exact_saved_utf8(saved, kind):
    response = saved.client.get(f"{saved.url}/{kind}")
    assert response.status_code == 200
    assert response.context["artifact"]["key"] == kind
    assert response.context["artifact"]["content"] == BODY + kind
    no_store(response)
    download = saved.client.get(f"{saved.url}/{kind}/download")
    assert download.status_code == 200
    assert download.content == (BODY + kind).encode("utf-8")
    assert download.headers["Content-Type"].lower() == "text/markdown; charset=utf-8"
    assert download.headers["Content-Disposition"] == (
        f'attachment; filename="need2code-r7-{kind}.md"'
    )
    no_store(download)


def test_index_chooses_first_saved_artifact_and_never_writes(saved):
    before_run = m.ValidationRun.objects.filter(pk=saved.run.pk).values().get()
    before_snapshot = (
        m.ResearchSnapshot.objects.filter(pk=saved.snapshot.pk).values().get()
    )
    counts = {
        model: model.objects.count()
        for model in (
            m.ResearchUsage,
            m.AgentStep,
            m.ResearchMemoryOperation,
            m.AiOutput,
        )
    }
    with CaptureQueriesContext(connection) as queries:
        response = saved.client.get(saved.url)
        for kind in KINDS:
            assert saved.client.get(f"{saved.url}/{kind}/download").status_code == 200
    assert response.status_code == 200
    assert response.context["artifact"]["key"] == "report"
    assert {item["key"] for item in response.context["artifacts"]} == set(KINDS)
    assert not any(
        query["sql"].lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE"))
        for query in queries
    )
    assert m.ValidationRun.objects.filter(pk=saved.run.pk).values().get() == before_run
    assert (
        m.ResearchSnapshot.objects.filter(pk=saved.snapshot.pk).values().get()
        == before_snapshot
    )
    assert {model: model.objects.count() for model in counts} == counts


@pytest.mark.parametrize("suffix", ["", "/report", "/report/download"])
def test_authentication_and_cross_owner_denial(saved, suffix):
    stranger = m.User.objects.create(
        email=f"stranger-{uuid.uuid4().hex}@example.invalid"
    )
    saved.client.force_login(stranger)
    denied = saved.client.get(saved.url + suffix)
    assert denied.status_code == 404
    assert BODY.encode() not in denied.content
    no_store(denied)
    saved.client.logout()
    anonymous = saved.client.get(saved.url + suffix)
    assert anonymous.status_code == 302
    assert anonymous.headers["Location"].startswith("/login?")
    no_store(anonymous)


def test_run_cannot_be_selected_through_another_owned_project(saved):
    other = m.Project.objects.create(userId=saved.owner, title="Different project")
    for suffix in ("", "/report", "/report/download"):
        response = saved.client.get(
            f"/projects/{other.pk}/research/{saved.run.pk}/artifacts{suffix}"
        )
        assert response.status_code == 404
        no_store(response)


@pytest.mark.parametrize(
    "kind", ["decisionBriefMarkdown", "artifactDraft", "REPORT", "unknown", "report.md"]
)
def test_type_allowlist_cannot_export_other_fields(saved, kind):
    artifacts(saved, {"report": BODY, kind: "HIDDEN"})
    for suffix in (f"/{kind}", f"/{kind}/download"):
        response = saved.client.get(saved.url + suffix)
        assert response.status_code == 404
        assert b"HIDDEN" not in response.content
        no_store(response)


@pytest.mark.parametrize("suffix", ["", "/report", "/report/download"])
def test_post_is_rejected_and_not_cached(saved, suffix):
    response = saved.client.post(saved.url + suffix, {"action": "advance"})
    assert response.status_code == 405
    no_store(response)


@pytest.mark.parametrize("kind", KINDS)
def test_missing_artifact_cannot_be_downloaded(saved, kind):
    artifacts(saved, {kind: "", "notAnArtifact": BODY})
    index = saved.client.get(saved.url)
    assert index.status_code == 200
    assert not index.context["artifact"]
    assert BODY.encode() not in index.content
    for suffix in (f"/{kind}", f"/{kind}/download"):
        response = saved.client.get(saved.url + suffix)
        assert response.status_code == 404
        no_store(response)


def test_non_text_saved_fields_are_not_displayed_or_exported(saved):
    artifacts(saved, {"report": {"text": "SECRET"}, "prd": ["SECRET"], "prompt": True})
    index = saved.client.get(saved.url)
    assert index.status_code == 200
    assert not index.context["artifact"]
    assert b"SECRET" not in index.content
    for kind in ("report", "prd", "prompt"):
        assert saved.client.get(f"{saved.url}/{kind}/download").status_code == 404


def test_no_snapshot_never_exposes_unreviewed_draft(saved):
    saved.snapshot.delete()
    state(saved, artifactDraft={"report": "DRAFT SECRET", "prd": "DRAFT SECRET"})
    response = saved.client.get(saved.url)
    assert response.status_code == 200
    assert not response.context["artifact"]
    assert b"DRAFT SECRET" not in response.content
    assert saved.client.get(f"{saved.url}/prd/download").status_code == 404


def test_current_revision_does_not_fall_back_to_older_saved_content(saved):
    state(saved, revision=8)
    response = saved.client.get(saved.url)
    assert response.status_code == 200
    assert not response.context["artifact"]
    assert saved.client.get(f"{saved.url}/report/download").status_code == 404


@pytest.mark.parametrize(
    "change,status",
    [({"purged": True}, 410), ({"contentBlock": "ARTIFACT_REVIEW_REJECTED"}, 409)],
)
def test_blocked_content_is_unavailable_even_if_snapshot_still_exists(
    saved, change, status
):
    state(saved, **change)
    for suffix in ("", "/report", "/report/download"):
        response = saved.client.get(saved.url + suffix)
        assert response.status_code == status
        assert BODY.encode() not in response.content
        no_store(response)


@pytest.mark.parametrize(
    "marker",
    [
        {"protocol": "python-registered-experiment-handoff-v1", "registeredCards": []},
        {"boundHandoff": {"workStepId": "missing-synthetic-receipt"}},
    ],
)
def test_real_handoff_validation_blocks_prd_and_prompt(saved, marker):
    value = {
        "report": BODY,
        "prd": "UNVERIFIED PRD",
        "prompt": "UNVERIFIED PROMPT",
        **marker,
    }
    artifacts(saved, value)
    raw = reads.snapshot_export(
        saved.owner.pk, saved.project.pk, saved.run.pk, saved.snapshot.pk
    )
    # The audit exporter deliberately retains invalid originals; the reader must not.
    assert raw["artifacts"]["prd"] == "UNVERIFIED PRD"
    assert any(
        check["status"] == "unverified"
        for check in raw["artifactVerification"].values()
    )
    response = saved.client.get(saved.url)
    assert response.status_code == 200
    assert b"UNVERIFIED PRD" not in response.content
    assert b"UNVERIFIED PROMPT" not in response.content
    assert saved.client.get(f"{saved.url}/report/download").content == BODY.encode()
    for kind in ("prd", "prompt"):
        for suffix in (f"/{kind}", f"/{kind}/download"):
            denied = saved.client.get(saved.url + suffix)
            assert denied.status_code == 404
            no_store(denied)


def shared_source(saved):
    origin = m.Project.objects.create(
        userId=saved.owner, title="Synthetic source project"
    )
    group = m.ResearchProjectGroup.objects.create(
        userId=saved.owner.pk, name="Reader test"
    )
    m.ResearchGroupMembership.objects.create(
        userId=saved.owner.pk,
        projectId=saved.project.pk,
        groupId=group.pk,
    )
    document = m.ResearchDocument.objects.create(
        userId=saved.owner.pk,
        originProjectId=origin.pk,
        originKey=uuid.uuid4().hex,
        sourceUrl="https://example.invalid/reader-source",
        visibility="public",
    )
    version = m.ResearchDocumentVersion.objects.create(
        documentId=document,
        contentHash="synthetic",
        data='{"text":"SYNTHETIC SOURCE"}',
    )
    m.ResearchMemoryGrant.objects.create(
        userId=saved.owner.pk, documentId=document, groupId=group
    )
    item = {
        "sourceId": "web",
        "kind": "article",
        "text": "SYNTHETIC SOURCE",
        "metadata": {"memory": {"versionId": version.pk}},
    }
    evidence = m.ResearchEvidence.objects.create(
        runId=saved.run,
        revision=7,
        dedupeKey="synthetic",
        contentHash="synthetic",
        independentKey="synthetic",
        sourceId="web",
        kind="article",
        url="",
        data=stringify(item),
    )
    m.ResearchEvidenceLink.objects.create(
        versionId=version,
        evidenceId=evidence.pk,
        projectId=saved.project.pk,
    )
    saved.snapshot.evidence = stringify([{**item, "id": evidence.pk}])
    saved.snapshot.save(update_fields=["evidence"])
    return document, group, evidence


@pytest.mark.parametrize("snapshot_only", [False, True])
def test_revoke_authorization_is_rechecked_after_successful_reads(saved, snapshot_only):
    document, group, evidence = shared_source(saved)
    if snapshot_only:
        # The saved snapshot alone is sufficient to retain the source dependency.
        evidence.delete()
    assert saved.client.get(saved.url).status_code == 200
    assert saved.client.get(f"{saved.url}/report/download").status_code == 200
    memory.share_or_revoke(
        saved.owner.pk,
        {
            "expectedRevision": document.revision,
            "idempotencyKey": uuid.uuid4().hex,
            "action": "revoke",
            "documentId": document.pk,
            "groupId": group.pk,
        },
    )
    for suffix in ("", "/report", "/report/download"):
        response = saved.client.get(saved.url + suffix)
        assert response.status_code == 403
        assert BODY.encode() not in response.content
        no_store(response)


def test_real_source_purge_removes_reader_access(saved):
    document, _group, _evidence = shared_source(saved)
    assert saved.client.get(saved.url).status_code == 200
    with transaction.atomic():
        memory_deletion.purge_document(saved.owner.pk, document.pk)
    saved.run.refresh_from_db()
    assert json.loads(saved.run.researchState)["purged"] is True
    for suffix in ("", "/report", "/report/download"):
        response = saved.client.get(saved.url + suffix)
        assert response.status_code == 410
        assert BODY.encode() not in response.content
        no_store(response)


def test_links_pin_snapshot_and_reject_changed_revision(saved):
    response = saved.client.get(saved.url)
    assert f"snapshot={saved.snapshot.pk}" in response.content.decode()
    for suffix in ("/report", "/report/download"):
        assert (
            saved.client.get(
                saved.url + suffix, {"snapshot": saved.snapshot.pk}
            ).status_code
            == 200
        )
    state(saved, revision=8)
    for suffix in ("", "/report", "/report/download"):
        response = saved.client.get(saved.url + suffix, {"snapshot": saved.snapshot.pk})
        assert response.status_code == 409
        assert BODY.encode() not in response.content
        no_store(response)


def test_legacy_run_and_large_text_have_safe_fallbacks(saved):
    large = "# Large\n" + "saved text\n" * 25_000
    artifacts(saved, {"report": large})
    response = saved.client.get(saved.url)
    assert response.status_code == 200
    assert response.context["raw_default"]
    assert response.context["large_text"]
    assert saved.client.get(f"{saved.url}/report/download").content == large.encode()
    saved.run.engineVersion = 1
    saved.run.save(update_fields=["engineVersion"])
    response = saved.client.get(saved.url)
    assert response.status_code == 200
    assert not response.context["artifact"]
    assert saved.client.get(f"{saved.url}/report/download").status_code == 404


@pytest.mark.parametrize(
    "kind", ["report%0D%0AX-Test%3Ayes", "..%5Cprompt", "prompt%22"]
)
def test_type_cannot_inject_paths_or_headers(saved, kind):
    response = saved.client.get(f"{saved.url}/{kind}/download")
    assert response.status_code == 404
    assert "Content-Disposition" not in response
    assert "X-Test" not in response
    no_store(response)


def test_complex_markdown_falls_back_to_original_without_truncating_download(saved):
    body = "|x" * 64 + "|\n" + "|---" * 64 + "|\n" + "|x|\n" * 400
    artifacts(saved, {"report": body})
    response = saved.client.get(saved.url)
    assert response.status_code == 200
    assert response.context["large_text"]
    assert response.context["raw_default"]
    assert response.context["artifact"]["content"] == body
    assert saved.client.get(f"{saved.url}/report/download").content == body.encode()
