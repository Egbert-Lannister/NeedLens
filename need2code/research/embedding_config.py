"""Explicit self-hosted embedding configuration; no chat credential inheritance."""

from dataclasses import dataclass, field
from urllib.parse import urlsplit, urlunsplit

from cryptography.exceptions import InvalidTag

from need2code.core.embedding_models import EmbeddingSettings
from need2code.credentials import decrypt_secret

from .identity import bound_hash
from .persistence import ResearchError


@dataclass(frozen=True)
class EmbeddingTarget:
    endpoint: str
    model: str
    key: str = field(default="", repr=False)
    version: str = ""
    query_prefix: str = ""
    document_prefix: str = ""
    batch_size: int = 32

    @property
    def label(self):
        return "embedding/" + self.model

    def identity(self):
        return {"endpoint": self.endpoint, "model": self.model}

    def configuration(self):
        return {
            "version": self.version,
            "query_prefix": self.query_prefix,
            "document_prefix": self.document_prefix,
            "batch_size": self.batch_size,
        }


def normalize_url(value):
    try:
        url = urlsplit(value)
        _ = url.port
        if (
            url.scheme not in ("http", "https")
            or not url.hostname
            or url.username
            or url.password
            or url.query
            or url.fragment
            or any(ord(char) < 33 for char in value)
        ):
            raise ValueError()
        return urlunsplit((url.scheme, url.netloc, url.path.rstrip("/"), "", ""))
    except (ValueError, TypeError, AttributeError):
        raise ValueError("Invalid embedding base URL") from None


def configured_target(owner_id, *, required=True):
    setting = EmbeddingSettings.objects.filter(user_id=owner_id).first()
    if setting is None or not setting.base_url or not setting.model:
        if required:
            raise ResearchError("EMBEDDING_NOT_CONFIGURED", 503)
        return None
    try:
        target = EmbeddingTarget(
            normalize_url(setting.base_url),
            setting.model,
            decrypt_secret(setting.api_key) or "",
            setting.version,
            setting.query_prefix,
            setting.document_prefix,
            setting.batch_size,
        )
        if not valid_configuration(target.configuration()):
            raise ValueError()
        return target
    except (ValueError, InvalidTag):
        raise ResearchError("EMBEDDING_CONFIGURATION_INVALID", 503) from None


def valid_configuration(value):
    return (
        isinstance(value, dict)
        and set(value) == {"version", "query_prefix", "document_prefix", "batch_size"}
        and all(
            isinstance(value[key], str) and len(value[key]) <= limit
            for key, limit in (
                ("version", 160),
                ("query_prefix", 128),
                ("document_prefix", 128),
            )
        )
        and type(value["batch_size"]) is int
        and 1 <= value["batch_size"] <= 32
    )


def namespace(identity, configuration=None):
    return bound_hash(
        [
            "research-embedding-index-v1",
            identity,
            configuration,
            "unicode-1000-overlap-150-utf16-offsets",
        ]
    )
