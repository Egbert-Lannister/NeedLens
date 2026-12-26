import json
from pathlib import Path

import pytest

from need2code.research.source_profile import discovery_only, profile

VECTORS = json.loads(
    Path("migration_baseline/source-profile-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", VECTORS)
def test_original_source_shape_and_utf16_lead_context(case):
    assert profile(case["input"]) == case["expected"]
    assert discovery_only(case["input"]) is case["expected"]["discoveryOnly"]


@pytest.mark.parametrize(
    ("source", "url"),
    [
        ("web", "https://github.com/a/b/issues/1"),
        ("github", "https://github.com/a/b/issues/1#issuecomment-2"),
        ("github", None),
        ("github", 42),
        ("manual", ""),
    ],
)
def test_unrelated_materials_skip_link_scans(monkeypatch, source, url):
    item = {"sourceId": source, "url": url, "text": "https://github.com/a/b/issues/1"}
    assert profile(item)["discoveryOnly"] is False
    monkeypatch.setattr(
        "need2code.research.source_profile.original_links",
        lambda *_: pytest.fail("unexpected original scan"),
    )
    assert discovery_only(item) is False
