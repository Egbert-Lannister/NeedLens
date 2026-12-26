"""Versioned Python planning requests. Historical planner prompts stay untouched."""

import os
import re
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field

from need2code.compat import js_trim, utf16_length
from need2code.core.models import (
    AgentDecision,
    ResearchGroupMembership,
    ResearchMemoryOperation,
    ResearchPlan,
    ResearchPreference,
)
from need2code.sources.catalog import source_catalog

from . import (
    delivery_policy,
    planning_contract_v2,
    planning_contract_v3,
    validation_proposal,
)
from .definition import prepare_model_work
from .identity import bound_hash, stringify
from .model_client import strict_json
from .persistence import ResearchError, next_timestamp
from .plans import Contract, Plan, Text, normalized, parse_plan
from .policies import PLANNING_PROTOCOL


class Clarification(Contract):
    id: Text
    question: Text
    reason: Text | None = None


class PlanningReply(BaseModel):
    """Request schema only. Validation stays in validate(); plan may be JSON null."""

    model_config = ConfigDict(extra="forbid")
    questions: list[Clarification] = Field(max_length=3)
    plan: Plan | None


PRIMARY_RESEARCH = "primary-sources-v1"


def _sampling_protocol(config):
    profile = config.get("analysisProfile")
    if profile in delivery_policy.COMPACT_VERSIONS:
        return validation_proposal.V4_PROTOCOL
    if profile == delivery_policy.PRIOR_FOCUSED:
        return validation_proposal.V3_PROTOCOL
    if profile == "adaptive-evidence-v5":
        return validation_proposal.V2_PROTOCOL
    if profile in delivery_policy.FOCUSED_VERSIONS:
        return validation_proposal.PROTOCOL
    return None


