"""Exercise the paid-run driver without models, sources, or the business DB."""

import importlib.util
import json
import subprocess
import sys
from pathlib import Path
from typing import ClassVar

import pytest

SCRIPT = (
    Path(__file__).resolve().parents[1] / "scripts" / "run_live_research_experiment.py"
)
spec = importlib.util.spec_from_file_location("live_experiment", SCRIPT)
live = importlib.util.module_from_spec(spec)
spec.loader.exec_module(live)

TASK = {
    "case_id": "read-later",
    "objective": "Is a scheduled read-later review tool worth building?",
}


class FakeBackend:
    statuses = ("running", "awaiting_plan", "running", "awaiting_approval")
    should_fail = False
    instances: ClassVar[list] = []

    def __init__(self, directory, task, config):
        self.index, self.actions, self.started = 0, [], False
        self.directory = directory
        self.config = config
        type(self).instances.append(self)

    def identity(self):
        return {
            "owner_id": "test-owner",
            "project_id": "test-project",
            "run_id": "test-run" if self.started else None,
            "create_idempotency_key": "test-create-key",
        }

    def start(self):
        checkpoint = json.loads((self.directory / "checkpoint.json").read_text())
        assert (
            checkpoint["phase"] == "creating"
            and checkpoint["identity"]["create_idempotency_key"] == "test-create-key"
        )
        self.started = True

    def view(self):
        return {
            "status": self.statuses[min(self.index, len(self.statuses) - 1)],
            "stage": "planning" if self.index < 2 else "reporting",
            "error": None,
            "updated_at": "2026-11-27T00:00:00Z",
            "state": {
                "revision": 1,
                "planVersion": 1,
                "questions": [],
                "agentControl": {"wait": {"reason": "user_input"}},
            },
        }

    def act(self, action, body):
        checkpoint = json.loads((self.directory / "checkpoint.json").read_text())
        assert checkpoint["phase"] == "before_mutation"
        assert checkpoint["action"] == action and checkpoint["mutation"] == body
        self.actions.append((action, body))
        if self.should_fail:
            raise RuntimeError(
                "secret endpoint=https://private.invalid api_key=do-not-log"
            )
        self.index += 1

    def export(self, view):
        report = "# Product research\nEvidence remains limited."
        return {
            "bundle": None,
            "reports": [{"report": report}]
            if view["status"] == "awaiting_approval"
            else [],
            "materials": [],
            "plans": [{"version": 1}],
            "usage_records": [
                {
                    "model": "fixture",
                    "status": "failed" if self.should_fail else "success",
                    "estimatedCostUsd": None,
                }
            ],
            "usage_fallback": {"calls": len(self.actions), "estimatedCostUsd": None},
            "errors": {"bundle": "SYNTHETIC_EXPORT_FAILURE"},
        }


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def test_drives_production_actions_until_report_without_conclusion_approval(tmp_path):
    target = tmp_path / TASK["case_id"]
    result = live.run_case(TASK, target, backend_factory=FakeBackend)
    instance = FakeBackend.instances[-1]
    assert [action for action, _ in instance.actions] == [
        "advance",
        "approve_plan",
        "advance",
    ]
    assert result["research_completed"] and result["report_available"]
    assert (target / "final_report.md").read_text().startswith("# Product research")
    assert read(target / "checkpoint.json")["identity"]["run_id"] == "test-run"
    assert instance.config["agent_profiles"]["retrievalProfile"] == "lexical-v1"
    assert instance.config["agent_budgets"]["model_calls"] == 100
    assert instance.config["source_ids"] == [
        "web",
        "hackernews",
        "stackoverflow",
        "github",
    ]
    metadata = read(target / "metadata.json")
    assert (
        metadata["source_mode"] == "live_public_web" and "pool_sha256" not in metadata
    )


