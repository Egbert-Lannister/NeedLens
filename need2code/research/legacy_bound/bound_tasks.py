"""Original model-facing bound evaluation tasks and atomic checkpoint updates."""

import copy
import json
import re
from importlib.resources import files
from typing import Any

from need2code.compat import js_trim

from ..approval import gaps as initial_gaps
from ..identity import bound_hash, stringify
from ..persistence import ResearchError
from . import (
    bound_work,
    compile,
    coverage,
    experiment_model,
    guardrails,
    locators,
    qualifications,
    reviews,
)
from .common import market, require
from .experiment_model import project

CONTRACT = json.loads(
    files(__package__).joinpath("bound_model_contract.json").read_text("utf-8")
)
KEYS = [
    "textPolicy",
    "reviewProtocol",
    "statementSemanticPolicy",
    "counterevidencePolicy",
    "reviewContractPolicy",
    "qualificationDraftPolicy",
]


def registered(source, purpose):
    key = stringify([purpose, *[source.get(k) for k in KEYS]])
    require(key in CONTRACT, "BOUND_MODEL_POLICY_NOT_REGISTERED")
    return copy.deepcopy(CONTRACT[key])


def context(source, work):
    bound_work.verify(source, work)
    fresh = bound_work.prepare(source)
    require(
        bound_hash(fresh["selections"]) == bound_hash(work["selections"])
        and bound_hash(fresh["scopes"]) == bound_hash(work["scopes"]),
        "BOUND_EVALUATION_PERMISSION_CHANGED",
    )
    if work["status"] in ("completed", "blocked"):
        return None
    task = next((t for t in work["tasks"] if t["status"] == "pending"), None)
    require(task is not None, "BOUND_EVALUATION_MISSING_TASK")
    assert task is not None
    kind = task["kind"]
    scope = next((s for s in work["scopes"] if s["id"] == task.get("scopeId")), None)
    question = next(
        (
            h
            for h in source["plan"]["hypotheses"]
            if scope and h["id"] == scope["hypothesisId"]
        ),
        None,
    )
    if kind == "draft":
        return draft_context(source, work, task, scope, question)
    if kind == "review":
        return review_context(source, work, task, scope, question)
    passed = compile.accepted(source, work)
    if kind in ("assess_scope", "review_gaps"):
        require(scope is not None, "BOUND_EVALUATION_TASK_SCOPE")
        return scope_context(source, work, task, scope, question, passed)
    require(kind == "aggregate", "BOUND_EVALUATION_TASK_KIND")
    if not passed:
        return None
    statuses = [
        {
            "hypothesisId": h["id"],
            "status": compile.hypothesis_status(source, work, h["id"], passed),
        }
        for h in source["plan"]["hypotheses"]
    ]
    unresolved = any(s["status"] in ("insufficient", "conflicted") for s in statuses)
    factual = any(s["role"] != "context" for s in passed)
    sufficiency = (
        ["partial", "insufficient"]
        if factual and unresolved
        else ["sufficient", "partial", "insufficient"]
        if factual
        else ["insufficient"]
    )
    opportunity = (
        ["uncertain"]
        if unresolved or not factual
        else ["uncertain", "unpromising"]
        if any(s["status"] == "refuted" for s in statuses)
        else ["uncertain", "promising"]
    )
    contract = registered(source, "research_v3_bound_aggregate")
    schema = contract["schema"]
    schema["fields"]["sufficiency"]["values"] = sufficiency
    schema["fields"]["opportunity"]["values"] = opportunity
    schema["fields"]["statementIds"].update(
        max=len(passed), item={"type": "enum", "values": [s["id"] for s in passed]}
    )
    payload = {
        "protocol": work["protocol"],
        **project(source["plan"], "objective targetUsers"),
        "allowed": {"sufficiency": sufficiency, "opportunity": opportunity},
        "statuses": statuses,
        "scopes": [
            {
                "hypothesisId": s["hypothesisId"],
                "market": s["market"],
                "unresolvedReasons": compile.reasons(s, source, work, passed),
            }
            for s in work["scopes"]
        ],
        "statements": [
            project(s, "id kind role text hypothesisId market qualifications")
            for s in passed
        ],
    }
    return {
        **contract,
        "purpose": "research_v3_bound_aggregate",
        "kind": kind,
        "payload": payload,
        "task": task,
        "policy": source.get("textPolicy"),
    }


