"""Run the registered six-case delivery experiment in new isolated databases.

The caller injects credentials into the environment. This file contains none.
Old rounds are read-only; no failed case is restarted or selected away.
"""

import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.register_delivery_round import DELIVERY_POLICIES, policy_configuration
from scripts.run_with_experiment_env import load_env


def registered_policy(manifest):
    policy = manifest["need2code"].get("agent_delivery_policy")
    if (
        len(manifest["tasks"]) != 6
        or len({task["case_id"] for task in manifest["tasks"]}) != 6
        or policy not in DELIVERY_POLICIES
    ):
        raise ValueError("Expected six registered delivery cases")
    if manifest["need2code"].get("delivery_configuration") != policy_configuration(
        policy
    ):
        raise ValueError("Registered delivery configuration differs from frozen code")
    return policy


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--env", type=Path, default=ROOT / ".env.python")
    args = parser.parse_args()
    root = args.root.resolve()
    manifest_path = root / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    freeze = json.loads((root / "code-snapshot.json").read_text(encoding="utf-8"))
    for item in freeze["files"]:
        if (
            hashlib.sha256((ROOT / item["path"]).read_bytes()).hexdigest()
            != item["sha256"]
        ):
            raise ValueError("Code changed after preregistration")
    delivery_policy = registered_policy(manifest)
    # load_env uses setdefault: the caller's dedicated gateway credential wins.
    if not os.environ.get("DEEPSEEK_API_KEY"):
        raise ValueError("Experiment gateway credential must be injected")
    load_env(args.env)
    os.environ.update(
        {
            "AI_PROVIDER": "deepseek",
            "DEEPSEEK_BASE_URL": manifest["need2code"]["endpoint"],
            "DEEPSEEK_MODEL": manifest["need2code"]["model"],
            "DEEPSEEK_FAST_MODEL": manifest["need2code"]["model"],
            "DEEPSEEK_REASONING_MODEL": manifest["need2code"]["model"],
            "DEEPSEEK_REASONING_EFFORT": "low",
            "WEB_SEARCH_PROVIDER": "tavily",
            "PYTHONIOENCODING": "utf-8",
            "PYTHONUTF8": "1",
            "PYTHONPATH": str(ROOT),
        }
    )
    shards = root / "need2code-shards"
    shards.mkdir(exist_ok=False)
    logs = root / "logs"
    logs.mkdir(exist_ok=False)

    def run(task):
        case = task["case_id"]
        command = [
            sys.executable,
            str(ROOT / "scripts/run_live_research_experiment.py"),
            "--manifest",
            str(manifest_path),
            "--output-dir",
            str(shards / case),
            "--only",
            case,
            "--live-model",
            "--delivery-policy",
            delivery_policy,
        ]
        started = time.monotonic()
        with (logs / f"{case}.log").open("x", encoding="utf-8") as stream:
            outcome = subprocess.run(
                command, stdout=stream, stderr=subprocess.STDOUT, check=False
            )
        return {
            "case_id": case,
            "exit_code": outcome.returncode,
            "wall_seconds": round(time.monotonic() - started, 3),
        }

    results = []
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = [pool.submit(run, task) for task in manifest["tasks"]]
        for future in as_completed(futures):
            result = future.result()
            results.append(result)
            print(json.dumps(result), flush=True)
    with (root / "execution-results.json").open("x", encoding="utf-8") as stream:
        json.dump({"cases": results, "automatic_restarts": 0}, stream, indent=2)
    return 0 if all(item["exit_code"] == 0 for item in results) else 2


if __name__ == "__main__":
    raise SystemExit(main())
