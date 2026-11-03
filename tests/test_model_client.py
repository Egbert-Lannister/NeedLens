import json
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from django.db import transaction

from need2code.core.models import (
    Project,
    ResearchMemoryOperation,
    ResearchUsage,
    User,
    ValidationRun,
)
from need2code.research.ledger import Call
from need2code.research.model_client import ModelTarget, execute, strict_json
from need2code.research.persistence import ResearchError, acquire_lease, fenced


@pytest.fixture
def model_server():
    received = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            received.append(body)
            text = (
                '{"answer":"frozen"}'
                if body.get("model") != "bad-json"
                else '{"answer":1,"answer":2}'
            )
            payload = json.dumps(
                {
                    "choices": [
                        {"message": {"content": text}, "finish_reason": "stop"}
                    ],
                    "usage": None,
                }
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}/v1", received
    server.shutdown()
    server.server_close()
    thread.join()


def make_call():
    owner = User.objects.create(
        email=uuid.uuid4().hex + "@example.com", password="unusable"
    )
    project = Project.objects.create(
        userId=owner, title="Ledger", ideaDescription="Frozen responses"
    )
    run = ValidationRun.objects.create(
        projectId=project,
        objective="Frozen",
        engineVersion=3,
        status="running",
        researchState='{"revision":1}',
    )
    token = acquire_lease(run.pk, owner.pk)
    return Call(owner.pk, run.pk, 1, token, "a" * 64, 0, "synthetic-model-test"), run


def test_real_model_http_replays_without_call_and_keeps_unknown_usage(model_server):
    endpoint, received = model_server
    call, run = make_call()
    target = ModelTarget(endpoint, "synthetic", "synthetic/model", "local-test-only")
    request = {
        "model": "synthetic",
        "messages": [{"role": "user", "content": "Frozen fixture"}],
    }
    first = execute(call, request, target=target, validate=strict_json)
    second = execute(call, request, target=target, validate=strict_json)
    assert first["value"] == second["value"] == {"answer": "frozen"}
    assert not first["replayed"] and second["replayed"] and len(received) == 1
    usage = ResearchUsage.objects.get(runId=run)
    assert (
        usage.inputTokens is None
        and usage.outputTokens is None
        and usage.totalTokens is None
    )
    assert usage.estimatedCostUsd is None
    changed = {**request, "temperature": 0.8}
    with pytest.raises(ResearchError, match="REQUEST_CHANGED"):
        execute(call, changed, target=target)
    assert len(received) == 1


def test_content_failure_is_cached_without_automatic_repair(model_server):
    endpoint, received = model_server
    call, run = make_call()
    target = ModelTarget(endpoint, "bad-json", "synthetic/model", "local-test-only")
    for _ in range(2):
        with pytest.raises(ResearchError, match="DUPLICATE_JSON_KEYS"):
            execute(
                call,
                {"model": "bad-json", "messages": []},
                target=target,
                validate=strict_json,
            )
    assert len(received) == 1
    assert ResearchUsage.objects.get(runId=run).status == "failed"
    row = ResearchMemoryOperation.objects.get(scope=call.scope)
    assert json.loads(row.result)["status"] == "response"


def test_no_network_in_transaction_and_completed_business_fence(model_server):
    endpoint, received = model_server
    call, run = make_call()
    with transaction.atomic(), pytest.raises(ResearchError, match="INSIDE_TRANSACTION"):
        execute(
            call,
            {"model": "synthetic"},
            target=ModelTarget(endpoint, "synthetic", "model", "test"),
        )
    assert not received
    with fenced(run.pk, call.owner_id, call.lease_token, 1):
        ValidationRun.objects.filter(pk=run.pk).update(status="completed")
    run.refresh_from_db()
    assert run.status == "completed"
