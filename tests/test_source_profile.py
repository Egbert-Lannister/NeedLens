import json
from pathlib import Path

import pytest

from need2code.research.source_profile import profile

VECTORS = json.loads(
    Path("migration_baseline/source-profile-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", VECTORS)
def test_original_source_shape_and_utf16_lead_context(case):
    assert profile(case["input"]) == case["expected"]
