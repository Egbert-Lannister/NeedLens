"""Reports render verified observations; optional proposed artifacts are separate."""

import json
import re

from django.utils import timezone
from pydantic import Field, ValidationError

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    AgentStep,
    AiOutput,
    ResearchEvaluation,
    ResearchMemoryOperation,
    ResearchSnapshot,
)

from . import (
    analysis,
    decision_brief,
    evaluation,
    experiments,
    model_client,
    report_layout,
)
from .access import authorize_evidence
from .analysis import Strict
from .collection import plan_row
from .definition import prepare_model_work
from .delivery_policy import supports
from .identity import bound_hash, stringify
from .model_client import strict_json
from .persistence import ResearchError


class Artifacts(Strict):
    prd: str = Field(min_length=1, max_length=50000)
    prompt: str = Field(min_length=1, max_length=50000)
    actionPlan: str = Field(min_length=1, max_length=20000)
    evidenceIds: list[str]
    assumptions: list[str] = Field(max_length=20)


class ArtifactReview(Strict):
    factsGrounded: bool
    assumptionsLabeled: bool
    scopePreserved: bool
    noUnapprovedActions: bool
    reason: str = Field(min_length=1, max_length=4096)


def prepare(run, state, target, *, context_only=False):
    plan = json.loads(plan_row(run, state).data)
    if run.currentStage == "reporting":
        row = (
            ResearchEvaluation.objects.filter(runId=run, revision=state["revision"])
            .order_by("-round")
            .first()
        )
        if not row:
            raise ResearchError("EVALUATION_REQUIRED")
        materials = analysis.originals(run, state)
        value = evaluation.verify(
            json.loads(row.data),
            plan,
            materials,
            expected_admission=state.get("analysisAdmission"),
        )
        context = {
            "phase": "report",
            "plan": plan,
            "evidence": materials,
            "evaluation": value,
        }
        # Existing runs keep their local transition and frozen action identity.
        if state.get("reportLayoutPolicy") == report_layout.PROTOCOL:
            context["reportLayoutPolicy"] = report_layout.PROTOCOL
            return prepare_model_work(
                purpose="research_report",
                context=context,
                target=target,
                skill_name="research-report-layout",
                payload={} if context_only else report_layout.payload(plan, value),
                contract=report_layout.Layout,
                context_only=context_only,
            )
        return {
            "purpose": "research_report",
            "context": context,
            "request": {"internal": "report"},
        }
    snapshot = ResearchSnapshot.objects.filter(
        runId=run, revision=state["revision"], approvedAt__isnull=False
    ).first()
    if (
        not snapshot
        or run.approvalStatus != "approved"
        or state.get("artifactMode") not in ("report", "experiment", "mvp")
    ):
        raise ResearchError("SNAPSHOT_APPROVAL_REQUIRED")
    materials = json.loads(snapshot.evidence)
    value = evaluation.verify(
        json.loads(snapshot.evaluation),
        json.loads(snapshot.plan),
        materials,
        expected_admission=state.get("analysisAdmission"),
    )
    authorize_evidence(run.projectId.userId_id, run.projectId_id, materials)
    context = {
        "phase": "artifact_review" if state.get("artifactDraft") else "artifacts",
        "snapshotId": snapshot.pk,
        "snapshotHash": bound_hash(
            [snapshot.plan, snapshot.evidence, snapshot.evaluation, snapshot.report]
        ),
        "mode": state["artifactMode"],
        "evidence": materials,
        "evaluation": value,
        "plan": json.loads(snapshot.plan),
        "report": snapshot.report,
        "draft": state.get("artifactDraft"),
    }
    if (
        state.get("artifactPipeline") == experiments.HANDOFF_PROTOCOL
        and context["mode"] == "experiment"
    ):
        context["phase"] = "registered_experiment_handoff"
        context["registeredCards"] = experiments.registered_cards(
            run, state, context["plan"]
        )
        if not context["registeredCards"]:
            raise ResearchError("EXPERIMENT_CARDS_REQUIRED")
        return {
            "purpose": "research_registered_handoff",
            "context": context,
            "request": {"internal": "registered_handoff"},
        }
    if context["mode"] == "report":
        return {
            "purpose": "research_report_completion",
            "context": context,
            "request": {"internal": "complete"},
        }
    review = context["phase"] == "artifact_review"
    contract = ArtifactReview if review else Artifacts
    payload = {
        "mode": context["mode"],
        "plan": context["plan"],
        "verifiedReport": snapshot.report,
        "draft": context["draft"],
    }
    return prepare_model_work(
        purpose="research_" + context["phase"],
        context=context,
        target=target,
        skill_name="research-artifact-review" if review else "research-artifacts",
        payload=payload,
        contract=contract,
        context_only=context_only,
    )


