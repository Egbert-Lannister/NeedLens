"""Explicit checkpoint recovery in a separate experiment copy.

The original ended case and frozen production code are read-only. The existing
experiment driver owns all subsequent advance/approval/export behavior. This
script never authorizes unknown calls, adds budgets, replans, or retries again.
"""

import argparse
import hashlib
import importlib.util
import json
import os
import shutil
import sqlite3
import sys
import time
import uuid
import zipfile
from datetime import UTC, datetime
from pathlib import Path

PROTOCOL = "live-product-known-transport-recovery-v1"
ERROR = "MODEL_CONNECTION_FAILED"
FUNDED_PROTOCOL = "live-product-funded-quota-continuation-v1"
FUNDED_ERROR = "MODEL_HTTP_402"
MODEL_ENV = (
    "AI_PROVIDER",
    "DEEPSEEK_MODEL",
    "DEEPSEEK_FAST_MODEL",
    "DEEPSEEK_REASONING_MODEL",
    "DEEPSEEK_REASONING_EFFORT",
    "OPENAI_MODEL",
    "OPENAI_FAST_MODEL",
    "OPENAI_REASONING_MODEL",
    "OPENAI_REASONING_EFFORT",
)


class RecoveryError(ValueError):
    pass


def sha(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=True).encode()
    ).hexdigest()


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def timestamp(value):
    try:
        parsed = datetime.fromisoformat(value)
    except (TypeError, ValueError, AttributeError):
        raise RecoveryError("Invalid persisted timestamp") from None
    if parsed.tzinfo is None:
        raise RecoveryError("Timestamp must carry a timezone")
    return parsed


def inventory(directory):
    directory = Path(directory).resolve()
    result = {}
    for path in sorted(directory.rglob("*")):
        if path.is_symlink() or not path.resolve().is_relative_to(directory):
            raise RecoveryError("Parent case must not contain linked paths")
        if path.is_file():
            result[path.relative_to(directory).as_posix()] = sha(path)
    return result


def verify_files(directory, expected):
    if inventory(directory) != expected:
        raise RecoveryError("Parent case changed; recovery cannot continue")


def connect_readonly(database):
    # An ended case must have no journal sidecars. immutable avoids even SQLite
    # shared-memory writes to the original while still using the backup API.
    if any(
        Path(str(database) + suffix).exists() for suffix in ("-wal", "-shm", "-journal")
    ):
        raise RecoveryError("Parent database has live or uncheckpointed sidecars")
    connection = sqlite3.connect(
        Path(database).resolve().as_uri() + "?mode=ro&immutable=1", uri=True
    )
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA query_only=ON")
    return connection


def database_records(database, identity):
    with connect_readonly(database) as conn:
        if conn.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise RecoveryError("Database integrity check failed")
        row = conn.execute(
            "SELECT r.*, p.userId AS owner_id FROM ValidationRun r JOIN Project p ON p.id=r.projectId WHERE r.id=?",
            (identity["run_id"],),
        ).fetchone()
        if (
            row is None
            or row["owner_id"] != identity["owner_id"]
            or row["projectId"] != identity["project_id"]
        ):
            raise RecoveryError("Original run ownership does not match")
        attempts = [
            dict(row)
            for row in conn.execute(
                "SELECT * FROM ResearchMemoryOperation WHERE scope LIKE ? ORDER BY id",
                (f"research-model:v1:{identity['run_id']}:%",),
            )
        ]
        usage = [
            dict(row)
            for row in conn.execute(
                "SELECT * FROM ResearchUsage WHERE runId=? ORDER BY id",
                (identity["run_id"],),
            )
        ]
    return {"run": dict(row), "attempts": attempts, "usage": usage}


