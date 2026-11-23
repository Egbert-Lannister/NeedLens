"""Independent self-hosted embeddings, authorization and physical accounting."""

import json
from dataclasses import replace

import httpx
import pytest
from asgiref.sync import async_to_sync
from django.db import connection, transaction
from django.utils import timezone
from test_agent_actions import add_material, create_run
from test_model_client import make_call

from need2code.compat import utf16_length, utf16_slice
from need2code.core import models as m
from need2code.core.embedding_models import (
    EmbeddingSettings,
    ResearchEmbeddingBatch,
    ResearchEmbeddingChunk,
)
from need2code.core.settings_service import public_settings, update_settings
from need2code.research import (
    agent_policy,
    context_tools,
    embedding_client,
    embedding_config,
    embedding_index,
    evidence,
    inquiries,
)
from need2code.research.identity import stringify, text_hash
from need2code.research.persistence import ResearchError, acquire_lease

pytestmark = pytest.mark.django_db(transaction=True)


def configure(owner, **changes):
    return update_settings(
        owner,
        {
            "embedding_base_url": "http://127.0.0.1:8123/v1",
            "embedding_model": "local-multilingual",
            **changes,
        },
    )


def test_embedding_settings_never_inherit_chat_or_server_secrets(monkeypatch):
    monkeypatch.setenv("CREDENTIALS_ENCRYPTION_KEY", "synthetic-embedding-key")
    call, run = make_call()
    monkeypatch.setenv("OPENAI_API_KEY", "not-for-embeddings")
    monkeypatch.setenv("DEEPSEEK_API_KEY", "also-not-for-embeddings")
    setting = configure(call.owner_id)
    assert (
        setting["embedding_configured"] and setting["embedding_api_key_masked"] is None
    )
    assert embedding_config.configured_target(call.owner_id).key == ""
    configure(call.owner_id, embedding_api_key="synthetic-independent-secret")
    assert (
        embedding_config.configured_target(call.owner_id).key
        == "synthetic-independent-secret"
    )
    masked = public_settings(run.projectId.userId)
    assert masked["embedding_api_key_masked"].startswith("••••")
    assert "synthetic-independent-secret" not in stringify(masked)
    configure(call.owner_id, clear_embedding_api_key=True)
    assert embedding_config.configured_target(call.owner_id).key == ""


@pytest.mark.parametrize(
    "url",
    [
        "http://localhost:8000/v1",
        "http://192.168.1.25:8080/v1",
        "https://[::1]:9000/v1",
    ],
)
def test_explicit_private_self_hosted_endpoints_are_allowed(url):
    assert embedding_config.normalize_url(url) == url


@pytest.mark.parametrize(
    "url",
    [
        "file:///secrets",
        "https://user:password@host/v1",
        "http://host/v1?key=secret",
        "http://host/v1#fragment",
        "http://host:bad/v1",
        "http://host/\nsecret",
    ],
)
def test_embedding_endpoint_rejects_credentials_fragments_and_bad_ports(url):
    with pytest.raises(ValueError):
        embedding_config.normalize_url(url)


def test_chunks_preserve_original_unicode_offsets_and_overlap():
    text = ("a😀中é" * 700) + "end"
    rows = list(embedding_index.chunks({"id": "one", "text": text}))
    assert len(rows) == 4
    for row in rows:
        assert utf16_slice(text, row["start"], row["end"]) == row["text"]
    assert rows[1]["text"][:150] == rows[0]["text"][-150:]
    assert rows[-1]["end"] == utf16_length(text)