def _research_guide(context):
    """Guide the existing planner without granting tools or exposing imports."""
    if context.get(
        "validationSampling"
    ) == validation_proposal.V4_PROTOCOL and planning_contract_v3.sampling_enabled(
        context
    ):
        return _decision_guide(context)
    guide = {
        "decision": (
            "Write a falsifiable, task-specific decisionFrame.validationProposal. "
            "Use one core hypothesisId. In procedure specify who should compare what against which baseline and when. "
            "In metric define success operationally (unit, denominator and timing when relevant). "
            "In records specify how to independently check missing observations, exclusions and confounders. "
            "In decisionRule distinguish proceed, stop and inconclusive outcomes, including harms. "
            "Use single lines of at most 300 characters each. No markup, angle brackets, URLs, invented benchmarks or commitments. "
            "Treat this as a proposed test, never a finding. Project materials are loaded after plan approval. "
            "Do not describe them as missing or require resubmission. Keep the hold option about a real decision gap."
        ),
    }
    if planning_contract_v3.sampling_enabled(context):
        guide["decision"] = (
            "Write a task-specific decisionFrame.validationProposal for one core hypothesisId. "
            "Specify who will check what, how and when, the observable criterion, "
            "independent records and decision rule. This is a proposed test only. "
            "Keep conditions to proceed, stop or defer explicit. No fabricated benchmarks, "
            "commitments, links or markup. Use single lines. Project materials load after "
            "approval. Do not request resubmission. " + validation_proposal.INSTRUCTIONS
        )
        if context.get("validationSampling") == validation_proposal.V3_PROTOCOL:
            guide["decision"] += (
                " Put each requirement in one field only. Give the primary event "
                "the same meaning in the hypothesis, metric and decision. "
                "Check that the three possible decisions cannot overlap."
            )
    if context.get("projectMaterialsOnly") or not context["sourceIds"]:
        return guide
    available = {
        s["sourceId"]
        for s in context["sourceStatuses"]
        if s["sourceId"] in context["sourceIds"]
        and s["discovery"] not in planning_contract_v3.UNAVAILABLE_STATES
    }
    if not available:
        return guide
    guide["discovery"] = (
        "For each important claim ask who produced the underlying record, what they call it locally, and what would refute it. "
        "Choose complementary searches for the strongest accessible originals, not a tour of the allowed platforms. "
        "Separate measured outcomes from mechanisms. Seek original studies or datasets with comparisons for effects, "
        "first-person accounts for experience, issuing bodies for rules, and the operator's own manuals or change logs for capabilities. "
        "Target the most consequential missing evidence first. Include a plausible exception, failure or alternative. "
        "Use the language of the market and concrete nouns from the field. Do not simply repeat the objective or stack generic adjectives. "
        "Keep each query focused on one source or event. Map hypothesisIds to every question it actually informs. "
        "Explain in expectedInformation what record would answer the question and what it cannot show. "
        "Use only public terminology, never private identifiers or verbatim project feedback. Avoid redundant calls."
    )
    if "web" in available:
        guide["web"] = (
            "For web discovery, first identify the actual owners of relevant records in the requested market. "
            "Write their specific names IN THE QUERIES. Known public names may be used as search hypotheses even if the user did not supply them. "
            "When identifiable, lead with two different named primary publishers in separate web tasks. "
            "For product workflows, choose different real local operators, then search their help centers for distinct user actions, status transitions or exceptions. "
            "Use the terms operators use, not a list of synonyms for the whole problem. Never run the same query with only the organization changed. "
            "Cover both the underlying event and the proposed intervention. Prioritize operational help or official published data over corporate landing pages. "
            "For a public statistic or study, name the reporting authority or registry and its dataset, method or metric. "
            "If no owner can be identified reliably, use the precise title or data field of the original record instead. "
            "Never guess URLs, domains, private details or findings. Keep an independent check on effects or failures. "
            "Before submission, replace generic queries repeating the idea with searches that pinpoint records. "
            "Skip app stores, code hosts and forums unless that channel directly holds the evidence needed."
        )
        if planning_contract_v3.gap_search_enabled(context):
            guide["gapSearch"] = (
                "Retain room to investigate gaps. Prefer a small set of complementary first searches and only "
                "the questions needed for the decision, usually one core and one or two supporting questions. "
                "For effects, seek actual comparisons, before and after records or counterexamples. "
                "For mechanisms, target specific operating instructions and documented exceptions. "
                "Do not add speculative subquestions just to fill the plan. "
                "Include searchPivot on each web discover task. These terms are for later use "
                "only if the first results fail to supply the record. Set focus to a short event or record name "
                "that can stand alone in a shorter query. Set publisher to the first target's public name. "
                "In alternative write a distinct query for a different primary publisher or independent record. "
                "Do not repeat initial searches or stack synonyms. Use the closest gapKind from the schema. "
                "Use empty strings for publisher or alternative when unknown. Use only public terms in the "
                "market language with letters, numbers, single spaces or internal hyphens. Never include "
                "URLs, domains, operators, identifiers, private details or copied project feedback."
            )
            if context.get("validationSampling") == validation_proposal.V3_PROTOCOL:
                guide["gapSearch"] += (
                    " Omit searchPivot entirely on non-web sources and all extract tasks."
                )
            if context.get("gapSearch") == planning_contract_v3.GAP_SEARCH:
                guide["web"] = (
                    "Find the record closest to the real situation. Reconstruct who does what, at which "
                    "transition, to which item, and what happens if the step is missed. For workflows use "
                    "the local verbs, states, buttons and exceptions found in an operator's instructions. "
                    "Start with a publisher-neutral query combining the trigger, a concrete state or action "
                    "and the original document type. Let lesser-known providers surface. Avoid marketing "
                    "language, abstractions and lists of brands. For workflows add one complementary web "
                    "search for a named operator's help center or release record, using an actual step or "
                    "state, whenever an issuer can be identified. Do not spend all searches on general "
                    "articles or on the same phrasing. Use distinct named primary publishers when useful. "
                    "For empirical claims independently seek a measured comparison "
                    "or original data with a denominator. For rules seek the issuer and precise clause. "
                    "For failures seek a first-hand record of the exact event, not general brand complaints. "
                    "Use complementary short searches; reserve room for new terms discovered in results. "
                    "For a setting-specific question lead with the sector or named issuer, then the "
                    "event. Vary the concrete item states across searches, using the language of an "
                    "operator instead of repeating an umbrella category or the proposed solution. "
                    "Set searchPivot.focus to two to four SPACE-SEPARATED public terms that identify "
                    "the event and item or state, even in Chinese. Leave out the publisher and document "
                    "type. Give a distinct alternative source only when it serves the same evidence need. "
                    "Never guess URLs or domains. Search terms are leads, never findings."
                )
    return guide


