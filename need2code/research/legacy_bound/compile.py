"""Deterministic original bound evaluation compilation; no model rewrites."""

from ..approval import gaps as initial_gaps
from ..identity import bound_hash
from . import analysis_scope, bound_work, coverage, evaluation, guardrails, reviews
from .common import market, require
from .experiment_model import project

MESSAGES = {
    "no_eligible_evidence": "No eligible reviewed original is registered for this scope; this is unknown, not evidence of absence.",
    "technical_review_failed": "Original-text review failed technically for this scope. Failed material grants no fact or background permission and remains unresolved.",
    "pending_quote_review": "Some original interpretations have no current completed review. They remain unavailable for judgment.",
    "statement_not_verified": "Some proposed statements were not independently verified or eligible originals remain unrepresented; their scope is unresolved.",
    "unaddressed_counterevidence": "Potential counterevidence remains unaddressed or unavailable. No definite conclusion is authorized for this scope.",
    "direct_feedback_missing": "First-hand target-user feedback is missing. Product descriptions and public interest do not verify need, use or payment.",
    "payment_unverified": "Actual willingness to pay or paid behavior remains unknown without appropriately verified first-hand evidence.",
    "scope_incomplete": "The registered question is not fully resolved by independently reviewed statements; no conclusion is transferred from another market.",
    "opposition_conflict": "Registered support and counterevidence conflict. Both remain visible; no side is silently removed.",
    "market_difference": "Reviewed statements point in opposite directions across registered markets. This is a between-market difference, not a contradiction established within this market; do not transfer conclusions between markets.",
}


def unique(values):
    return list(dict.fromkeys(values))


def originals(statements):
    return list(
        {
            bound_hash([b["evidenceId"], b["quote"]]): project(b, "evidenceId quote")
            for s in statements
            for b in s["bindings"]
        }.values()
    )


def label(scope):
    suffix = "/" + scope["market"]["region"] if scope["market"].get("region") else ""
    return f"[hypothesis:{scope['hypothesisId']}] [market:{scope['market']['language']}{suffix}]"


def unknown(reason, scope):
    return label(scope) + " " + MESSAGES[reason]


def action(scope):
    return (
        label(scope)
        + " User-controlled validation: recruit relevant target users; observe one real task and record errors/time separately from self-report. Agree a decision threshold before collecting results; no threshold is established here. No automatic outreach or execution."
    )


def render(statement):
    meaning = (
        "Inference / 推断"
        if statement["kind"] == "inference"
        else "Source-grounded statement / 原文所述"
    )
    role = {
        "context": "Context only / 仅背景",
        "oppose": "Counterevidence / 反证",
        "support": "Support / 支持",
    }[statement["role"]]
    suffix = (
        "/" + statement["market"]["region"] if statement["market"].get("region") else ""
    )
    citations = " ".join(
        unique(f"[evidence:{b['evidenceId']}]" for b in statement["bindings"])
    )
    text = f"{meaning}; {role}; [market:{statement['market']['language']}{suffix}]: {statement['text']} {citations}"
    if statement.get("qualifications"):
        text += "\n" + "\n".join(
            f"Evidence-use qualification / 证据用途限制 ({q['classification']}; {q['code']}; selected quote {q['selectionRef']}): {q['text']}"
            for q in statement["qualifications"]
        )
    return text


def accepted(source, work):
    result = []
    for statement in work["statements"]:
        matching = [r for r in work["reviews"] if r["statementId"] == statement["id"]]
        if len(matching) != 1:
            continue
        hypothesis = next(
            h
            for h in source["plan"]["hypotheses"]
            if h["id"] == statement["hypothesisId"]
        )
        reviews.verify(
            statement,
            matching[0],
            {
                **work,
                "hypothesis": hypothesis,
                "reviewProtocol": work.get("reviewProtocol", "legacy-v1"),
            },
        )
        if matching[0]["status"] == "pass":
            result.append(statement)
    return result


