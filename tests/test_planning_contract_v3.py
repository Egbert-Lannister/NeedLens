"""Staged v3 task contract; also runs after installation in tests/."""

import importlib
import importlib.util
import sys
from copy import deepcopy
from pathlib import Path

import pytest
from pydantic import ValidationError

from need2code.research import planning
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError
from need2code.research.plans import Task

# Reuse the existing legal fixture; do not change it to hide regressions.
ROOT = next(
    path
    for path in Path(__file__).resolve().parents
    if (path / "pyproject.toml").exists()
)
sys.path.insert(0, str(ROOT / "tests"))
from test_planning_contract_v2 import context as context_fixture
from test_planning_contract_v2 import response as response_fixture

context = context_fixture
response = response_fixture

try:
    contract = importlib.import_module("need2code.research.planning_contract_v3")
except ModuleNotFoundError as error:
    if error.name != "need2code.research.planning_contract_v3":
        raise
    spec = importlib.util.spec_from_file_location(
        error.name, Path(__file__).with_name("planning_contract_v3.py")
    )
    contract = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = contract
    spec.loader.exec_module(contract)


def validate(value, context):
    current = {**context, "responseProtocol": contract.PROTOCOL}
    bound, audit = contract.bind_response(value, current, raw=stringify(value))
    return planning._validate_v1(stringify(bound), current), audit


def task(response):
    return response["plan"]["tasks"][0]


def test_materials_only_scope_is_bound_by_server(context, response):
    allow_sources(context)
    context["projectMaterialsOnly"] = True
    schema = contract.response_contract(context).model_json_schema()
    assert schema["$defs"]["PlanningDraft"]["properties"]["tasks"]["maxItems"] == 0
    assert "enum" not in schema["$defs"]["PlanningTask"]["properties"]["sourceId"]
    with pytest.raises(ResearchError, match="PLAN_SCOPE_CHANGED"):
        validate(response, context)
    response["plan"]["tasks"] = []
    plan = validate(response, context)[0]["plan"]
    assert plan["projectMaterialsOnly"] is True
    assert plan["tasks"] == plan["sourceIds"] == []
    with pytest.raises(ResearchError, match="INVALID_PLAN"):
        planning.parse_plan({**plan, "sourceIds": ["github"]})
    plan.pop("projectMaterialsOnly")
    with pytest.raises(ResearchError, match="INVALID_PLAN"):
        planning.parse_plan(plan)


@pytest.mark.django_db
def test_materials_only_until_approval_creates_no_external_work(response):
    import json
    from types import SimpleNamespace

    from need2code.compat import iso_milliseconds
    from need2code.core.models import (
        Project,
        PublicComment,
        ResearchTask,
        User,
        ValidationRun,
    )
    from need2code.research import (
        agent_policy,
        analysis,
        approval,
        controller,
        delivery_policy,
        inquiries,
        intake,
    )

    owner = User.objects.create(email="local-plan@example.invalid")
    project = Project.objects.create(userId=owner, title="Local research")
    body = {
        "idempotencyKey": "local-material-creation",
        "project_materials_only": True,
        "markets": [{"language": "en", "priority": 1}],
        "orchestration_mode": "agent",
        "agent_runtime": "tools",
        "agent_dispatch": agent_policy.APPROVED_FIRST,
        "agent_research": True,
        "agent_delivery_policy": delivery_policy.PROTOCOL,
    }
    with pytest.raises(ResearchError, match="INVALID_SOURCE"):
        intake.create(owner.pk, project.pk, {**body, "source_ids": ["web"]})
    with pytest.raises(ResearchError, match="PROJECT_MATERIALS_REQUIRED"):
        intake.create(owner.pk, project.pk, body)
    PublicComment.objects.create(
        projectId=project,
        sourceType="other",
        content="I spend time reviewing unprocessed orders.",
    )
    run = ValidationRun.objects.get(pk=intake.create(owner.pk, project.pk, body))
    state = json.loads(run.researchState)
    prepared = planning.prepare(
        run, state, SimpleNamespace(model="fixture"), context_only=True
    )
    assert prepared["context"]["sourceDefinitions"] == []
    planning.authorize(run, state, prepared)
    response["plan"]["tasks"] = []
    planning.commit(
        run, state, planning.validate(stringify(response), prepared["context"])
    )
    run.researchState = stringify(state)
    run.save()
    approval.approve_plan(
        owner.pk,
        project.pk,
        run.pk,
        {
            "expectedRevision": 1,
            "expectedUpdatedAt": iso_milliseconds(run.updatedAt),
            "idempotencyKey": "approve-no-sources",
            "version": 1,
        },
    )
    run.refresh_from_db()
    state = json.loads(run.researchState)
    assert inquiries.approved_scope(run, state)["sourceIds"] == []
    assert not ResearchTask.objects.filter(runId=run).exists()
    assert len(analysis.originals(run, state)) == 1
    handler, action = controller.next_unit(run, state)
    assert handler == analysis
    assert action["candidate"]["kind"] == "analyze"
    assert state["analysisAdmission"]["selection"] == "original-coverage-v1"


