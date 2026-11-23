"""Per-stage model tiers: same endpoint and key, frozen per prepared step."""

import uuid

import pytest
from pydantic import BaseModel

from need2code.core.model_routing import ModelRoutingSettings
from need2code.core.models import User
from need2code.core.settings_service import public_settings, update_settings
from need2code.research import model_client
from need2code.research.definition import prepare_model_work
from need2code.research.model_client import ModelTarget, Routes, for_purpose, tier_for
from need2code.research.persistence import ResearchError

ROUTES = Routes("base", "openai/base", "fast-m", "deep-m", "high")
ROUTED = ModelTarget("https://m.invalid/v1", "base", "openai/base", "k", routes=ROUTES)


class Contract(BaseModel):
    ok: bool


@pytest.mark.parametrize(
    ("purpose", "tier"),
    [
        ("source_page", "fast"),
        ("research_analysis", "fast"),
        ("research_semantic", "fast"),
        ("research_fidelity", "fast"),
        ("memory_applicability", "fast"),
        ("research_planning", "reasoning"),
        ("agent_decision", "reasoning"),
        ("research_mission", "reasoning"),
        ("research_evaluation_initial", "reasoning"),
        ("research_report", "reasoning"),
        ("research_artifacts", "reasoning"),
        ("research_artifact_review", "reasoning"),
        ("research_experiment_design", "reasoning"),
        ("parallel_research", None),
        ("research_agent_turn", None),
        (None, None),
    ],
)
def test_purpose_tiers(purpose, tier):
    assert tier_for(purpose) == tier


def test_for_purpose_selects_tier_and_is_stable_when_rerouted():
    fast = for_purpose(ROUTED, "research_analysis")
    deep = for_purpose(ROUTED, "research_planning")
    assert (fast.model, fast.label, fast.reasoning_effort) == (
        "fast-m",
        "openai/fast-m",
        None,
    )
    assert (deep.model, deep.label, deep.reasoning_effort) == (
        "deep-m",
        "openai/deep-m",
        "high",
    )
    assert (
        (fast.endpoint, fast.key)
        == (deep.endpoint, deep.key)
        == ("https://m.invalid/v1", "k")
    )
    # Routing an already routed target always starts from the base model.
    assert for_purpose(deep, "research_analysis") == fast
    assert for_purpose(fast, "parallel_research").model == "base"
    assert for_purpose(fast, "parallel_research").label == "openai/base"


def test_unrouted_and_non_model_targets_pass_through():
    plain = ModelTarget("https://m.invalid/v1", "base", "openai/base", "k")
    assert for_purpose(plain, "research_planning") is plain
    source = object()
    assert for_purpose(source, "source_page") is source


def test_tier_without_model_keeps_base_but_reasoning_effort_applies():
    target = ModelTarget(
        "https://m.invalid/v1",
        "base",
        "openai/base",
        "k",
        routes=Routes("base", "openai/base", None, None, "low"),
    )
    deep = for_purpose(target, "agent_decision")
    assert (deep.model, deep.label, deep.reasoning_effort) == (
        "base",
        "openai/base",
        "low",
    )
    assert for_purpose(target, "research_analysis").reasoning_effort is None


def _prepare(target, purpose, skill):
    return prepare_model_work(
        purpose=purpose,
        context={},
        target=target,
        skill_name=skill,
        payload={"x": 1},
        contract=Contract,
    )["request"]


def test_requests_carry_tier_model_and_reasoning_effort():
    fast = _prepare(ROUTED, "research_analysis", "research-analysis")
    assert fast["model"] == "fast-m" and fast["temperature"] == 0.2
    assert "reasoning_effort" not in fast
    deep = _prepare(ROUTED, "research_planning", "research-planning")
    assert deep["model"] == "deep-m" and deep["reasoning_effort"] == "high"
    assert "temperature" not in deep


def test_unrouted_request_is_unchanged():
    plain = ModelTarget("https://m.invalid/v1", "base", "openai/base", "k")
    request = _prepare(plain, "research_planning", "research-planning")
    assert request["model"] == "base" and request["temperature"] == 0.2
    assert set(request) == {"model", "messages", "response_format", "temperature"}


