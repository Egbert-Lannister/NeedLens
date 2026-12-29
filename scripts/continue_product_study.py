"""One manually authorized development branch from a fully settled approval.

The failed experiment stays sealed. Nothing on a live account is modified.
The first advance is the exact unanswered mutation on a private database copy.
Only a settled checkpoint without any pending model or source call is eligible.
"""

import argparse
import os
import secrets
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.claim_meter import meter
from scripts.inspect_public_claims import check, load, sha
from scripts.run_live_research_experiment import DjangoBackend, run_case, write_json
from scripts.run_with_experiment_env import load_env

PREFIX = {
    "run.db": "b9b36552b5f1207425e1426d20ade6fb4922c457655ef568d5b8272020fa2da1",
    "checkpoint.json": "673086127a0de524dadaab63bd1f4cadf87e2dbbb0265847bf620b37a6865d01",
    "metadata.json": "e95c55506efd1be2ffd7def93c5094f20b8c59734c02fd6b0e7d8f3526dfee7c",
    "meter.json": "3d02ccb00051ee60b8021deec0028dc4ae30a12b97e450c4d3e9ba0af7798f48",
}


class Settled(DjangoBackend):
    def __init__(self, directory, task, config):
        original = directory.parent / "scoped"
        checkpoint = load(original / "checkpoint.json")
        database = (directory / "run.db").resolve()
        shutil.copyfile(original / "run.db", database)
        check(sha(database) == PREFIX["run.db"], "Changed prefix")
        shutil.copyfile(original / "plan-control.json", directory / "plan-control.json")
        os.environ["NEED2CODE_DATABASE"] = str(database)
        os.environ["DJANGO_SETTINGS_MODULE"] = "need2code.settings"
        os.environ.setdefault("NEED2CODE_SECRET_KEY", secrets.token_urlsafe(32))
        import django

        django.setup()
        from django.db import connection

        from need2code.agent_runs import services
        from need2code.core import models

        check(
            Path(connection.settings_dict["NAME"]).resolve() == database,
            "Database not isolated",
        )
        self.models, self.services = models, services
        identity = checkpoint["identity"]
        self.owner = models.User.objects.get(pk=identity["owner_id"])
        self.project = models.Project.objects.get(
            pk=identity["project_id"], userId=self.owner
        )
        self.run_id = identity["run_id"]
        self.create_body = {"idempotencyKey": identity["create_idempotency_key"]}
        self.next_body = checkpoint["mutation"]

    def start(self):
        from django.db import connection

        info = self.view()
        check(
            info["status"] == "running"
            and not info["state"].get("inflightWork")
            and not info["state"].get("foregroundWork")
            and info["updated_at"] == self.next_body["expectedUpdatedAt"],
            "State not settled",
        )
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT COUNT(*), COUNT(json_extract(result,'$.finishedAt')) FROM ResearchMemoryOperation WHERE scope like %s",
                ["research-model:v1:%"],
            )
            check(cursor.fetchone() == (12, 12), "Outstanding source or model call")

    def act(self, action, body):
        check(
            action == "advance", "No approval, clarification or new plan in this branch"
        )
        if self.next_body:
            body, self.next_body = self.next_body, None
        return super().act(action, body)


def main():
    measure = meter()
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--env", required=True, type=Path)
    parser.add_argument("--approve-checkpoint", required=True)
    args = parser.parse_args()
    prior = args.root / "scoped"
    check(args.approve_checkpoint == PREFIX["checkpoint.json"], "Unapproved checkpoint")
    for key, h in PREFIX.items():
        check(sha(prior / key) == h, "Changed archive")
    spec = load(prior / "metadata.json")
    mark = load(prior / "checkpoint.json")
    config = spec["configuration"]
    check(
        config["source_ids"] == ["web"] and mark["error"] == "TypeError",
        "Not this study",
    )
    load_env(args.env)
    check(
        all(os.environ.get(k) == v for k, v in spec["model_environment"].items()),
        "Model changed",
    )
    directory = args.root / "continued"
    result = run_case(
        spec["task"],
        directory,
        backend_factory=Settled,
        delivery_policy=config["agent_delivery_policy"],
        configuration=config,
        max_steps=spec["max_steps"] - mark["steps"],
    )
    last = measure()
    initial = load(prior / "meter.json")
    # Ledgers already include the prefix. Combine only the two process meters.
    totals = {
        k: None
        if a is None or last[k] is None
        else max(a, last[k])
        if k in {"job_peak_commit", "peak_rss"}
        else a + last[k]
        for k, a in initial.items()
    }
    write_json(
        directory / "prefix.json",
        {
            "original": PREFIX,
            "initial": initial,
            "last": last,
            "original_error": mark["error"],
            "replayed_mutation": mark["mutation"],
            "finished_at": result["finished_at"],
            "wall_note": "active processes only, includes the failure",
        },
    )
    write_json(directory / "meter.json", totals)


if __name__ == "__main__":
    main()
