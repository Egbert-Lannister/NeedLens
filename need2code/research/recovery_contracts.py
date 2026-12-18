"""Persisted protocol validation. Validation never rewrites saved JSON or hashes."""

import json
import re
from typing import Annotated, Literal

from django.utils.dateparse import parse_datetime
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from .identity import bound_hash
from .persistence import ResearchError

Sha = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Identifier = Annotated[str, Field(min_length=1)]
PositiveInt = Annotated[int, Field(gt=0)]


class Source(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    sourceManifestSha256: Sha
    sourceExecution: Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]+$")]
    sourceRequestSha256: Sha
    sourceCodeSha256: Sha
    targetCodeSha256: Sha
    sourceCallNumber: PositiveInt


class InflightWork(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    protocol: Literal["exact-inflight-work-v1"]
    ownerId: Identifier
    runId: Identifier
    revision: PositiveInt
    kind: Literal["analysis", "semantic_review", "quote_fidelity"]
    taskKeys: Annotated[list[Identifier], Field(min_length=1, max_length=8)]
    source: Source
    contextSha256: Sha
    registeredAt: str
    status: Literal["registered", "ready"]
    logicalTaskKey: Sha | None = None
    requestSha256: Sha | None = None
    mappingSha256: Sha | None = None

    @model_validator(mode="after")
    def complete(self):
        if len(set(self.taskKeys)) != len(self.taskKeys) or not timestamp(
            self.registeredAt
        ):
            raise ValueError("Invalid inherited work keys/time")
        if self.status == "ready" and not (
            self.logicalTaskKey and self.requestSha256 and self.mappingSha256
        ):
            raise ValueError("Ready work requires its exact quota mapping")
        return self


def ensure(value, code):
    if not value:
        raise ResearchError(code)


def sha(value):
    return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value) is not None


def safe_int(value, minimum=0, maximum=2**53 - 1):
    return type(value) is int and minimum <= value <= maximum


def timestamp(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = parse_datetime(value)
    except ValueError:
        return None
    return parsed if parsed is not None and parsed.tzinfo else None


def inflight(work, owner, run_id, revision):
    try:
        value = InflightWork.model_validate(work)
    except ValidationError:
        raise ResearchError("INFLIGHT_WORK_INVALID_CHECKPOINT") from None
    ensure(
        (value.ownerId, value.runId, value.revision) == (owner, run_id, revision),
        "INFLIGHT_WORK_OWNER_OR_REVISION_CHANGED",
    )
    return work


def predecessor(value):
    ensure(isinstance(value, dict), "MODEL_RECOVERY_SOURCE_TRANSITION_PROOF")
    ensure(
        value.get("protocol")
        in ("reviewed-source-transition-v1", "reviewed-source-transition-v2")
        and all(
            sha(value.get(key))
            for key in (
                "sourceManifestSha256",
                "sourceRequestSha256",
                "sourceCodeSha256",
                "targetCodeSha256",
                "mappingSha256",
            )
        )
        and value["sourceCodeSha256"] != value["targetCodeSha256"]
        and isinstance(value.get("sourceExecution"), str)
        and re.fullmatch(r"[a-zA-Z0-9_-]+", value["sourceExecution"])
        and safe_int(value.get("priorPhysicalAttempts"), 1, 3)
        and safe_int(value.get("sourceCallNumber"), value["priorPhysicalAttempts"])
        and timestamp(value.get("lastObservedAt")),
        "MODEL_RECOVERY_SOURCE_TRANSITION_PROOF",
    )
    before, after = value.get("sourceTaskKeys"), value.get("successorTaskKeys")
    ensure(
        isinstance(before, list)
        and isinstance(after, list)
        and before
        and all(isinstance(key, str) and key for key in before + after)
        and len(set(before)) == len(before)
        and len(set(after)) == len(after)
        and set(before) <= set(after)
        and (value["protocol"] == "reviewed-source-transition-v1" or before == after),
        "MODEL_RECOVERY_SOURCE_TRANSITION_COVERAGE",
    )
    return value


def attempt(stored):
    try:
        value = json.loads(stored)
    except (ValueError, TypeError):
        raise ResearchError("MODEL_RECOVERY_CORRUPT_ATTEMPT") from None
    ensure(isinstance(value, dict), "MODEL_RECOVERY_CORRUPT_ATTEMPT")
    status = value.get("status")
    ensure(
        value.get("protocol") == "persistent-model-attempts-v1"
        and status
        in (
            "started",
            "inherited_unknown",
            "inherited_retry",
            "response",
            "response_discarded",
            "transport_failed",
        )
        and sha(value.get("requestSha256"))
        and sha(value.get("targetSha256"))
        and safe_int(value.get("physicalAttempt"), 1, 3)
        and sha(value.get("leaseTokenSha256"))
        and timestamp(value.get("startedAt")),
        "MODEL_RECOVERY_CORRUPT_ATTEMPT",
    )
    if status == "response":
        ensure(
            isinstance(value.get("response"), dict)
            and value.get("responseSha256") == bound_hash(value["response"])
            and timestamp(value.get("finishedAt"))
            and value.get("usageId"),
            "MODEL_RECOVERY_CORRUPT_RESPONSE",
        )
    if "hostRejected" in value:
        ensure(
            value["hostRejected"] is True
            and status == "transport_failed"
            and value.get("retryable") is True
            and "response" not in value
            and value.get("unknownOutcomePossible") is False
            and isinstance(value.get("errorCode"), str)
            and bool(value["errorCode"]),
            "MODEL_RECOVERY_CORRUPT_ATTEMPT",
        )
    if status == "response_discarded":
        ensure(
            not value.get("response")
            and sha(value.get("responseSha256"))
            and timestamp(value.get("finishedAt"))
            and value.get("usageId")
            and value.get("unknownOutcomePossible") is False
            and value.get("retryable") is False,
            "MODEL_RECOVERY_CORRUPT_DISCARDED_RESPONSE",
        )
    if status in ("started", "inherited_unknown", "inherited_retry"):
        ensure(
            value.get("unknownOutcomePossible") is True
            and not value.get("response")
            and not value.get("usageId")
            and not value.get("finishedAt"),
            "MODEL_RECOVERY_CORRUPT_UNKNOWN",
        )
    if "retryNotBefore" in value:
        ensure(
            status == "transport_failed"
            and value.get("retryable") is True
            and timestamp(value["retryNotBefore"]),
            "MODEL_RECOVERY_CORRUPT_RETRY_DEADLINE",
        )
    if status in ("inherited_unknown", "inherited_retry"):
        predecessor(value.get("predecessor"))
    return value