def draft_context(source, work, task, scope, question):
    selections = [s for s in work["selections"] if s["ref"] in task["selectionRefs"]]
    require(
        scope
        and selections
        and len(selections) == len(task["selectionRefs"])
        and all(
            s["hypothesisId"] == scope["hypothesisId"]
            and market(s["market"]) == market(scope["market"])
            for s in selections
        ),
        "BOUND_EVALUATION_TASK_SCOPE",
    )
    contract = registered(source, "research_v3_bound_statements")
    registry = (
        qualifications.registry(selections)
        if work.get("statementSemanticPolicy")
        else None
    )
    choice = bool(work.get("qualificationDraftPolicy"))
    fields = contract["schema"]["fields"]["statements"]["item"]["fields"]
    fields["selectionRefs"]["item"]["values"] = [s["ref"] for s in selections]
    if choice:
        fields["optionalQualifications"]["item"]["fields"]["selectionRef"]["values"] = [
            s["ref"] for s in selections
        ]
    elif registry is not None:
        fields["qualificationRefs"]["item"] = (
            {"type": "enum", "values": [q["ref"] for q in registry]}
            if registry
            else {"type": "never"}
        )
    payload = {
        "protocol": work["protocol"],
        **project(contract, "textContract"),
        **project(source["plan"], "objective targetUsers"),
        "hypothesis": question,
        "market": scope["market"],
        "selections": selections,
    }
    if registry is not None:
        payload["statementSemanticPolicy"] = work["statementSemanticPolicy"]
        if choice:
            payload.update(
                qualificationDraftPolicy=work["qualificationDraftPolicy"],
                optionalQualificationCatalog=[
                    project(q, "selectionRef code scope text")
                    for q in registry
                    if q["code"] not in qualifications.MANDATORY
                ],
            )
        else:
            payload["qualificationRegistry"] = registry
    payload.update(
        **project(scope, "technicalFailures pendingReviews withheldOpposition"),
        corrections=[
            c
            for c in source.get("corrections", [])
            if isinstance(c, dict) and c.get("hypothesisId") == scope["hypothesisId"]
        ],
    )
    return {
        **contract,
        "purpose": "research_v3_bound_statements",
        "kind": "draft",
        "payload": payload,
        "task": task,
        "policy": source.get("textPolicy"),
    }


def can_decide(source, work, scope):
    if (
        scope["technicalFailures"]
        or scope["pendingReviews"]
        or scope["withheldOpposition"]
    ):
        return False
    if work.get("sufficiencyPolicy"):
        audit = coverage.scope_coverage(source["plan"], work, scope)["audit"]
        return (
            not audit["unrepresentedSelectionRefs"]
            and not audit["unresolvedStatementIds"]
        )
    statements = [
        s
        for s in work["statements"]
        if s["hypothesisId"] == scope["hypothesisId"]
        and market(s["market"]) == market(scope["market"])
    ]
    return all(
        next(
            (r["status"] for r in work["reviews"] if r["statementId"] == s["id"]), None
        )
        == "pass"
        for s in statements
    ) and all(
        any(ref in s["selectionRefs"] for s in statements)
        for ref in scope["selectionRefs"]
    )


def scope_gaps(source, scope):
    return [
        g
        for g in source.get("gaps", list(initial_gaps(source["plan"])))
        if g["hypothesisId"] == scope["hypothesisId"]
        and market(g) == market(scope["market"])
    ]