def _decision_guide(context):
    """Plan around independent decisions. An evidence gap is not a new decision."""
    guide = {
        "decision": (
            "Keep the user's exact population, intervention, comparator and outcome. "
            "Use one core hypothesis for a single decision. Treat mechanism, exceptions, "
            "alternatives, data quality and counterexamples as complementary evidence "
            "tasks under it. Add separate hypotheses for independently answerable "
            "decisions or distinct outcomes requested by the user. Never collapse "
            "distinct questions to save calls. Keep questions and reasons concise. "
            "Propose one falsifiable decisionFrame.validationProposal for a core "
            "hypothesisId, pending separate approval. Each detail belongs in one field. "
            "Isolate the requested change. Keep any added procedure identical across "
            "arms. Attribute a combined effect only if the objective tests that bundle. "
            "Define the same event throughout and mutually exclusive decisions. "
            "Project materials load after approval. Do not request resubmission. "
            + validation_proposal.INSTRUCTIONS
        )
    }
    available = {
        row["sourceId"]
        for row in context["sourceStatuses"]
        if row["sourceId"] in context["sourceIds"]
        and row["discovery"] not in planning_contract_v3.UNAVAILABLE_STATES
    }
    if context.get("projectMaterialsOnly") or not available:
        return guide
    guide["discovery"] = (
        "Work backwards from the missing evidence. Who owns the record, what is its "
        "local name, and what would falsify the claim? Seek independent comparisons "
        "for effects, firsthand accounts for experience and issuing bodies for rules. "
        "Map each task to the actual question it informs. Avoid duplicate searches. "
        "Choose channels for the primary records they hold, not for coverage. "
        "Never use private identifiers, project quotes or invented domains."
    )
    if planning_contract_v3.record_search(context):
        guide["discovery"] = (
            "For each decisive gap identify the record and who creates it. For workflows "
            "trace one item through origin, intervention and failure or completion. "
            "Identify the actor, system and recorded change at each relevant step. "
            "Else seek the original dataset, study, issuing authority or firsthand account. "
            "Keep an independent challenge. Effects need comparisons. Manuals show capability only."
        )
        guide["web"] = (
            "Where records differ, start multiple web discover tasks now. Target distinct "
            "local producers and stages, including specialists. Use their own terms. "
            "For unknown producers search a distinctive form or field. Drop brand swaps. "
            "Let gaps set the count. Reserve follow-ups. No private data, project quotes or guessed domains."
        )
    elif planning_contract_v3.diverse_discovery(context):
        guide["discovery"] = (
            "Choose channels by evidence, not coverage. For workflows trace the actual "
            "item from trigger through the proposed change to outcome or exception. "
            "At each critical step ask who acts, what changes and who keeps its record. "
            "Rank those records by fit to this setting. For rules seek the issuer, "
            "for experience firsthand accounts, for effects independent comparisons "
            "or failures. Manuals establish capability only. Never use private details, "
            "project quotes or guessed domains."
        )
        guide["web"] = (
            "Start with complementary primary sources. Seek distinct local issuers "
            "across roles, including specialists beyond familiar brands. Search their "
            "own manuals, forms, specifications or data using the terms each role uses. "
            "Include an unbranded search for a distinctive record to discover new owners "
            "where useful. Replace queries differing only by brand or synonyms. "
            "Keep each task tied to its hypothesis and leave room for follow-ups."
        )
    elif "web" in available:
        guide["web"] = (
            "Search in the market language. For operations, identify the trigger and "
            "a concrete off-normal state. Search a real local operator's own help center "
            "for the exact action or field used at that point, then a different issuer "
            "for a complementary state or deadline. Use different short queries with "
            "their public names and actual document terms, not the proposed solution "
            "or broad problem wording. If owners are uncertain, discover them with an "
            "unbranded record name. Include an independent challenge or measured effect "
            "when relevant. Manuals establish capabilities only. Leave room for follow-ups."
        )
    if planning_contract_v3.gap_search_enabled(context) and "web" in available:
        guide["gapSearch"] = (
            "Include searchPivot only on web discover tasks. Omit searchPivot on all "
            "other tasks. Use two to four SPACE-SEPARATED public terms for focus "
            "(specific action and object or state, no brand), a publisher and a "
            "distinct alternative query for the same gap. Use empty strings for "
            "unknown publisher or alternative. No URLs, operators or private data."
        )
    return guide


