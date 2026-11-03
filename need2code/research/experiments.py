"""Versioned user-confirmed experiment cards and a bounded design model step."""

import json
from typing import Annotated, Literal

from django.utils import timezone
from pydantic import Field, ValidationError, field_validator

from need2code.core.models import (
    AgentStep,
    ResearchExperimentV3,
    ResearchExperimentVersionV3,
    ResearchSnapshot,
)

from . import analysis, evaluation
from .access import authorize_evidence
from .analysis import Strict, Text
from .identity import bound_hash, stringify
from .model_client import strict_json
from .persistence import ResearchError

HANDOFF_PROTOCOL = "python-registered-experiment-handoff-v1"


class Metric(Strict):
    name: Text
    definition: Text
    decisionRule: Text
    proposed: Literal[True]


class Feature(Strict):
    name: Text
    hypothesisId: str = Field(min_length=1)
    kind: Literal["experiment", "infrastructure"]
    measurement: Text


class Card(Strict):
    template: Literal["interview", "prototype", "concierge_trial", "behavior_payment"]
    title: Text
    hypothesisIds: list[str] = Field(min_length=1, max_length=12)
    audience: Text
    recruitment: Text
    steps: list[Text] = Field(min_length=1, max_length=30)
    questions: list[Text] = Field(max_length=30)
    metrics: list[Metric] = Field(min_length=1, max_length=20)
    risks: list[Text] = Field(max_length=30)
    materials: list[Text] = Field(max_length=30)
    features: list[Feature] = Field(min_length=1, max_length=30)
    limitations: list[Text] = Field(max_length=30)
    textPolicy: Literal["bounded-narrative-v1"] = "bounded-narrative-v1"


class ResultMetric(Strict):
    name: Text
    value: Text
    sampleSize: int | None = Field(default=None, ge=0)


class ResultSource(Strict):
    label: Text
    url: str | None = None
    note: Text | None = None

    @field_validator("url")
    @classmethod
    def valid_url(cls, value):
        if value is not None:
            from need2code.sources.transport import SourceError, parse_public_url

            try:
                parse_public_url(value)
            except SourceError as exc:
                raise ValueError(
                    "Experiment source must be a public HTTP(S) URL"
                ) from exc
        return value


class Result(Strict):
    kind: Literal["self_report", "observed"]
    observations: Annotated[str, Field(min_length=1, max_length=100000)]
    metrics: list[ResultMetric] = Field(max_length=100)
    sources: list[ResultSource] = Field(max_length=100)
    limitations: list[Text] = Field(max_length=100)
    attested: Literal[True]

    @field_validator("attested", mode="before")
    @classmethod
    def explicit_attestation(cls, value):
        if value is not True:
            raise ValueError("Explicit attestation is required")
        return value


class Designs(Strict):
    experiments: list[Card] = Field(min_length=4, max_length=4)


def parse_card(raw, plan):
    try:
        card = Card.model_validate(raw).model_dump()
    except (ValueError, ValidationError):
        raise ResearchError("INVALID_EXPERIMENT", 400) from None
    if (
        len(card["hypothesisIds"]) != len(set(card["hypothesisIds"]))
        or any(
            key not in {h["id"] for h in plan["hypotheses"]}
            for key in card["hypothesisIds"]
        )
        or any(
            feature["hypothesisId"] not in card["hypothesisIds"]
            for feature in card["features"]
        )
    ):
        raise ResearchError("INVALID_EXPERIMENT_HYPOTHESIS", 400)
    return card


def registered_cards(run, state, plan):
    return [
        {
            "id": row.pk,
            "version": row.version,
            "card": parse_card(json.loads(row.data), plan),
        }
        for row in ResearchExperimentV3.objects.filter(
            runId=run.pk, revision=state["revision"]
        ).order_by("id")
    ]


def handoff(plan, records):
    from .legacy_bound.experiments import render

    return render(
        plan,
        [record["card"] for record in records],
        parser=parse_card,
        protocol=HANDOFF_PROTOCOL,
        schema_label="Python Card",
    )


def verify_handoff(snapshot, artifacts):
    try:
        _verify_handoff(snapshot, artifacts)
    except (ValueError, KeyError, TypeError, AttributeError):
        raise ResearchError("EXPERIMENT_HANDOFF_REGISTRY_CHANGED") from None


def _verify_handoff(snapshot, artifacts):
    records = artifacts.get("registeredCards")
    if not isinstance(records, list) or not records:
        raise ResearchError("EXPERIMENT_HANDOFF_REGISTRY_CHANGED")
    plan = json.loads(snapshot.plan)
    frozen = []
    seen = set()
    for reference in records:
        if (
            not isinstance(reference, dict)
            or set(reference) != {"id", "version", "contentHash"}
            or not isinstance(reference["id"], str)
            or type(reference["version"]) is not int
            or reference["id"] in seen
        ):
            raise ResearchError("EXPERIMENT_HANDOFF_REGISTRY_CHANGED")
        seen.add(reference["id"])
        version = ResearchExperimentVersionV3.objects.filter(
            experimentId=reference["id"],
            runId=snapshot.runId_id,
            revision=snapshot.revision,
            version=reference["version"],
        ).first()
        if version is None:
            raise ResearchError("EXPERIMENT_HANDOFF_REGISTRY_CHANGED")
        card = parse_card(json.loads(version.data), plan)
        if bound_hash(card) != reference["contentHash"]:
            raise ResearchError("EXPERIMENT_HANDOFF_CARD_CHANGED")
        frozen.append({**reference, "card": card})
    expected = handoff(plan, frozen)
    if any(artifacts.get(key) != value for key, value in expected.items()):
        raise ResearchError("EXPERIMENT_HANDOFF_CONTENT_CHANGED")