def validate_eligibility(records, result, checkpoint, *, at=None, funded=False):
    """No provider I/O; distinguish known transport errors from unknown calls."""
    at = at or datetime.now(UTC)
    run = records["run"]
    state = json.loads(run["researchState"])
    error = FUNDED_ERROR if funded else ERROR
    if (
        result.get("status") != "failed"
        or result.get("error") != error
        or result.get("run_error") != error
        or run["status"] != "failed"
        or run["error"] != error
        or checkpoint.get("phase") != "finished"
        or result.get("research_completed")
        or result.get("report_available")
    ):
        raise RecoveryError(f"Only an ended {error} case is eligible")
    if checkpoint.get("identity") != result.get("identity") or checkpoint.get(
        "steps"
    ) != result.get("steps"):
        raise RecoveryError("Parent checkpoint and result identities disagree")
    if (
        digest(state) != digest(result.get("final_state"))
        or type(state.get("revision")) is not int
    ):
        raise RecoveryError("Parent exported state differs from the database")
    if (
        run.get("leaseToken")
        or run.get("leaseUntil")
        or run.get("serverAdvance")
        or state.get("allowedUnknownAttemptIds")
        or not state.get("foregroundWork")
    ):
        raise RecoveryError(
            "Active lease, unknown-call permission, or missing frozen work"
        )
    usage = {row["id"]: row for row in records["usage"]}
    groups, failed = {}, []
    for row in records["attempts"]:
        value = json.loads(row["result"])
        if value.get("status") not in {"response", "transport_failed"}:
            raise RecoveryError("Unknown, discarded or unsupported physical attempt")
        if (
            value.get("runId") != run["id"]
            or row.get("userId") != result["identity"]["owner_id"]
        ):
            raise RecoveryError("Attempt ownership does not match")
        if not value.get("finishedAt") or value.get("usageId") not in usage:
            raise RecoveryError("Attempt has no finished receipt and usage binding")
        timestamp(value["finishedAt"])
        groups.setdefault(row["scope"], []).append((row, value))
        if value["status"] == "transport_failed":
            if funded:
                # Resolved earlier calls do not authorize a new request. The
                # remaining scope is checked against the frozen work in start.
                continue
            if (
                value.get("retryable") is not True
                or value.get("errorCode") != ERROR
                or value.get("response") is not None
                or value.get("revision") != state["revision"]
                or usage[value["usageId"]].get("status") != "failed"
            ):
                raise RecoveryError(
                    "Failure is not the allowed retryable connection error"
                )
            if timestamp(value.get("retryNotBefore")) > at:
                raise RecoveryError("Retry cooldown has not expired")
            failed.append((row, value))
    unresolved = [
        group
        for group in groups.values()
        if not any(v["status"] == "response" for _, v in group)
    ]
    if funded:
        if len(unresolved) != 1:
            raise RecoveryError("Expected one unresolved provider refusal")
        group = sorted(unresolved[0], key=lambda entry: entry[1]["physicalAttempt"])
        row, value = group[-1]
        receipt = usage[value["usageId"]]
        if (
            value.get("errorCode") != FUNDED_ERROR
            or value.get("httpStatus") != 402
            or value.get("retryable") is not False
            or any(k in value for k in ("response", "responseSha256", "retryNotBefore"))
            or value.get("revision") != state["revision"]
            or value.get("purpose") == "source_page"
            or receipt.get("status") != "failed"
            or receipt.get("purpose") != value.get("purpose")
            or receipt.get("revision") != state["revision"]
            or receipt.get("runId") != run["id"]
            or [a["physicalAttempt"] for _, a in group]
            != list(range(1, len(group) + 1))
            or len(group) >= 3
            or any(a.get("errorCode") == FUNDED_ERROR for _, a in group[:-1])
        ):
            raise RecoveryError("No eligible unconsumed provider refusal")
        return {
            "revision": state["revision"],
            "failed_attempt_ids": [row["id"]],
            "pending_unknown_attempt_ids": [],
            "usage_id": value["usageId"],
            "next_physical_attempt": len(group) + 1,
        }
    if len(unresolved) != 1 or not failed or len(unresolved[0]) >= 3:
        raise RecoveryError(
            "Recovery needs exactly one retryable logical call with remaining physical budget"
        )
    if {row["scope"] for row, _ in failed} != {unresolved[0][0][0]["scope"]}:
        raise RecoveryError(
            "Multiple or previously recovered transport failures require separate review"
        )
    return {
        "revision": state["revision"],
        "failed_attempt_ids": [row["id"] for row, _ in failed],
        "retry_not_before": max(v["retryNotBefore"] for _, v in failed),
        "pending_unknown_attempt_ids": [],
        "transport_unknown_outcome_possible": any(
            v.get("unknownOutcomePossible") is True for _, v in failed
        ),
        "cost_caveat": "Known transport failure is not proof of zero provider work or cost; unknown usage remains unknown.",
    }