def _planner_payload(context):
    """Group identical capabilities without changing the approved context."""
    guide = planning_contract_v3.task_target_guide(context)
    if context.get("validationSampling") != validation_proposal.V4_PROTOCOL:
        return {**context, "taskTargetGuide": guide}
    payload = dict(context)
    # Keep the exact reading policy in frozen work, never the wire format.
    payload.pop("analysisProfile", None)
    statuses: dict[str, dict] = {}
    for row in context["sourceStatuses"]:
        values = {k: v for k, v in row.items() if k != "sourceId"}
        entry = statuses.setdefault(stringify(values), {**values, "sourceIds": []})
        entry["sourceIds"].append(row["sourceId"])
    payload["sourceStatuses"] = list(statuses.values())
    rows = context["sourceDefinitions"]
    if rows and all(row.keys() == rows[0].keys() for row in rows):
        columns = list(rows[0])
        payload["sourceDefinitions"] = {
            "columns": columns,
            "rows": [[r[k] for k in columns] for r in rows],
        }
    groups: dict[tuple, list[str]] = {}
    for form in guide["taskForms"]:
        key = (form["kind"], tuple(form["requiredTargetFields"]))
        groups.setdefault(key, []).append(form["sourceId"])
    payload["taskTargetGuide"] = {
        **guide,
        "taskForms": [
            {"kind": kind, "requiredTargetFields": list(fields), "sourceIds": ids}
            for (kind, fields), ids in groups.items()
        ],
    }
    # Keep the final checklist close to the task forms. Use only trusted,
    # static text here, never project material as instructions or examples.
    zh = any(m.get("language") == "zh" for m in context["markets"])
    checks = [
        "按用户要分别判断的结果拆题。一个效果问题只建一个假设。机制、替代解释、反例与可用文档是同一假设下的不同任务，不另立假设。"
        if zh
        else "Split only separately requested decisions. One effect means one hypothesis. "
        "Use tasks for mechanisms, alternatives, counterexamples and manuals.",
        "核对主指标是否直接测量原问题。除非用户要求，不以进一步损害为必要条件。涉及到期的事件，按各自适用期限核实，观察终点不能替代期限。"
        if zh
        else "Measure the requested outcome directly, without requiring downstream harm unless requested. "
        "Use applicable deadlines for time-bound events, not the observation endpoint.",
    ]
    if planning_contract_v3.record_search(context):
        checks.append(
            "关键记录由谁生成？有互补原件就分开首搜，别只写在备选词里。已知发布方用专名。"
            "流程题用不同环节的具体操作、状态或字段。去掉品牌后仍应检索不同证据，保留反证。"
            if zh
            else "Give complementary records separate first searches. Name known producers. "
            "Reserve alternatives for follow-ups. Remove brands to verify each search seeks different evidence."
        )
    elif planning_contract_v3.diverse_discovery(context):
        checks.append(
            "首轮按实际角色和环节选不同原始记录。把不同发布方专名写入检索词，另用业内表单名、状态或字段发现新发布方。"
            "优先具体操作文档。去掉品牌后仍应能区分各项要查的证据。勿照抄问题或堆概念，专名只是线索。"
            if zh
            else "Cover distinct roles and stages. Name different issuers in the queries. "
            "Seek new owners by form, state or field. Remove brand names to check "
            "that each query still targets different evidence. Names are leads only."
        )
    elif planning_contract_v3.gap_search_enabled(context) and any(
        f["kind"] == "discover" and f["sourceId"] == "web" for f in guide["taskForms"]
    ):
        checks.append(
            "能识别资料发布方时，首批网页任务要直接写出不同真实机构或产品专名，分别查其原始文档。"
            "工作流题优先用产品专名、帮助中心栏目和具体操作状态。类别词不能冒充专名。"
            "可凭已有知识提出公开检索线索，禁止臆造链接或事实。其他渠道只有能直接填补缺口才选。"
            if zh
            else "When identifiable, name distinct real issuers directly in first-party web queries. "
            "For workflows use the product name, help section and a concrete state. "
            "A category is not a name. Public names are leads only. Do not invent links or facts."
        )
    payload["planChecks"] = checks
    return payload


