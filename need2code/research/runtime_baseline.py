"""Offline accounting and replay for an explicitly supplied local research database.

No user text, raw provider responses, URLs or authorization identifiers are
exported. This is a diagnostic of stored decisions, never a new quality score.
"""

import json
import math
import os
import secrets
import sqlite3
from collections import Counter, defaultdict
from contextlib import closing
from pathlib import Path

from .identity import bound_hash


def _setup():
    # Importing the production validators requires an app registry. Do not call
    # the CLI's database initializer, run migrations or discover a live database.
    import django
    from django.apps import apps

    if not apps.ready:
        os.environ["NEED2CODE_DATABASE"] = ":memory:"
        os.environ.setdefault("NEED2CODE_SECRET_KEY", secrets.token_urlsafe())
        os.environ.setdefault("DJANGO_SETTINGS_MODULE", "need2code.settings")
        django.setup()


def _ledger(run, owner, records, receipts):
    from .recovery_contracts import attempt

    usage = {row["id"]: row for row in receipts}
    if len(usage) != len(receipts):
        raise ValueError("Duplicate usage receipt")
    seen = set()
    counts: Counter[str] = Counter()
    fingerprint = []
    for row in records:
        entry = attempt(row["result"])
        purpose = entry["purpose"]
        revision = entry["revision"]
        scope = f"research-model:v1:{run}:{revision}:{entry['logicalTaskKey']}:{entry['ordinal']}"
        request_hash = bound_hash(
            {
                "requestSha256": entry["requestSha256"],
                "targetSha256": entry["targetSha256"],
                "purpose": purpose,
            }
        )
        if (
            row["userId"] != owner
            or entry["runId"] != run
            or row["scope"] != scope
            or row["key"] != str(entry["physicalAttempt"])
            or row["requestHash"] != request_hash
            or (scope, row["key"]) in seen
        ):
            raise ValueError("Invalid physical attempt binding")
        seen.add((scope, row["key"]))
        source = purpose == "source_page"
        counts["source_pages" if source else "model_calls"] += 1
        if purpose in {"embedding_document", "embedding_query"}:
            counts["embedding_calls"] += 1
        fingerprint.append(
            [
                scope,
                row["key"],
                request_hash,
                entry.get("responseSha256"),
                entry["status"],
            ]
        )
        if not entry.get("usageId"):
            if entry["status"] not in (
                "started",
                "inherited_retry",
                "inherited_unknown",
            ):
                raise ValueError("Settled attempt without usage receipt")
            counts["unsettled"] += 1
            continue
        used = usage.pop(entry["usageId"], None)
        if (
            not used
            or used["revision"] != revision
            or used["purpose"] != purpose
            or used["model"].startswith("source/") != source
        ):
            raise ValueError("Missing, reused or mismatched usage receipt")
        counts["recorded"] += 1
        counts["failed"] += int(used["status"] == "failed")
        elapsed = used["durationMs"]
        if type(elapsed) is not int or elapsed < 0:
            raise ValueError("Invalid recorded duration")
        counts["duration_ms"] += elapsed
        cost = used["estimatedCostUsd"]
        if cost is None:
            counts["missing_cost"] += 1
        elif not math.isfinite(cost) or cost < 0:
            raise ValueError("Invalid recorded cost")
        else:
            counts["cost_usd"] += cost
        if source:
            continue
        tokens = (used["inputTokens"], used["outputTokens"], used["totalTokens"])
        if entry.get("response"):
            measured = entry["response"].get("usage") or {}
            if tokens != tuple(
                measured.get(k)
                for k in ("prompt_tokens", "completion_tokens", "total_tokens")
            ):
                raise ValueError("Token usage differs from the frozen response")
        if any(
            value is not None and (type(value) is not int or value < 0)
            for value in tokens
        ):
            raise ValueError("Invalid token count")
        if None in tokens:
            counts["missing_tokens"] += 1
        elif tokens[0] + tokens[1] != tokens[2]:
            raise ValueError("Inconsistent token totals")
        for key, value in zip(
            ("input_tokens", "output_tokens", "total_tokens"), tokens, strict=True
        ):
            if value is not None:
                counts[key] += value
    if usage:
        raise ValueError("Unbound research usage receipts")
    keys = (
        "model_calls",
        "source_pages",
        "embedding_calls",
        "recorded",
        "failed",
        "unsettled",
        "missing_tokens",
        "missing_cost",
    )
    return {
        **{k: counts[k] for k in keys},
        "attempts_sha256": bound_hash(fingerprint),
        "observed_duration_ms": counts["duration_ms"],
        "duration_ms": None if counts["unsettled"] else counts["duration_ms"],
        "observed_tokens": {
            k: counts[k] for k in ("input_tokens", "output_tokens", "total_tokens")
        },
        "total_tokens": None
        if counts["unsettled"] or counts["missing_tokens"]
        else counts["total_tokens"],
        "estimated_cost_usd": None
        if counts["unsettled"] or counts["missing_cost"]
        else counts["cost_usd"],
    }