def save_version(row, confirmed):
    return ResearchExperimentVersionV3.objects.create(
        experimentId=row.pk,
        runId=row.runId,
        revision=row.revision,
        version=row.version,
        data=row.data,
        status=row.status,
        thresholdsConfirmedAt=timezone.now() if confirmed else None,
    )


def prepare(run, state, target):
    reference = state.get("experimentDesign")
    if not reference:
        raise ResearchError("EXPERIMENT_DESIGN_NOT_REQUESTED")
    snapshot = ResearchSnapshot.objects.get(
        pk=reference["snapshotId"], runId=run, revision=state["revision"]
    )
    plan, materials = json.loads(snapshot.plan), json.loads(snapshot.evidence)
    result = evaluation.verify(json.loads(snapshot.evaluation), plan, materials)
    context = {
        "reference": reference,
        "snapshotHash": bound_hash(
            [snapshot.plan, snapshot.evidence, snapshot.evaluation]
        ),
        "plan": plan,
        "evidence": materials,
    }
    payload = {
        "plan": plan,
        "evaluation": {
            "sufficiency": result["sufficiency"],
            "opportunity": result["opportunity"],
            "gaps": result["gaps"],
        },
    }
    prompt = (
        analysis.COMMON
        + " Design FOUR small UNVALIDATED learning experiments, one per template: interview, prototype, concierge_trial, behavior_payment. Every feature must test a listed hypothesis or be necessary instrumentation. Recruitment specifies audience conditions, never invented real contacts. Distinguish stated interest, observed behavior and actual payment. Every metric threshold is proposed and needs explicit confirmation; leave unknown sample sizes/budgets undecided. The application never contacts anyone, publishes surveys, pays or executes code. Use the objective language. Return the supplied schema.\n"
        + stringify(Designs.model_json_schema())
    )
    return {
        "purpose": "research_experiment_design",
        "context": context,
        "request": {
            "model": target.model,
            "messages": [
                {"role": "system", "content": prompt},
                {"role": "user", "content": stringify(payload)},
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0.2,
        },
    }


def authorize(run, state, work):
    context = work["context"]
    if state.get("experimentDesign") != context["reference"]:
        raise ResearchError("EXPERIMENT_DESIGN_CHANGED")
    snapshot = ResearchSnapshot.objects.filter(
        pk=context["reference"]["snapshotId"], runId=run, revision=state["revision"]
    ).first()
    if (
        not snapshot
        or bound_hash([snapshot.plan, snapshot.evidence, snapshot.evaluation])
        != context["snapshotHash"]
    ):
        raise ResearchError("EXPERIMENT_DESIGN_CHANGED")
    authorize_evidence(run.projectId.userId_id, run.projectId_id, context["evidence"])


def validate(raw, context):
    try:
        value = Designs.model_validate(strict_json(raw)).model_dump()
    except (ValueError, ValidationError):
        raise ResearchError("INVALID_EXPERIMENT_DESIGN", 422) from None
    if len({item["template"] for item in value["experiments"]}) != 4:
        raise ResearchError("EXPERIMENT_TEMPLATE_COVERAGE", 422)
    return [parse_card(item, context["plan"]) for item in value["experiments"]]


def commit(run, state, cards):
    from need2code.core.models import ResearchMemoryOperation

    context = json.loads(
        AgentStep.objects.get(pk=state["foregroundWork"]["stepId"]).input
    )["context"]
    ids = []
    for card in cards:
        row = ResearchExperimentV3.objects.create(
            runId=run.pk, revision=state["revision"], data=stringify(card)
        )
        save_version(row, False)
        ids.append(row.pk)
    reference = context["reference"]
    ResearchMemoryOperation.objects.filter(pk=reference["operationId"]).update(
        result=stringify({"revision": state["revision"], "experimentIds": ids})
    )
    run.status, run.currentStage = reference["returnStatus"], reference["returnStage"]
    state.pop("experimentDesign", None)


def markdown(card):
    lines = [
        f"# UNVALIDATED EXPERIMENT / 未验证实验：{card['title']}",
        "",
        card["audience"],
        "",
        "## Recruitment / 招募条件",
        card["recruitment"],
    ]
    for key, title in (
        ("materials", "Materials / 材料"),
        ("steps", "Steps / 步骤"),
        ("questions", "Questions / 问题"),
        ("risks", "Risks / 风险"),
        ("limitations", "Limitations / 限制"),
    ):
        lines += ["", "## " + title, *[f"- {item}" for item in card[key]]]
    lines += [
        "",
        "## Proposed metrics / 待确认指标",
        *[
            f"- {item['name']}: {item['definition']}; {item['decisionRule']}"
            for item in card["metrics"]
        ],
        "",
        "## Feature / hypothesis mapping",
        *[
            f"- {item['name']} ({item['kind']}) → {item['hypothesisId']}: {item['measurement']}"
            for item in card["features"]
        ],
    ]
    return "\n".join(lines)