def test_failed_call_keeps_cost_fallback_and_does_not_retry_or_log_exception_secrets(
    tmp_path, capsys
):
    class Failure(FakeBackend):
        should_fail = True

    result = live.run_case(TASK, tmp_path / "failed", backend_factory=Failure)
    assert result["error"] == "RuntimeError" and result["steps"] == 1
    assert result["usage_fallback"]["calls"] == 1
    assert result["usage_records"][0]["status"] == "failed"
    assert result["export_errors"]["bundle"] == "SYNTHETIC_EXPORT_FAILURE"
    assert not result["research_completed"]
    assert "private.invalid" not in capsys.readouterr().out
    assert "do-not-log" not in (tmp_path / "failed" / "result.json").read_text()


@pytest.mark.parametrize("status", ["paused", "clarifying", "failed", "cancelled"])
def test_waiting_and_failed_cases_do_not_resume_or_fabricate_inputs(tmp_path, status):
    class Waiting(FakeBackend):
        statuses = (status,)

    result = live.run_case(TASK, tmp_path / status, backend_factory=Waiting)
    assert result["status"] == status and result["steps"] == 0
    assert Waiting.instances[-1].actions == []
    assert not result["research_completed"]


def test_preregistered_clarification_is_sent_at_most_once(tmp_path):
    class Clarifying(FakeBackend):
        statuses = ("clarifying", "clarifying")

    result = live.run_case(
        TASK,
        tmp_path / "clarify",
        backend_factory=Clarifying,
        clarification_answer="No additional information is supplied.",
    )
    actions = Clarifying.instances[-1].actions
    assert len(actions) == 1 and actions[0][0] == "clarify"
    assert actions[0][1]["message"] == "No additional information is supplied."
    assert result["clarification_answer_used"] and result["status"] == "clarifying"


def test_step_limit_preserves_incomplete_run_without_automatic_budget_extension(
    tmp_path,
):
    class Running(FakeBackend):
        statuses = ("running",)

    result = live.run_case(
        TASK, tmp_path / "limited", backend_factory=Running, max_steps=2
    )
    assert result["error"] == "STEP_LIMIT" and len(Running.instances[-1].actions) == 2
    assert result["research_completed"] is False


def test_existing_output_rejected_before_any_backend_start(tmp_path):
    target = tmp_path / "existing"
    target.mkdir()
    with pytest.raises(FileExistsError):
        live.run_case(
            TASK, target, backend_factory=lambda *_: pytest.fail("must not restart")
        )


def test_public_urls_preserve_resource_queries_and_remove_credentials():
    assert (
        live.public_url("https://news.ycombinator.com/item?id=123")
        == "https://news.ycombinator.com/item?id=123"
    )
    assert (
        live.public_url("https://example.invalid/doc?id=1&token=secret")
        == "https://example.invalid/doc?id=1"
    )
    assert live.public_url("https://user:secret@example.invalid/doc") is None
    assert live.public_url("file:///secret") is None


def test_manifest_accepts_only_task_inputs_not_labels(tmp_path):
    path = tmp_path / "manifest.json"
    path.write_text(
        json.dumps({"tasks": [TASK], "clarification_answer": "Use public evidence."})
    )
    assert live.load_manifest(path) == ([TASK], "Use public evidence.")
    path.write_text(json.dumps({"tasks": [{**TASK, "labels": {}}]}))
    with pytest.raises(ValueError, match="labels are not inputs"):
        live.load_manifest(path)


def test_cli_requires_paid_flag_and_refuses_existing_directory(tmp_path):
    path = tmp_path / "manifest.json"
    path.write_text(json.dumps({"tasks": [TASK]}))
    output = tmp_path / "output"
    command = [
        sys.executable,
        str(SCRIPT),
        "--manifest",
        str(path),
        "--output-dir",
        str(output),
    ]
    missing = subprocess.run(
        command, capture_output=True, text=True, timeout=20, check=False
    )
    assert (
        missing.returncode == 2
        and "--live-model" in missing.stderr
        and not output.exists()
    )
    output.mkdir()
    denied = subprocess.run(
        [*command, "--live-model"],
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    assert denied.returncode == 2 and "FileExistsError" in denied.stderr
    assert not (output / TASK["case_id"]).exists()
