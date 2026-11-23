"""Bounded reuse of verified public CA trust, never clients or credentials."""

import hashlib
import ssl
import threading
from pathlib import Path

import certifi

_lock = threading.Lock()
_cache: tuple[bytes, ssl.SSLContext] | None = None


def verified_context() -> ssl.SSLContext:
    global _cache
    # Initialize once even when several agents make their first call together.
    # Hash and construct from the same bytes: replacing a CA bundle while
    # preserving its pathname, size or timestamps cannot retain stale trust.
    with _lock:
        pem = Path(certifi.where()).read_bytes()
        digest = hashlib.sha256(pem).digest()
        if _cache is not None and _cache[0] == digest:
            return _cache[1]
        context = ssl.create_default_context(cadata=pem.decode("ascii"))
        _cache = (digest, context)
        return context
