"""Verified CA reuse remains bounded, current and separate from model identity."""

import os
import ssl
import threading
from concurrent.futures import ThreadPoolExecutor

import certifi
import pytest

from need2code.research import embedding_client, http_tls, model_client


@pytest.fixture(autouse=True)
def fresh_context_cache(monkeypatch):
    monkeypatch.setattr(http_tls, "_cache", None)


def test_clients_share_only_verified_ca_context(monkeypatch):
    monkeypatch.delenv("SSLKEYLOGFILE", raising=False)
    context = model_client.verified_context()
    assert context is embedding_client.verified_context()
    assert context.verify_mode == ssl.CERT_REQUIRED
    assert context.check_hostname is True
    assert context.cert_store_stats()["x509_ca"] > 0
    assert http_tls._cache is not None and http_tls._cache[1] is context


def test_ca_content_rotation_with_identical_stat_rebuilds_context(
    tmp_path, monkeypatch
):
    bundle = tmp_path / "ca.pem"
    bundle.write_bytes(b"synthetic public CA version A")
    monkeypatch.setattr(certifi, "where", lambda: str(bundle))
    contexts = []

    def create(*, cadata):
        assert cadata in {
            "synthetic public CA version A",
            "synthetic public CA version B",
        }
        context = object()
        contexts.append((cadata, context))
        return context

    monkeypatch.setattr(ssl, "create_default_context", create)
    first = http_tls.verified_context()
    assert first is http_tls.verified_context() and len(contexts) == 1
    stamp = bundle.stat()
    bundle.write_bytes(b"synthetic public CA version B")
    os.utime(bundle, ns=(stamp.st_atime_ns, stamp.st_mtime_ns))
    assert bundle.stat().st_size == stamp.st_size
    second = http_tls.verified_context()
    assert second is not first and contexts[-1][0].endswith("B")
    assert len(contexts) == 2
    assert http_tls._cache is not None and http_tls._cache[1] is second
    bundle.unlink()
    with pytest.raises(FileNotFoundError):
        http_tls.verified_context()


def test_parallel_initialization_builds_one_context(tmp_path, monkeypatch):
    bundle = tmp_path / "ca.pem"
    bundle.write_bytes(b"synthetic public CA")
    monkeypatch.setattr(certifi, "where", lambda: str(bundle))
    entered, release = threading.Event(), threading.Event()
    started = threading.Barrier(4)
    contexts = []

    def create(*, cadata):
        assert cadata == "synthetic public CA"
        context = object()
        contexts.append(context)
        entered.set()
        assert release.wait(5)
        return context

    def get():
        started.wait(5)
        return http_tls.verified_context()

    monkeypatch.setattr(ssl, "create_default_context", create)
    with ThreadPoolExecutor(max_workers=4) as executor:
        pending = [executor.submit(get) for _ in range(4)]
        assert entered.wait(5)
        assert len(contexts) == 1
        release.set()
        results = [future.result(timeout=5) for future in pending]
    assert all(value is contexts[0] for value in results) and len(contexts) == 1


def test_invalid_ca_does_not_replace_the_verified_entry(tmp_path, monkeypatch):
    bundle = tmp_path / "ca.pem"
    bundle.write_bytes(b"valid synthetic public CA")
    monkeypatch.setattr(certifi, "where", lambda: str(bundle))
    good = object()

    def create(*, cadata):
        if cadata.startswith("invalid"):
            raise ssl.SSLError("synthetic bad CA")
        return good

    monkeypatch.setattr(ssl, "create_default_context", create)
    assert http_tls.verified_context() is good
    bundle.write_bytes(b"invalid synthetic public CA")
    for _ in range(2):
        with pytest.raises(ssl.SSLError):
            http_tls.verified_context()
    assert http_tls._cache is not None and http_tls._cache[1] is good
