"""Live smoke comparison for the opt-in scheduler through the application services.

This is a public development question. It cannot enter independent answer scoring.
Each arm goes through normal planning, task approval, execution and completion.
"""

import argparse
import hashlib
import json
import sys
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.claim_meter import meter
from scripts.run_live_research_experiment import (
    CONFIG,
    DjangoBackend,
    run_case,
    write_json,
)
from scripts.run_with_experiment_env import load_env

QUESTION = (
    "Evaluate a backup tool idea for English-speaking maintainers of public GitHub "
    "repositories. Does deleting a GitHub Actions workflow run also remove its "
    "artifacts? Can expiry or missing permissions alone explain inaccessible artifacts? "
    "Use two testable hypotheses with distinct predictions. Seek primary documentation "
    "and counterexamples. Separate verified behavior from demand and willingness to pay. "
    "Use only public English Web searches. No accounts, private data, or experiments."
)


def fixed_backend(path, sha):
    """Set a common plan via the user-facing edit command before any approval."""
    raw = path.read_bytes()
    if not sha or hashlib.sha256(raw).hexdigest() != sha:
        raise ValueError("Plan seal mismatch")
    plan = json.loads(raw)
    if (
        plan["objective"] != QUESTION
        or plan["sourceIds"] != ["web"]
        or not plan["tasks"]
        or any(
            t["sourceId"] != "web" or t["kind"] != "discover" or t["language"] != "en"
            for t in plan["tasks"]
        )
    ):
        raise ValueError("Unexpected research scope")

    class WithCommonPlan(DjangoBackend):
        def __init__(self, directory, task, config):
            super().__init__(directory, task, config)
            self.marker = directory / "plan-control.json"

        def act(self, action, body):
            if action == "approve_plan":
                if self.marker.exists():
                    raise RuntimeError("Unexpected second plan")
                change = {
                    "expectedRevision": body["expectedRevision"],
                    "expectedUpdatedAt": body["expectedUpdatedAt"],
                    "idempotencyKey": uuid.uuid4().hex,
                    "plan": plan,
                }
                write_json(self.marker, {"sha256": sha, "edit": change})
                self.services.input(
                    self.owner.pk, self.project.pk, self.run_id, "plan", change
                )
                view = self.view()
                body = {
                    **body,
                    "expectedUpdatedAt": view["updated_at"],
                    "expectedRevision": view["state"]["revision"],
                    "version": view["state"]["planVersion"],
                }
                saved = self.models.ResearchPlan.objects.get(
                    runId=self.run_id,
                    revision=body["expectedRevision"],
                    version=body["version"],
                )
                if saved.approvedAt or json.loads(saved.data) != plan:
                    raise RuntimeError("Plan drift before approval")
                write_json(
                    self.marker, {"sha256": sha, "edit": change, "approval": body}
                )
            return super().act(action, body)

    return WithCommonPlan


def main():
    measure = meter()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", required=True, type=Path)
    parser.add_argument(
        "--approve-public-run",
        required=True,
        choices=(
            "standard",
            "batches",
            "early",
            "shared",
            "guided",
            "assessed",
            "revisit",
            "scoped",
        ),
    )
    parser.add_argument("--plan", type=Path)
    parser.add_argument("--plan-sha")
    parser.add_argument("--env", type=Path, default=ROOT / ".env")
    args = parser.parse_args()
    if bool(args.plan) != bool(args.plan_sha):
        parser.error("Supply both --plan and --plan-sha")
    backend = fixed_backend(args.plan, args.plan_sha) if args.plan else DjangoBackend
    load_env(args.env)
    arm = args.approve_public_run
    config = {
        **CONFIG,
        "source_ids": ["web"],
        "agent_parallelism": 2,
        "agent_dispatch": "approved-first-v1",
        "agent_evidence_planning": "competing-predictions-v1",
        "agent_reading": "adaptive-evidence-v20",
        "agent_budgets": {"actions": 72, "model_calls": 64, "source_pages": 12},
    }
    if arm != "standard":
        config["agent_review_loop"] = "reviewed-probes-v3"
    if arm == "early":
        config["agent_review_schedule"] = "early-review-v1"
    if arm == "shared":
        config["agent_review_schedule"] = "early-review-v2"
    if arm in ("guided", "assessed"):
        config["agent_review_schedule"] = "early-review-v3"
    if arm in ("revisit", "scoped"):
        config["agent_review_schedule"] = "early-review-v4"
        config["agent_proposition_review"] = "prediction-assessment-v2"
    if arm == "scoped":
        config["agent_proposition_review"] = "prediction-assessment-v3"
    if arm == "assessed":
        config["agent_proposition_review"] = "prediction-assessment-v1"
    directory = args.directory / arm
    if (directory / "run.db").exists():
        parser.error("Fresh isolated run required")
    outcome = run_case(
        {"case_id": "public-artifact-retention", "objective": QUESTION},
        directory,
        configuration=config,
        backend_factory=backend,
        delivery_policy="research-delivery-v6",
        clarification_answer=(
            "English public repositories only. Test the two stated questions using Web "
            "documentation and public reports. Keep missing commercial evidence explicit."
        ),
    )
    write_json(directory / "meter.json", measure())
    print(arm, outcome["status"], outcome["error"], outcome["report_available"])


if __name__ == "__main__":
    main()