def _reading(data, run, revision, round_number):
    from . import evaluation, evidence_trace

    snapshot = data["inputSnapshot"]
    if (snapshot["runId"], snapshot["revision"], snapshot["round"]) != (
        run,
        revision,
        round_number,
    ):
        raise ValueError("Evaluation belongs to a different run, revision or round")
    manifest = data.get("analysisCoverage")
    if manifest != snapshot.get("analysisAdmission"):
        raise ValueError("Evaluation and reading admission differ")
    # Run the same seal, claim, quotation, feedback, and derivation checks as
    # delivery. The corpus here is the saved snapshot, not a current ACL check.
    evaluation.verify(
        data, snapshot["plan"], snapshot["evidence"], expected_admission=manifest
    )
    decision = {
        "input_sha256": data["inputHash"],
        "sufficiency": data["sufficiency"],
        "opportunity": data["opportunity"],
        "gaps": dict(Counter(g["status"] for g in data["gaps"])),
    }
    if manifest is None:
        return {"replay": "no_admission", **decision}
    units = manifest["units"]
    selected = {(u["evidenceId"], u["start"]) for u in units if u["admitted"]}
    shared = sum(
        not u["admitted"] and (u["evidenceId"], u["start"]) in selected for u in units
    )
    core = {
        h["id"] for h in snapshot["plan"]["hypotheses"] if h["importance"] == "core"
    }
    roles = Counter(
        o["role"] for o in snapshot["observations"] if o["hypothesisId"] in core
    )
    return {
        "replay": "verified",
        **decision,
        "manifest_sha256": manifest["manifestHash"],
        "profile": manifest["profile"],
        "units": len(units),
        "admitted": len(manifest["admittedKeys"]),
        "shared_unread": shared,
        "core_roles": dict(roles),
        "all_roles": dict(Counter(o["role"] for o in snapshot["observations"])),
        "evidence_trace": evidence_trace.trace(data),
    }


def _audit(conn):
    # Take one snapshot and release the read lock before validation or replay.
    attempts = defaultdict(list)
    receipts = defaultdict(list)
    evaluations = defaultdict(list)
    with conn:
        conn.execute("BEGIN")
        runs = conn.execute(
            "SELECT r.id, r.status, r.researchState, p.userId FROM ValidationRun r "
            "JOIN Project p ON p.id=r.projectId WHERE r.engineVersion=3 ORDER BY r.id"
        ).fetchall()
        for row in conn.execute(
            "SELECT userId, scope, key, requestHash, result FROM ResearchMemoryOperation "
            "WHERE scope GLOB 'research-model:v1:*' ORDER BY scope, key"
        ):
            attempts[row["scope"].split(":", 3)[2]].append(row)
        for row in conn.execute("SELECT * FROM ResearchUsage"):
            receipts[row["runId"]].append(row)
        for row in conn.execute(
            "SELECT runId,revision,round,data FROM ResearchEvaluation ORDER BY revision, round, id"
        ):
            evaluations[row["runId"]].append(row)
    results = []
    objectives = set()
    for run, status, raw, owner in runs:
        state = json.loads(raw)
        ctrl = state.get("agentControl")
        if ctrl is None:
            continue
        ledger = _ledger(run, owner, attempts[run], receipts[run])
        used = {"actions": ctrl["actionsUsed"], **ledger}
        readings = []
        for row in evaluations[run]:
            data = json.loads(row["data"])
            readings.append(_reading(data, run, row["revision"], row["round"]))
            objectives.add(data["inputSnapshot"]["plan"]["objective"])
        results.append(
            {
                "run": run[:12],
                "status": status,
                "runtime": ctrl.get("runtime", "bounded"),
                "parallelism": ctrl.get("parallelism", 1),
                "delivery": state.get("deliveryPolicy", {}).get("protocol"),
                "limits": ctrl["limits"],
                "actions": used["actions"],
                "above_configured": [
                    key
                    for key in ("actions", "model_calls", "source_pages")
                    if used[key] > ctrl["limits"][key]
                ],
                "ledger": ledger,
                "evaluations": readings,
            }
        )
    if not results or len({r["run"] for r in results}) != len(results):
        raise ValueError("Expected distinct agent runs with unique prefixes")
    return {
        "protocol": "research-runtime-baseline-v1",
        "status_counts": dict(Counter(r["status"] for r in results)),
        "distinct_evaluated_objectives": len(objectives),
        "totals": {
            k: sum(r["ledger"][k] for r in results)
            for k in (
                "model_calls",
                "source_pages",
                "embedding_calls",
                "recorded",
                "unsettled",
                "missing_tokens",
                "missing_cost",
            )
        },
        "runs": results,
        "unmeasured": [
            "cpu_time",
            "peak_memory",
            "http_requests",
            "network_bytes",
            "persistent_bytes",
            "decision_accuracy",
        ],
        "limitations": [
            "All agent attempts include prior revisions. Embeddings count within model calls.",
            "Durations sum receipt times and may overlap. Distinct objectives use exact text only.",
            "A verified reading replay checks saved selection and feedback, not the truth of a decision.",
            "The offline candidate withholds conclusions with no reviewed core direction. This structural check cannot establish that a refusal was correct.",
            "Limits are configuration, not spend. Missing usage and source transport costs remain unknown.",
        ],
    }


def audit(database):
    """Open only the supplied database. Never initialize or migrate it."""
    _setup()
    from .persistence import ResearchError

    uri = Path(database).resolve(strict=True).as_uri() + "?mode=ro"
    try:
        with closing(sqlite3.connect(uri, uri=True)) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA query_only=ON")
            return _audit(conn)
    except (
        sqlite3.Error,
        ResearchError,
        KeyError,
        TypeError,
        IndexError,
        AttributeError,
    ) as exc:
        raise ValueError(
            f"Cannot verify runtime baseline ({type(exc).__name__})"
        ) from exc
