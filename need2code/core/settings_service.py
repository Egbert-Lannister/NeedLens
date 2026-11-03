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


def public_settings(user):
    result = {
        "llm_provider": user.llmProvider or "auto",
        "llm_base_url": user.llmBaseUrl,
        "llm_model": user.llmModel,
    }
    effective: dict[str, Any] = {}
    envs = {
        "llm_api_key": ("OPENAI_API_KEY", "DEEPSEEK_API_KEY"),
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
    return {**result, "effective": effective}


def update_settings(owner_id, data):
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
            if text not in (None, "auto", "deepseek", "openai"):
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
    with transaction.atomic():
        if values:
            User.objects.filter(pk=owner_id).update(**values, updatedAt=timezone.now())
        return public_settings(User.objects.get(pk=owner_id))