def authorize(run, state, work):
    context = work["context"]
    authorize_evidence(run.projectId.userId_id, run.projectId_id, context["evidence"])
    if context["phase"] == "report":
        if context.get("reportLayoutPolicy") != state.get("reportLayoutPolicy"):
            raise ResearchError("REPORT_INPUT_CHANGED")
        current = analysis.originals(run, state)
        if (
            bound_hash(current) != bound_hash(context["evidence"])
            or json.loads(plan_row(run, state).data) != context["plan"]
        ):
            raise ResearchError("REPORT_INPUT_CHANGED")
        latest = (
            ResearchEvaluation.objects.filter(runId=run, revision=state["revision"])
            .order_by("-round")
            .first()
        )
        if not latest or json.loads(latest.data) != context["evaluation"]:
            raise ResearchError("REPORT_INPUT_CHANGED")
    else:
        snapshot = ResearchSnapshot.objects.filter(
            pk=context["snapshotId"],
            runId=run,
            revision=state["revision"],
            approvedAt__isnull=False,
        ).first()
        if (
            not snapshot
            or run.approvalStatus != "approved"
            or state.get("artifactMode") != context["mode"]
            or bound_hash(
                [snapshot.plan, snapshot.evidence, snapshot.evaluation, snapshot.report]
            )
            != context["snapshotHash"]
            or state.get("artifactDraft") != context["draft"]
        ):
            raise ResearchError("APPROVED_SNAPSHOT_CHANGED")
        if context["phase"] == "registered_experiment_handoff" and (
            state.get("artifactPipeline") != experiments.HANDOFF_PROTOCOL
            or context["registeredCards"]
            != experiments.registered_cards(run, state, context["plan"])
        ):
            raise ResearchError("EXPERIMENT_CARDS_CHANGED")


def execute(call, request, **kwargs):
    if request.get("internal"):
        return analysis.execute(call, request, **kwargs)
    if call.purpose != "research_report":
        return model_client.execute(call, request, **kwargs)
    try:
        return model_client.execute(call, request, **kwargs)
    except ResearchError as error:
        # Only exhausted, journalled layout failures may degrade to local design.
        # Never swallow cancellation, authorization, billing or recovery errors.
        if error.status not in (422, 502) or error.code == "MODEL_HTTP_402":
            raise
        last = (
            ResearchMemoryOperation.objects.filter(
                userId=call.owner_id, scope=call.scope
            )
            .order_by("-key")
            .first()
        )
        attempt = json.loads(last.result) if last else {}
        if (
            not last
            or attempt.get("status") != "transport_failed"
            or attempt.get("errorCode") != error.code
            or attempt.get("physicalAttempt") != 3
        ):
            raise
        kwargs["authorize"]()
        return {"value": None, "attemptId": last.pk, "replayed": False}


def validate(raw, context):
    if context["phase"] == "report":
        return report_layout.validate(
            strict_json(raw),
            report_layout.datasets(
                context["plan"], context["evaluation"], english=True
            ),
        )
    contract = ArtifactReview if context["phase"] == "artifact_review" else Artifacts
    try:
        value = contract.model_validate(strict_json(raw)).model_dump()
    except (ValueError, ValidationError):
        raise ResearchError("INVALID_ARTIFACT_OUTPUT", 422) from None
    if context["phase"] == "artifacts":
        citations = set(
            re.findall(
                r"\[evidence:([^\]]+)\]",
                "\n".join(value[key] for key in ("prd", "prompt", "actionPlan")),
            )
        )
        available = {
            item["citation"]["evidenceId"]
            for scope in context["evaluation"]["scopes"]
            if scope["reviewAccepted"]
            for item in scope["observations"]
        }
        if (
            citations != set(value["evidenceIds"])
            or not citations <= available
            or len(value["evidenceIds"]) != len(set(value["evidenceIds"]))
        ):
            raise ResearchError("ARTIFACT_CITATION_MISMATCH", 422)
    return value