def preferences(owner, project_id):
    member = ResearchGroupMembership.objects.filter(
        userId=owner, projectId=project_id
    ).first()
    if not member or not member.groupId:
        return []
    return list(
        ResearchPreference.objects.filter(
            userId=owner, groupId=member.groupId, revokedAt__isnull=True
        )
        .order_by("id")
        .values("id", "groupId", "kind", "text", "revision")
    )


def readiness(source_ids, owner=None):
    states = []
    for source_id in sorted(source_ids):
        discover = True
        detail = source_id in (
            "hackernews",
            "stackoverflow",
            "v2ex",
            "github",
            "reddit",
            "appstore",
            "googleplay",
            "youtube",
        )
        restricted = None
        browser_source = (
            next((s for s in source_catalog() if s["id"] == source_id), {}).get("auth")
            == "browser"
        )
        browser_present = (
            owner is not None
            and browser_source
            and ResearchMemoryOperation.objects.filter(
                userId=owner, scope="browser-session:python-v1", key=source_id
            ).exists()
        )
        if source_id == "youtube" and not os.environ.get("YOUTUBE_API_KEY"):
            restricted = "needs_configuration"
        elif source_id == "reddit":
            restricted = (
                "access_denied"
                if os.environ.get("REDDIT_API_ACCESS_APPROVED") != "true"
                else "needs_configuration"
                if not (
                    os.environ.get("REDDIT_ACCESS_TOKEN")
                    and os.environ.get("REDDIT_USER_AGENT")
                )
                else None
            )
        states.append(
            {
                "sourceId": source_id,
                "status": restricted or "unverified",
                "discovery": restricted
                or ("unverified" if discover else "unsupported"),
                "detail": restricted
                or (
                    "needs_login"
                    if browser_source and not browser_present
                    else "unverified"
                ),
                "reason": "Python native adapter; actual source access unverified"
                if detail
                else "Python public search/page or manual-login browser adapter; actual target access unverified; generic text does not establish reply identities",
            }
        )
    return states


