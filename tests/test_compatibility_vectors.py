import json
from datetime import datetime
from pathlib import Path

from need2code.compat import (
    epoch_milliseconds,
    iso_milliseconds,
    utf16_length,
    utf16_slice,
)
from need2code.research.identity import UNDEFINED, stringify, text_hash
from need2code.research.urls import canonical_url

VECTORS = json.loads(
    (
        Path(__file__).resolve().parents[1] / "migration_baseline/identity-vectors.json"
    ).read_text("utf-8")
)


def test_legacy_json_number_order_and_hash_vectors():
    for vector in VECTORS["json"]:
        actual = stringify(json.loads(vector["input"]))
        assert actual == vector["serialized"], vector["name"]
        assert text_hash(actual) == vector["sha256"]
    assert (
        stringify(
            {
                "present": 1,
                "omitted": UNDEFINED,
                "array": [UNDEFINED, None, float("nan"), float("inf"), float("-inf")],
            }
        )
        == VECTORS["omission"]["serialized"]
    )


def test_legacy_utf16_slices_and_node_utf8_hashes():
    for vector in VECTORS["strings"]:
        assert utf16_length(vector["value"]) == vector["length"]
        assert text_hash(vector["value"]) == vector["sha256"]
        for sample in vector["slices"]:
            assert (
                utf16_slice(vector["value"], sample["start"], sample["end"])
                == sample["value"]
            )


def test_legacy_whatwg_url_and_date_vectors():
    for vector in VECTORS["urls"]:
        assert canonical_url(vector["value"]) == vector["task"]
        assert (
            canonical_url(vector["value"], sort_query=False, strip_trailing=False)
            == vector["memory"]
        )
    for vector in VECTORS["dates"]:
        assert (
            epoch_milliseconds(datetime.fromisoformat(vector["value"]))
            == vector["milliseconds"]
        )
        assert (
            iso_milliseconds(datetime.fromisoformat(vector["value"])) == vector["iso"]
        )
