"""Create new v3 runs atomically, with the original owner/idempotency boundary."""

import re

from django.db import transaction
from django.db.models import F
from pydantic import TypeAdapter, ValidationError

from need2code.compat import js_trim, utf16_length
from need2code.core.models import (
    Project,
    ResearchMemoryOperation,
    ResearchRevisionV3,
    ValidationRun,
)
from need2code.sources.catalog import source_catalog

from . import agent_policy
from .delivery_policy import EVALUATION_DRAFT_KEYS, V6_PROTOCOL
from .identity import bound_hash, stringify
from .persistence import ResearchError
from .plans import Market
from .policies import FOREGROUND_PROTOCOL, PLANNING_PROTOCOL, PYTHON_POLICIES
from .report_layout import PROTOCOL as REPORT_LAYOUT_PROTOCOL


def initial_markets(objective):
    chinese = r"(?:中文|华语|Chinese[- ]language|Chinese-speaking)\s*(?:市场|用户|market|audience)?"
    english = r"(?:英文|英语|English[- ]language|English-speaking)\s*(?:市场|用户|market|audience)?"
    only = r"(?:只(?:要|看|研究|调查|针对)?|仅(?:限|研究|调查)?|专注|only|exclusively)[^。.!?\n]{0,24}"
    zh, en = (
        bool(re.search(chinese, objective, re.IGNORECASE)),
        bool(re.search(english, objective, re.IGNORECASE)),
    )
    if not en and re.search(
        only + chinese + r"|Chinese[- ]language market only|中文市场即可",
        objective,
        re.IGNORECASE,
    ):
        return [{"language": "zh", "priority": 1}]
    if not zh and re.search(
        only + english + r"|English[- ]language market only|英文市场即可",
        objective,
        re.IGNORECASE,
    ):
        return [{"language": "en", "priority": 1}]
    zh_priority = (
        zh
        and not en
        or re.search(
            r"(?:优先|重点|先调查|prioriti[sz]e)[^。.!?\n]{0,16}(?:中文|华语|Chinese)",
            objective,
            re.IGNORECASE,
        )
    )
    en_priority = (
        en
        and not zh
        or re.search(
            r"(?:优先|重点|先调查|prioriti[sz]e)[^。.!?\n]{0,16}(?:英文|英语|English)",
            objective,
            re.IGNORECASE,
        )
    )
    return [
        {"language": "zh", "priority": 2 if zh_priority and not en_priority else 1},
        {"language": "en", "priority": 2 if en_priority and not zh_priority else 1},
    ]


