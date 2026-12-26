"""The evaluation input remains fully verified across single-pass replay."""

from unittest.mock import patch

import pytest
from test_adaptive_reading import process, sample
from test_agent_actions import create_run
from test_agent_observation import material
from test_analysis_admission import admitted_run

from need2code.research import analysis, analysis_budget, evaluation
from need2code.research.identity import bound_hash
from need2code.research.persistence import ResearchError

pytestmark = pytest.mark.django_db


def test_between_batches_replays_once_and_requires_authorized_processed_keys():
    run, state, _ = sample(5)
    with pytest.raises(ResearchError, match="ANALYSIS_INCOMPLETE"):
        evaluation.inputs(run, state, reading=True)
    process(run, state)
    with patch.object(
        analysis, "all_works", wraps=analysis.all_works
    ) as enumerate_work:
        source = evaluation.inputs(run, state, reading=True)
        enumerate_work.assert_called_once()
    assert source["analysisAdmission"] == state["analysisAdmission"]
    assert source["processedKeys"] == sorted(state["analysisAdmission"]["admittedKeys"])
    with pytest.raises(ResearchError, match="ANALYSIS_INCOMPLETE"):
        evaluation.inputs(run, state)
    with (
        patch.object(
            analysis,
            "authorize_evidence",
            side_effect=ResearchError("MEMORY_ACCESS_REVOKED"),
        ),
        pytest.raises(ResearchError, match="MEMORY_ACCESS_REVOKED"),
    ):
        evaluation.inputs(run, state, reading=True)


def test_resealed_manifest_cannot_hide_pending_work():
    run, state, _ = admitted_run(text="Researchers lose notes.")
    manifest = state["analysisAdmission"]
    assert manifest["admittedKeys"]
    manifest["admittedKeys"].clear()
    del manifest["manifestHash"]
    manifest["manifestHash"] = bound_hash(manifest)
    with pytest.raises(ResearchError, match="ANALYSIS_ADMISSION_CHANGED"):
        evaluation.inputs(run, state)


def test_unbudgeted_evaluation_still_requires_all_work():
    run, state, _ = create_run("analyzing", tasks=False)
    assert not analysis_budget.enabled(state)
    assert "analysisAdmission" not in evaluation.inputs(run, state)
    material(run, text="Researchers lose notes.")
    with pytest.raises(ResearchError, match="ANALYSIS_INCOMPLETE"):
        evaluation.inputs(run, state)