def report_text(plan, result):
    if supports(
        (result.get("analysisCoverage") or {}).get("deliveryContract"), "reportFormat"
    ):
        from . import report_v4

        return report_v4.render(plan, result)
    zh = any(m["language"] == "zh" for m in plan["markets"])
    lines = [
        f"# {plan['objective'].splitlines()[0] if result.get('analysisCoverage') else plan['objective']}",
        "",
        ("研究充分性" if zh else "Research sufficiency") + f": {result['sufficiency']}",
        ("机会判断" if zh else "Opportunity") + f": {result['opportunity']}",
        "",
        "本报告区分已核验原文观察与仍未回答的问题。公开自述不是已验证付款，语言不代表地区。"
        if zh
        else "This report distinguishes reviewed original observations from unresolved questions. Public self-reports are not verified payments; language does not establish geography.",
    ]
    for scope in result["scopes"]:
        lines += [
            "",
            f"## {scope['hypothesis']['question']} · {scope['market']['language']} {scope['market'].get('region', '')}",
            f"{scope['sufficiency']} / {scope['opportunity']}",
        ]
        if scope["reviewAccepted"]:
            for item in scope["observations"]:
                lines += [
                    "",
                    f"- [{item['role']}] {item['statement']} [evidence:{item['citation']['evidenceId']}]",
                    "  > " + item["citation"]["quote"].replace("\n", "\n  > "),
                ]
                for limit in item["limitations"]:
                    lines.append(("  限制：" if zh else "  Limitation: ") + limit)
        else:
            lines.append(
                "本范围的评估未通过独立核验；保留为未解决问题。"
                if zh
                else "This scope did not pass independent evaluation review and remains unresolved."
            )
        for judgment in scope["judgments"]:
            gap = next(
                item for item in result["gaps"] if item["id"] == judgment["gapId"]
            )
            lines.append(f"- {gap['kind']}: {judgment['status']}")
    selected = {
        item["ref"]
        for scope in result["scopes"]
        if scope["reviewAccepted"]
        for item in scope["observations"]
    }
    unselected_opposition = [
        item
        for item in result["inputSnapshot"]["observations"]
        if item["role"] == "oppose" and item["ref"] not in selected
    ]
    if unselected_opposition:
        lines += [
            "",
            "## 未纳入已接受判断的反对观察"
            if zh
            else "## Opposing observations outside accepted judgments",
            "保留以下原文观察及限制，供复核；它们不代表该范围的判断已通过核验。"
            if zh
            else "These original observations and limits remain available for review; they do not establish that the scoped judgment passed review.",
        ]
        for item in unselected_opposition:
            lines += [
                "",
                f"- [{item['ref']}] {item['statement']} [evidence:{item['citation']['evidenceId']}]",
                "  > " + item["citation"]["quote"].replace("\n", "\n  > "),
            ]
            lines.extend(
                ("  限制：" if zh else "  Limitation: ") + limit
                for limit in item["limitations"]
            )
    lines += [
        "",
        "## 来源访问与范围限制" if zh else "## Source access and scope limitations",
    ]
    for source in result["sourceStatuses"]:
        lines.append(
            f"- {source['sourceId']}: {source['status']} · {source.get('coverage', {}).get('scope', source.get('reason', ''))}"
        )
    for failed in result.get("technicalReviewFailures", []):
        lines.append(
            (
                "- 引用核验技术失败，未用作判断依据："
                if zh
                else "- Quote review failed technically; excluded from judgments: "
            )
            + f"{failed['claimId']} · {failed['phase']} · {failed['errorCode']}"
        )
    lines += [
        "",
        "## 计划假设" if zh else "## Plan assumptions",
        *[f"- {item}" for item in plan["assumptions"]],
    ]
    if result.get("analysisCoverage"):
        lines += _delivery_sections(plan, result, zh)
    return "\n".join(lines)