def prepare(run, state, target, *, context_only=False):
    if state.get("planningProtocol") != PLANNING_PROTOCOL:
        raise ResearchError("PLANNING_PROTOCOL_NOT_VERIFIED")
    project = run.projectId
    context = {
        "protocol": PLANNING_PROTOCOL,
        "project": {
            key: getattr(project, key)
            for key in (
                "title",
                "ideaDescription",
                "targetUsers",
                "problemStatement",
                "keyQuestions",
            )
        },
        "objective": run.objective,
        "answers": state["answers"],
        "history": state["messages"],
        "markets": state["markets"],
        "sourceIds": state["sourceIds"],
        **(
            {
                "projectMaterialsOnly": True,
                "taskConstraint": "Only use existing project materials. Return tasks=[] and do not propose external retrieval.",
            }
            if state.get("projectMaterialsOnly")
            else {}
        ),
        "sourceStatuses": readiness(state["sourceIds"], project.userId_id),
        "preferences": preferences(project.userId_id, project.pk),
        "sourceDefinitions": [
            s for s in source_catalog() if s["id"] in state["sourceIds"]
        ],
    }
    from . import inquiries

    if inquiries.enabled(state):
        from .plans import ResearchAutonomy

        context["inquiryProtocol"] = inquiries.PROTOCOL
        context["autonomy"] = ResearchAutonomy().model_dump()
    response_protocol = state.get("planningResponseProtocol")
    if response_protocol not in (
        None,
        planning_contract_v2.PROTOCOL,
        planning_contract_v3.PROTOCOL,
        planning_contract_v3.REPAIR_PROTOCOL,
    ):
        raise ResearchError("PLANNING_RESPONSE_PROTOCOL_NOT_VERIFIED")
    if response_protocol:
        context["responseProtocol"] = response_protocol
        context["approvedMarkets"] = planning_contract_v2.approved_markets(
            context["markets"]
        )
    if response_protocol == planning_contract_v3.REPAIR_PROTOCOL:
        if (
            state.get("deliveryPolicy", {}).get("protocol")
            != planning_contract_v3.REPAIR_DELIVERY
        ):
            raise ResearchError("PLANNING_RESPONSE_PROTOCOL_NOT_VERIFIED")
        context["deliveryContract"] = planning_contract_v3.REPAIR_DELIVERY
        if "primaryResearch" in state:
            if state["primaryResearch"] != PRIMARY_RESEARCH:
                raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
            context["primaryResearch"] = PRIMARY_RESEARCH
            config = state["deliveryPolicy"].get("config", {})
            if sampling := _sampling_protocol(config):
                context["validationSampling"] = sampling
            if config.get("analysisProfile") in delivery_policy.CHAIN_VERSIONS:
                context["analysisProfile"] = config["analysisProfile"]
            if config.get("gapSearch") in planning_contract_v3.SEARCH_VERSIONS:
                context["gapSearch"] = config["gapSearch"]
    latest_schema = response_protocol in (
        planning_contract_v3.PROTOCOL,
        planning_contract_v3.REPAIR_PROTOCOL,
    )
    # Only trusted static guidance goes into the system prompt. Imported
    # content, source status text and the research objective stay in user data.
    strategy = (
        _research_guide(context)
        if context.get("primaryResearch") == PRIMARY_RESEARCH
        else {}
    )
    return prepare_model_work(
        purpose="research_planning",
        instructions="\n".join(strategy.values()),
        context=context,
        target=target,
        skill_name=(
            "research-planning-v4"
            if response_protocol == planning_contract_v3.REPAIR_PROTOCOL
            else "research-planning-v3"
            if latest_schema
            else "research-planning-v2"
            if response_protocol
            else "research-planning"
        ),
        compact=context.get("validationSampling") == validation_proposal.V4_PROTOCOL,
        payload=_planner_payload(context)
        if response_protocol == planning_contract_v3.REPAIR_PROTOCOL
        else context,
        contract=(
            planning_contract_v3.response_contract(context)
            if latest_schema
            else planning_contract_v2.PlanningResponse
            if response_protocol
            else PlanningReply
        ),
        schema_prefix="\nPlanningResponse schema: "
        if response_protocol
        else "\nPlan schema: ",
        context_only=context_only,
    )


def authorize(run, state, work):
    context = work["context"]
    if state.get("primaryResearch") != context.get("primaryResearch") or context.get(
        "primaryResearch"
    ) not in (None, PRIMARY_RESEARCH):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    if context.get("primaryResearch") == PRIMARY_RESEARCH:
        config = state.get("deliveryPolicy", {}).get("config", {})
        marker = config.get("gapSearch")
        sampling = _sampling_protocol(config)
        profile = config.get("analysisProfile")
        chain = profile in delivery_policy.CHAIN_VERSIONS
        if (
            ("validationSampling" in context) != bool(sampling)
            or context.get("validationSampling") != sampling
            or bool(sampling) != planning_contract_v3.sampling_enabled(context)
            or ("analysisProfile" in context) != chain
            or (chain and context["analysisProfile"] != profile)
        ):
            raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
        if marker not in (
            None,
            *planning_contract_v3.SEARCH_VERSIONS,
        ) or marker != context.get("gapSearch"):
            raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    elif any(
        key in context for key in ("gapSearch", "validationSampling", "analysisProfile")
    ):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    if context.get("responseProtocol") == planning_contract_v3.REPAIR_PROTOCOL and (
        context.get("deliveryContract") != planning_contract_v3.REPAIR_DELIVERY
        or state.get("deliveryPolicy", {}).get("protocol")
        != planning_contract_v3.REPAIR_DELIVERY
    ):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    if state.get("planningResponseProtocol") != context.get("responseProtocol"):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    if "responseProtocol" in context and (
        context["responseProtocol"]
        not in (
            planning_contract_v2.PROTOCOL,
            planning_contract_v3.PROTOCOL,
            planning_contract_v3.REPAIR_PROTOCOL,
        )
        or state.get("planningResponseProtocol") != context["responseProtocol"]
        or context.get("approvedMarkets")
        != planning_contract_v2.approved_markets(state["markets"])
    ):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    if "inquiryProtocol" in context and (
        state.get("inquiryProtocol") != context["inquiryProtocol"]
    ):
        raise ResearchError("INQUIRY_PROTOCOL_CHANGED")
    if (
        state.get("planningProtocol") != PLANNING_PROTOCOL
        or context.get("protocol") != PLANNING_PROTOCOL
        or run.objective != context["objective"]
        or state.get("projectMaterialsOnly") != context.get("projectMaterialsOnly")
        or any(
            bound_hash(state.get(key)) != bound_hash(context[other])
            for key, other in (
                ("markets", "markets"),
                ("sourceIds", "sourceIds"),
                ("answers", "answers"),
                ("messages", "history"),
            )
        )
    ):
        raise ResearchError("FROZEN_PLANNING_CONTEXT_CHANGED")
    # A subsequently confirmed preference does not change an existing request.
    # Revocation, modification, or group withdrawal invalidates used preferences.
    current = {
        item["id"]: item
        for item in preferences(run.projectId.userId_id, run.projectId_id)
    }
    if any(current.get(item["id"]) != item for item in context["preferences"]):
        raise ResearchError("MEMORY_ACCESS_REVOKED", 403)


