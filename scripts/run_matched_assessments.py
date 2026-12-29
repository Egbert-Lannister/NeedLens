"""Paid, paired evaluation on an approved public application development run.

Use only the original first evaluation input, never its answer or later work.
A new, independent reviewer follows each fresh draft. These runs are local
evaluation diagnostics, with no source access and no authority to publish.
"""

import argparse
import hashlib
import json
import os
import sqlite3
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.claim_meter import meter
from scripts.run_review_schedule import QUESTION
from scripts.run_with_experiment_env import load_env

PROCESS = meter() if "--worker" in sys.argv else None
RECHECK = ("role_control", "role_relative")
CONTINUATION_SHA = "0743230d77bd5f7daedb09c79357255e8be08c624f21566b8de4d73453c795fe"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def setup(env):
    load_env(env)
    os.environ["NEED2CODE_DATABASE"] = ":memory:"
    os.environ["DJANGO_SETTINGS_MODULE"] = "need2code.settings"
    import django

    django.setup()
    from need2code.research import model_client

    return model_client.operator_target()


def continuation(directory):
    # Only this archived, single-run, all-public study has been cleared for
    # a later fork. Read immutable bytes in memory, never attach a live DB.
    path = directory / "run.db"
    require(
        not path.is_symlink()
        and not directory.is_symlink()
        and not any(p.stat().st_size for p in directory.glob("run.db-*")),
        "Unsafe continuation",
    )
    raw = path.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == CONTINUATION_SHA, "Unknown continuation")
    db = sqlite3.connect(":memory:")
    db.deserialize(raw)
    return db


def assigned_returns(directory, seed):
    db = continuation(directory)
    try:
        (raw,) = db.execute(
            "SELECT researchState FROM ValidationRun WHERE id=?",
            (seed["inputs"]["runId"],),
        ).fetchone()
        batches = json.loads(raw)["deliveryPolicy"]["reviewBatches"]
        # All source returns in this registered study precede the fork. Use
        # their IDs solely as a guard against omitting an assigned reading test.
        return {key for b in batches for r in b["returns"] for key in r["new"]}
    finally:
        db.close()


def first(directory, plan, target):
    from need2code.research import evaluation, evaluation_audit, prediction_assessment
    from need2code.research.identity import bound_hash

    db = (
        continuation(directory)
        if directory.name == "continued"
        else sqlite3.connect(
            (directory / "run.db").resolve().as_uri() + "?mode=ro", uri=True
        )
    )
    try:
        run, row = next(
            (run_id, json.loads(raw))
            for run_id, raw in db.execute(
                "SELECT runId, input FROM AgentStep ORDER BY createdAt"
            )
            if json.loads(raw).get("purpose") == "research_evaluation_draft"
        )
        inputs = row["context"]["inputs"]
        require(run == inputs["runId"], "Unbound run")
        authorized = json.loads(
            db.execute(
                "SELECT data FROM ResearchPlan WHERE runId=? AND revision=? AND approvedAt IS NOT NULL ORDER BY version DESC LIMIT 1",
                (run, inputs["revision"]),
            ).fetchone()[0]
        )
    finally:
        db.close()
    context = row["context"]
    source = context["inputs"]
    require(
        authorized == plan == source["plan"]
        and plan["objective"] == QUESTION
        and plan["sourceIds"] == ["web"]
        and all(
            x["sourceId"] == "web"
            and not any(
                (x.get("metadata") or {}).get(k)
                for k in ("private", "imported", "memory")
            )
            for x in source["evidence"]
        )
        and not source["corrections"]
        and (
            source.get("propositionReview") == prediction_assessment.SHARED
            if directory.name == "continued"
            else "propositionReview" not in source
        )
        and context["draft"] is None
        and context["priorScopesHash"] == bound_hash({})
        and bound_hash(source) == context["inputHash"],
        "Unexpected source, prior decision or authorization",
    )
    evaluation_audit.verify_claims(source)
    require(
        evaluation.prepare_review_work(context, target)["request"] == row["request"],
        "Different baseline",
    )
    return context, row["request"]


