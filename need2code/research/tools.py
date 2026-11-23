"""Research capabilities and the permission-bound result commit tool."""

from typing import Any

from pydantic import BaseModel, ConfigDict

from need2code.harness.tools import Tool, ToolRegistry

from .persistence import ResearchError


def handler_for(stage):
    from .capabilities import handler_for as registered_handler

    return registered_handler(stage)


class CommitInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    value: Any
    attempt_id: str | None
    replayed: bool


def commit_tools(commit):
    def save(arguments, context):
        receipt = {
            "value": arguments.value,
            "attemptId": arguments.attempt_id,
            "replayed": arguments.replayed,
        }
        commit(receipt)
        # The domain commit retains the result in SQLite. Only its receipt needs
        # to enter the next turn's context, not the full evidence/report payload.
        return {"attemptId": arguments.attempt_id, "replayed": arguments.replayed}

    return ToolRegistry(
        [
            Tool(
                name="research_commit",
                description="Commit a validated research result using its held lease.",
                input_model=CommitInput,
                execute=save,
                permission="research.commit",
            )
        ]
    )


class SelectedActionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    candidate_id: str


def action_tools(name, candidate_id, execute):
    def perform(arguments, context):
        if arguments.candidate_id != candidate_id:
            raise ResearchError("AGENT_ACTION_UNAVAILABLE")
        return execute()

    return ToolRegistry(
        [
            Tool(
                name=name,
                description="Execute the saved, authorized research action and commit its receipt.",
                input_model=SelectedActionInput,
                execute=perform,
                permission="research.commit",
            )
        ]
    )