@pytest.fixture
def owner(monkeypatch):
    for prefix in ("OPENAI", "DEEPSEEK"):
        for suffix in (
            "API_KEY",
            "BASE_URL",
            "MODEL",
            "FAST_MODEL",
            "REASONING_MODEL",
            "REASONING_EFFORT",
        ):
            monkeypatch.delenv(f"{prefix}_{suffix}", raising=False)
    monkeypatch.setenv("AI_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "synthetic-server-key")
    return User.objects.create(email=f"routing-{uuid.uuid4().hex}@example.invalid")


@pytest.mark.django_db
def test_no_routing_configured_keeps_existing_target(owner):
    target = model_client.configured_target(owner.pk)
    assert target.routes is None and target.model == "gpt-4o-mini"
    assert model_client.configured_target(owner.pk, "research_planning") == target


@pytest.mark.django_db
def test_account_routing_overrides_server_defaults(owner, monkeypatch):
    monkeypatch.setenv("OPENAI_FAST_MODEL", "server-fast")
    monkeypatch.setenv("OPENAI_REASONING_MODEL", "server-deep")
    assert (
        model_client.configured_target(owner.pk, "research_analysis").model
        == "server-fast"
    )
    update_settings(
        owner.pk,
        {"llm_reasoning_model": " my-deep ", "llm_reasoning_effort": "medium"},
    )
    deep = model_client.configured_target(owner.pk, "agent_decision")
    assert (deep.model, deep.label, deep.reasoning_effort) == (
        "my-deep",
        "openai/my-deep",
        "medium",
    )
    # The server tier still applies where the account left a tier empty.
    assert (
        model_client.configured_target(owner.pk, "source_page").model == "server-fast"
    )
    assert model_client.configured_target(owner.pk).model == "gpt-4o-mini"


@pytest.mark.django_db
def test_invalid_server_effort_is_reported(owner, monkeypatch):
    monkeypatch.setenv("OPENAI_REASONING_EFFORT", "extreme")
    with pytest.raises(ResearchError, match="MODEL_ROUTING_CONFIG_INVALID"):
        model_client.configured_target(owner.pk)


@pytest.mark.django_db
def test_settings_round_trip_and_validation(owner):
    result = update_settings(
        owner.pk,
        {
            "llm_fast_model": "fast-m",
            "llm_reasoning_model": "deep-m",
            "llm_reasoning_effort": "high",
        },
    )
    assert (
        result["llm_fast_model"],
        result["llm_reasoning_model"],
        result["llm_reasoning_effort"],
    ) == ("fast-m", "deep-m", "high")
    update_settings(owner.pk, {"llm_fast_model": "", "llm_reasoning_effort": ""})
    saved = ModelRoutingSettings.objects.get(user=owner)
    assert (saved.fast_model, saved.reasoning_model, saved.reasoning_effort) == (
        None,
        "deep-m",
        None,
    )
    assert public_settings(User.objects.get(pk=owner.pk))["llm_fast_model"] is None
    with pytest.raises(ValueError, match="Reasoning effort"):
        update_settings(owner.pk, {"llm_reasoning_effort": "max"})
    with pytest.raises(ValueError, match="text or null"):
        update_settings(owner.pk, {"llm_fast_model": 3})


@pytest.mark.django_db
def test_settings_page_saves_routing(client, owner):
    client.force_login(owner)
    response = client.post(
        "/settings",
        {
            "llm_provider": "auto",
            "llm_fast_model": "fast-m",
            "llm_reasoning_model": "deep-m",
            "llm_reasoning_effort": "low",
        },
    )
    assert response.status_code == 200, response.content[:400]
    saved = ModelRoutingSettings.objects.get(user=owner)
    assert (saved.fast_model, saved.reasoning_model, saved.reasoning_effort) == (
        "fast-m",
        "deep-m",
        "low",
    )
    page = response.content.decode()
    assert 'name="llm_reasoning_model" value="deep-m"' in page
    assert '<option value="low" selected>' in page