def packet(seed, source, scope, saved, draft=None):
    """Derive the same market and phase context using this arm's own results."""
    from need2code.research import analysis, analysis_budget, material_routes
    from need2code.research.approval import gaps
    from need2code.research.identity import bound_hash

    def matches(item):
        return (
            item["hypothesisId"] == scope["hypothesis"]["id"]
            and item["language"] == scope["market"]["language"]
            and analysis.region(item.get("region"))
            == analysis.region(scope["market"].get("region"))
        )

    context = dict(
        seed,
        inputs=source,
        inputHash=bound_hash(source),
        priorScopesHash=bound_hash(saved),
        key=bound_hash(scope),
        scope=scope,
        phase="draft" if draft is None else "review",
        draft=draft,
        available=[f for f in source["observations"] if matches(f)],
        gaps=[g for g in gaps(source["plan"]) if matches(g)],
        materialRoutes=material_routes.summary(source, saved, scope),
    )
    if "analysisAdmission" in source:
        context["analysisAdmission"] = analysis_budget.binding(
            source["analysisAdmission"]
        )
    # No branch can continue investigation or reuse an old progress seal.
    context.pop("investigation", None)
    if draft is not None:
        context.pop("evaluationDraftProtocol", None)
    return context


def recheck_roles(rt, source, assigned):
    """Fork after the final source calls. Every changed vote invalidates the next read."""
    from types import SimpleNamespace

    from need2code.compat import utf16_length
    from need2code.research import (
        adaptive_reading,
        analysis,
        analysis_budget,
        evaluation,
        evaluation_audit,
    )
    from need2code.research.identity import bound_hash, stringify

    recorded = source["analysisAdmission"]
    acquisition = next(
        i for i, step in enumerate(recorded["checkpoints"]) if "frontier" not in step
    )
    prefix = recorded["checkpoints"][: acquisition + 1]
    require(
        acquisition == 3 and prefix[-1]["capacity"] == 12,
        "Unknown acquisition boundary",
    )

    def rebuild(steps):
        return analysis_budget.build(
            source["plan"],
            source["evidence"],
            selection=recorded["selection"],
            delivery_contract=recorded["deliveryContract"],
            optional_failure_report=recorded["optionalFailureReport"],
            checkpoints=steps,
        )

    manifest = rebuild(prefix)
    require(
        manifest["rounds"] == recorded["rounds"][: acquisition + 1],
        "First branch mismatch",
    )
    keys = manifest["rounds"][-1]["keys"]
    rows = [
        r
        for r in source["claims"]
        if r["data"]["analysisWorkKey"] in set(manifest["admittedKeys"]) - set(keys)
    ]
    pending = [r for r in source["claims"] if r["data"]["analysisWorkKey"] in keys]
    require(
        len(rows) == 3
        and len(pending) == 2
        and all(len(r["data"]["evidenceIds"]) == 1 for r in [*rows, *pending]),
        "Unrecognized development prefix",
    )
    preserved = len(rows)
    source.update(
        analysisAdmission=manifest,
        processedKeys=sorted(manifest["admittedKeys"]),
        claims=rows,
        observations=[],
        technicalReviewFailures=[],
    )
    docs = {d["id"]: d for d in source["evidence"]}
    policy = {"propositionReview": source["propositionReview"]}

    def current():
        return [SimpleNamespace(pk=r["id"], data=stringify(r["data"])) for r in rows]

    def verify_mixed():
        # The first three claims belong to the authorized earlier policy. Verify
        # both disjoint groups against the same admission and all the originals,
        # then replay the entire sequence. No fallback to the other vote type.
        early, late = rows[:preserved], rows[preserved:]
        require(len({r["id"] for r in rows}) == len(rows), "Duplicate claim")
        require(
            not {r["data"]["analysisWorkKey"] for r in early}.intersection(
                r["data"]["analysisWorkKey"] for r in late
            ),
            "Overlapping work",
        )
        from need2code.research import prediction_assessment

        for subset, policy_version in (
            (early, prediction_assessment.SHARED),
            (late, source["propositionReview"]),
        ):
            ids = {r["id"] for r in subset}
            projected = dict(
                source,
                claims=subset,
                propositionReview=policy_version,
                observations=evaluation.observations(
                    [r for r in current() if r.pk in ids]
                ),
            )
            evaluation_audit.verify_claims(
                projected, admission_materials=source["evidence"]
            )
        require(
            evaluation.observations(current()) == source["observations"],
            "Mismatched evidence",
        )
        adaptive_reading.verify_history(source["analysisAdmission"], source)

    def review_batch():
        for row in pending:
            claim = {
                k: v
                for k, v in row["data"].items()
                if k not in ("semanticReview", "quoteFidelity")
            }
            original = analysis_budget.review_original(
                manifest, docs[claim["evidenceIds"][0]], claim["hypothesisId"]
            )
            for phase, field in (
                ("semantic", "semanticReview"),
                ("fidelity", "quoteFidelity"),
            ):
                context = evaluation_audit.review_context(
                    source, phase, row["id"], claim, original
                )
                work = analysis.prepare_review_work(context, policy, rt.target)
                require(work["request"]["model"] == rt.target.model, "Model mismatch")
                response = rt.event("model", work["purpose"], work["request"])
                if "value" not in response:
                    return {"failure": response.get("error", "missing"), "phase": phase}
                value = analysis.validate(stringify(response["value"]), context)
                # These are local diagnostic votes. Do not invent historical timestamps.
                claim = {
                    **claim,
                    field: {
                        "protocol": analysis.PROTOCOL,
                        "inputHash": bound_hash(context),
                        **value,
                    },
                }
            rows.append({**row, "data": claim})
        source["observations"] = evaluation.observations(current())
        verify_mixed()
        return None

    for index in range(2):
        failure = review_batch()
        if failure:
            return failure
        outcomes = adaptive_reading.reviewed_outcomes(manifest, source)
        # Same allocation as the authorized completed branch. Stop if the
        # changed history needs more work than the remaining one read.
        step = {
            "capacity": prefix[-1]["capacity"] - len(manifest["rounds"][-1]["keys"]),
            "outcomes": outcomes,
        }
        prefix = [*prefix, step]
        previous = manifest
        manifest = rebuild(prefix)
        source["analysisAdmission"] = manifest
        if manifest["stopReason"]:
            verify_mixed()
            return None
        new = set(manifest["admittedKeys"]) - set(previous["admittedKeys"])
        if index or len(new) != 1:
            return {"failure": "would_exceed_original_reading", "phase": "read"}
        work = next(
            w
            for w in analysis_budget.replay_works(
                source["plan"], source["evidence"], prefix
            )
            if w["key"] in new
        )
        original = docs[work["evidenceId"]]
        if original["id"] in assigned or any(
            t["after"] == work["key"]
            for r in manifest["rounds"]
            for t in r.get("readTests", [])
        ):
            return {
                "failure": "assigned_test_requires_reauthorization",
                "phase": "read",
            }
        context = {
            "protocol": analysis.PROTOCOL,
            "plan": source["plan"],
            "corrections": source["corrections"],
            "phase": "analysis",
            "analysisAdmission": analysis_budget.binding(manifest),
            "domainResponseRepair": "research-domain-response-repair-v1",
            "work": work,
            "material": original,
        }
        packet = analysis.prepare_read_work(
            context,
            dict(policy, analysisAdmission=manifest),
            rt.target,
            current(),
            None,
        )
        size = sum(utf16_length(p["quote"]) for p in work["passages"])
        rt.event(
            "window",
            "read",
            {"key": work["key"], "length": size, "prior": context["priorCoverage"]},
        )
        response = rt.event("model", packet["purpose"], packet["request"])
        if "value" not in response:
            return {"failure": response.get("error", "missing"), "phase": "analysis"}
        value = analysis.validate(stringify(response["value"]), context)
        pending = []
        for candidate in value["claims"]:
            claim = analysis.bind_candidate(context, candidate)
            pending.append({"id": bound_hash([rt.parent, claim])[:32], "data": claim})
        source["processedKeys"] = sorted(manifest["admittedKeys"])
    raise ValueError("No terminal reading decision")


