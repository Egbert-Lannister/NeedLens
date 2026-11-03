"""Compatible enc:v1 ciphertext; never loads credentials from the legacy .env."""

import base64
import hashlib
import os
import re

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def key_material():
    raw = os.environ.get("CREDENTIALS_ENCRYPTION_KEY", "").strip()
    if not raw:
        raise ValueError("CREDENTIALS_ENCRYPTION_KEY is required")
    if re.fullmatch("[0-9a-fA-F]{64}", raw):
        return bytes.fromhex(raw)
    try:
        decoded = base64.b64decode(raw, validate=True)
        if len(decoded) == 32:
            return decoded
    except ValueError:
        pass
    return hashlib.sha256(raw.encode()).digest()


def decrypt_secret(value):
    if not value or not value.startswith("enc:v1:"):
        return value
    packed = base64.b64decode(value[7:], validate=True)
    if len(packed) < 29:
        raise ValueError("Corrupt encrypted credential")
    return (
        AESGCM(key_material())
        .decrypt(packed[:12], packed[28:] + packed[12:28], None)
        .decode()
    )


def encrypt_secret(value):
    if not value:
        return None
    if value.startswith("enc:v1:"):
        decrypt_secret(value)
        return value
    iv = os.urandom(12)
    encrypted = AESGCM(key_material()).encrypt(iv, value.encode(), None)
    return "enc:v1:" + base64.b64encode(iv + encrypted[-16:] + encrypted[:-16]).decode()


def source_secret(owner_id, field, environment):
    from cryptography.exceptions import InvalidTag

    from need2code.core.models import User
    from need2code.research.persistence import ResearchError

    if field not in ("githubToken", "tavilyApiKey", "firecrawlApiKey"):
        raise ValueError("Unknown source credential")
    user = User.objects.only(field).get(pk=owner_id)
    try:
        return decrypt_secret(getattr(user, field)) or os.environ.get(environment)
    except (ValueError, InvalidTag):
        raise ResearchError("CREDENTIAL_DECRYPTION_FAILED", 503) from None
