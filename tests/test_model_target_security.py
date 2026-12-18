"""Server credentials cannot be redirected through a user's model settings."""

import uuid

import pytest

from need2code.agent_runs import services, worker
from need2code.compat import iso_milliseconds
from need2code.core.models import (
    AgentStep,
    Project,
    ResearchMemoryOperation,
    User,
    ValidationRun,
)
from need2code.core.settings_service import update_settings
from need2code.research import model_client
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


@pytest.fixture
def owner(monkeypatch):
    for prefix in ("OPENAI", "DEEPSEEK"):
        for suffix in ("API_KEY", "BASE_URL", "MODEL"):
            monkeypatch.delenv(f"{prefix}_{suffix}", raising=False)
    monkeypatch.setenv("AI_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "synthetic-server-key")
    return User.objects.create(
        email=f"model-boundary-{uuid.uuid4().hex}@example.invalid"
    )


@pytest.mark.parametrize(
    "endpoint",
    [
        "https://user-controlled.invalid/v1",
        "http://api.openai.com/v1",
        "https://api.openai.com/another-path",
        "https://api.openai.com:8443/v1",
    ],
)
def test_server_model_key_cannot_follow_a_user_endpoint(owner, endpoint):
    update_settings(owner.pk, {"llm_base_url": endpoint})
    with pytest.raises(ResearchError, match="MODEL_ENDPOINT_REQUIRES_PERSONAL_KEY"):
        model_client.configured_target(owner.pk)


@pytest.mark.parametrize(
    "endpoint", [None, "https://api.openai.com/v1/", "https://API.OPENAI.COM:443/v1"]
)
def test_server_key_still_works_with_its_configured_endpoint(owner, endpoint):
    update_settings(owner.pk, {"llm_base_url": endpoint})
    target = model_client.configured_target(owner.pk)
    assert target.key == "synthetic-server-key"
    assert target.endpoint == (
        endpoint.rstrip("/") if endpoint else "https://api.openai.com/v1"
    )


def test_personal_key_can_use_a_custom_endpoint_and_clearing_it_fails_closed(owner):
    owner.llmApiKey = "synthetic-personal-key"
    owner.llmBaseUrl = "https://personal-provider.invalid/v1"
    owner.save(update_fields=["llmApiKey", "llmBaseUrl"])
    target = model_client.configured_target(owner.pk)
    assert (
        target.key == "synthetic-personal-key" and target.endpoint == owner.llmBaseUrl
    )
    update_settings(owner.pk, {"clear_llm_api_key": True})
    with pytest.raises(ResearchError, match="MODEL_ENDPOINT_REQUIRES_PERSONAL_KEY"):
        model_client.configured_target(owner.pk)


@pytest.mark.parametrize("provider", ["openai", "deepseek", "custom"])
def test_server_configured_proxy_is_allowed_but_cannot_be_overridden(
    owner, monkeypatch, provider
):
    monkeypatch.setenv(provider.upper() + "_API_KEY", "synthetic-proxy-key")
    monkeypatch.setenv(provider.upper() + "_MODEL", "proxy-model")
    monkeypatch.setenv(
        provider.upper() + "_BASE_URL", "https://server-proxy.invalid/model"
    )
    update_settings(owner.pk, {"llm_provider": provider})
    assert (
        model_client.configured_target(owner.pk).endpoint
        == "https://server-proxy.invalid/model"
    )
    update_settings(owner.pk, {"llm_base_url": "https://personal-proxy.invalid/model"})
    with pytest.raises(ResearchError, match="MODEL_ENDPOINT_REQUIRES_PERSONAL_KEY"):
        model_client.configured_target(owner.pk)


def test_custom_gateway_uses_its_own_endpoint_and_model(owner, monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "custom")
    monkeypatch.setenv("CUSTOM_API_KEY", "gateway-key")
    monkeypatch.setenv("CUSTOM_BASE_URL", "https://api.tiantoken.com/v1")
    monkeypatch.setenv("CUSTOM_MODEL", "vendor-model")
    monkeypatch.setenv("CUSTOM_REASONING_MODEL", "vendor-reasoner")
    target = model_client.configured_target(owner.pk, "research_planning")
    assert target.endpoint == "https://api.tiantoken.com/v1"
    assert target.key == "gateway-key"
    assert (target.model, target.label, target.reasoning_effort) == (
        "vendor-reasoner",
        "custom/vendor-reasoner",
        None,
    )


def test_custom_gateway_requires_its_own_url_and_model(owner, monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "custom")
    monkeypatch.setenv("CUSTOM_API_KEY", "gateway-key")
    with pytest.raises(ResearchError, match="MODEL_NOT_CONFIGURED"):
        model_client.configured_target(owner.pk)
    monkeypatch.setenv("CUSTOM_BASE_URL", "https://api.tiantoken.com/v1")
    with pytest.raises(ResearchError, match="MODEL_NOT_CONFIGURED"):
        model_client.configured_target(owner.pk)


def test_auto_uses_custom_only_when_it_is_the_only_server_key(owner, monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "auto")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    monkeypatch.setenv("CUSTOM_API_KEY", "gateway-key")
    monkeypatch.setenv("CUSTOM_BASE_URL", "https://api.tiantoken.com/v1")
    monkeypatch.setenv("CUSTOM_MODEL", "vendor-model")
    assert model_client.configured_target(owner.pk).label == "custom/vendor-model"
    monkeypatch.setenv("OPENAI_API_KEY", "official-key")
    assert model_client.configured_target(owner.pk).label == "openai/gpt-4o-mini"


def test_settings_accept_a_custom_provider(owner):
    assert (
        update_settings(owner.pk, {"llm_provider": "custom"})["llm_provider"]
        == "custom"
    )
    with pytest.raises(ValueError, match="Invalid provider"):
        update_settings(owner.pk, {"llm_provider": "other"})


def test_judge_uses_the_custom_gateway(monkeypatch):
    from need2code.research.benchmark_judge import judge_target

    monkeypatch.setenv("AI_PROVIDER", "custom")
    monkeypatch.setenv("CUSTOM_API_KEY", "gateway-key")
    monkeypatch.setenv("CUSTOM_BASE_URL", "https://api.tiantoken.com/v1/")
    monkeypatch.setenv("CUSTOM_MODEL", "vendor-model")
    for name in (
        "BENCHMARK_JUDGE_BASE_URL",
        "BENCHMARK_JUDGE_API_KEY",
        "BENCHMARK_JUDGE_MODEL",
    ):
        monkeypatch.delenv(name, raising=False)
    assert judge_target() == {
        "endpoint": "https://api.tiantoken.com/v1",
        "model": "vendor-model",
        "key": "gateway-key",
    }


@pytest.mark.parametrize(
    "endpoint", ["https://[broken", "https://model.invalid:invalid/v1"]
)
def test_invalid_stored_endpoint_has_a_controlled_error(owner, endpoint):
    owner.llmBaseUrl = endpoint
    owner.save(update_fields=["llmBaseUrl"])
    with pytest.raises(ResearchError, match="MODEL_ENDPOINT_INVALID"):
        model_client.configured_target(owner.pk)


@pytest.mark.parametrize("mode", ["foreground", "worker"])
def test_research_rejects_redirected_server_key_before_reserving_or_sending(
    owner, monkeypatch, mode
):
    update_settings(owner.pk, {"llm_base_url": "https://user-controlled.invalid/v1"})
    project = Project.objects.create(userId=owner, title="Credential boundary")
    run_id = services.create(
        owner.pk,
        project.pk,
        {
            "idempotencyKey": uuid.uuid4().hex,
            "execution_mode": mode,
            "source_ids": ["reddit"],
        },
    )
    run = ValidationRun.objects.get(pk=run_id)

    def no_request(*args, **kwargs):
        raise AssertionError("Rejected target must never issue a request")

    monkeypatch.setattr(model_client, "_request", no_request)
    if mode == "worker":
        assert worker.run_once()
        run.refresh_from_db()
        assert run.agent_job.status == "interrupted"
        assert run.agent_job.error == "MODEL_ENDPOINT_REQUIRES_PERSONAL_KEY"
    else:
        with pytest.raises(ResearchError, match="MODEL_ENDPOINT_REQUIRES_PERSONAL_KEY"):
            services.advance(
                owner.pk,
                project.pk,
                run.pk,
                {
                    "expectedRevision": 1,
                    "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
                    "idempotencyKey": uuid.uuid4().hex,
                },
            )
    assert not AgentStep.objects.filter(runId=run).exists()
    assert not ResearchMemoryOperation.objects.filter(
        scope__startswith=f"research-model:v1:{run.pk}:"
    ).exists()
