"""Exact inherited work selection; registration never authorizes a new batch."""

import re

from need2code.collation import key as collation_key

from ..identity import bound_hash
from ..recovery_contracts import timestamp
from .common import digest, integer, object_fields, require, string

PROTOCOL = "exact-inflight-work-v1"
CODE = "INFLIGHT_WORK_INVALID"


def checked(work):
    object_fields(
        work,
        (
            "protocol",
            "ownerId",
            "runId",
            "revision",
            "kind",
            "taskKeys",
            "source",
            "contextSha256",
            "registeredAt",
            "status",
        ),
        ("logicalTaskKey", "requestSha256", "mappingSha256"),
        CODE,
    )
    require(
        work["protocol"] == PROTOCOL
        and work["kind"] in ("analysis", "semantic_review", "quote_fidelity")
        and work["status"] in ("registered", "ready"),
        CODE,
    )
    for key in ("ownerId", "runId"):
        require(string(work[key], maximum=2**53 - 1), CODE)
    require(integer(work["revision"], 1), CODE)
    require(
        isinstance(work["taskKeys"], list)
        and 1 <= len(work["taskKeys"]) <= 8
        and all(isinstance(k, str) and k for k in work["taskKeys"])
        and len(work["taskKeys"]) == len(set(work["taskKeys"])),
        CODE,
    )
    require(digest(work["contextSha256"]), CODE)
    require(timestamp(work["registeredAt"]), CODE)
    source = work["source"]
    object_fields(
        source,
        (
            "sourceManifestSha256",
            "sourceExecution",
            "sourceRequestSha256",
            "sourceCodeSha256",
            "targetCodeSha256",
            "sourceCallNumber",
        ),
        code=CODE,
    )
    for key in (
        "sourceManifestSha256",
        "sourceRequestSha256",
        "sourceCodeSha256",
        "targetCodeSha256",
    ):
        require(digest(source[key]), CODE)
    require(
        isinstance(source["sourceExecution"], str)
        and re.fullmatch(r"[a-zA-Z0-9_-]+", source["sourceExecution"]),
        CODE,
    )
    require(integer(source["sourceCallNumber"], 1), CODE)
    for key in ("logicalTaskKey", "requestSha256", "mappingSha256"):
        if key in work:
            require(digest(work[key]), CODE)
        require(work["status"] != "ready" or key in work, CODE)
    return work


def owner(work, owner_id, run_id, revision):
    checked(work)
    require(
        work["ownerId"] == owner_id
        and work["runId"] == run_id
        and work["revision"] == revision,
        "INFLIGHT_WORK_OWNER_OR_REVISION_CHANGED",
    )


def canonical(value):
    if isinstance(value, list):
        return [canonical(v) for v in value]
    if isinstance(value, dict):
        return {k: canonical(value[k]) for k in sorted(value, key=collation_key)}
    return value


def context_hash(source):
    state = source["state"]
    selected = {
        "policies": {
            k: v
            for k, v in state.items()
            if re.search(r"Policy$|Protocol$|PolicyBundle$", k)
        },
        **{
            k: state[k]
            for k in (
                "round",
                "planVersion",
                "corrections",
                "dirtyHypothesisIds",
                "scopeReuseParent",
            )
            if k in state
        },
    }
    return bound_hash(
        canonical(
            {
                **source,
                "state": selected,
                "processedKeys": sorted(
                    source["processedKeys"],
                    key=lambda k: k.encode("utf-16-be", "surrogatepass"),
                ),
            }
        )
    )


def select(work, kind, pending, key):
    if work is None:
        return None
    checked(work)
    if work["kind"] != kind:
        return []
    result = []
    for wanted in work["taskKeys"]:
        matches = [u for u in pending if key(u) == wanted]
        require(len(matches) == 1, "INFLIGHT_WORK_MISSING_CHANGED_OR_COMPLETED")
        result.append(matches[0])
    return result