def scope_context(source, work, task, scope, question, passed):
    statements = [
        s
        for s in passed
        if s["hypothesisId"] == scope["hypothesisId"]
        and market(s["market"]) == market(scope["market"])
    ]
    factual = [s for s in statements if s["role"] != "context"]
    gaps = scope_gaps(source, scope)
    assessment = next(
        (a for a in work["scopeAssessments"] if a["scopeId"] == scope["id"]), None
    )
    if task["kind"] == "assess_scope" and not factual:
        return None
    if task["kind"] == "review_gaps":
        require(assessment is not None, "BOUND_EVALUATION_MISSING_SCOPE_ASSESSMENT")
        assert assessment is not None
        if assessment["status"] == "insufficient" and all(
            g["status"] != "answered" for g in assessment["gaps"]
        ):
            return None
    purpose = (
        "research_v3_bound_scope"
        if task["kind"] == "assess_scope"
        else "research_v3_bound_gap_verification"
    )
    contract = registered(source, purpose)
    schema = contract["schema"]
    schema["fields"]["gaps"]["length"] = len(gaps)
    schema["fields"]["gaps"]["item"]["fields"]["gapId"] = (
        {"type": "enum", "values": [g["id"] for g in gaps]}
        if gaps
        else {"type": "never"}
    )
    if task["kind"] == "assess_scope":
        refs = {
            "type": "array",
            "item": {"type": "enum", "values": [s["id"] for s in factual]},
            "max": len(factual),
        }
        schema["fields"]["statementIds"] = copy.deepcopy(refs)
        schema["fields"]["gaps"]["item"]["fields"]["statementIds"] = copy.deepcopy(refs)
    payload = {
        "protocol": work["protocol"],
        **project(source["plan"], "objective targetUsers"),
        "hypothesis": question,
        "market": scope["market"],
        **(
            {"allowedDefiniteStatus": can_decide(source, work, scope)}
            if task["kind"] == "assess_scope"
            else {"proposed": assessment}
        ),
        "gaps": [
            {
                "gapId": g["id"],
                "kind": g["kind"],
                "question": g["question"],
                "expectedInformation": g["expectedInformation"],
            }
            for g in gaps
        ],
        "statements": [
            {
                **project(s, "id kind role text qualifications"),
                "originals": [
                    {
                        "selectionRef": b["ref"],
                        "quote": b["quote"],
                        "source": b["source"],
                        **(
                            {
                                "paymentVerified": any(
                                    e["id"] == b["evidenceId"]
                                    and (e.get("metadata") or {}).get("paymentVerified")
                                    is True
                                    for e in source["evidence"]
                                )
                            }
                            if task["kind"] == "assess_scope"
                            else {}
                        ),
                    }
                    for b in s["bindings"]
                ],
            }
            for s in (factual if task["kind"] == "assess_scope" else statements)
        ],
    }
    return {
        **contract,
        "purpose": purpose,
        "kind": task["kind"],
        "payload": payload,
        "task": task,
        "policy": source.get("textPolicy"),
        "scope": scope,
        "source": source,
        "work": work,
    }


