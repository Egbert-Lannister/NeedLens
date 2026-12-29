"""Run public-web product research in fresh per-case databases.

This is an explicitly paid experiment driver, not the frozen-pool benchmark.
Credentials are inherited from the caller's environment and never read from files.
Existing outputs are refused; checkpoint.json preserves identities for inspection,
not automatic retries of possibly billed work.
"""

import argparse
import copy
import hashlib
import json
import os
import re
import secrets
import subprocess
import sys
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

PROTOCOL = "live-product-comparison-v1"
CONFIG = {
    "input_kind": "idea",
    "orchestration_mode": "agent",
    "execution_mode": "foreground",
    "agent_runtime": "tools",
    "agent_research": True,
    "agent_parallelism": 1,
    "agent_profiles": {
        "retrievalProfile": "lexical-v1",
        "planningProfile": "paths-v1",
        "collaborationProfile": "missions-v1",
        "contextProfile": "projection-v1",
    },
    "agent_budgets": {"actions": 100, "model_calls": 100, "source_pages": 100},
    "source_ids": ["web", "hackernews", "stackoverflow", "github"],
    "markets": [{"language": "en", "priority": 1}],
}
MAX_STEPS = 300


def now():
    return datetime.now(UTC).isoformat(timespec="seconds")


def digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=True).encode()
    ).hexdigest()


def write_json(path, value):
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    temporary.replace(path)


def error_code(error):
    code = getattr(error, "code", None)
    return (
        code
        if isinstance(code, str) and re.fullmatch(r"[A-Z0-9_]{1,120}", code)
        else type(error).__name__
    )