def _delivery_sections(plan, result, zh):
    """Only the new admission protocol changes report rendering and its seal."""
    from . import adaptive_reading

    coverage = result["analysisCoverage"]
    questions = {item["id"]: item["question"] for item in plan["hypotheses"]}
    lines = [
        "",
        "## 研究覆盖范围" if zh else "## Research coverage",
        ("目标用户：" if zh else "Target users: ") + plan["targetUsers"],
        (
            f"Analyzed windows: {len(coverage['admittedKeys'])}/{coverage['totalUnits']}; "
            f"unread windows: {coverage['omittedUnits']}. "
            f"Maximum candidate observations per window: {coverage['maxClaimsPerUnit']}."
        ),
    ]
    lines.extend(adaptive_reading.report_note(coverage, zh))
    lines.extend(f"- {limit}" for limit in coverage["limitations"])
    failure_report = result.get("optionalFailureReport")
    if failure_report and failure_report["failures"]:
        lines += [
            "",
            "### 调查中的技术限制"
            if zh
            else "### Technical limitations during investigation",
            (
                "Some optional research steps failed response validation and could not be recovered within their correction limits. "
                "Their proposed observations and actions were rejected, and are not findings in this report. "
                "The admitted originals still went through the ordinary analysis, citation reviews and final evaluation."
            ),
        ]
        for failure in failure_report["failures"]:
            lines.append(
                f"- {failure['purpose']}: {failure['errorCode']}. "
                f"Originals available at failure: {failure['originalCountAtFailure']}; "
                f"source calls recorded: {failure['sourcePagesAtFailure']}."
            )
        if failure_report.get("explorationClosure"):
            lines.append(
                "Exploration closed early after an optional planning failure. Unexecuted collection remains deferred; "
                "this limitation is not evidence against the product or evidence of complete market coverage."
            )
    for scope in coverage["scopes"]:
        lines.append(
            f"- {questions[scope['hypothesisId']]} · {scope['market']['language']}: "
            f"{scope['admittedUnits']} admitted, {scope['unreadUnits']} unread."
        )
    lines += ["", "## 来源与阅读记录" if zh else "## Sources and reading record"]
    for material in result["inputSnapshot"]["evidence"]:
        units = [
            unit for unit in coverage["units"] if unit["evidenceId"] == material["id"]
        ]
        admitted = sum(unit["admitted"] for unit in units)
        title = material.get("title") or material["sourceId"]
        url = material.get("url")
        source = f"[{title}](<{url}>)" if url else title
        lines.append(
            f"- [evidence:{material['id']}] {source}. "
            f"Admitted windows across hypotheses: {admitted}; "
            f"unread: {len(units) - admitted}."
        )
    if not result["inputSnapshot"]["evidence"]:
        lines.append(
            "No accessible original body was admitted; discovery snippets are not original evidence."
        )
    brief = decision_brief.build(plan, result)
    lines += ["", "## 决策建议" if zh else "## Recommendation"]
    if brief:
        lines.append(brief["content"]["recommendation"]["headline"])
    elif result["sufficiency"] != "sufficient":
        lines.append(
            "Insufficient evidence to decide whether to build; resolve the outstanding questions before increasing investment."
        )
    else:
        lines.append(
            f"Reviewed assessment: {result['sufficiency']} / {result['opportunity']}."
        )
    lines += [
        "",
        "## 下一步验证" if zh else "## Next validation",
        "The following are proposed steps, not completed interviews, tests or verified payments.",
        (
            f"Proposed first pass: recruit 5 people matching this audience: {plan['targetUsers']}. "
            "In a 30-minute session, ask each person to demonstrate one recent instance of the problem using their own existing workflow. "
            "Record frequency, time spent, current tool costs, switching requirements and examples where the current approach works well."
        ),
        (
            "Compare a low-fidelity version of the proposed workflow against that current approach on the same task. "
            "Record task completion, time, errors and whether the person chooses to try it again. "
            "Discuss a specific subscription offer only as stated intent; distinguish it from an actual authorized purchase."
        ),
        (
            "Suggested pilot decision rule, to confirm before recruitment: continue only if at least 3 of 5 show a recurring material problem "
            "and at least 3 of 5 prefer trying the proposed workflow without an unresolved adoption blocker. "
            "This small convenience sample would justify another test, not estimate market demand or establish willingness to pay."
        ),
    ]
    unresolved = [gap for gap in result["gaps"] if gap["status"] != "answered"]
    for gap in unresolved:
        lines.append(
            f"- {questions[gap['hypothesisId']]} · {gap['kind']}: "
            "collect authorized first-hand examples from the target users, compare the current workaround and its cost, "
            "and agree the sample, observable outcome and decision threshold before testing. "
            "Return the resulting originals and contrary observations for a new reviewed revision."
        )
    if not unresolved:
        lines.append(
            "Confirm the accepted decision and the scope of any next experiment before proceeding."
        )
    lines.append(
        "Reconsider the recommendation only when new reviewed evidence resolves the relevant gaps; unread material cannot establish absence of demand or counterevidence."
    )
    return lines


def action_plan(plan, result):
    if supports(
        (result.get("analysisCoverage") or {}).get("deliveryContract"), "reportFormat"
    ):
        from . import report_v4

        return report_v4.validation_plan(plan, result, standalone=True)
    questions = {item["id"]: item["question"] for item in plan["hypotheses"]}
    lines = [
        "# 验证行动 / Validation actions",
        "",
        "以下是尚待用户确认的研究建议。未执行招募、联系、发布、支付或代码。 / Proposed research only; no outreach, publication, payment or code execution has occurred.",
    ]
    for gap in result["gaps"]:
        if gap.get("status") != "answered":
            lines.append(
                f"- {questions.get(gap['hypothesisId'], gap['hypothesisId'])} · {gap['language']} {gap.get('region') or ''} · {gap['kind']}: 确认所需原始材料、样本及决策阈值 / Agree original material, sample and decision criteria."
            )
    return "\n".join(lines)