def review_context(source, work, task, scope, question):
    statements = [s for s in work["statements"] if s["id"] in task["statementIds"]]
    require(
        scope
        and statements
        and len(statements) == len(task["statementIds"])
        and len(statements) <= 6
        and all(
            s["hypothesisId"] == scope["hypothesisId"]
            and market(s["market"]) == market(scope["market"])
            for s in statements
        ),
        "BOUND_EVALUATION_TASK_SCOPE",
    )
    require(
        work.get("reviewProtocol") == "locator-v2", "BOUND_MODEL_POLICY_NOT_REGISTERED"
    )
    selections = [s for s in work["selections"] if s["ref"] in scope["selectionRefs"]]
    policy = {
        **project(work, bound_work.POLICY_KEYS),
        "reviewProtocol": "locator-v2",
        "hypothesis": question,
        "market": scope["market"],
        "selections": selections,
    }
    units = [locators.register(s, i) for i, s in enumerate(statements)]
    for statement in statements:
        reviews.statement(statement, policy)
    contract = registered(source, "research_v3_bound_statement_review")
    contract["schema"]["fields"]["checks"]["length"] = len(units)
    payload = {
        "protocol": "bound-statement-locators-v2",
        **project(source["plan"], "objective targetUsers"),
        "hypothesis": question,
        "market": scope["market"],
        "technicalFailures": scope["technicalFailures"],
        "audiencePolicy": source.get("audiencePolicy", "proposition-audience-v2"),
        "units": [
            {
                "statementRef": u["statementRef"],
                "fragments": u["fragments"],
                "originals": u["originals"],
                **project(u, "qualifications"),
                **project(s, "kind role"),
            }
            for u, s in zip(units, statements, strict=True)
        ],
        "counterevidence": reviews.opposing(
            {"hypothesisId": question["id"], "market": scope["market"]}, selections
        )
        if work.get("counterevidencePolicy")
        else [
            {
                **project(s, "role sourceRef source"),
                "exactQuote": s["quote"],
                "context": s["context"],
            }
            for s in selections
            if s["role"] == "oppose"
        ],
        **project(work, "counterevidencePolicy statementSemanticPolicy"),
    }
    if work.get("reviewContractPolicy"):
        response_contract = contract["responseContract"]
        response_contract["root"]["checks"]["exactLength"] = len(units)
        response_contract["coverage"] = [
            {
                "statementRef": u["statementRef"],
                "fragmentRefs": [f["fragmentRef"] for f in u["fragments"]],
                **(
                    {
                        "qualificationRefs": [
                            q["qualificationRef"] for q in u.get("qualifications", [])
                        ]
                    }
                    if work.get("statementSemanticPolicy")
                    else {}
                ),
            }
            for u in units
        ]
        payload.update(
            reviewContractPolicy=work["reviewContractPolicy"],
            responseContract=response_contract,
        )
    payload["evidenceBoundary"] = (
        "Only this unit's registered quoteRefs are proof anchors. No context, other unit, counterevidence or identifier becomes an extra chosen original. All statement fragments must be reviewed; the server alone restores exact bytes and identities."
    )
    require(
        experiment_model.utf8_size(stringify(payload)) <= 512 * 1024,
        "BOUND_REVIEW_BATCH_PAYLOAD_LIMIT",
    )
    return {
        **contract,
        "purpose": "research_v3_bound_statement_review",
        "kind": "review",
        "payload": payload,
        "task": task,
        "policy": source.get("textPolicy"),
        "reviewPolicy": policy,
        "units": units,
        "statements": statements,
    }


def request(model, ctx):
    return experiment_model.request(
        model, ctx["payload"], ctx["policy"], system=ctx["system"]
    )


def refinements(ctx, value, path):
    kind = ctx["kind"]
    if kind == "aggregate":
        return (
            [{"code": "custom", "path": path}]
            if path == ["statementIds"] and len(set(value)) != len(value)
            else []
        )
    if kind == "assess_scope" and path and path[-1] == "statementIds":
        return (
            [{"code": "custom", "path": path}] if len(set(value)) != len(value) else []
        )
    if path:
        return []
    if kind == "draft":
        return draft_refinements(ctx, value)
    if kind == "review":
        issues: list[dict[str, Any]] = []
        if len({c["statementRef"] for c in value["checks"]}) != len(ctx["units"]):
            issues.append({"code": "custom", "path": ["checks"]})
        for i, check in enumerate(value["checks"]):
            try:
                unit = next(
                    u
                    for u in ctx["units"]
                    if u["statementRef"] == check["statementRef"]
                )
                statement = next(
                    s for s in ctx["statements"] if s["id"] == unit["statementId"]
                )
                locators.normalize(statement, unit, check)
                qualifications.checks(
                    statement,
                    unit,
                    check.get("qualificationChecks"),
                    ctx["reviewPolicy"].get("statementSemanticPolicy"),
                )
                if ctx["reviewPolicy"].get("counterevidencePolicy"):
                    reviews.omission(
                        statement, unit, check, ctx["reviewPolicy"]["selections"]
                    )
            except (ResearchError, StopIteration):
                issues.append({"code": "custom", "path": ["checks", i]})
        return issues
    return scope_refinements(ctx, value)