@pytest.mark.parametrize("query", ["市场需求", "市场需求 market"])
def test_unspaced_chinese_exact_match_survives_semantic_top_k(query):
    run, _, _ = create_run("analyzing")
    target = {"endpoint": "http://127.0.0.1:8123/v1", "model": "synthetic"}
    configuration = embedding_config.EmbeddingTarget(
        target["endpoint"], target["model"]
    ).configuration()
    scope = {
        "ownerId": run.projectId.userId_id,
        "revision": 1,
        "retrieval": {"configuration": configuration},
    }
    rows = [
        {
            "id": f"chunk-{index:03}",
            "evidence_id": f"original-{index}",
            "material_hash": "synthetic-material",
            "start": 0,
            "end": len(text),
            "text": text,
            "text_hash": text_hash(text),
        }
        for index, text in enumerate(["无关材料"] * 50 + ["我们讨论市场需求与竞争格局"])
    ]
    embedding_index._put_vectors(
        run,
        scope,
        target,
        rows,
        "synthetic-batch",
        [[1.0, 0.0]] * 50 + [[0.0, 1.0]],
        lambda: None,
    )
    with connection.cursor() as cursor:
        cursor.execute(
            'SELECT chunkId FROM "ResearchEmbeddingFts" '
            'WHERE "ResearchEmbeddingFts" MATCH %s',
            ['"市场需求"'],
        )
        assert cursor.fetchall() == []  # unicode61 alone misses the substring.
    ranked, _ = embedding_index._rank(run, scope, target, rows, query, [1.0, 0.0])
    assert rows[-1]["id"] in ranked[:2]
    assert (
        ResearchEmbeddingChunk.objects.get(pk=rows[-1]["id"]).text == rows[-1]["text"]
    )
    restricted, _ = embedding_index._rank(
        run, scope, target, rows[:-1], query, [1.0, 0.0]
    )
    assert rows[-1]["id"] not in restricted


def response(vectors):
    return (
        200,
        {},
        json.dumps(
            {
                "data": [
                    {"index": index, "embedding": value}
                    for index, value in enumerate(vectors)
                ],
                "usage": {"prompt_tokens": 7, "total_tokens": 7},
            }
        ).encode(),
    )


def test_embedding_request_is_frozen_billed_once_and_replayed_without_network(
    monkeypatch,
):
    call, run = make_call()
    call = replace(call, purpose="embedding_document")
    configure(call.owner_id)
    target = embedding_config.configured_target(call.owner_id).identity()
    requests = []

    async def request(selected, body, timeout, cancelled):
        requests.append(json.loads(body))
        assert not selected.key
        return response([[1.0, 0.0], [0.0, 1.0]])

    monkeypatch.setattr(embedding_client, "_request", request)
    body = {
        "model": target["model"],
        "input": ["first", "second"],
        "encoding_format": "float",
    }
    first = embedding_client.execute(
        call, body, target_identity=target, authorize=lambda: None
    )
    second = embedding_client.execute(
        call, body, target_identity=target, authorize=lambda: None
    )
    assert not first["replayed"] and second["replayed"] and len(requests) == 1
    usage = m.ResearchUsage.objects.get(runId=run)
    assert usage.purpose == "embedding_document" and usage.inputTokens == 7
    assert usage.outputTokens is None and usage.estimatedCostUsd is None
    with pytest.raises(ResearchError, match="MODEL_RECOVERY_REQUEST_CHANGED"):
        embedding_client.execute(
            call,
            {**body, "input": ["modified"]},
            target_identity=target,
            authorize=lambda: None,
        )


@pytest.mark.parametrize(
    "vectors", [[[0.0, 0.0]], [[float("inf"), 1.0]], [[True, 1.0]], [[1.0], [0.0, 1.0]]]
)
def test_malformed_embedding_vectors_are_not_indexed(vectors):
    data = {
        "data": [
            {"index": index, "embedding": vector}
            for index, vector in enumerate(vectors)
        ]
    }
    with pytest.raises(ResearchError):
        embedding_client.vectors(data, len(vectors))


