"""Skill-backed requests preserve prompts and durable recovery semantics."""

import json
import uuid
from types import SimpleNamespace

import pytest
from pydantic import BaseModel

from need2code.compat import iso_milliseconds
from need2code.core.models import AgentDecision, AgentStep
from need2code.harness.skills import SkillRegistry
from need2code.research import (
    agent_policy,
    controller,
    definition,
    foreground,
    model_client,
    planning,
)
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

# Captured from the inline prompts before extraction, excluding schema suffixes.
# A deliberate wording change must bump the skill version and update this baseline.
ORIGINAL_PROMPT_HASHES = {
    "research-analysis": "d18ced5dbf537b6381a75a90c9b14837a719394f0d223c9dd79dade9c67395ba",
    "research-artifact-review": "7cba6ccf6f96b41a753dd4c2af52066aa269b24684f4b3ed522001f17d73e250",
    "research-artifacts": "eac6b08ec8838f415ca1ed165f38eea5f3ee06a52e386ff2e79a1e4bbc0db4ec",
    "research-evaluation": "bba4fb9d8fb91880095b5adffe8787636e8367778b4208f65a0203cb64784a0f",
    "research-evaluation-review": "e0cc168d47e468ffe64d45c7103f6a54d12023eb9fd18e7f647945844624cac6",
    "research-experiments": "ffc00fd8a1413eb91d4b52907ce8dfc404c6e7ed245fe2dd0fad5a8900ef2013",
    "research-memory": "64395047f22a1c0e0b519e3450c2a9ad9a20cde7a1113556143a568071b7f83d",
    "research-planning": "ff6f4c9cf37739165e7ca85554ef4b24977712ce5886f4ba66cd6c5b69d37156",
    "research-quotation-review": "2ccb108d448fd7bbcccc85e909237fee76495e2bd990487512ad8da8ffa5c61e",
    "research-selection": "ec42e704d8ec6b2fe758434097f74de5bf87e22fec6a0607de666f72a769706c",
    "research-semantic-review": "c9881d2b66e34aa4675c06975621287a907082fb8f210976f1697fd78f10bd9e",
}


class Response(BaseModel):
    summary: str


@pytest.mark.parametrize(
    ("name", "version"),
    [("research-path-selection", "2"), ("research-mission", "1")],
)
def test_question_capability_skills_are_registered_separately_from_frozen_legacy(
    name, version
):
    skill = definition.SKILLS.load(name)
    assert skill.name == name and skill.version == version
    assert name not in ORIGINAL_PROMPT_HASHES


@pytest.mark.parametrize("name,sha256", ORIGINAL_PROMPT_HASHES.items())
def test_extracted_prompts_and_request_envelopes_are_unchanged(name, sha256):
    skill = definition.SKILLS.load(name)
    version = (
        "3"
        if name == "research-evaluation-review"
        else "2"
        if name in {"research-planning", "research-evaluation"}
        else "1"
    )
    assert skill.version == version
    assert skill.manifest()["sha256"] == sha256
    schema_prefix = (
        "\nPlan schema: "
        if name == "research-planning"
        else "\n"
        if name == "research-experiments"
        else "\nSchema: "
    )
    payload = {"objective": "Retain the original research scope"}
    prepared = definition.prepare_model_work(
        purpose="fixture",
        context=payload,
        target=SimpleNamespace(model="fixture"),
        skill_name=name,
        payload=payload,
        contract=Response,
        schema_prefix=schema_prefix,
    )
    assert prepared["agent"] == {
        "protocol": "research-definition-v1",
        "name": "need2code-research",
        "skills": [{"name": name, "version": version, "sha256": sha256}],
    }
    assert prepared["request"] == {
        "model": "fixture",
        "messages": [
            {
                "role": "system",
                "content": skill.instructions
                + schema_prefix
                + stringify(Response.model_json_schema()),
            },
            {"role": "user", "content": stringify(payload)},
        ],
        "response_format": {"type": "json_object"},
        "temperature": 0.2,
    }


def test_missing_skill_fails_preparation_without_falling_back(tmp_path, monkeypatch):
    monkeypatch.setattr(definition, "SKILLS", SkillRegistry(tmp_path))
    with pytest.raises(ResearchError, match="SKILL_NOT_FOUND"):
        definition.prepare_model_work(
            purpose="fixture",
            context={},
            target=SimpleNamespace(model="fixture"),
            skill_name="research-planning",
            payload={},
            contract=Response,
        )