def validate_inputs(source, manifest_path, code_root, *, at=None, funded=False):
    metadata, result, checkpoint = (
        read(source / name)
        for name in ("metadata.json", "result.json", "checkpoint.json")
    )
    manifest = read(manifest_path)
    if (
        metadata.get("protocol") != "live-product-comparison-v1"
        or result.get("protocol") != metadata["protocol"]
    ):
        raise RecoveryError("Unsupported parent experiment protocol")
    task = next(
        (
            t
            for t in manifest.get("tasks", [])
            if t.get("case_id") == result.get("case_id")
        ),
        None,
    )
    if (
        task is None
        or task != metadata.get("task")
        or digest(task) != result.get("task_sha256")
        or digest(task) != metadata.get("task_sha256")
        or metadata.get("case_id") != task["case_id"]
    ):
        raise RecoveryError("Manifest task differs from parent input")
    if digest(metadata.get("configuration")) != metadata.get("configuration_sha256"):
        raise RecoveryError("Parent configuration hash differs")
    if metadata.get("clarification_answer") != manifest.get("clarification_answer"):
        raise RecoveryError("Clarification policy changed")
    if funded:
        registration = manifest["need2code"]
        case = task["case_id"]
        if (
            registration.get("funded_continuation_protocol") != FUNDED_PROTOCOL
            or registration.get("agent_delivery_policy") != "research-delivery-v6"
            or metadata["configuration"].get("agent_delivery_policy")
            != "research-delivery-v6"
            or registration.get("delivery_configuration", {}).get(
                "providerQuotaRecovery"
            )
            != "explicit-checkpoint-402-v1"
            or manifest_path.name != "manifest.json"
            or manifest_path.parent.name != manifest.get("experiment_id")
            or source != manifest_path.parent / "need2code-shards" / case / case
            or metadata["max_steps"] != registration.get("max_steps")
            or metadata["model_environment"].get("DEEPSEEK_MODEL")
            != registration.get("model")
            or (
                os.environ.get("DEEPSEEK_BASE_URL") or "https://api.deepseek.com"
            ).rstrip("/")
            != registration["endpoint"].rstrip("/")
        ):
            raise RecoveryError(
                "Funding continuation requires the registered v6 primary case"
            )
    snapshot_path = manifest_path.with_name("code-snapshot.json")
    if sha(snapshot_path) != manifest.get("code_snapshot_sha256"):
        raise RecoveryError("Code snapshot is not bound to the manifest")
    snapshot = read(snapshot_path)
    if funded:
        archive_hash = sha(manifest_path.with_name("code-snapshot.zip"))
        if archive_hash != snapshot.get(
            "archive_sha256"
        ) or archive_hash != manifest.get("code_archive_sha256"):
            raise RecoveryError("Code archive differs from its preregistered digest")
    code_hashes = {}
    for item in snapshot.get("files", []):
        path = code_root / item["path"]
        if (
            not path.resolve().is_relative_to(code_root)
            or path.is_symlink()
            or sha(path) != item["sha256"]
        ):
            raise RecoveryError("Recovery must use the original frozen code version")
        code_hashes[item["path"]] = item["sha256"]
    if funded:
        with zipfile.ZipFile(manifest_path.with_name("code-snapshot.zip")) as archive:
            if sorted(archive.namelist()) != sorted(code_hashes) or any(
                hashlib.sha256(archive.read(name)).hexdigest() != digest_
                for name, digest_ in code_hashes.items()
            ):
                raise RecoveryError("Archived code does not match the frozen file list")
        if sha(__file__) != code_hashes.get(
            "scripts/resume_live_research_experiment.py"
        ):
            raise RecoveryError(
                "Funding continuation must use its registered recovery script"
            )
    if (
        "scripts/run_live_research_experiment.py" not in code_hashes
        or "need2code/research/foreground.py" not in code_hashes
    ):
        raise RecoveryError("Incomplete production code snapshot")
    records = database_records(source / "run.db", result["identity"])
    if funded:
        policy = json.loads(records["run"]["researchState"]).get("deliveryPolicy", {})
        if (
            policy.get("protocol") != registration["agent_delivery_policy"]
            or policy.get("config") != registration["delivery_configuration"]
        ):
            raise RecoveryError(
                "Stored delivery policy differs from the registered policy"
            )
    if records["run"].get("objective") != task["objective"]:
        raise RecoveryError("Persisted objective changed")
    eligibility = validate_eligibility(
        records, result, checkpoint, at=at, funded=funded
    )
    if (
        type(result.get("steps")) is not int
        or type(metadata.get("max_steps")) is not int
        or metadata["max_steps"] - result["steps"] < 2
    ):
        raise RecoveryError("No remaining driver step budget for explicit resume")
    return {
        "funded": funded,
        "metadata": metadata,
        "result": result,
        "task": task,
        "records": records,
        "code_root": str(code_root),
        "eligibility": eligibility,
        "code_hashes": code_hashes,
        "manifest_sha256": sha(manifest_path),
        "code_snapshot_sha256": sha(snapshot_path),
    }