def hybrid_fixture(monkeypatch, count=35, embedding_budget=100, **settings):
    run, state, _ = create_run("analyzing")
    with transaction.atomic():
        ids = evidence.store(
            run,
            1,
            [
                {
                    "sourceId": "manual",
                    "kind": "manual",
                    "url": f"manual://embedding/{index}",
                    "title": f"source {index}",
                    "text": "No willingness to pay for the existing solution."
                    if index == count - 1
                    else f"Unrelated records {index}.",
                    "language": "en",
                    "method": "existing_project_import",
                    "completeness": "full",
                    "metadata": {},
                }
                for index in range(count)
            ],
            ["h1", "h2"],
        )
    state.update(
        agent_policy.initial_state(
            {
                "orchestration_mode": "agent",
                "agent_runtime": "tools",
                "agent_research": True,
            }
        )
    )
    planrow = m.ResearchPlan.objects.get(runId=run)
    plan = json.loads(planrow.data)
    plan["autonomy"] = {
        "protocol": "research-autonomy-v1",
        "maxDerivedQueries": 12,
        "maxMissionSegments": 8,
        "maxEmbeddingCalls": embedding_budget,
    }
    planrow.data = stringify(plan)
    planrow.save()
    with transaction.atomic():
        inquiries.approve(run, state, planrow)
    run.researchState = stringify(state)
    run.save()
    configure(run.projectId.userId_id, **settings)
    scope = context_tools.freeze_full_scope(run, state)
    token = acquire_lease(run.pk, run.projectId.userId_id)
    from need2code.research.ledger import Call

    call = Call(run.projectId.userId_id, run.pk, 1, token, "a" * 64, 0, "analysis")
    work = {
        "runId": run.pk,
        "revision": 1,
        "logicalTaskKey": call.logical_task_key,
        "agentRuntime": {"scope": scope},
    }
    seen = []

    async def request(target, raw, timeout, cancelled):
        body = json.loads(raw)
        seen.append(body)
        return response(
            [
                [1.0, 0.0]
                if "willingness" in text or text == "pricing resistance"
                else [0.0, 1.0]
                for text in body["input"]
            ]
        )

    monkeypatch.setattr(embedding_client, "_request", request)

    def authorize():
        run.refresh_from_db()
        context_tools.authorize_scope(run, json.loads(run.researchState), scope)

    return run, state, scope, call, work, seen, ids, authorize


def test_full_corpus_hybrid_finds_paraphrased_counterevidence_with_bounded_batches(
    monkeypatch,
):
    run, state, scope, call, work, seen, ids, authorize = hybrid_fixture(monkeypatch)
    args = context_tools.SearchEvidence(query="pricing resistance")
    result = embedding_index.search(
        call=call, work=work, scope=scope, arguments=args, authorize=authorize
    )
    assert result["retrieval_mode"] == "hybrid" and result["index_complete"]
    assert result["evidence"][0]["evidence_id"] == ids[-1]
    assert [len(item["input"]) for item in seen] == [32, 3, 1]
    assert ResearchEmbeddingChunk.objects.filter(run=run).count() == 35
    assert m.ResearchUsage.objects.filter(runId=run).count() == 3
    assert agent_policy.usage(run, state)["embedding_calls"] == 3
    assert agent_policy.usage(run, state)["model_calls"] == 3
    assert len(embedding_index.frozen_calls(run, state, work)) == 3
    assert len(embedding_index.quality_bindings(run, 1)) == 3
    repeated = embedding_index.search(
        call=call, work=work, scope=scope, arguments=args, authorize=authorize
    )
    assert repeated == result and len(seen) == 3
    history = embedding_index.public_receipts(run, state)
    assert history["entries"][0]["query"] == "pricing resistance"
    assert "No willingness" not in stringify(history)
    assert history["index"] == {
        "status": "ready",
        "required_chunks": 35,
        "indexed_chunks": 35,
        "reason": None,
    }


def test_partial_document_index_never_claims_hybrid_coverage(monkeypatch):
    run, state, scope, call, work, seen, _, authorize = hybrid_fixture(monkeypatch)
    original = embedding_client._request

    async def broken(target, body, timeout, cancelled):
        if seen:
            return 503, {"x-should-retry": "false"}, b"unavailable"
        return await original(target, body, timeout, cancelled)

    monkeypatch.setattr(embedding_client, "_request", broken)
    result = embedding_index.search(
        call=call,
        work=work,
        scope=scope,
        arguments=context_tools.SearchEvidence(query="willingness"),
        authorize=authorize,
    )
    assert result["retrieval_mode"] == "lexical_only" and not result["index_complete"]
    assert result["retrieval_reason"] == "EMBEDDING_HTTP_503"
    assert ResearchEmbeddingChunk.objects.filter(run=run).count() == 32
    assert embedding_index.public_receipts(run, state)["index"] == {
        "status": "degraded",
        "required_chunks": 35,
        "indexed_chunks": 32,
        "reason": "EMBEDDING_HTTP_503",
    }


