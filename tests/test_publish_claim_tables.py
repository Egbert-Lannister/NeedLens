"""Publish only completed scores and safe summary fields, never source material."""

from pathlib import Path

import pytest

from scripts import publish_claim_tables as export

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize("version", ["v1", "v2"])
def test_local_archive_matches_and_cannot_be_overwritten(tmp_path, version):
    study = ROOT / f"data/bench/field-abc-{version}"
    expected = ROOT / f"benchmarks/public-claim-abc-{version}/results"
    if not study.exists() or not expected.exists():
        pytest.skip(f"Optional {version} study or published results absent")
    out = tmp_path / "empty"
    out.mkdir()
    export.publish(study, out)
    with pytest.raises(ValueError, match="empty"):
        export.publish(study, out)
    assert {p.name: p.read_bytes() for p in out.iterdir()} == {
        p.name: p.read_bytes() for p in expected.iterdir()
    }


def test_incomplete_or_unregistered_scores_write_nothing(tmp_path):
    root = tmp_path / "study"
    (root / "scored").mkdir(parents=True)
    (root / "scored/results.json").write_bytes(b'{"manifest":"other","cases":{}}')
    with pytest.raises(ValueError, match="independent"):
        export.publish(root, root / "other")
    with pytest.raises(ValueError, match="cohort"):
        export.publish(root, tmp_path / "export")
    assert not (tmp_path / "export").exists()


@pytest.mark.parametrize(
    "payload",
    [
        b"query_C,quote\n-,private\n",
        b"query_C,query_C\n-,-\n",
        b"query_C\nhttps://invalid.test/path\n",
        b"query_C\n001/private/123456789abc\n",
        b"query_C\n=123\n",
        b"query_C\nverbatim\n",
    ],
)
def test_reject_unapproved_table_fields(payload):
    with pytest.raises(ValueError):
        export.checked_rows(payload, {"query_C"})


def test_exchange_is_references_and_counters_only():
    assert export.check_cell("search", "023/discovery/123456789abc")
    assert export.check_cell("trigger", "f123456789")
    assert not export.check_cell("trigger", "a quoted sentence")
    assert not export.check_cell("role", "publisher")
    with pytest.raises(ValueError):
        export.numeric({"private_source": 1}, {"sources"})
    with pytest.raises(ValueError):
        export.numeric({"sources": "verbatim"}, {"sources"})


def test_planning_transport_failure_never_includes_endpoint_or_error_details():
    assert export.check_cell("plan", "ConnectError")
    assert not export.check_cell("plan", "ConnectError: private endpoint")
    assert not export.check_cell("plan", "UnregisteredError")
