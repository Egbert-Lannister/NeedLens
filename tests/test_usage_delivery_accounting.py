import pytest

from need2code.core.models import Project, ResearchUsage, User, ValidationRun
from need2code.research.reads import usage_data
from scripts.summarize_product_confirmation import run_metrics


@pytest.mark.django_db
def test_source_null_tokens_do_not_erase_model_usage():
    owner = User.objects.create(email="usage-delivery@example.invalid")
    project = Project.objects.create(
        userId=owner, title="Usage", ideaDescription="test"
    )
    run = ValidationRun.objects.create(
        projectId=project, objective="test", engineVersion=3
    )
    ResearchUsage.objects.create(
        runId=run,
        revision=1,
        purpose="research_analysis",
        model="fixture/model",
        inputTokens=13,
        outputTokens=7,
        totalTokens=20,
        durationMs=1,
        status="failed",
    )
    ResearchUsage.objects.create(
        runId=run,
        revision=1,
        purpose="source_page",
        model="source/web",
        durationMs=2,
        status="partial",
    )
    value = usage_data(run, owner.pk)
    assert (value["modelCalls"], value["toolCalls"]) == (1, 1)
    assert (value["inputTokens"], value["outputTokens"], value["totalTokens"]) == (
        13,
        7,
        20,
    )
    ResearchUsage.objects.filter(runId=run, model="fixture/model").update(
        outputTokens=None
    )
    assert usage_data(run, owner.pk)["outputTokens"] is None


def test_export_failure_preserves_independent_usage_and_missing_usage_uncertainty():
    record = {
        "usage_fallback": {"modelCalls": 1, "toolCalls": 1, "unknownCalls": 0},
        "usage_records": [
            {
                "model": "fixture/model",
                "inputTokens": 13,
                "outputTokens": 7,
                "totalTokens": 20,
            },
            {
                "model": "source/web",
                "inputTokens": None,
                "outputTokens": None,
                "totalTokens": None,
            },
        ],
    }
    result = run_metrics(record, None)
    assert (
        result["input_tokens"],
        result["output_tokens"],
        result["total_tokens"],
    ) == (13, 7, 20)
    assert result["model_token_accounting"]["attempts_without_usage"] is None
    assert result["estimated_cost_usd"] is None
    record["usage_fallback"]["modelCalls"] = 2
    record["usage_fallback"]["unknownCalls"] = 1
    result = run_metrics(record, None)
    assert result["total_tokens"] is None
    assert result["model_token_accounting"]["observed_total_tokens"] == 20
