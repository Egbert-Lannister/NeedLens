"""Compose research skills into requests before the session freezes its work.

Skills describe how to perform research; capabilities, policies and approvals
remain server-owned. Recovery executes the saved request and never reloads a
skill, so deploying a new instruction cannot rewrite an in-flight attempt.
"""

from pathlib import Path

from need2code.harness.agent import AgentDefinition
from need2code.harness.contracts import HarnessError
from need2code.harness.skills import SkillRegistry

from .identity import stringify
from .model_client import for_purpose
from .persistence import ResearchError

AGENT_NAME = "need2code-research"
DEFINITION_PROTOCOL = "research-definition-v1"
SKILLS = SkillRegistry(Path(__file__).with_name("skills"))


def prepare_model_work(
    *,
    purpose,
    context,
    target,
    skill_name,
    payload,
    contract,
    schema_prefix="\nSchema: ",
    context_only=False,
):
    """Load one explicit skill and capture the exact instructions and identity.

    The returned request retains the existing provider wire format. Agent and
    skill metadata belongs to the frozen work, never the provider payload.
    """
    if context_only:
        # Candidate identities and authorization depend on domain inputs, not
        # the current instructions. No model request is produced in this mode.
        return {"purpose": purpose, "context": context, "request": {}}
    # Tier routing picks the model name only; the endpoint and key are unchanged.
    target = for_purpose(target, purpose)
    try:
        definition = AgentDefinition(AGENT_NAME, skills=(SKILLS.load(skill_name),))
        instructions = definition.system_prompt()
        manifest = definition.manifest()
    except HarnessError as error:
        raise ResearchError(error.code, 500) from None
    prepared = {
        "purpose": purpose,
        "context": context,
        "agent": {"protocol": DEFINITION_PROTOCOL, **manifest},
        "request": {
            "model": target.model,
            "messages": [
                {
                    "role": "system",
                    "content": instructions
                    + schema_prefix
                    + stringify(contract.model_json_schema()),
                },
                {"role": "user", "content": stringify(payload)},
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0.2,
        },
    }
    effort = getattr(target, "reasoning_effort", None)
    if effort:
        # Reasoning models reject a custom temperature; only an explicitly
        # configured effort changes the request shape.
        del prepared["request"]["temperature"]
        prepared["request"]["reasoning_effort"] = effort
    return prepared