def snapshot_parent(source, output, expected, identity):
    """Preserve all parent artifacts once; create an independently usable DB."""
    if (
        output.exists()
        or output.is_relative_to(source)
        or source.is_relative_to(output)
    ):
        raise RecoveryError(
            "Recovery output must be new and separate from the source case"
        )
    verify_files(source, expected)
    output.mkdir(parents=True, exist_ok=False)
    backup = output / "parent-run.db"
    with (
        connect_readonly(source / "run.db") as original,
        sqlite3.connect(backup) as copied,
    ):
        original.backup(copied)
    if database_records(backup, identity) != database_records(
        source / "run.db", identity
    ):
        raise RecoveryError(
            "SQLite backup did not preserve run, ledger and usage records"
        )
    with zipfile.ZipFile(
        output / "parent-case.zip", "w", compression=zipfile.ZIP_STORED
    ) as archive:
        for name in expected:
            archive.write(backup if name == "run.db" else source / name, name)
    verify_files(source, expected)
    return backup


def incremental_records(before, after):
    """Never count copied rows twice, and never allow their mutation to hide it."""
    result = {}
    for key in ("attempts", "usage"):
        old = {row["id"]: row for row in before[key]}
        new = {row["id"]: row for row in after[key]}
        if any(new.get(identity) != row for identity, row in old.items()):
            raise RecoveryError("A parent ledger or usage row was changed or removed")
        result[f"parent_{key}_ids"] = sorted(old)
        result[f"all_{key}_ids"] = sorted(new)
        result[f"new_{key}_ids"] = sorted(new.keys() - old.keys())
        result[f"parent_{key}_sha256"] = digest(before[key])
    result["incremental_usage_records"] = [
        row for row in after["usage"] if row["id"] in result["new_usage_ids"]
    ]
    result["accounting_rule"] = (
        "Result usage is cumulative. Add only incremental_usage_records/new_attempts_ids to parent totals; never add both cumulative results."
    )
    return result