def reasons(scope, source, work, passed=None):
    passed = accepted(source, work) if passed is None else passed
    relevant = [
        s
        for s in passed
        if s["hypothesisId"] == scope["hypothesisId"]
        and market(s["market"]) == market(scope["market"])
    ]
    selected = {ref for s in relevant for ref in s["selectionRefs"]}
    selections = [s for s in work["selections"] if s["ref"] in scope["selectionRefs"]]
    result = []
    if not selections:
        result.append("no_eligible_evidence")
    failed = work.get("reviewFailurePolicy") == "isolated-check-failures-v1" and any(
        s["hypothesisId"] == scope["hypothesisId"]
        and market(s["market"]) == market(scope["market"])
        and any(
            r["statementId"] == s["id"]
            and r["status"] == "failed"
            and r.get("technicalFailure")
            for r in work["reviews"]
        )
        for s in work["statements"]
    )
    if scope["technicalFailures"] or failed:
        result.append("technical_review_failed")
    if scope["pendingReviews"]:
        result.append("pending_quote_review")
    if scope["withheldOpposition"] or any(
        s["role"] == "oppose" and s["ref"] not in selected for s in selections
    ):
        result.append("unaddressed_counterevidence")
    audit = coverage.scope_coverage(source["plan"], work, scope)["audit"]
    if audit["unrepresentedSelectionRefs"] or audit["unresolvedStatementIds"]:
        result.append("statement_not_verified")
    if not any(s["role"] != "context" for s in relevant):
        result.append("scope_incomplete")
    assessment = next(
        (a for a in work["scopeAssessments"] if a["scopeId"] == scope["id"]), None
    )
    verified = next(
        (a for a in work["gapReviews"] if a["scopeId"] == scope["id"]), None
    )
    if assessment and (
        assessment["status"] == "insufficient"
        or verified
        and not verified["hypothesisResolved"]
    ):
        result.append("scope_incomplete")
    question = next(
        h for h in source["plan"]["hypotheses"] if h["id"] == scope["hypothesisId"]
    )
    evidence = {e["id"]: e for e in source["evidence"]}
    if question["requiresDirectFeedback"] and not any(
        s["role"] != "context"
        and any(
            evidence[b["evidenceId"]]["completeness"] != "snippet"
            and (
                evidence[b["evidenceId"]]["kind"]
                in ("user_statement", "review", "discussion", "survey")
                or evidence[b["evidenceId"]]["kind"] == "manual"
                and (evidence[b["evidenceId"]].get("metadata") or {}).get(
                    "directFeedbackVerified"
                )
                is True
            )
            for b in s["bindings"]
        )
        for s in relevant
    ):
        result.append("direct_feedback_missing")
    return unique(result)


def hypothesis_status(source, work, hypothesis_id, passed=None):
    passed = accepted(source, work) if passed is None else passed
    scopes = [s for s in work["scopes"] if s["hypothesisId"] == hypothesis_id]
    rows = [s for s in passed if s["hypothesisId"] == hypothesis_id]
    if any(reasons(scope, source, work, passed) for scope in scopes) or any(
        not next(
            (
                r["hypothesisResolved"]
                for r in work["gapReviews"]
                if r["scopeId"] == scope["id"]
            ),
            False,
        )
        for scope in scopes
    ):
        return "insufficient"
    support, oppose = (
        [s for s in rows if s["role"] == role] for role in ("support", "oppose")
    )
    if not work.get("citationRolePolicy") and {
        b["evidenceId"] for s in support for b in s["bindings"]
    } & {b["evidenceId"] for s in oppose for b in s["bindings"]}:
        return "insufficient"
    if support and oppose:
        return "conflicted"
    for group, role, status in (
        (support, "support", "supported"),
        (oppose, "oppose", "refuted"),
    ):
        if group and all(
            guardrails.independent_count(
                [
                    e
                    for e in source["evidence"]
                    if any(
                        s["role"] == role
                        and market(s["market"]) == market(scope["market"])
                        and any(b["evidenceId"] == e["id"] for b in s["bindings"])
                        for s in rows
                    )
                ]
            )
            >= 2
            and next(
                (
                    a["status"]
                    for a in work["scopeAssessments"]
                    if a["scopeId"] == scope["id"]
                ),
                None,
            )
            == status
            for scope in scopes
        ):
            return status
    return "insufficient"