def trial(rt, seed, arm, initial, assigned=None):
    from need2code.research import evaluation, evaluation_audit, prediction_assessment
    from need2code.research.identity import bound_hash, stringify
    from need2code.research.persistence import ResearchError

    source = dict(seed["inputs"])
    if arm == "paired":
        source["propositionReview"] = prediction_assessment.VERSION
    if arm == "routed":
        source["propositionReview"] = prediction_assessment.ROUTED
    if arm == "shared":
        source["propositionReview"] = prediction_assessment.SHARED
    if arm == "bounded":
        source["propositionReview"] = prediction_assessment.BOUNDED
    if arm == "succinct":
        source["propositionReview"] = prediction_assessment.SUCCINCT
    if arm in RECHECK:
        source["propositionReview"] = (
            prediction_assessment.RELATIVE
            if arm == "role_relative"
            else prediction_assessment.BOUNDED
        )
        try:
            require(assigned is not None, "Missing test assignment check")
            failure = recheck_roles(rt, source, assigned)
        except ResearchError as exc:
            return {"failure": exc.code, "phase": "review"}
        if failure:
            return failure
    plan = source["plan"]
    saved: dict = {}
    for hypothesis in plan["hypotheses"]:
        for market in plan["markets"]:
            scope = {"hypothesis": hypothesis, "market": market}
            current = {"scope": scope, "key": bound_hash(scope)}
            for phase in ("draft", "review"):
                context = packet(seed, source, scope, saved, current.get("draft"))
                work = evaluation.prepare_review_work(context, rt.target)
                req = work["request"]
                require(req["model"] == rt.target.model, "Model mismatch")
                if not saved and arm == "original":
                    require(req == initial, "Baseline reconstruction failed")
                response = rt.event("model", work["purpose"], req)
                if "value" not in response:
                    return {"failure": response.get("error", "missing")}
                try:
                    value = evaluation.validate(stringify(response["value"]), context)
                except ResearchError as exc:
                    return {"failure": exc.code, "phase": phase}
                current[phase] = value
                if phase == "draft":
                    if not saved:
                        saved = {"inputHash": bound_hash(source), "scopes": []}
                    saved["scopes"].append(current)
    derived = evaluation_audit.derive(source, saved)
    return {
        **({"observations": source["observations"]} if arm in RECHECK else {}),
        **(
            {"stop_reason": source["analysisAdmission"]["stopReason"]}
            if arm in RECHECK
            else {}
        ),
        "reviews": saved,
        "scopes": derived["scopes"],
        "opportunity": derived["opportunity"],
        "gaps": derived["gaps"],
    }