def draft_refinements(ctx, value):
    issues, seen = [], set()
    selections = ctx["payload"]["selections"]
    choice = bool(ctx["payload"].get("qualificationDraftPolicy"))
    for i, s in enumerate(value["statements"]):
        if not js_trim(s["text"]) or re.search(
            r"\[(?:evidence|hypothesis|market|gap):[^\]]*\]", s["text"]
        ):
            issues.append({"code": "custom", "path": ["statements", i, "text"]})
        if len(set(s["selectionRefs"])) != len(s["selectionRefs"]) or any(
            next((b["role"] for b in selections if b["ref"] == ref), None) != s["role"]
            for ref in s["selectionRefs"]
        ):
            issues.append(
                {"code": "custom", "path": ["statements", i, "selectionRefs"]}
            )
        if choice:
            seen_choices = set()
            for j, c in enumerate(s["optionalQualifications"]):
                if c["selectionRef"] not in s["selectionRefs"] or not any(
                    q["selectionRef"] == c["selectionRef"] and q["code"] == c["code"]
                    for q in ctx["payload"]["optionalQualificationCatalog"]
                ):
                    issues.append(
                        {
                            "code": "custom",
                            "path": ["statements", i, "optionalQualifications", j],
                        }
                    )
                identity = stringify(c)
                if identity in seen_choices:
                    issues.append(
                        {
                            "code": "custom",
                            "path": ["statements", i, "optionalQualifications", j],
                        }
                    )
                seen_choices.add(identity)
        elif ctx["payload"].get("statementSemanticPolicy"):
            try:
                qualifications.materialize(
                    [b for b in selections if b["ref"] in s["selectionRefs"]],
                    s.get("qualificationRefs", []),
                )
            except ResearchError:
                issues.append(
                    {"code": "custom", "path": ["statements", i, "qualificationRefs"]}
                )
        identity = bound_hash(s)
        if identity in seen:
            issues.append({"code": "custom", "path": ["statements", i]})
        seen.add(identity)
    return issues


def scope_refinements(ctx, value):
    issues: list[dict[str, Any]] = []
    payload = ctx["payload"]
    if len({g["gapId"] for g in value["gaps"]}) != len(payload["gaps"]):
        issues.append(
            {
                "code": "custom",
                "path": ["gaps"] if ctx["kind"] == "assess_scope" else [],
            }
        )
    if ctx["kind"] == "review_gaps":
        proposed = payload["proposed"]
        if value["hypothesisResolved"] and proposed["status"] == "insufficient":
            issues.append({"code": "custom", "path": ["hypothesisResolved"]})
        for i, g in enumerate(value["gaps"]):
            if (
                g["resolved"]
                and next(
                    p["status"] for p in proposed["gaps"] if p["gapId"] == g["gapId"]
                )
                != "answered"
            ):
                issues.append({"code": "custom", "path": ["gaps", i, "resolved"]})
        return issues
    allowed = payload["allowedDefiniteStatus"]
    if value["status"] != "insufficient" and (not allowed or not value["statementIds"]):
        issues.append({"code": "custom", "path": ["status"]})
    factual = [
        s
        for s in ctx["work"]["statements"]
        if s["id"] in {p["id"] for p in payload["statements"]}
    ]
    chosen = [s for s in factual if s["id"] in value["statementIds"]]
    for status, role in (("supported", "support"), ("refuted", "oppose")):
        if value["status"] == status and (
            any(s["role"] != role for s in chosen)
            or guardrails.independent_count(
                [
                    e
                    for e in ctx["source"]["evidence"]
                    if any(
                        b["evidenceId"] == e["id"]
                        for s in chosen
                        for b in s["bindings"]
                    )
                ]
            )
            < 2
        ):
            issues.append({"code": "custom", "path": ["status"]})
    if value["status"] == "conflicted" and (
        not any(s["role"] == "support" for s in chosen)
        or not any(s["role"] == "oppose" for s in chosen)
    ):
        issues.append({"code": "custom", "path": ["status"]})
    for i, g in enumerate(value["gaps"]):
        if g["status"] != "answered":
            continue
        if not allowed or not g["statementIds"]:
            issues.append({"code": "custom", "path": ["gaps", i, "status"]})
        if next(
            gap["kind"] for gap in payload["gaps"] if gap["gapId"] == g["gapId"]
        ) == "payment_behavior" and not any(
            s["id"] in g["statementIds"]
            and any(o["paymentVerified"] for o in s["originals"])
            for s in payload["statements"]
        ):
            issues.append({"code": "custom", "path": ["gaps", i, "status"]})
    return issues
