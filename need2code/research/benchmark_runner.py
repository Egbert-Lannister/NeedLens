"""Drive real research runs against frozen benchmark pools in an isolated database.

The runner behaves like a user who accepts the agent's own plan as written and
stops when the report awaits conclusion approval. It never edits plans, answers
for the model or relaxes a gate. Every model call is real and billed through
the normal ledger; only source access is replaced by the case's frozen pool.
"""

import json
import time
import uuid

from need2code.compat import iso_milliseconds

from . import benchmark as b

DONE = {"awaiting_approval", "completed", "cancelled", "failed", "paused"}
CREATE_KEYS = {
    "orchestration_mode",
    "execution_mode",
    "agent_runtime",
    "agent_parallelism",
    "agent_research",
    "agent_policy_profile",
    "agent_context_bytes",
    "agent_profiles",
}


def validate_config(config):
    if not isinstance(config, dict) or not isinstance(config.get("id"), str):
        raise b.BenchmarkError("Run config needs a string id")
    create = config.get("create", {})
    if not isinstance(create, dict) or set(create) - CREATE_KEYS:
        raise b.BenchmarkError(
            f"Run config create options must be within {sorted(CREATE_KEYS)}"
        )
    if create.get("execution_mode", "foreground") != "foreground":
        raise b.BenchmarkError("Benchmark runs drive the foreground executor")
    routing = config.get("routing", {})
    if not isinstance(routing, dict) or set(routing) - {
        "fast_model",
        "reasoning_model",
        "reasoning_effort",
    }:
        raise b.BenchmarkError(
            "Routing accepts fast_model, reasoning_model, reasoning_effort"
        )
    steps = config.get("max_steps", 300)
    if type(steps) is not int or not 1 <= steps <= 2000:
        raise b.BenchmarkError("max_steps must be 1..2000")
    resumes = config.get("resume_paused", 0)
    if type(resumes) is not int or not 0 <= resumes <= 20:
        raise b.BenchmarkError("resume_paused must be 0..20")
    return config


def _body(run, **extra):
    state = json.loads(run.researchState)
    return {
        "expectedRevision": state["revision"],
        "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
        "idempotencyKey": uuid.uuid4().hex,
        **extra,
    }


def run_case(case, config, *, deep_module, services, read_run):
    """Execute one case end to end. Returns a JSON-safe run record."""
    from need2code.core.model_routing import ModelRoutingSettings
    from need2code.core.models import Project, User, ValidationRun

    from .persistence import ResearchError

    owner = User.objects.create(email=f"benchmark-{uuid.uuid4().hex}@example.invalid")
    routing = config.get("routing") or {}
    if routing:
        ModelRoutingSettings.objects.create(user=owner, **routing)
    question = case.question
    project = Project.objects.create(
        userId=owner, title=question.objective[:120], ideaDescription=question.objective
    )
    body = {
        "idempotencyKey": uuid.uuid4().hex,
        "objective": question.objective,
        "input_kind": question.input_kind,
        "source_ids": question.source_ids,
        **(
            {"markets": [m.model_dump(exclude_none=True) for m in question.markets]}
            if question.markets
            else {}
        ),
        **config.get("create", {}),
    }
    corpus = b.FrozenCorpus(case)
    original = deep_module.collect_page
    deep_module.collect_page = corpus
    started = time.monotonic()
    steps, error, run_id, resumes = 0, None, None, 0
    try:
        run_id = services.create(owner.pk, project.pk, body)
        while steps < config.get("max_steps", 300):
            run = ValidationRun.objects.get(pk=run_id)
            if run.status == "paused" and resumes < config.get("resume_paused", 0):
                # Like a user with no further material who presses continue.
                resumes += 1
                steps += 1
                services.resume(owner.pk, project.pk, run_id, _body(run))
                continue
            if run.status in DONE:
                break
            steps += 1
            if run.status == "running":
                services.advance(owner.pk, project.pk, run_id, _body(run))
            elif run.status == "awaiting_plan":
                state = json.loads(run.researchState)
                services.approve_plan(
                    owner.pk,
                    project.pk,
                    run_id,
                    _body(run, version=state["planVersion"]),
                )
            else:
                break
    except ResearchError as exc:
        error = exc.code
    finally:
        deep_module.collect_page = original
    record = {
        "protocol": b.RESULT_PROTOCOL,
        "case_id": case.id,
        "config_id": config["id"],
        "config": config,
        **b.case_hashes(case),
        "steps": steps,
        "duration_s": round(time.monotonic() - started, 3),
        "error": error,
        "resumes": resumes,
        "corpus_log": corpus.log,
        "bundle": None,
    }
    if run_id is None:
        return {**record, "status": "not_created", "stage": None}
    run = ValidationRun.objects.get(pk=run_id)
    record.update(status=run.status, stage=run.currentStage, run_error=run.error)
    if error is None and run.status not in DONE:
        record["error"] = (
            "STEP_LIMIT"
            if steps >= config.get("max_steps", 300)
            else ("STOPPED_AT_" + run.status.upper())
        )
    state = json.loads(run.researchState)
    try:
        record["bundle"] = read_run(owner.pk, project.pk, run_id, state["revision"])
    except Exception as exc:  # noqa: BLE001 - the export failure is the result
        record["bundle_error"] = getattr(exc, "code", None) or type(exc).__name__
    return record