def run(root, out, names, target, approved, read_only, worker, arms):
    from need2code.research.public_inquiry import runtime as rt
    from scripts.inspect_public_claims import measured, sequence

    plan = rt.read(root / "common.json")
    if len(set(arms)) != len(arms) or not arms:
        raise ValueError("Missing or duplicate arm")
    if len(set(names)) != len(names) or not names:
        raise ValueError("Missing or duplicate development run")
    inputs = {name: first(root / name, plan, target) for name in names}
    paths = [
        Path(__file__),
        ROOT / "scripts/claim_meter.py",
        ROOT / "scripts/inspect_public_claims.py",
        *sorted((ROOT / "need2code/research").glob("*.py")),
        *sorted((ROOT / "need2code/research/skills").glob("*/SKILL.md")),
        *sorted((ROOT / "need2code/research/public_inquiry").glob("*.py")),
    ]
    calls = 2 * len(plan["hypotheses"]) * len(plan["markets"])
    if set(arms).intersection(RECHECK):
        require(
            set(arms) == set(RECHECK) and names == ["continued"],
            "Only a matched role comparison",
        )
        calls += 2 * 2 + 3
    cfg = {
        "blocked": [],
        "budget": {
            "model_calls": calls,
            "actions": calls,
            "fetches": 0,
            "searches": 0,
            "windows": int(bool(set(arms).intersection(RECHECK))),
        },
    }
    spec = {
        "arms": arms,
        "plan": rt.digest(plan),
        "inputs": {n: rt.digest(v) for n, v in inputs.items()},
        "target": rt.digest([target.endpoint, target.model]),
        "cfg": cfg,
        "code": {
            f.relative_to(ROOT).as_posix(): rt.digest(f.read_text(encoding="utf8"))
            for f in paths
        },
    }
    sha = rt.digest(spec)
    print("development frozen", len(names), "sources", sha, flush=True)
    if not approved:
        return
    if worker:
        require(worker[0] in inputs and worker[1] in arms, "Unknown arm")
    require(sha == approved, "Unapproved study")
    lock = out / "lock.json"
    if not lock.exists():
        require(not read_only, "Missing lock")
        out.mkdir(parents=True, exist_ok=False)
        rt.save(lock, spec)
    require(rt.read(lock) == spec, "Different run")
    for i, name in enumerate(names):
        seed, initial = inputs[name]
        for arm in arms[:: 1 if i % 2 == 0 else -1]:
            directory = out / name / arm
            result = directory / "complete.json"
            if not worker:
                cmd = [
                    sys.executable,
                    "-B",
                    "-X",
                    "utf8",
                    str(Path(__file__).resolve()),
                    *sys.argv[1:],
                    "--worker",
                    name,
                    arm,
                ]
                if result.exists() and not read_only:
                    cmd.append("--verify-only")
                subprocess.run(cmd, check=True)
                continue
            if worker != [name, arm]:
                continue
            machine = rt.Runtime(
                directory, cfg, target, rt.digest([sha, name, arm]), read_only=read_only
            )
            assigned = assigned_returns(root / name, seed) if arm in RECHECK else None
            value = trial(machine, seed, arm, initial, assigned)
            require(len(sequence(directory)) == len(machine.rows), "Unbound operation")
            usage = measured(machine.rows, [])
            record = {"answer": value, "usage": usage, "seal": machine.parent}
            if result.exists():
                stored = rt.read(result)
                require(
                    all(stored[k] == v for k, v in record.items()), "Changed outcome"
                )
            else:
                require(not read_only, "Missing run")
                if PROCESS is None:
                    raise ValueError("Expected worker accounting")
                rt.save(result, dict(record, process=PROCESS()))
            print(
                name,
                arm,
                usage["models"],
                usage["total_tokens"],
                value.get("failure", "verified"),
                flush=True,
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--env", type=Path, default=ROOT / ".env")
    parser.add_argument(
        "--runs",
        nargs="+",
        choices=["standard", "batches", "guided", "continued"],
        required=True,
    )
    parser.add_argument("--approve-input-sha")
    parser.add_argument(
        "--arms",
        nargs="+",
        choices=[
            "original",
            "paired",
            "routed",
            "shared",
            "bounded",
            "succinct",
            *RECHECK,
        ],
        default=["original", "paired"],
    )
    parser.add_argument("--verify-only", action="store_true")
    parser.add_argument("--worker", nargs=2, help=argparse.SUPPRESS)
    args = parser.parse_args()
    run(
        args.root,
        args.output,
        args.runs,
        setup(args.env),
        args.approve_input_sha,
        args.verify_only,
        args.worker,
        args.arms,
    )