@pytest.mark.parametrize(
    "change", ["material", "version", "grant", "link", "configuration"]
)
def test_current_authority_changes_clear_search_index_immediately(monkeypatch, change):
    run, _state, scope, call, work, seen, ids, authorize = hybrid_fixture(
        monkeypatch, count=1
    )
    embedding_index.search(
        call=call,
        work=work,
        scope=scope,
        arguments=context_tools.SearchEvidence(query="pricing resistance"),
        authorize=authorize,
    )
    link = m.ResearchEvidenceLink.objects.get(evidenceId=ids[0])
    if change == "material":
        m.ResearchEvidence.objects.filter(pk=ids[0]).update(data='{"purged":true}')
    elif change == "version":
        m.ResearchDocumentVersion.objects.filter(pk=link.versionId_id).update(
            data='{"changed":true}'
        )
    elif change == "link":
        link.delete()
    elif change == "configuration":
        configure(call.owner_id, embedding_model="different")
    else:
        group = m.ResearchProjectGroup.objects.create(userId=call.owner_id, name="test")
        grant = m.ResearchMemoryGrant.objects.create(
            userId=call.owner_id, documentId=link.versionId.documentId, groupId=group
        )
        m.ResearchMemoryGrant.objects.filter(pk=grant.pk).update(
            revokedAt=timezone.now()
        )
    assert not ResearchEmbeddingChunk.objects.filter(run=run).exists()
    with connection.cursor() as cursor:
        cursor.execute('SELECT COUNT(*) FROM "ResearchEmbeddingFts"')
        assert cursor.fetchone()[0] == 0
    if change not in {"grant", "configuration"}:
        with pytest.raises(ResearchError):
            embedding_index.search(
                call=call,
                work=work,
                scope=scope,
                arguments=context_tools.SearchEvidence(query="pricing resistance"),
                authorize=authorize,
            )
    assert len(seen) == 2


def test_v2_remains_lexical_and_v3_missing_configuration_is_explicit(monkeypatch):
    run, state, _ = create_run("analyzing")
    with transaction.atomic():
        add_material(run)
    assert (
        context_tools.freeze_full_scope(run, state)["protocol"] == "research-context-v2"
    )
    state["agentControl"] = {"retrievalProfile": "hybrid-v1"}
    run.researchState = stringify(state)
    run.save()
    scope = context_tools.freeze_full_scope(run, state)
    assert (
        scope["protocol"] == "research-context-v3"
        and scope["retrieval"]["target"] is None
    )
    assert not EmbeddingSettings.objects.filter(
        user_id=run.projectId.userId_id
    ).exists()
    assert not ResearchEmbeddingBatch.objects.exists()