def redact(value):
    hidden = {
        "authorization",
        "cookie",
        "password",
        "apikey",
        "llmapikey",
        "accesstoken",
        "refreshtoken",
        "secret",
        "endpoint",
        "baseurl",
        "llmbaseurl",
    }
    if isinstance(value, dict):
        return {
            key: "[redacted]"
            if re.sub(r"[^a-z]", "", str(key).lower()) in hidden
            else redact(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [redact(item) for item in value]
    return value


def public_url(value):
    """Keep public resource identifiers (notably HN id), omit signed secrets."""
    try:
        parsed = urlsplit(value or "")
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username
            or parsed.password
        ):
            return None
        pairs = parse_qsl(parsed.query, keep_blank_values=True)
        sensitive = {
            "token",
            "access_token",
            "auth",
            "authorization",
            "signature",
            "sig",
            "key",
            "api_key",
            "apikey",
            "jwt",
        }
        safe = [
            (key, item)
            for key, item in pairs
            if key.lower() not in sensitive
            and not key.lower().startswith(("x-amz-", "x-goog-"))
        ]
        return urlunsplit(
            (
                parsed.scheme,
                parsed.netloc,
                parsed.path,
                parsed.query if len(safe) == len(pairs) else urlencode(safe),
                parsed.fragment,
            )
        )
    except ValueError:
        return None


def load_manifest(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    tasks = data.get("tasks") if isinstance(data, dict) else None
    if not isinstance(tasks, list) or not tasks:
        raise ValueError("Manifest needs a nonempty tasks list")
    ids = []
    for task in tasks:
        if (
            not isinstance(task, dict)
            or not {"case_id", "objective"} <= set(task)
            or set(task) - {"case_id", "objective", "idea"}
            or ("idea" in task and not isinstance(task["idea"], str))
        ):
            raise ValueError(
                "Each task needs case_id and objective, with optional idea; labels are not inputs"
            )
        if not isinstance(task["case_id"], str) or not re.fullmatch(
            r"[A-Za-z0-9][A-Za-z0-9_-]{0,100}", task["case_id"]
        ):
            raise ValueError("case_id must be a safe directory name")
        if (
            not isinstance(task["objective"], str)
            or not task["objective"].strip()
            or len(task["objective"]) > 20000
        ):
            raise ValueError(
                "objective must be nonempty text of at most 20000 characters"
            )
        ids.append(task["case_id"])
    if len(set(ids)) != len(ids):
        raise ValueError("Duplicate case ids in manifest")
    clarification = data.get("clarification_answer")
    if clarification is not None and (
        not isinstance(clarification, str)
        or not clarification.strip()
        or len(clarification) > 20000
    ):
        raise ValueError("clarification_answer must be nonempty text")
    return tasks, clarification


class DjangoBackend:
    def __init__(self, directory, task, config):
        database = (directory / "run.db").resolve()
        os.environ["NEED2CODE_DATABASE"] = str(database)
        os.environ["DJANGO_SETTINGS_MODULE"] = "need2code.settings"
        os.environ.setdefault("NEED2CODE_SECRET_KEY", secrets.token_urlsafe(32))
        import django

        django.setup()
        from django.core.management import call_command
        from django.db import connection

        from need2code.agent_runs import services
        from need2code.core import models

        if Path(connection.settings_dict["NAME"]).resolve() != database:
            raise RuntimeError(
                "Django database was initialized before experiment isolation"
            )
        call_command("migrate", interactive=False, verbosity=0)
        self.models, self.services = models, services
        self.owner = models.User.objects.create(
            email=f"live-experiment-{uuid.uuid4().hex}@example.invalid"
        )
        self.project = models.Project.objects.create(
            userId=self.owner,
            title=task["objective"][:120],
            ideaDescription=task["objective"],
        )
        self.create_body = {
            **copy.deepcopy(config),
            "objective": task["objective"],
            "idempotencyKey": uuid.uuid4().hex,
        }
        self.run_id = None

    def identity(self):
        return {
            "owner_id": self.owner.pk,
            "project_id": self.project.pk,
            "run_id": self.run_id,
            "create_idempotency_key": self.create_body["idempotencyKey"],
        }

    def start(self):
        self.run_id = self.services.create(
            self.owner.pk, self.project.pk, self.create_body
        )

    def view(self):
        from need2code.compat import iso_milliseconds
        from need2code.research.reads import owned_run

        run = owned_run(self.owner.pk, self.project.pk, self.run_id)
        return {
            "status": run.status,
            "stage": run.currentStage,
            "error": run.error,
            "state": json.loads(run.researchState),
            "updated_at": iso_milliseconds(run.updatedAt),
        }

    def act(self, action, body):
        if action == "clarify":
            return self.services.input(
                self.owner.pk, self.project.pk, self.run_id, "clarify", body
            )
        handler = (
            self.services.approve_plan
            if action == "approve_plan"
            else self.services.advance
        )
        return handler(self.owner.pk, self.project.pk, self.run_id, body)

    def export(self, view):
        from need2code.research import (
            access,
            delivery,
            evaluation,
            quality_runs,
            reporting,
        )
        from need2code.research.reads import evidence_data, owned_run, usage_data

        run = owned_run(self.owner.pk, self.project.pk, self.run_id)
        revision = view["state"]["revision"]
        result = {
            "bundle": None,
            "reports": [],
            "plans": [],
            "materials": [],
            "usage_records": [],
            "errors": {},
        }
        try:
            result["bundle"] = quality_runs.read_run(
                self.owner.pk, self.project.pk, self.run_id, revision
            )
        except Exception as error:  # noqa: BLE001 - keep independent exports after a failed section
            result["errors"]["bundle"] = error_code(error)
        try:
            result["usage_fallback"] = usage_data(run, self.owner.pk)
        except Exception as error:  # noqa: BLE001 - usage must remain available after bundle failure
            result["errors"]["usage_ledger"] = error_code(error)
        try:
            result["delivery"] = delivery.finalize(
                self.owner.pk, self.project.pk, self.run_id
            )
        except Exception as error:  # noqa: BLE001 - never turn an unverifiable report into delivery
            result["errors"]["delivery"] = error_code(error)
        try:
            result["usage_records"] = list(
                self.models.ResearchUsage.objects.filter(runId=run).values(
                    "id",
                    "revision",
                    "purpose",
                    "model",
                    "status",
                    "inputTokens",
                    "outputTokens",
                    "totalTokens",
                    "durationMs",
                    "estimatedCostUsd",
                )
            )
        except Exception as error:  # noqa: BLE001 - preserve other artifacts on database errors
            result["errors"]["usage_records"] = error_code(error)
        try:
            originals = [
                evidence_data(row)
                for row in self.models.ResearchEvidence.objects.filter(
                    runId=run, revision=revision
                ).order_by("id")
            ]
            access.authorize_evidence(self.owner.pk, self.project.pk, originals)
            for item in originals:
                url = public_url(item.get("url"))
                result["materials"].append(
                    {
                        "id": item["id"],
                        "source_id": item.get("sourceId"),
                        "url": url,
                        "url_redacted": url != item.get("url"),
                        "url_sha256": digest(item.get("url")),
                        "text": item.get("text", ""),
                        "title": item.get("title"),
                        "kind": item.get("kind"),
                        "content_hash": item.get("contentHash"),
                        "independent_key": item.get("independentKey"),
                    }
                )
            for row in self.models.ResearchSnapshot.objects.filter(
                runId=run, revision=revision
            ).order_by("createdAt", "id"):
                access.authorize_evidence(
                    self.owner.pk, self.project.pk, json.loads(row.evidence)
                )
                if view["state"].get("deliveryPolicy"):
                    receipt = result.get("delivery") or {}
                    if (
                        not receipt.get("full_report_available")
                        or receipt["snapshot"]["id"] != row.pk
                    ):
                        continue
                    plan = json.loads(row.plan)
                    value = evaluation.verify(
                        json.loads(row.evaluation), plan, json.loads(row.evidence)
                    )
                    if reporting.report_text(plan, value) != row.report:
                        raise ValueError("Verified report rendering changed")
                result["reports"].append(
                    {
                        "id": row.pk,
                        "revision": row.revision,
                        "report": row.report,
                        "report_sha256": digest(row.report),
                    }
                )
            result["plans"] = [
                {
                    "id": row.pk,
                    "revision": row.revision,
                    "version": row.version,
                    "approved": row.approvedAt is not None,
                    "data": json.loads(row.data),
                }
                for row in self.models.ResearchPlan.objects.filter(runId=run).order_by(
                    "revision", "version"
                )
            ]
        except Exception as error:  # noqa: BLE001 - record authorization/export failure without bypass
            result["errors"]["authorized_artifacts"] = error_code(error)
        return result


def run_case(
    task,
    directory,
    *,
    clarification_answer=None,
    backend_factory=DjangoBackend,
    max_steps=MAX_STEPS,
    delivery_policy=None,
    configuration=None,
):
    directory.mkdir(parents=True, exist_ok=False)
    config = copy.deepcopy(CONFIG if configuration is None else configuration)
    if delivery_policy is not None:
        if delivery_policy not in {
            "research-delivery-v1",
            "research-delivery-v2",
            "research-delivery-v3",
            "research-delivery-v4",
            "research-delivery-v5",
            "research-delivery-v6",
        }:
            raise ValueError("Unsupported delivery policy")
        config["agent_delivery_policy"] = delivery_policy
    model_names = {
        name: os.environ[name]
        for name in (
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
        if name in os.environ
    }
    metadata = {
        "protocol": PROTOCOL,
        "case_id": task["case_id"],
        "task": task,
        "task_sha256": digest(task),
        "configuration": config,
        "configuration_sha256": digest(config),
        "model_environment": model_names,
        "max_steps": max_steps,
        "started_at": now(),
        "clarification_answer": clarification_answer,
        "source_mode": "live_public_web",
        "database": str((directory / "run.db").resolve()),
        "retry_policy": "No automatic restart, resume, failed-call retry or budget extension",
    }
    write_json(directory / "metadata.json", metadata)
    checkpoint = {
        "protocol": PROTOCOL,
        "case_id": task["case_id"],
        "phase": "initializing",
        "steps": 0,
        "updated_at": now(),
        "identity": None,
    }
    write_json(directory / "checkpoint.json", checkpoint)
    backend, view, failure, steps, answered = None, None, None, 0, False
    started = time.monotonic()
    try:
        backend = backend_factory(directory, task, config)
        checkpoint.update(identity=backend.identity(), phase="creating")
        write_json(directory / "checkpoint.json", checkpoint)
        backend.start()
        checkpoint["identity"] = backend.identity()
        while True:
            view = backend.view()
            checkpoint.update(
                identity=backend.identity(),
                phase="observed",
                steps=steps,
                status=view["status"],
                stage=view["stage"],
                revision=view["state"]["revision"],
                updated_at=now(),
            )
            write_json(directory / "checkpoint.json", checkpoint)
            print(
                json.dumps(
                    {
                        "case_id": task["case_id"],
                        "step": steps,
                        "status": view["status"],
                        "stage": view["stage"],
                    }
                ),
                flush=True,
            )
            if view["status"] in {
                "awaiting_approval",
                "completed",
                "paused",
                "failed",
                "cancelled",
            }:
                break
            if steps >= max_steps:
                failure = "STEP_LIMIT"
                break
            body = {
                "expectedRevision": view["state"]["revision"],
                "expectedUpdatedAt": view["updated_at"],
                "idempotencyKey": uuid.uuid4().hex,
            }
            if view["status"] == "running":
                action = "advance"
            elif view["status"] == "awaiting_plan":
                action, body["version"] = "approve_plan", view["state"]["planVersion"]
            elif (
                view["status"] == "clarifying" and clarification_answer and not answered
            ):
                action, body["message"] = "clarify", clarification_answer
                answered = True
            else:
                break
            steps += 1
            checkpoint.update(
                phase="before_mutation",
                steps=steps,
                action=action,
                mutation=body,
                updated_at=now(),
            )
            write_json(directory / "checkpoint.json", checkpoint)
            with (directory / "interactions.jsonl").open(
                "a", encoding="utf-8"
            ) as stream:
                stream.write(
                    json.dumps(
                        {"at": now(), "step": steps, "action": action, "body": body},
                        ensure_ascii=False,
                    )
                    + "\n"
                )
            backend.act(action, body)
    except (Exception, KeyboardInterrupt) as error:  # noqa: BLE001 - experiment failures are saved results
        failure = error_code(error)
    exported = {
        "bundle": None,
        "reports": [],
        "plans": [],
        "materials": [],
        "usage_records": [],
        "errors": {},
    }
    if backend is not None and backend.identity().get("run_id"):
        try:
            view = backend.view()
            exported = backend.export(view)
        except Exception as error:  # noqa: BLE001 - preserve checkpoint even when export fails
            exported["errors"]["export"] = error_code(error)
    report = exported.get("reports", [])
    if not report and exported.get("bundle"):
        report = exported["bundle"].get("snapshots", [])
    final_report = report[-1].get("report") if report else None
    receipt = exported.get("delivery")
    if delivery_policy and (
        not receipt
        or not receipt.get("full_report_available")
        or receipt.get("delivery_state") != "complete"
    ):
        final_report, report = None, []
    bundle = exported.get("bundle") or {}
    result = {
        "protocol": PROTOCOL,
        "case_id": task["case_id"],
        "task_sha256": digest(task),
        "identity": backend.identity() if backend is not None else None,
        "status": view["status"] if view else "not_created",
        "stage": view["stage"] if view else None,
        "error": failure,
        "run_error": view.get("error") if view else None,
        "steps": steps,
        "duration_s": round(time.monotonic() - started, 3),
        "finished_at": now(),
        "clarification_answer_used": answered,
        "report_available": bool(final_report),
        "research_completed": bool(final_report)
        and view is not None
        and view["status"] in {"awaiting_approval", "completed"}
        and failure is None,
        "delivery": receipt,
        "stage_summary_counts_as_full_report": False,
        "final_state": view["state"] if view else None,
        "calls": bundle.get("calls"),
        "usage_fallback": exported.get("usage_fallback"),
        "usage_records": exported.get("usage_records", []),
        "export_errors": exported.get("errors", {}),
        "observations": bundle.get("observations", []),
        "observations_available": "observations" in bundle,
        "evaluation": bundle.get("evaluation"),
    }
    write_json(directory / "result.json", redact(result))
    write_json(directory / "plans.json", redact(exported.get("plans", [])))
    write_json(directory / "materials.json", exported.get("materials", []))
    write_json(directory / "reports.json", report)
    if receipt is not None:
        write_json(directory / "delivery.json", redact(receipt))
        if receipt.get("stage_summary"):
            (directory / "stage_summary.md").write_text(
                receipt["stage_summary"], encoding="utf-8"
            )
    if exported.get("bundle"):
        write_json(directory / "review-bundle.json", exported["bundle"])
    if final_report:
        (directory / "final_report.md").write_text(final_report, encoding="utf-8")
    checkpoint.update(
        phase="finished",
        steps=steps,
        identity=result["identity"],
        status=result["status"],
        error=failure,
        updated_at=now(),
    )
    write_json(directory / "checkpoint.json", checkpoint)
    print(
        json.dumps(
            {
                "case_id": task["case_id"],
                "status": result["status"],
                "report_available": result["report_available"],
                "error": failure,
            }
        ),
        flush=True,
    )
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--only")
    parser.add_argument("--live-model", action="store_true", required=True)
    parser.add_argument(
        "--delivery-policy",
        choices=[
            "research-delivery-v1",
            "research-delivery-v2",
            "research-delivery-v3",
            "research-delivery-v4",
            "research-delivery-v5",
            "research-delivery-v6",
        ],
    )
    parser.add_argument("--_worker", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    try:
        tasks, clarification = load_manifest(args.manifest)
        registered = (
            json.loads(args.manifest.read_text(encoding="utf-8"))
            .get("need2code", {})
            .get("agent_delivery_policy")
        )
        if registered is not None and registered != args.delivery_policy:
            raise ValueError(
                "CLI delivery policy does not match the registered manifest"
            )
        if args.only:
            tasks = [task for task in tasks if task["case_id"] == args.only]
            if not tasks:
                raise ValueError("Unknown case id")
        if args._worker:
            if len(tasks) != 1 or not args.output_dir.is_dir():
                raise ValueError("Invalid isolated worker invocation")
        else:
            args.output_dir.mkdir(parents=True, exist_ok=False)
            write_json(
                args.output_dir / "experiment.json",
                {
                    "protocol": PROTOCOL,
                    "tasks": tasks,
                    "clarification_answer": clarification,
                    "configuration": {
                        **CONFIG,
                        **(
                            {"agent_delivery_policy": args.delivery_policy}
                            if args.delivery_policy
                            else {}
                        ),
                    },
                    "max_steps": MAX_STEPS,
                    "started_at": now(),
                },
            )
        if len(tasks) == 1:
            result = run_case(
                tasks[0],
                args.output_dir / tasks[0]["case_id"],
                clarification_answer=clarification,
                delivery_policy=args.delivery_policy,
            )
            return 0 if result["research_completed"] else 2
        outcomes = []
        for task in tasks:
            command = [
                sys.executable,
                str(Path(__file__).resolve()),
                "--manifest",
                str(args.manifest.resolve()),
                "--output-dir",
                str(args.output_dir.resolve()),
                "--only",
                task["case_id"],
                "--live-model",
                "--_worker",
            ]
            if args.delivery_policy:
                command += ["--delivery-policy", args.delivery_policy]
            child = subprocess.run(command, check=False)
            outcomes.append({"case_id": task["case_id"], "exit_code": child.returncode})
            write_json(
                args.output_dir / "summary.json",
                {"protocol": PROTOCOL, "cases": outcomes},
            )
        return 0 if all(item["exit_code"] == 0 for item in outcomes) else 2
    except (ValueError, OSError) as error:
        parser.error(type(error).__name__ if isinstance(error, OSError) else str(error))


if __name__ == "__main__":
    raise SystemExit(main())