def commit(run, state, value):
    context = json.loads(
        AgentStep.objects.get(pk=state["foregroundWork"]["stepId"]).input
    )["context"]
    if context["phase"] == "report":
        text = report_text(context["plan"], context["evaluation"])
        presentation = {}
        if context.get("reportLayoutPolicy") == report_layout.PROTOCOL:
            presentation["reportLayout"] = report_layout.seal(
                context["plan"], context["evaluation"], text, state["revision"], value
            )
        ResearchSnapshot.objects.create(
            runId=run,
            revision=state["revision"],
            plan=stringify(context["plan"]),
            evidence=stringify(context["evidence"]),
            evaluation=stringify(context["evaluation"]),
            report=text,
            artifacts=stringify(
                {
                    **presentation,
                    "report": text,
                    "actionPlan": action_plan(context["plan"], context["evaluation"]),
                    "decisionBrief": decision_brief.build(
                        context["plan"], context["evaluation"]
                    ),
                    "protocol": evaluation.PROTOCOL,
                }
            ),
        )
        run.status, run.approvalStatus = "awaiting_approval", "pending"
    elif context["phase"] == "registered_experiment_handoff":
        snapshot = ResearchSnapshot.objects.get(pk=context["snapshotId"])
        documents = experiments.handoff(context["plan"], context["registeredCards"])
        snapshot.artifacts = stringify(
            {
                **json.loads(snapshot.artifacts or "{}"),
                "report": snapshot.report,
                **documents,
                "actionPlan": "未验证实验 / Unvalidated trial: confirm the registered card metrics before any experiment; record observations separately from self-report. No outreach, payment, publication or code execution has occurred.",
                "mode": "experiment",
                "protocol": experiments.HANDOFF_PROTOCOL,
                "registeredCards": [
                    {
                        "id": row["id"],
                        "version": row["version"],
                        "contentHash": bound_hash(row["card"]),
                    }
                    for row in context["registeredCards"]
                ],
            }
        )
        snapshot.save(update_fields=["artifacts"])
        run.status, run.currentStage, run.completedAt = (
            "completed",
            "complete",
            timezone.now(),
        )
    elif context["mode"] == "report":
        run.status, run.completedAt = "completed", timezone.now()
    elif context["phase"] == "artifacts":
        state["artifactDraft"] = value
    else:
        accepted = all(
            value[key]
            for key in (
                "factsGrounded",
                "assumptionsLabeled",
                "scopePreserved",
                "noUnapprovedActions",
            )
        )
        state["artifactReview"] = {
            **value,
            "draftHash": bound_hash(context["draft"]),
            "checkedAt": iso_milliseconds(timezone.now()),
        }
        if not accepted:
            state["contentBlock"] = "ARTIFACT_REVIEW_REJECTED"
            run.status = "failed"
            return
        snapshot = ResearchSnapshot.objects.get(pk=context["snapshotId"])
        snapshot.artifacts = stringify(
            {
                **json.loads(snapshot.artifacts or "{}"),
                "report": snapshot.report,
                **context["draft"],
                "mode": context["mode"],
                "review": state["artifactReview"],
                "protocol": evaluation.PROTOCOL,
            }
        )
        snapshot.save(update_fields=["artifacts"])
        state.pop("artifactDraft", None)
        run.status, run.completedAt = "completed", timezone.now()
    if run.status == "completed":
        run.currentStage = "complete"
        snapshot = ResearchSnapshot.objects.get(pk=context["snapshotId"])
        artifacts = json.loads(snapshot.artifacts or "{}")
        for kind, markdown in (
            ("research_report", snapshot.report),
            ("action_plan", artifacts.get("actionPlan")),
            ("prd", artifacts.get("prd")),
            ("coding_prompt", artifacts.get("prompt")),
        ):
            if markdown:
                AiOutput.objects.get_or_create(
                    pk=f"research-{snapshot.pk}-{kind}",
                    defaults={
                        "projectId_id": run.projectId_id,
                        "type": kind,
                        "content": stringify(
                            {
                                "markdown": markdown,
                                "snapshot_id": snapshot.pk,
                                "research_revision": state["revision"],
                                "mode": context["mode"],
                            }
                        ),
                        "modelName": "research-python",
                        "promptVersion": artifacts["protocol"],
                    },
                )