@pytest.mark.parametrize("key", ["", "independent-test-key"])
def test_transport_disables_redirects_env_and_uses_only_explicit_key(monkeypatch, key):
    requests = []
    original = httpx.AsyncClient

    class Body(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b"redirect"

    def handler(request):
        requests.append(request)
        return httpx.Response(
            307, headers={"location": "http://other-host/secret"}, stream=Body()
        )

    def client(**kwargs):
        assert kwargs["trust_env"] is False
        assert kwargs["follow_redirects"] is False
        return original(transport=httpx.MockTransport(handler), **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)
    target = embedding_config.EmbeddingTarget("http://127.0.0.1:8123/v1", "model", key)
    status, _, _ = async_to_sync(embedding_client._request)(
        target, b"{}", 5, lambda: False
    )
    assert status == 307 and len(requests) == 1
    assert str(requests[0].url) == "http://127.0.0.1:8123/v1/embeddings"
    assert requests[0].headers.get("authorization") == (
        "Bearer " + key if key else None
    )


def test_two_rewrites_are_frozen_billed_individually_and_persistently_limited(
    monkeypatch,
):
    run, state, scope, call, work, seen, _, authorize = hybrid_fixture(
        monkeypatch, count=2
    )
    arguments = context_tools.HybridSearchEvidence(
        query="pricing resistance",
        query_variants=["willingness to pay", "cost objections"],
        rewrite_trigger="unresolved_gap",
    )
    result = embedding_index.search(
        call=call, work=work, scope=scope, arguments=arguments, authorize=authorize
    )
    assert result["retrieval_mode"] == "hybrid"
    assert len(result["rewrites"]) == 2 and len(result["query_attempt_ids"]) == 3
    assert (
        len(seen) == 4
        and m.ResearchUsage.objects.filter(runId=run, purpose="embedding_query").count()
        == 3
    )
    assert len({item["evidence_id"] for item in result["evidence"]}) == len(
        result["evidence"]
    )
    repeated = embedding_index.search(
        call=call, work=work, scope=scope, arguments=arguments, authorize=authorize
    )
    assert repeated == result and len(seen) == 4
    denied = arguments.model_copy(update={"query_variants": ["third new variant"]})
    with pytest.raises(ResearchError, match="CONTEXT_REWRITE_BUDGET_EXHAUSTED"):
        embedding_index.search(
            call=call,
            work={**work, "logicalTaskKey": "b" * 64},
            scope=scope,
            arguments=denied,
            authorize=authorize,
        )
    assert len(seen) == 4
    assert (
        embedding_index.public_receipts(run, state)["entries"][0]["rewrites"]
        == result["rewrites"]
    )


@pytest.mark.parametrize("trigger", ["no_hits", "repeated_hits"])
def test_unobserved_rewrite_trigger_is_rejected_before_any_network(
    monkeypatch, trigger
):
    _, _, scope, call, work, seen, _, authorize = hybrid_fixture(monkeypatch, count=1)
    with pytest.raises(ResearchError, match="CONTEXT_REWRITE_TRIGGER_UNSUPPORTED"):
        embedding_index.search(
            call=call,
            work=work,
            scope=scope,
            authorize=authorize,
            arguments=context_tools.HybridSearchEvidence(
                query="original", query_variants=["variant"], rewrite_trigger=trigger
            ),
        )
    assert not seen and not ResearchEmbeddingBatch.objects.exists()


def test_lexical_fallback_expands_zero_hits_without_synthetic_embedding_cost(
    monkeypatch,
):
    _, _, scope, call, work, seen, ids, authorize = hybrid_fixture(
        monkeypatch, count=1, embedding_budget=0
    )
    result = embedding_index.search(
        call=call,
        work=work,
        scope=scope,
        authorize=authorize,
        arguments=context_tools.HybridSearchEvidence(query="pricing resistance"),
    )
    assert result["retrieval_mode"] == "lexical_only" and not result["evidence"]
    result = embedding_index.search(
        call=call,
        work=work,
        scope=scope,
        authorize=authorize,
        arguments=context_tools.HybridSearchEvidence(
            query="pricing resistance",
            query_variants=["willingness"],
            rewrite_trigger="no_hits",
        ),
    )
    assert result["evidence"][0]["evidence_id"] == ids[0]
    assert result["rewrites"] == [{"query": "willingness", "trigger": "no_hits"}]
    assert not seen and not m.ResearchUsage.objects.exists()


def test_embedding_subquota_is_physical_and_partial_index_remains_lexical(monkeypatch):
    run, state, scope, call, work, seen, _, authorize = hybrid_fixture(
        monkeypatch, embedding_budget=1
    )
    result = embedding_index.search(
        call=call,
        work=work,
        scope=scope,
        authorize=authorize,
        arguments=context_tools.HybridSearchEvidence(query="pricing resistance"),
    )
    assert result["retrieval_mode"] == "lexical_only" and not result["index_complete"]
    assert result["retrieval_reason"] == "EMBEDDING_BUDGET_EXHAUSTED"
    assert agent_policy.usage(run, state)["embedding_calls"] == len(seen) == 1
    assert ResearchEmbeddingChunk.objects.count() == 32


def test_malformed_cursor_fails_before_index_or_paid_query(monkeypatch):
    _, _, scope, call, work, seen, _, authorize = hybrid_fixture(monkeypatch, count=1)
    with pytest.raises(ResearchError, match="CONTEXT_INVALID_CURSOR"):
        embedding_index.search(
            call=call,
            work=work,
            scope=scope,
            authorize=authorize,
            arguments=context_tools.HybridSearchEvidence(
                query="pricing resistance", cursor="hybrid:not-json"
            ),
        )
    assert not seen and not ResearchEmbeddingBatch.objects.exists()


def test_mid_request_revocation_discards_response_but_records_physical_usage(
    monkeypatch,
):
    call, run = make_call()
    call = replace(call, purpose="embedding_document")
    configure(call.owner_id)
    revoked = False

    async def request(*args):
        nonlocal revoked
        revoked = True
        return response([[1.0, 0.0]])

    def authorize():
        if revoked:
            raise ResearchError("MEMORY_ACCESS_REVOKED", 403)

    monkeypatch.setattr(embedding_client, "_request", request)
    target = embedding_config.configured_target(call.owner_id).identity()
    with pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"):
        embedding_client.execute(
            call,
            {"model": target["model"], "input": ["one"]},
            target_identity=target,
            authorize=authorize,
        )
    assert m.ResearchUsage.objects.get(runId=run).status == "failed"
    record = json.loads(m.ResearchMemoryOperation.objects.get(scope=call.scope).result)
    assert record["status"] == "response_discarded" and "response" not in record


def test_deleting_unrelated_document_preserves_batch_recovery_proof(monkeypatch):
    run, state, scope, call, work, _, _, authorize = hybrid_fixture(
        monkeypatch, count=1
    )
    embedding_index.search(
        call=call,
        work=work,
        scope=scope,
        authorize=authorize,
        arguments=context_tools.HybridSearchEvidence(query="pricing resistance"),
    )
    unrelated = m.ResearchDocument.objects.create(
        userId=call.owner_id,
        originProjectId=run.projectId_id,
        kind="manual",
        originKey="unrelated",
        sourceUrl="manual://unrelated",
    )
    unrelated.delete()
    assert len(embedding_index.frozen_calls(run, state, work)) == 2
    assert len(embedding_index.public_receipts(run, state)["entries"]) == 1


def test_legacy_search_schema_does_not_gain_query_variants():
    assert (
        "query_variants"
        not in context_tools.FindEvidence.model_json_schema()["properties"]
    )
    assert (
        "query_variants"
        not in context_tools.SearchEvidence.model_json_schema()["properties"]
    )
    assert (
        context_tools.HybridSearchEvidence.model_json_schema()["properties"][
            "query_variants"
        ]["maxItems"]
        == 2
    )


def test_model_version_and_prefixes_are_frozen_and_used_in_actual_batches(monkeypatch):
    run, state, scope, call, work, seen, _, authorize = hybrid_fixture(
        monkeypatch,
        count=3,
        embedding_version="v2026",
        embedding_query_prefix="query: ",
        embedding_document_prefix="passage: ",
        embedding_batch_size=2,
    )
    embedding_index.search(
        call=call,
        work=work,
        scope=scope,
        authorize=authorize,
        arguments=context_tools.HybridSearchEvidence(query="pricing resistance"),
    )
    assert [len(body["input"]) for body in seen] == [2, 1, 1]
    assert all(
        text.startswith("passage: ") for body in seen[:2] for text in body["input"]
    )
    assert seen[-1]["input"] == ["query: pricing resistance"]
    assert scope["retrieval"]["configuration"]["version"] == "v2026"
    bindings = embedding_index.quality_bindings(run, 1)
    assert all(set(binding["target"]) == {"endpoint", "model"} for binding in bindings)
    configure(call.owner_id, embedding_version="v2027")
    assert not ResearchEmbeddingChunk.objects.exists()
    with pytest.raises(ResearchError, match="EMBEDDING_TARGET_CHANGED"):
        embedding_index.frozen_calls(run, state, work)
    assert ResearchEmbeddingBatch.objects.count() == 3


@pytest.mark.parametrize(
    "field,value",
    [
        ("embedding_batch_size", 0),
        ("embedding_batch_size", 33),
        ("embedding_batch_size", True),
        ("embedding_batch_size", "4"),
        ("embedding_query_prefix", "q" * 129),
        ("embedding_document_prefix", None),
        ("embedding_version", "x" * 161),
    ],
)
def test_invalid_embedding_configuration_is_rejected_atomically(field, value):
    call, _ = make_call()
    with pytest.raises(ValueError):
        configure(call.owner_id, **{field: value})
    assert not EmbeddingSettings.objects.filter(user_id=call.owner_id).exists()
