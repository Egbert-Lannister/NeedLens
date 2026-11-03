import json
from pathlib import Path

import pytest

from need2code.research.identity import stringify
from need2code.research.legacy_bound import (
    analysis_scope,
    experiment_model,
    fidelity_model,
    inflight,
    semantic_model,
)
from need2code.research.persistence import ResearchError

DATA = json.loads(Path("migration_baseline/inflight-vectors.json").read_text("utf-8"))


@pytest.mark.parametrize(
    "case", DATA["vectors"], ids=lambda c: c["kind"] + "-" + c["variant"]
)
def test_original_exact_inherited_selection(case):
    select = {
        "analysis": analysis_scope.select,
        "semantic_review": semantic_model.select,
        "quote_fidelity": fidelity_model.select,
    }[case["kind"]]
    if "error" in case:
        with pytest.raises(ResearchError):
            select(case["input"])
    else:
        result = select(case["input"])
        actual = [
            u["key"]
            if case["kind"] == "analysis"
            else stringify(
                [
                    u["claim"]["id"],
                    u["citationIndex"],
                    fidelity_model.binding(u)["fingerprint"]
                    if case["kind"] == "quote_fidelity"
                    else u["fingerprint"],
                ]
            )
            for u in result
        ]
        assert actual == case["result"]


@pytest.mark.parametrize("case", DATA["contexts"])
def test_original_inflight_context_hash_unicode_keys(case):
    assert inflight.context_hash(case["input"]) == case["hash"]
    assert stringify(experiment_model.canonical(case["input"])) == stringify(
        inflight.canonical(case["input"])
    )