def allow_sources(context, *sources):
    context["sourceIds"] = list(sources)
    context["sourceStatuses"] = [
        {"sourceId": source, "discovery": "unverified", "detail": "unverified"}
        for source in sources
    ]


def known(context, *urls):
    context["project"] = {"ideaDescription": " ".join(urls)}


def test_legal_fixture_still_binds_identically(context, response):
    before = planning.validate(stringify(response), context)["plan"]
    actual, audit = validate(response, context)
    assert actual["plan"] == before
    assert audit["responseProtocol"] == contract.PROTOCOL and audit["adaptations"] == []


def test_real_failure_four_discovery_tasks_without_queries(context, response):
    ids = ["t-web-abandonment", "t-web-pricing", "t-hn-discussion", "t-github-issues"]
    allow_sources(context, "web", "hackernews", "stackoverflow", "github")
    items = []
    for identifier, source in zip(ids, ["web", "web", "hackernews", "github"]):
        item = deepcopy(task(response))
        item.update(id=identifier, sourceId=source)
        item.pop("query")
        items.append(item)
    response["plan"]["tasks"] = items
    original = deepcopy(response)
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        validate(response, context)
    assert response == original
    # Preserve the precise v2 failure for old frozen work.
    with pytest.raises(ResearchError, match="INVALID_PLAN"):
        planning.validate(stringify(response), context)


@pytest.mark.parametrize(
    "variant",
    [
        "extract_missing_url",
        "extract_empty_url",
        "discover_empty_query",
        "discover_blank_query",
        "urls_wrong_source",
        "urls_on_extract",
        "discourse_many_urls",
        "rss_without_urls",
        "rss_empty_url",
    ],
)
def test_all_task_conditions_fail_as_content_before_canonical_parse(
    context, response, variant
):
    first, second = "https://example.org/feed", "https://example.org/other"
    known(context, first, second)
    if variant == "extract_missing_url":
        task(response)["kind"] = "extract"
    elif variant == "extract_empty_url":
        task(response).update(kind="extract", url="")
    elif variant == "discover_empty_query":
        task(response)["query"] = ""
    elif variant == "discover_blank_query":
        task(response)["query"] = "   "
    elif variant == "urls_wrong_source":
        task(response)["urls"] = [first]
    elif variant == "urls_on_extract":
        allow_sources(context, "rss")
        task(response).update(kind="extract", sourceId="rss", url=first, urls=[first])
    elif variant == "rss_empty_url":
        allow_sources(context, "rss")
        task(response).update(sourceId="rss", urls=[""])
    elif variant == "discourse_many_urls":
        allow_sources(context, "discourse")
        task(response).update(sourceId="discourse", urls=[first, second])
    else:
        source = "rss" if variant == "rss_without_urls" else "discourse"
        allow_sources(context, source)
        task(response)["sourceId"] = source
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        validate(response, context)


@pytest.mark.parametrize("source", ["rss", "discourse"])
def test_supplied_feed_and_forum_url_exceptions_remain_valid(context, response, source):
    url = "https://example.org/feed"
    known(context, url)
    allow_sources(context, source)
    task(response).update(sourceId=source, urls=[url])
    if source == "rss":
        task(response).pop("query")
    assert validate(response, context)[0]["plan"]["tasks"][0]["urls"] == [url]