def load_driver(code_root):
    if any(name == "django" or name.startswith("need2code") for name in sys.modules):
        raise RecoveryError(
            "Run recovery in a fresh Python process before Django initialization"
        )
    sys.path.insert(0, str(code_root))
    spec = importlib.util.spec_from_file_location(
        "frozen_live_experiment", code_root / "scripts/run_live_research_experiment.py"
    )
    driver = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(driver)
    if (
        Path(driver.__file__).resolve()
        != code_root / "scripts/run_live_research_experiment.py"
        or driver.ROOT.resolve() != code_root
    ):
        raise RecoveryError("Driver was not loaded from the frozen code root")
    return driver


def backend_factory(driver, parent, backup, audit, audit_path, *, resume_guard=None):
    class ResumeBackend(driver.DjangoBackend):
        def __init__(self, directory, task, config):
            if task != parent["task"] or config != parent["metadata"]["configuration"]:
                raise RecoveryError("Driver input or budget changed")
            shutil.copyfile(backup, directory / "run.db")
            os.environ["NEED2CODE_DATABASE"] = str((directory / "run.db").resolve())
            os.environ["DJANGO_SETTINGS_MODULE"] = "need2code.settings"
            # Explicit research credentials remain inherited from the operator.
            os.environ.setdefault("NEED2CODE_SECRET_KEY", uuid.uuid4().hex)
            import django

            django.setup()
            from django.db import connection

            from need2code.agent_runs import services
            from need2code.core import models

            if (
                Path(connection.settings_dict["NAME"]).resolve()
                != (directory / "run.db").resolve()
            ):
                raise RecoveryError(
                    "Django is not attached to the isolated recovery database"
                )
            self.models, self.services = models, services
            identity = parent["result"]["identity"]
            self.owner = models.User.objects.get(pk=identity["owner_id"])
            self.project = models.Project.objects.get(
                pk=identity["project_id"], userId=self.owner
            )
            self.run_id = identity["run_id"]
            self.create_body = {"idempotencyKey": identity["create_idempotency_key"]}
            self.directory = directory
            self.resumed = False
            metadata = read(directory / "metadata.json")
            metadata["recovery_protocol"] = audit["protocol"]
            metadata["execution_source_root"] = parent["code_root"]
            metadata["driver_module_file"] = str(Path(driver.__file__).resolve())
            metadata["retry_policy"] = (
                "One explicit operator resume of the verified failed call in a new copy; no automatic repeated resume or budget increase"
            )
            driver.write_json(directory / "metadata.json", metadata)

        def start(self):
            from need2code.research import foreground, ledger
            from need2code.research.reads import owned_run

            # Check actual imports, not only files which happen to exist in the
            # snapshot. The root checkout may intentionally still be an old build.
            application_files = {
                name: str(Path(module.__file__).resolve())
                for name, module in sys.modules.items()
                if (name == "need2code" or name.startswith("need2code."))
                and getattr(module, "__file__", None)
            }
            if not application_files or any(
                not Path(path).is_relative_to(Path(parent["code_root"]))
                for path in application_files.values()
            ):
                raise RecoveryError(
                    "Application modules were imported outside the frozen code root"
                )
            audit["loaded_modules"] = application_files
            audit["driver_module_file"] = str(Path(driver.__file__).resolve())
            audit["django_module_file"] = str(
                Path(sys.modules["django"].__file__).resolve()
            )
            if self.resumed:
                raise RecoveryError("Only one explicit resume is authorized")
            run = owned_run(self.owner.pk, self.project.pk, self.run_id)
            state = json.loads(run.researchState)
            records = database_records(self.directory / "run.db", self.identity())
            validate_eligibility(
                records,
                parent["result"],
                parent["checkpoint"],
                funded=parent.get("funded", False),
            )
            if ledger.pending_unknown_ids(
                self.owner.pk, self.run_id, state["revision"], unresolved_only=True
            ):
                raise RecoveryError(
                    "Unknown model calls cannot be resumed by this protocol"
                )
            _, work = foreground._work(run, state)
            verified = foreground._recovery_attempt_ids(
                self.owner.pk, self.run_id, state["revision"], work
            )
            if not set(parent["eligibility"]["failed_attempt_ids"]) <= verified:
                raise RecoveryError(
                    "Failure does not belong to the frozen pending work"
                )
            if resume_guard:
                resume_guard()
            view = self.view()
            body = {
                "expectedRevision": state["revision"],
                "expectedUpdatedAt": view["updated_at"],
                "idempotencyKey": uuid.uuid4().hex,
            }
            audit.update(
                phase="before_explicit_resume",
                resume_idempotency_key=body["idempotencyKey"],
                resume_requested_at=driver.now(),
            )
            driver.write_json(audit_path, audit)
            self.services.resume(self.owner.pk, self.project.pk, self.run_id, body)
            self.resumed = True
            audit.update(
                phase="resume_returned",
                operator_resume_count=1,
                resume_completed_at=driver.now(),
            )
            driver.write_json(audit_path, audit)
            operation = self.models.ResearchMemoryOperation.objects.get(
                userId=self.owner.pk,
                scope=f"research-run:{self.run_id}:/api/projects/{self.project.pk}/agent/runs/{self.run_id}/resume",
                key=body["idempotencyKey"],
            )
            after = self.view()
            if after["state"]["revision"] != state["revision"] or after["state"].get(
                "allowedUnknownAttemptIds"
            ):
                raise RecoveryError(
                    "Resume changed revision or authorized an unknown call"
                )
            audit.update(
                phase="resumed",
                resume_operation_id=operation.pk,
                resume_request_sha256=operation.requestHash,
                failed_attempts_verified_in_frozen_work=True,
            )
            driver.write_json(audit_path, audit)

    return ResumeBackend