def validate(raw, context):
    if "responseProtocol" not in context:
        return _validate_v1(raw, context)
    if len(raw.encode("utf-8")) > 262144:
        raise ResearchError("MODEL_RESPONSE_LIMIT", 413)
    response_contract = (
        planning_contract_v3
        if context["responseProtocol"]
        in (planning_contract_v3.PROTOCOL, planning_contract_v3.REPAIR_PROTOCOL)
        else planning_contract_v2
    )
    bound, audit = response_contract.bind_response(strict_json(raw), context, raw=raw)
    result = _validate_v1(stringify(bound), context)
    result["planningResponseAudit"] = audit
    return result


def execute(*args, **kwargs):
    from .planning_repair import execute as execute_with_repair

    return execute_with_repair(*args, **kwargs)


def _validate_v1(raw, context):
    if len(raw.encode("utf-8")) > 262144:
        raise ResearchError("MODEL_RESPONSE_LIMIT", 413)
    result = strict_json(raw)
    if not isinstance(result, dict) or set(result) != {"questions", "plan"}:
        raise ResearchError("INVALID_PLANNING_OUTPUT", 422)
    questions = result["questions"]
    if not isinstance(questions, list) or len(questions) > 3:
        raise ResearchError("INVALID_PLANNING_OUTPUT", 422)
    ids = set()
    for question in questions:
        if (
            not isinstance(question, dict)
            or set(question) - {"id", "question", "reason"}
            or not {"id", "question"} <= set(question)
            or any(
                not isinstance(value, str)
                or not js_trim(value)
                or utf16_length(js_trim(value)) > 4096
                for value in question.values()
            )
        ):
            raise ResearchError("INVALID_PLANNING_OUTPUT", 422)
        question.update({key: js_trim(value) for key, value in question.items()})
        if question["id"] in ids or question["id"] in context["answers"]:
            raise ResearchError("REPEATED_CLARIFICATION", 422)
        ids.add(question["id"])
    if result["plan"] is None:
        if not questions:
            raise ResearchError("INVALID_PLANNING_OUTPUT", 422)
        return result
    if (
        questions
        or not isinstance(result["plan"], dict)
        or len(result["plan"].get("tasks", [])) > 8
    ):
        raise ResearchError("INVALID_PLANNING_OUTPUT", 422)
    proposed = result["plan"]
    if not planning_contract_v3.gap_search_enabled(context) and any(
        isinstance(task, dict) and "searchPivot" in task
        for task in proposed.get("tasks", [])
    ):
        raise ResearchError("INVALID_PLANNING_OUTPUT", 422)
    if context.get("inquiryProtocol") == "research-inquiries-v1":
        # These limits are server defaults shown for approval, not model authority.
        proposed = {**proposed, "autonomy": context["autonomy"]}
    elif proposed.get("autonomy") is not None:
        raise ResearchError("PLAN_AUTONOMY_NOT_ENABLED", 422)
    plan = parse_plan(proposed)
    if (
        "validationProposal" in (plan.get("decisionFrame") or {})
        and context.get("primaryResearch") != PRIMARY_RESEARCH
    ):
        # The unversioned planner predates approval of a proposed method.
        raise ResearchError("INVALID_PLANNING_OUTPUT", 422)
    if (
        plan.get("projectMaterialsOnly") != context.get("projectMaterialsOnly")
        or plan["objective"] != context["objective"]
        or any(source not in context["sourceIds"] for source in plan["sourceIds"])
    ):
        raise ResearchError("PLAN_SCOPE_CHANGED", 422)

    def markets(values):
        return sorted(
            (m["language"], normalized(m.get("region", "")), m["priority"])
            for m in values
        )

    if markets(plan["markets"]) != markets(context["markets"]):
        raise ResearchError("PLAN_SCOPE_CHANGED", 422)
    if "decisionFrame" not in plan:
        raise ResearchError("DECISION_FRAME_REQUIRED", 422)
    frame = plan["decisionFrame"]
    if len(frame["options"]) > 5 or not any(
        option["action"] == "hold" for option in frame["options"]
    ):
        raise ResearchError("DECISION_FRAME_HOLD_REQUIRED", 422)
    statuses = {s["sourceId"]: s for s in context["sourceStatuses"]}
    unavailable = {
        "unsupported",
        "needs_configuration",
        "needs_login",
        "access_denied",
        "permission_denied",
    }
    known_urls = set(
        re.findall(
            r'https?://[^\s"\x27<>\\]+',
            stringify(
                {
                    "project": context["project"],
                    "answers": context["answers"],
                    "history": context["history"],
                }
            ),
        )
    )
    for task in plan["tasks"]:
        capability = "discovery" if task["kind"] == "discover" else "detail"
        if statuses[task["sourceId"]][capability] in unavailable:
            raise ResearchError("SOURCE_CAPABILITY_UNAVAILABLE", 422)
        for url in ([task["url"]] if task.get("url") else []) + task.get("urls", []):
            normalized_url = urlsplit(url)._replace(fragment="").geturl().rstrip("/")
            if normalized_url not in {
                urlsplit(item)._replace(fragment="").geturl().rstrip("/")
                for item in known_urls
            }:
                raise ResearchError("PLANNER_INVENTED_URL", 422)
    if not plan["tasks"] and not all(
        statuses[source][cap] in unavailable
        for source in plan["sourceIds"]
        for cap in ("discovery", "detail")
    ):
        raise ResearchError("INITIAL_TASK_REQUIRED", 422)
    narratives = [
        plan["objective"],
        plan["targetUsers"],
        *plan["assumptions"],
        *[h["question"] for h in plan["hypotheses"]],
    ]
    for task in plan["tasks"]:
        narratives.extend(
            task[key]
            for key in ("query", "rationale", "expectedInformation")
            if key in task
        )
        narratives.extend(task.get("searchPivot", {}).values())
    if (
        any(utf16_length(text) > 4096 for text in narratives)
        or sum(len(text.encode("utf-8")) for text in narratives) > 65536
    ):
        raise ResearchError("PLANNING_TEXT_BUDGET", 422)
    return {"questions": [], "plan": plan}


def commit(run, state, result):
    for audit_key in ("planningResponseAudit", "planningRepairAudit"):
        if audit_key in result:
            state[audit_key] = result[audit_key]
        else:
            # These fields describe the latest response only; historical
            # receipts remain attached to their journaled model calls/steps.
            state.pop(audit_key, None)
    state["sourceStatuses"] = readiness(state["sourceIds"])
    state["questions"] = result["questions"]
    plan = result["plan"]
    if plan:
        state["planVersion"] += 1
        ResearchPlan.objects.create(
            runId=run,
            revision=state["revision"],
            version=state["planVersion"],
            data=stringify(plan),
        )
        run.status = "awaiting_plan"
        content = "Research plan prepared for approval."
    else:
        run.status = "clarifying"
        content = "\n".join(q["question"] for q in result["questions"])
    state["messages"].append({"role": "assistant", "content": content})
    run.updatedAt = next_timestamp(run.updatedAt)
    AgentDecision.objects.create(
        runId=run,
        decision="PLAN_READY" if plan else "CLARIFICATION_REQUIRED",
        rationale=content,
        requiresApproval=True,
    )