def create(owner_id, project_id, body):
    key = body.get("idempotencyKey")
    objective = body.get("objective")
    if (
        not isinstance(key, str)
        or not 8 <= utf16_length(key) <= 160
        or objective is not None
        and (not isinstance(objective, str) or utf16_length(objective) > 50000)
        or body.get("input_kind", "idea") not in ("idea", "question")
    ):
        raise ResearchError("INVALID_INPUT", 400)
    source_ids = body.get("source_ids", [])
    if not isinstance(source_ids, list) or any(
        not isinstance(s, str) for s in source_ids
    ):
        raise ResearchError("INVALID_SOURCE", 400)
    only_materials = body.get("project_materials_only", False)
    if type(only_materials) is not bool or (only_materials and source_ids):
        raise ResearchError("INVALID_SOURCE", 400)
    available = [source["id"] for source in source_catalog()]
    sources = [] if only_materials else list(dict.fromkeys(source_ids)) or available
    if any(source not in available for source in sources):
        raise ResearchError("INVALID_SOURCE", 400)
    # A profile is a small strict schema. Validate it before the legacy request
    # hasher traverses user-supplied objects, including unknown nested fields.
    # Preserve the exact creation hash for every valid request and old form.
    selected_agent_state = (
        agent_policy.initial_state(body) if "agent_policy_profile" in body else None
    )
    digest = bound_hash(body)
    with transaction.atomic():
        if not Project.objects.filter(pk=project_id, userId_id=owner_id).update(
            title=F("title")
        ):
            raise ResearchError("NOT_FOUND", 404)
        project = Project.objects.get(pk=project_id)
        prior = ResearchMemoryOperation.objects.filter(
            userId=owner_id, scope=f"research-create:{project_id}", key=key
        ).first()
        if prior:
            if prior.requestHash != digest:
                raise ResearchError("IDEMPOTENCY_CONFLICT")
            import json

            run_id = json.loads(prior.result)["runId"]
            if not ValidationRun.objects.filter(pk=run_id, projectId=project).exists():
                raise ResearchError("CREATED_RUN_NO_LONGER_AVAILABLE", 410)
            return run_id
        if only_materials:
            from .evidence import project_materials

            if not any(
                item["text"].strip()
                for item in project_materials(ValidationRun(projectId=project))
            ):
                raise ResearchError("PROJECT_MATERIALS_REQUIRED", 400)
        objective = js_trim(objective or "") or project.ideaDescription or project.title
        try:
            markets = (
                [
                    m.model_dump(exclude_none=True)
                    for m in TypeAdapter(list[Market]).validate_python(body["markets"])
                ]
                if "markets" in body
                else initial_markets(objective)
            )
            if not 1 <= len(markets) <= 8:
                raise ValueError()
        except (ValueError, ValidationError):
            raise ResearchError("INVALID_MARKETS", 400) from None
        if (
            ValidationRun.objects.filter(projectId=project, engineVersion=3)
            .exclude(status__in=["completed", "cancelled"])
            .exists()
        ):
            raise ResearchError("ACTIVE_RUN")
        state = {
            "revision": 1,
            "inputKind": body.get("input_kind", "idea"),
            "markets": markets,
            "sourceIds": sources,
            **({"projectMaterialsOnly": True} if only_materials else {}),
            "answers": {},
            "messages": [{"role": "user", "content": objective}],
            "questions": [],
            "planVersion": 0,
            "round": 1,
            "noProgressRounds": 0,
            "lastEvidenceCount": 0,
            "stopReason": None,
            "sourceStatuses": [],
            "informationKeys": [],
            "informationProgress": {
                "protocol": "source-content-progress-v2",
                "facts": {"credits": [], "seenContentFactKeys": []},
                "milestoneKeys": [],
                "observedNoProgressRounds": 0,
            },
            **PYTHON_POLICIES,
            "allowedUnknownAttemptIds": [],
            "decisionBriefPolicy": "decision-brief-v1",
            "reportLayoutPolicy": REPORT_LAYOUT_PROTOCOL,
            "foregroundProtocol": FOREGROUND_PROTOCOL,
            "planningProtocol": PLANNING_PROTOCOL,
            "planningResponseProtocol": "planning-response-v3",
            "pathPlanningResponseProtocol": "research-path-response-v2",
        }
        state.update(
            selected_agent_state
            if selected_agent_state is not None
            else agent_policy.initial_state(body)
        )
        state["planningResponseProtocol"] = (
            (state.get("deliveryPolicy") or {})
            .get("config", {})
            .get("planningResponse", state["planningResponseProtocol"])
        )
        if (state.get("deliveryPolicy") or {}).get("protocol") == V6_PROTOCOL:
            state["evaluationDraftProtocol"] = EVALUATION_DRAFT_KEYS
            if agent_policy.approved_first(state):
                from .planning import PRIMARY_RESEARCH

                state["primaryResearch"] = PRIMARY_RESEARCH
        run = ValidationRun.objects.create(
            projectId=project,
            objective=objective,
            engineVersion=3,
            status="running",
            currentStage="planning",
            serverAdvance=False,
            researchState=stringify(state),
        )
        ResearchRevisionV3.objects.create(
            runId=run.pk,
            revision=1,
            kind="initial",
            data=stringify(
                {"baseline": "new research", "foregroundProtocol": FOREGROUND_PROTOCOL}
            ),
        )
        ResearchMemoryOperation.objects.create(
            userId=owner_id,
            scope=f"research-create:{project_id}",
            key=key,
            requestHash=digest,
            result=stringify({"runId": run.pk}),
        )
        return run.pk