def recover(
    source, manifest_path, code_root, output, *, live_model=False, funded=False
):
    if not live_model:
        raise RecoveryError("--live-model is required; recovery makes paid model calls")
    source, manifest_path, code_root, output = (
        Path(p).resolve() for p in (source, manifest_path, code_root, output)
    )
    original = inventory(source)
    parent = validate_inputs(source, manifest_path, code_root, funded=funded)
    protocol = FUNDED_PROTOCOL if funded else PROTOCOL
    round_dir = manifest_path.parent
    if (
        funded
        and output
        != round_dir.parent
        / "funded-continuations"
        / round_dir.name
        / parent["task"]["case_id"]
    ):
        raise RecoveryError(
            "Use the single registered funded-continuations/<round>/<case> output"
        )
    parent["checkpoint"] = read(source / "checkpoint.json")
    if {name: os.environ[name] for name in MODEL_ENV if name in os.environ} != parent[
        "metadata"
    ].get("model_environment"):
        raise RecoveryError("Model environment differs from the original experiment")
    driver = load_driver(code_root)
    config = dict(driver.CONFIG)
    policy_args = {}
    if funded:
        config["agent_delivery_policy"] = "research-delivery-v6"
        policy_args["delivery_policy"] = config["agent_delivery_policy"]
    if config != parent["metadata"]["configuration"]:
        raise RecoveryError("Frozen driver configuration differs from parent")
    started, started_at = time.monotonic(), driver.now()
    backup = snapshot_parent(source, output, original, parent["result"]["identity"])
    audit_path = output / "recovery-audit.json"
    audit = {
        "protocol": protocol,
        "phase": "snapshotted",
        "started_at": started_at,
        "operator_intervention": (
            "Explicit checkpoint resume after operator-confirmed account funding; original 402 remains a separate primary failure"
            if funded
            else "Explicit operator-requested checkpoint resume after known retryable connection failure; original attempt remains a separate failed result"
        ),
        "operator_resume_count": 0,
        "identity": parent["result"]["identity"],
        "parent_case_id": parent["task"]["case_id"],
        "parent_revision": parent["eligibility"]["revision"],
        "parent_case_directory": str(source),
        "parent_input_hashes": original,
        "parent_result_sha256": original["result.json"],
        "parent_database_sha256": original["run.db"],
        "parent_manifest_sha256": parent["manifest_sha256"],
        "code_snapshot_sha256": parent["code_snapshot_sha256"],
        "recovery_script_sha256": sha(__file__),
        "eligibility": parent["eligibility"],
        "parent_duration_s": parent["result"].get("duration_s"),
        "parent_finished_at": parent["result"]["finished_at"],
        "parent_terminal_error": parent["result"]["run_error"],
        "parent_attempt_ids": [r["id"] for r in parent["records"]["attempts"]],
        "parent_usage_ids": [r["id"] for r in parent["records"]["usage"]],
        "original_request_preserved": True,
        "budget_extended": False,
        "backup_sha256": sha(backup),
        "parent_archive_sha256": sha(output / "parent-case.zip"),
    }
    driver.write_json(output / "recovery-manifest.json", audit)
    driver.write_json(audit_path, audit)
    directory = output / parent["task"]["case_id"]
    remaining = parent["metadata"]["max_steps"] - parent["result"]["steps"] - 1

    def guard():
        verify_files(source, original)
        if funded and (
            sha(manifest_path) != parent["manifest_sha256"]
            or sha(manifest_path.with_name("code-snapshot.json"))
            != parent["code_snapshot_sha256"]
        ):
            raise RecoveryError("Registered inputs changed before continuation")
        for name, expected in parent["code_hashes"].items():
            if sha(code_root / name) != expected:
                raise RecoveryError("Frozen production code changed before resume")

    factory = backend_factory(
        driver, parent, backup, audit, audit_path, resume_guard=guard
    )
    result = driver.run_case(
        parent["task"],
        directory,
        clarification_answer=None
        if parent["result"]["clarification_answer_used"]
        else parent["metadata"]["clarification_answer"],
        backend_factory=factory,
        max_steps=remaining,
        **policy_args,
    )
    after = database_records(directory / "run.db", parent["result"]["identity"])
    delta = incremental_records(parent["records"], after)
    guard()
    audit.update(
        delta,
        phase="finished",
        finished_at=driver.now(),
        recovery_duration_s=round(time.monotonic() - started, 3),
        driver_duration_s=result["duration_s"],
        terminal_status=result["status"],
        terminal_error=result.get("error") or result.get("run_error"),
        original_input_hashes_verified_after=True,
        total_driver_mutations=parent["result"]["steps"]
        + result["steps"]
        + audit["operator_resume_count"],
    )
    audit["new_attempt_ids"] = delta["new_attempts_ids"]
    audit["all_attempt_ids"] = delta["all_attempts_ids"]
    driver.write_json(audit_path, audit)
    result["recovery"] = {
        "protocol": protocol,
        "parent_case_directory": str(source),
        "operator_resume_count": audit["operator_resume_count"],
        "incremental_usage_ids": delta["new_usage_ids"],
        "new_attempt_ids": delta["new_attempts_ids"],
        "usage_basis": "cumulative; recovery-audit.json holds incremental rows for nonduplicated totals",
    }
    result["clarification_answer_used"] = (
        parent["result"]["clarification_answer_used"]
        or result["clarification_answer_used"]
    )
    driver.write_json(directory / "result.json", driver.redact(result))
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--source-case-dir", type=Path, required=True)
    parser.add_argument("--code-root", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--live-model", action="store_true", required=True)
    parser.add_argument(
        "--funded-continuation",
        action="store_true",
        help="Explicitly confirm funding after a registered v6 primary HTTP 402",
    )
    args = parser.parse_args(argv)
    try:
        result = recover(
            args.source_case_dir,
            args.manifest,
            args.code_root,
            args.output_dir,
            live_model=args.live_model,
            funded=args.funded_continuation,
        )
    except (RecoveryError, OSError, sqlite3.Error) as error:
        parser.error(
            str(error) if isinstance(error, RecoveryError) else type(error).__name__
        )
    return 0 if result["research_completed"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