def compile_evaluation(source, work):
    bound_work.verify(source, work)
    require(
        work.get("aggregate") is not None
        and work["status"] == "completed"
        and all(t["status"] == "completed" for t in work["tasks"]),
        "BOUND_EVALUATION_NOT_COMPLETE",
    )
    passed = accepted(source, work)
    by_id = {s["id"]: s for s in passed}
    require(
        all(key in by_id for key in work["aggregate"]["statementIds"])
        and len(set(work["aggregate"]["statementIds"]))
        == len(work["aggregate"]["statementIds"]),
        "BOUND_EVALUATION_UNREVIEWED_SUMMARY",
    )
    unknowns, conflicts, hypotheses = [], [], []
    for hypothesis in source["plan"]["hypotheses"]:
        statements = [s for s in passed if s["hypothesisId"] == hypothesis["id"]]
        scopes = [s for s in work["scopes"] if s["hypothesisId"] == hypothesis["id"]]
        support, oppose = (
            [s for s in statements if s["role"] == role]
            for role in ("support", "oppose")
        )
        support_ids, oppose_ids = (
            unique(b["evidenceId"] for s in group for b in s["bindings"])
            for group in (support, oppose)
        )
        mixed = (
            set()
            if work.get("citationRolePolicy")
            else set(support_ids) & set(oppose_ids)
        )
        gaps = [
            unknown(reason, scope)
            for scope in scopes
            for reason in reasons(scope, source, work, passed)
        ]
        directions = [
            (
                scope,
                any(market(s["market"]) == market(scope["market"]) for s in support),
                any(market(s["market"]) == market(scope["market"]) for s in oppose),
            )
            for scope in scopes
        ]
        differing = any(a and not b for _, a, b in directions) and any(
            b and not a for _, a, b in directions
        )
        for scope, a, b in directions:
            reason = (
                "opposition_conflict"
                if a and b
                else "market_difference"
                if differing and (a or b)
                else None
            )
            if reason:
                text = unknown(reason, scope)
                gaps.append(text)
                conflicts.append(text)
        status = hypothesis_status(source, work, hypothesis["id"], passed)
        if status == "insufficient" and not gaps:
            gaps.extend(unknown("scope_incomplete", scope) for scope in scopes)
        unknowns.extend(gaps)
        factual = [
            {
                **s,
                "bindings": [b for b in s["bindings"] if b["evidenceId"] not in mixed],
            }
            for s in [*support, *oppose]
        ]
        context = [s for s in statements if s["role"] == "context"] + [
            {**s, "bindings": [b for b in s["bindings"] if b["evidenceId"] in mixed]}
            for s in statements
        ]
        hypotheses.append(
            {
                "hypothesisId": hypothesis["id"],
                "status": status,
                "supportingEvidenceIds": [
                    key for key in support_ids if key not in mixed
                ],
                "opposingEvidenceIds": [key for key in oppose_ids if key not in mixed],
                "rationale": "\n".join([*[render(s) for s in statements], *gaps])
                or "\n".join(unknown("scope_incomplete", s) for s in scopes),
                "gaps": unique(gaps),
                "citations": originals(factual),
                "contextCitations": originals(context),
            }
        )
    summary = [by_id[key] for key in work["aggregate"]["statementIds"]]
    for statement in passed:
        if statement["role"] == "oppose" and not any(
            s["id"] == statement["id"] for s in summary
        ):
            summary.append(statement)
    pending = any(h["status"] in ("insufficient", "conflicted") for h in hypotheses)
    factual_citations = [c for h in hypotheses for c in h["citations"]]
    payment = [
        e["id"]
        for e in source["evidence"]
        if any(c["evidenceId"] == e["id"] for c in factual_citations)
        and (e.get("metadata") or {}).get("paymentVerified") is True
    ]
    actions = [
        action(scope)
        for scope in work["scopes"]
        if reasons(scope, source, work, passed)
    ]
    gaps = []
    for gap in source.get("gaps", list(initial_gaps(source["plan"]))):
        scope = next(
            (
                s
                for s in work["scopes"]
                if s["hypothesisId"] == gap["hypothesisId"]
                and market(s["market"]) == market(gap)
            ),
            None,
        )
        require(scope is not None, "BOUND_EVALUATION_GAP_SCOPE")
        assert scope is not None
        proposed = next(
            (
                g
                for a in work["scopeAssessments"]
                if a["scopeId"] == scope["id"]
                for g in a["gaps"]
                if g["gapId"] == gap["id"]
            ),
            None,
        )
        reviewed = next(
            (
                g
                for a in work["gapReviews"]
                if a["scopeId"] == scope["id"]
                for g in a["gaps"]
                if g["gapId"] == gap["id"]
            ),
            None,
        )
        statements = [
            s
            for s in passed
            if proposed
            and s["id"] in proposed["statementIds"]
            and s["role"] != "context"
            and s["hypothesisId"] == gap["hypothesisId"]
            and market(s["market"]) == market(gap)
        ]
        exact = bool(
            proposed
            and proposed["statementIds"]
            and len(statements) == len(proposed["statementIds"])
        )
        paid = any(
            (e.get("metadata") or {}).get("paymentVerified") is True
            for s in statements
            for b in s["bindings"]
            for e in source["evidence"]
            if e["id"] == b["evidenceId"]
        )
        answered = bool(
            proposed
            and proposed["status"] == "answered"
            and reviewed
            and reviewed["resolved"] is True
            and exact
            and not scope["technicalFailures"]
            and not scope["pendingReviews"]
            and not scope["withheldOpposition"]
            and (gap["kind"] != "payment_behavior" or paid)
        )
        status = (
            "answered"
            if answered
            else "user_required"
            if proposed
            and proposed["status"] == "user_required"
            or gap["kind"] == "payment_behavior"
            and not paid
            else "open"
        )
        gaps.append(
            {
                **{key: value for key, value in gap.items() if key != "limitation"},
                "status": status,
                **(
                    {}
                    if answered
                    else {
                        "limitation": unknown(
                            "payment_unverified"
                            if gap["kind"] == "payment_behavior"
                            else "scope_incomplete",
                            scope,
                        )
                    }
                ),
            }
        )
    proof = {
        "protocol": bound_work.PROTOCOL,
        "inputFingerprint": work["inputFingerprint"],
        "planHash": bound_hash(source["plan"]),
        "evidenceHash": bound_hash(source["evidence"]),
        **project(work, "reviewProtocol audiencePolicy"),
        **(
            {
                "sufficiencyPolicy": work["sufficiencyPolicy"],
                "sufficiencyAudit": [
                    coverage.scope_coverage(source["plan"], work, scope)["audit"]
                    for scope in work["scopes"]
                ],
            }
            if work.get("sufficiencyPolicy")
            else {}
        ),
        **project(
            work,
            "scopeReusePolicy scopeReceipts textPolicy reviewFailurePolicy citationRolePolicy counterevidencePolicy reportPresentationPolicy statementSemanticPolicy reviewContractPolicy qualificationDraftPolicy scopes selections statements reviews scopeAssessments gapReviews",
        ),
        "selectedStatementIds": [s["id"] for s in summary],
    }
    market_findings = []
    for registered_market in source["plan"]["markets"]:
        statements = [
            s for s in passed if market(s["market"]) == market(registered_market)
        ]
        scopes = [
            s
            for s in work["scopes"]
            if market(s["market"]) == market(registered_market)
        ]
        market_findings.append(
            {
                "language": registered_market["language"],
                "summary": "\n".join(
                    [
                        *[render(s) for s in statements],
                        *[
                            unknown(reason, scope)
                            for scope in scopes
                            for reason in reasons(scope, source, work, passed)
                        ],
                    ]
                )
                or "\n".join(unknown("scope_incomplete", scope) for scope in scopes),
                "evidenceIds": unique(
                    b["evidenceId"] for s in statements for b in s["bindings"]
                ),
            }
        )
    proposed = {
        "hypotheses": hypotheses,
        "sufficiency": "insufficient"
        if not factual_citations
        else "partial"
        if pending and work["aggregate"]["sufficiency"] == "sufficient"
        else work["aggregate"]["sufficiency"],
        "opportunity": "uncertain"
        if pending or not factual_citations
        else work["aggregate"]["opportunity"],
        "summary": "\n".join([*[render(s) for s in summary], *unique(unknowns)])
        or "No independently reviewed statement is available; the result remains unknown, not a negative opportunity verdict.",
        "marketFindings": market_findings,
        "conflicts": unique(conflicts),
        "unknowns": unique(unknowns),
        "nextActions": actions,
        "needsUserEvidence": pending or not payment,
        "needsPublicEvidence": any(
            g["kind"] != "payment_behavior" and g["status"] == "open" for g in gaps
        )
        and any(
            s["status"] in ("available", "partial")
            for s in source.get("sourceStatuses", [])
        ),
        "suggestedTasks": [],
        "semanticReviewSummary": work["semanticReviewSummary"],
        "modelSelectionProtocol": bound_work.PROTOCOL,
        "evaluationInputPolicy": bound_work.PROTOCOL,
    }

    def compile_hash(value):
        return bound_hash(
            {
                "evaluation": {key: value[key] for key in evaluation.NORMATIVE},
                "proof": proof,
            }
        )

    if work.get("citationRolePolicy"):
        proposed["boundEvaluation"] = {**proof, "compileHash": compile_hash(proposed)}
    result = guardrails.enforce(
        proposed,
        source["plan"],
        [e for e in source["evidence"] if not analysis_scope.excluded(e)],
        payment,
    )
    unresolved = {
        h["hypothesisId"] for h in hypotheses if h["status"] == "insufficient"
    }
    for hypothesis in result["hypotheses"]:
        if hypothesis["hypothesisId"] in unresolved:
            hypothesis["status"] = "insufficient"
    result["boundEvaluation"] = {**proof, "compileHash": compile_hash(result)}
    evaluation.verify(result, source["plan"], source["evidence"])
    return {"evaluation": result, "gaps": gaps}
