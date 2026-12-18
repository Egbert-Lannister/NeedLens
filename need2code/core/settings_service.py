import os
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from django.db import transaction
from django.utils import timezone

from need2code.credentials import decrypt_secret, encrypt_secret

from .models import User

SECRETS = {
    "llm_api_key": "llmApiKey",
    "tavily_api_key": "tavilyApiKey",
    "firecrawl_api_key": "firecrawlApiKey",
    "github_token": "githubToken",
}
ALIASES = {
    "llm_provider": "llmProvider",
    "llm_base_url": "llmBaseUrl",
    "llm_model": "llmModel",
    **SECRETS,
}


ROUTING = {
    "llm_fast_model": "fast_model",
    "llm_reasoning_model": "reasoning_model",
    "llm_reasoning_effort": "reasoning_effort",
}
REASONING_EFFORTS = (None, "low", "medium", "high")


def public_settings(user):
    from .embedding_models import EmbeddingSettings
    from .model_routing import ModelRoutingSettings

    routing = ModelRoutingSettings.objects.filter(user=user).first()
    embedding = EmbeddingSettings.objects.filter(user=user).first()
    embedding_secret = decrypt_secret(embedding.api_key) if embedding else None
    result = {
        "llm_provider": user.llmProvider or "auto",
        "llm_base_url": user.llmBaseUrl,
        "llm_model": user.llmModel,
        **{wire: getattr(routing, field, None) for wire, field in ROUTING.items()},
        "embedding_base_url": embedding.base_url if embedding else None,
        "embedding_model": embedding.model if embedding else None,
        "embedding_version": embedding.version if embedding else "",
        "embedding_query_prefix": embedding.query_prefix if embedding else "",
        "embedding_document_prefix": embedding.document_prefix if embedding else "",
        "embedding_batch_size": embedding.batch_size if embedding else 32,
        "embedding_api_key_masked": "••••" + embedding_secret[-4:]
        if embedding_secret
        else None,
        "embedding_configured": bool(
            embedding and embedding.base_url and embedding.model
        ),
    }
    effective: dict[str, Any] = {}
    envs = {
        "llm_api_key": ("OPENAI_API_KEY", "DEEPSEEK_API_KEY", "CUSTOM_API_KEY"),
        "tavily_api_key": ("TAVILY_API_KEY",),
        "firecrawl_api_key": ("FIRECRAWL_API_KEY",),
        "github_token": ("GITHUB_TOKEN",),
    }
    for wire, field in SECRETS.items():
        secret = decrypt_secret(getattr(user, field))
        result[wire + "_masked"] = "••••" + secret[-4:] if secret else None
        name = (
            "llm_api_key_configured"
            if wire == "llm_api_key"
            else wire.split("_")[0] + "_configured"
        )
        result[name] = bool(secret)
        short = wire.split("_")[0]
        inherited = any(os.environ.get(key) for key in envs[wire])
        effective[short + "_configured"] = bool(secret or inherited)
        effective[short + "_source"] = (
            "user" if secret else "env" if inherited else "none"
        )
    effective.update(
        embedding_configured=result["embedding_configured"],
        embedding_source="user" if result["embedding_configured"] else "none",
    )
    return {**result, "effective": effective}


def update_settings(owner_id, data):
    from need2code.research.embedding_config import normalize_url

    from .embedding_models import EmbeddingSettings

    embedding_values = {}
    for wire, field in (
        ("embedding_base_url", "base_url"),
        ("embedding_model", "model"),
        ("embedding_api_key", "api_key"),
    ):
        if wire not in data:
            continue
        value = data[wire]
        if value is not None and not isinstance(value, str):
            raise ValueError("Embedding settings must be text or null")
        value = value.strip() if value else None
        if value and len(value) > (8192 if field == "api_key" else 2048):
            raise ValueError("Embedding setting too long")
        if field == "base_url" and value:
            value = normalize_url(value)
        elif field == "api_key":
            if value and value.startswith("••••"):
                continue
            value = encrypt_secret(value)
        embedding_values[field] = value
    if data.get("clear_embedding_api_key") is True:
        embedding_values["api_key"] = None
    for wire, field, limit in (
        ("embedding_version", "version", 160),
        ("embedding_query_prefix", "query_prefix", 128),
        ("embedding_document_prefix", "document_prefix", 128),
    ):
        if wire in data:
            value = data[wire]
            if not isinstance(value, str) or len(value) > limit:
                raise ValueError("Invalid embedding version or prefix")
            embedding_values[field] = value
    if "embedding_batch_size" in data:
        size = data["embedding_batch_size"]
        if type(size) is not int or not 1 <= size <= 32:
            raise ValueError("Embedding batch size must be between 1 and 32")
        embedding_values["batch_size"] = size
    routing_values = {}
    for wire, field in ROUTING.items():
        if wire not in data:
            continue
        value = data[wire]
        if value is not None and not isinstance(value, str):
            raise ValueError("Model routing settings must be text or null")
        value = value.strip() if value else None
        if value and len(value) > 256:
            raise ValueError("Model name too long")
        if field == "reasoning_effort" and value not in REASONING_EFFORTS:
            raise ValueError("Reasoning effort must be low, medium, high or empty")
        routing_values[field] = value
    values = {}
    for snake, field in ALIASES.items():
        if snake not in data and field not in data:
            continue
        raw = data.get(snake, data.get(field))
        if raw is not None and not isinstance(raw, str):
            raise ValueError("Settings must be text or null")
        text = raw.strip() if raw else None
        if text and len(text) > 8192:
            raise ValueError("Setting too long")
        if snake in SECRETS:
            if text and text.startswith("••••"):
                continue
            values[field] = encrypt_secret(text)
        elif snake == "llm_provider":
            if text not in (None, "auto", "deepseek", "openai", "custom"):
                raise ValueError("Invalid provider")
            values[field] = text
        elif snake == "llm_base_url" and text:
            url = urlsplit(text)
            if (
                url.scheme not in ("http", "https")
                or not url.hostname
                or url.username
                or url.password
                or url.query
                or url.fragment
            ):
                raise ValueError("Invalid model base URL")
            values[field] = urlunsplit(
                (url.scheme, url.netloc, url.path.rstrip("/"), "", "")
            )
        else:
            values[field] = text
    for snake, field in SECRETS.items():
        if data.get("clear_" + snake) is True:
            values[field] = None
    from .model_routing import ModelRoutingSettings

    with transaction.atomic():
        if routing_values:
            ModelRoutingSettings.objects.update_or_create(
                user_id=owner_id,
                defaults={**routing_values, "updated_at": timezone.now()},
            )
        if embedding_values:
            EmbeddingSettings.objects.update_or_create(
                user_id=owner_id,
                defaults={**embedding_values, "updated_at": timezone.now()},
            )
        if values:
            User.objects.filter(pk=owner_id).update(**values, updatedAt=timezone.now())
        return public_settings(User.objects.get(pk=owner_id))