def test_candidate_context_does_not_load_instructions_or_model_schema(
    tmp_path, monkeypatch
):
    monkeypatch.setattr(definition, "SKILLS", SkillRegistry(tmp_path))
    context = {"scope": "approved", "materials": ["original"]}
    assert definition.prepare_model_work(
        purpose="fixture",
        context=context,
        target=None,
        skill_name="research-planning",
        payload={},
        contract=None,
        context_only=True,
    ) == {"purpose": "fixture", "context": context, "request": {}}


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("stage", ["executing", "planning"])
def test_frozen_work_replays_after_installed_skills_are_removed(
    tmp_path, monkeypatch, stage
):
    from test_agent_actions import create_run

    run, state, _ = create_run(stage=stage)
    # Exercise an actual v1 frozen request, not the newly created v2 contract.
    state.pop("planningResponseProtocol", None)
    state.update(agent_policy.initial_state({"orchestration_mode": "agent"}))
    # This fixture is the pre-investigation contract whose exact prompts must
    # keep replaying after deployment. New V3 decisions have separate coverage.
    state["agentControl"].pop("strategy")
    state["agentControl"].pop("cycle", None)
    run.researchState = stringify(state)
    run.save()
    target = model_client.ModelTarget(
        "https://fixture.invalid/v1", "fixture-model", "fixture", "synthetic-secret"
    )
    monkeypatch.setattr(model_client, "configured_target", lambda _: target)
    requests = []

    async def request(current_target, body, timeout, cancelled):
        requests.append(body)
        observed = json.loads(json.loads(body)["messages"][1]["content"])
        if stage == "executing":
            candidate = observed["candidates"][0]
            value = {
                "candidate_id": candidate["id"],
                "summary": "Inspect the first authorized source page",
                "gap_ids": candidate["gap_ids"],
            }
        else:
            value = {
                "questions": [
                    {
                        "id": "audience",
                        "question": "Which users?",
                        "reason": "Confirm the audience",
                    }
                ],
                "plan": None,
            }
        response = {
            "choices": [
                {"message": {"content": stringify(value)}, "finish_reason": "stop"}
            ],
            "usage": {"prompt_tokens": 10, "completion_tokens": 10, "total_tokens": 20},
        }
        return 200, {}, stringify(response).encode("utf-8")

    monkeypatch.setattr(model_client, "_request", request)

    def command():
        run.refresh_from_db()
        return {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": uuid.uuid4().hex,
        }

    handler = controller if stage == "executing" else planning
    skill_name = "research-selection" if stage == "executing" else "research-planning"
    original_commit = handler.commit

    def interrupted(*args):
        raise RuntimeError("interrupted after saving the model response")

    monkeypatch.setattr(handler, "commit", interrupted)
    # A request frozen by the earlier nullable JSON-schema generator must replay
    # byte-for-byte after the request schema is corrected. The valid saved
    # response remains reusable without sending the new schema to the provider.
    with monkeypatch.context() as old_installation:
        if stage == "planning":
            legacy_schema = planning.Plan.model_json_schema(mode="serialization")
            assert {"type": "null"} in legacy_schema["$defs"]["Task"]["properties"][
                "region"
            ]["anyOf"]
            old_installation.setattr(
                planning.PlanningReply,
                "model_json_schema",
                classmethod(lambda cls: legacy_schema),
            )
        with pytest.raises(RuntimeError, match="interrupted after saving"):
            foreground.advance(
                run.projectId.userId_id, run.projectId_id, run.pk, command()
            )
    step = AgentStep.objects.get(runId=run)
    frozen_input = step.input
    frozen = json.loads(frozen_input)
    if stage == "planning":
        assert planning.PlanningReply.model_json_schema() != legacy_schema
        assert stringify(legacy_schema) in frozen["request"]["messages"][0]["content"]
    assert frozen["agent"]["skills"] == [
        {
            "name": skill_name,
            "version": "2" if skill_name == "research-planning" else "1",
            "sha256": ORIGINAL_PROMPT_HASHES[skill_name],
        }
    ]
    assert requests == [stringify(frozen["request"]).encode("utf-8")]

    # Deployment changes cannot alter the original request or cause another call.
    monkeypatch.setattr(definition, "SKILLS", SkillRegistry(tmp_path))
    monkeypatch.setattr(handler, "commit", original_commit)
    foreground.resume(run.projectId.userId_id, run.projectId_id, run.pk, command())
    foreground.advance(run.projectId.userId_id, run.projectId_id, run.pk, command())
    step.refresh_from_db()
    assert step.status == "completed"
    assert step.input == frozen_input
    assert json.loads(step.output)["replayed"] is True
    assert len(requests) == 1
    run.refresh_from_db()
    if stage == "executing":
        assert (
            AgentDecision.objects.filter(
                runId=run, decision="agent_action_selected"
            ).count()
            == 1
        )
    else:
        assert frozen["agentAction"]["candidate"]["kind"] == "stage_step"
        assert run.status == "clarifying"
        assert json.loads(run.researchState)["agentControl"]["pendingAction"] is None
