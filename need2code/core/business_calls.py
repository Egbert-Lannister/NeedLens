"""Durable foreground model calls for project tools that do not own a research run.

The existing operation table holds frozen inputs, physical attempts, responses,
unknown usage, and the final business result. Network I/O is outside transactions.
"""

import json
import uuid
from datetime import timedelta

import httpx
from asgiref.sync import async_to_sync
from django.db import connection, transaction
from django.db.models import F
from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.research.identity import bound_hash, stringify
from need2code.research.model_client import _request, configured_target, strict_json
from need2code.research.persistence import ResearchError

from .http import ApiError
from .models import Project, ResearchMemoryOperation

PROTOCOL = "python-project-model-v1"


def lock_project(owner, project):
    if not Project.objects.filter(pk=project, userId_id=owner).update(
        status=F("status")
    ):
        raise ApiError("Project not found", 404)
    return Project.objects.get(pk=project, userId_id=owner)


def perform(owner, project_id, feature, body, prepare, validate, commit):
    if connection.in_atomic_block:
        raise ApiError("Model request cannot run inside a transaction", 500)
    identity = {key: value for key, value in body.items() if key != "retryUnknown"}
    key = body.get("idempotencyKey", "automatic:" + bound_hash(identity))
    if (
        not isinstance(key, str)
        or not key.strip()
        or len(key) > 200
        or type(body.get("retryUnknown", False)) is not bool
    ):
        raise ApiError("Invalid idempotency key or retry flag")
    scope = f"project-model:{project_id}:{feature}"
    token = uuid.uuid4().hex
    with transaction.atomic():
        project = lock_project(owner, project_id)
        previous = ResearchMemoryOperation.objects.filter(
            userId=owner, scope=scope, key=key
        ).first()
        if previous:
            if previous.requestHash != bound_hash(identity):
                raise ApiError(
                    "Idempotency key reused for another request",
                    409,
                    "IDEMPOTENCY_CONFLICT",
                )
            record = json.loads(previous.result)
            if record.get("protocol") != PROTOCOL:
                raise ApiError("Unknown project call protocol", 409)
            if record["status"] == "purged":
                raise ApiError(
                    "Project call material was permanently deleted",
                    410,
                    "SOURCE_PURGED",
                )
            if record["status"] == "complete":
                return record["result"]
        else:
            record = {"protocol": PROTOCOL, "status": "prepared", "attempts": []}
        target = configured_target(owner)
        target_identity = {"endpoint": target.endpoint, "model": target.model}
        if previous:
            if record["target"] != target_identity:
                raise ApiError(
                    "The frozen model target changed",
                    409,
                    "MODEL_RECOVERY_REQUEST_CHANGED",
                )
        else:
            prepared = prepare(project, body)
            request = {
                "model": target.model,
                "messages": [
                    {"role": "system", "content": prepared["prompt"]},
                    {"role": "user", "content": stringify(prepared["input"])},
                ],
                "response_format": {"type": "json_object"},
                "temperature": 0.2,
            }
            if len(stringify(request).encode("utf-8")) > 512_000:
                raise ApiError(
                    "Project model input exceeds 512 KB; reduce the selected batch", 413
                )
            record.update(
                target=target_identity,
                prepared=prepared,
                inputHash=bound_hash(prepared),
                request=request,
                requestHash=bound_hash(request),
            )
        if (
            bound_hash(record["prepared"]) != record["inputHash"]
            or bound_hash(record["request"]) != record["requestHash"]
        ):
            raise ApiError(
                "Frozen project call is corrupt", 409, "MODEL_RECOVERY_REQUEST_CHANGED"
            )
        attempt = record["attempts"][-1] if record["attempts"] else None
        replay = bool(attempt and attempt.get("response") is not None)
        if attempt and not replay:
            if attempt["status"] == "in_flight" and attempt[
                "leaseUntil"
            ] > iso_milliseconds(timezone.now()):
                raise ApiError(
                    "This model call is already in progress",
                    409,
                    "MODEL_CALL_IN_FLIGHT",
                )
            if not body.get("retryUnknown"):
                raise ApiError(
                    "The previous call may have been billed. Explicit retryUnknown is required",
                    409,
                    "MODEL_USAGE_UNKNOWN",
                )
            if len(record["attempts"]) >= 3:
                raise ApiError(
                    "Physical attempt budget exhausted", 409, "MODEL_ATTEMPT_LIMIT"
                )
            attempt["status"] = "unknown"
        if not replay:
            attempt = {
                "id": uuid.uuid4().hex,
                "physicalAttempt": len(record["attempts"]) + 1,
                "token": token,
                "status": "in_flight",
                "leaseUntil": iso_milliseconds(timezone.now() + timedelta(seconds=150)),
                "usage": None,
                "response": None,
            }
            record["attempts"].append(attempt)
        record["status"] = "running"
        if previous:
            previous.result = stringify(record)
            previous.save(update_fields=["result"])
        else:
            previous = ResearchMemoryOperation.objects.create(
                userId=owner,
                scope=scope,
                key=key,
                requestHash=bound_hash(identity),
                result=stringify(record),
            )
        operation_id = previous.pk
    if not replay:
        failure = None
        response = None
        usage = None
        try:
            status, _, raw = async_to_sync(_request)(
                target,
                stringify(record["request"]).encode("utf-8"),
                120,
                lambda: (
                    not Project.objects.filter(pk=project_id, userId_id=owner).exists()
                ),
            )
            if not 200 <= status < 300:
                raise ResearchError("MODEL_HTTP_" + str(status), 502)
            envelope = strict_json(raw)
            if isinstance(envelope, dict):
                observed = envelope.get("usage")
                usage = (
                    {
                        name: number
                        for name, number in observed.items()
                        if name
                        in ("prompt_tokens", "completion_tokens", "total_tokens")
                        and type(number) is int
                        and 0 <= number <= 2**53 - 1
                    }
                    if isinstance(observed, dict)
                    else None
                )
                response = envelope
            else:
                raise ResearchError("MODEL_RESPONSE_STRUCTURE", 422)
        except (httpx.HTTPError, TimeoutError):
            failure = "MODEL_NETWORK_OUTCOME_UNKNOWN"
        except ResearchError as exc:
            failure = exc.code
        with transaction.atomic():
            ResearchMemoryOperation.objects.filter(pk=operation_id).update(
                result=F("result")
            )
            row = ResearchMemoryOperation.objects.get(pk=operation_id)
            record = json.loads(row.result)
            latest = record["attempts"][-1]
            if latest["token"] != token:
                raise ApiError(
                    "Model attempt lease was replaced", 409, "MODEL_CALL_FENCED"
                )
            authorized = (
                record["status"] != "purged"
                and Project.objects.filter(pk=project_id, userId_id=owner).exists()
            )
            latest.update(
                status="responded"
                if response and authorized
                else "response_discarded"
                if response
                else "unknown",
                response=response if authorized else None,
                usage=usage,
                error=failure,
                completedAt=iso_milliseconds(timezone.now()),
            )
            if record["status"] != "purged":
                record["status"] = "responded" if response and authorized else "failed"
            row.result = stringify(record)
            row.save(update_fields=["result"])
        if not authorized:
            raise ApiError(
                "Project authorization was withdrawn",
                409,
                "PROJECT_AUTHORIZATION_CHANGED",
            )
        if failure:
            raise ApiError(failure, 502, failure)
    else:
        assert attempt is not None
        response = attempt["response"]
    try:
        choices = response.get("choices") if isinstance(response, dict) else None
        if (
            not isinstance(choices, list)
            or not choices
            or not isinstance(choices[0], dict)
        ):
            raise ApiError("Invalid model response", 422)
        choice = choices[0]
        content = (
            choice.get("message", {}).get("content")
            if isinstance(choice.get("message"), dict)
            else None
        )
        if (
            choice.get("finish_reason") not in (None, "stop")
            or not isinstance(content, str)
            or not content.strip()
        ):
            raise ApiError("Model response is empty, truncated or filtered", 422)
        value = validate(strict_json(content), record["prepared"])
    except ResearchError as exc:
        raise ApiError(exc.code, exc.status, exc.code) from None
    with transaction.atomic():
        project = lock_project(owner, project_id)
        row = ResearchMemoryOperation.objects.get(pk=operation_id)
        fresh = json.loads(row.result)
        if fresh["status"] == "purged":
            raise ApiError(
                "Project call material was permanently deleted", 410, "SOURCE_PURGED"
            )
        if fresh["status"] == "complete":
            return fresh["result"]
        if fresh["attempts"][-1]["id"] != record["attempts"][-1]["id"]:
            raise ApiError("Model attempt lease was replaced", 409, "MODEL_CALL_FENCED")
        if bound_hash(prepare(project, body)) != record["inputHash"]:
            raise ApiError(
                "Project inputs changed while the model was running",
                409,
                "PROJECT_INPUT_CHANGED",
            )
        result = commit(project, value, target, record["prepared"], body)
        fresh.update(status="complete", result=result)
        row.result = stringify(fresh)
        row.save(update_fields=["result"])
        return result
