import pytest

from need2code.research.graph import command
from need2code.research.persistence import ResearchError


def test_foreground_command_returns_after_one_operation_and_propagates_failure(
    monkeypatch,
):
    monkeypatch.setenv("LANGSMITH_TRACING", "true")
    monkeypatch.setenv("LANGSMITH_ENDPOINT", "https://must-not-be-contacted.invalid")
    steps = []

    def advance():
        steps.append("committed-one-step")
        return {"nextStage": "analyzing"}

    assert command("synthetic-run", "executing", advance) == {"nextStage": "analyzing"}
    assert steps == ["committed-one-step"]

    def denied():
        raise ResearchError("STALE_EXECUTION")

    with pytest.raises(ResearchError, match="STALE_EXECUTION"):
        command("synthetic-run", "executing", denied)
    with pytest.raises(ResearchError, match="INVALID_RESEARCH_NODE"):
        command("synthetic-run", "autonomous_loop", advance)
    assert steps == ["committed-one-step"]
