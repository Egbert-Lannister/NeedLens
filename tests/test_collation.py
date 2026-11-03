import json
from pathlib import Path

import pytest

from need2code.collation import key

VECTORS = json.loads(
    Path("migration_baseline/collation-vectors.json").read_text("utf-8")
)


@pytest.mark.parametrize("group", VECTORS["groups"])
def test_original_intl_collation(group):
    assert sorted(group["values"], key=key) == group["sorted"]
    for a, b, expected in group["pairs"]:
        assert (key(a) > key(b)) - (key(a) < key(b)) == expected