@pytest.mark.parametrize(
    "variant,code",
    [
        ("unknown_source", "PLAN_SCOPE_CHANGED"),
        ("unknown_market", "UNKNOWN_PLANNING_MARKET_ID"),
        ("private_url", "PLAN_SCOPE_CHANGED"),
        ("wrong_source_url", "PLAN_SCOPE_CHANGED"),
        ("invented_url", "PLANNER_INVENTED_URL"),
        ("denied", "SOURCE_CAPABILITY_UNAVAILABLE"),
        ("extra_region", "PLAN_SCOPE_CHANGED"),
    ],
)
def test_scope_failures_win_even_with_missing_query(context, response, variant, code):
    task(response).pop("query")
    url = "https://example.org/item"
    if variant == "unknown_source":
        task(response)["sourceId"] = "not-permitted"
    elif variant == "unknown_market":
        task(response)["marketId"] = "invented"
    elif variant == "extra_region":
        task(response)["region"] = "English-language market"
    elif variant == "denied":
        context["sourceStatuses"][0]["discovery"] = "access_denied"
    else:
        task(response).update(
            kind="extract", url="http://127.0.0.1/" if variant == "private_url" else url
        )
        if variant != "invented_url":
            known(context, task(response)["url"])
    with pytest.raises(ResearchError, match=code):
        validate(response, context)


@pytest.mark.parametrize(
    "variant", ["no_core", "duplicate_hypothesis", "undefined_hypothesis"]
)
def test_bound_plan_content_errors_use_repairable_code(context, response, variant):
    if variant == "no_core":
        response["plan"]["hypotheses"][0]["importance"] = "supporting"
    elif variant == "duplicate_hypothesis":
        response["plan"]["hypotheses"] *= 2
    else:
        task(response)["hypothesisIds"] = ["undefined"]
    with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
        validate(response, context)


def test_task_validator_reuses_canonical_target_rules(response):
    invalid = deepcopy(task(response))
    invalid.pop("query")
    with pytest.raises(ValidationError, match="Discovery requires a query"):
        contract.PlanningTask.model_validate(invalid)
    invalid.pop("marketId")
    with pytest.raises(ValidationError, match="Discovery requires a query"):
        Task.model_validate({**invalid, "language": "en"})


def test_sent_schema_includes_authorized_ids_and_conditional_requirements(context):
    schema = contract.response_contract(context).model_json_schema()
    definition = schema["$defs"]["PlanningTask"]
    assert definition["properties"]["sourceId"]["enum"] == context["sourceIds"]
    assert definition["properties"]["marketId"]["enum"] == ["market-1", "market-2"]
    conditions = definition["allOf"]
    assert conditions[0]["then"]["anyOf"][0]["required"] == ["query"]
    assert conditions[0]["then"]["anyOf"][0]["properties"]["query"]["type"] == "string"
    assert conditions[1]["then"]["required"] == ["url"]
    assert conditions[1]["then"]["properties"]["url"]["type"] == "string"
    assert conditions[2]["then"]["properties"]["sourceId"]["enum"] == [
        "rss",
        "discourse",
    ]
    assert conditions[3]["then"]["properties"]["urls"]["maxItems"] == 1
    assert conditions[4]["then"]["required"] == ["urls"]
    assert conditions[4]["then"]["properties"]["urls"]["type"] == "array"


def test_discourse_query_discovery_without_urls_remains_legal(context, response):
    allow_sources(context, "discourse")
    task(response)["sourceId"] = "discourse"
    assert validate(response, context)[0]["plan"]["tasks"][0]["query"]


@pytest.mark.parametrize(
    "discovery,detail,required",
    [
        ("unverified", "access_denied", True),
        ("access_denied", "unverified", True),
        ("access_denied", "needs_configuration", False),
    ],
)
def test_empty_tasks_follow_exact_existing_capability_rule(
    context, response, discovery, detail, required
):
    context["sourceStatuses"][0].update(discovery=discovery, detail=detail)
    response["plan"]["tasks"] = []
    schema = contract.response_contract(context).model_json_schema()
    minimum = schema["$defs"]["PlanningDraft"]["properties"]["tasks"].get("minItems", 0)
    assert minimum == int(required)
    if required:
        with pytest.raises(ResearchError, match="INVALID_PLANNING_OUTPUT"):
            validate(response, context)
        with pytest.raises(ResearchError, match="INITIAL_TASK_REQUIRED"):
            planning.validate(stringify(response), context)
    else:
        assert validate(response, context)[0]["plan"]["tasks"] == []


def test_text_budget_keeps_its_nonrepairable_domain_error(context, response):
    response["plan"]["targetUsers"] = "x" * 4097
    with pytest.raises(ResearchError, match="PLANNING_TEXT_BUDGET"):
        validate(response, context)
