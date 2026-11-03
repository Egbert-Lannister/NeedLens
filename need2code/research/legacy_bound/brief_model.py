"""Original evidence-scope-v2 decision synthesis and independent review."""

import copy
import json
import re
from importlib.resources import files

from ada_url import URL

from ..identity import bound_hash, stringify
from ..persistence import ResearchError
from . import brief, experiment_model
from .common import market, require
from .experiment_model import project

CONTRACT = json.loads(
    files(__package__).joinpath("brief_model_contract.json").read_text("utf-8")
)
SYNTHESIS = "evidence-scope-v2"


def context(source, content=None):
    plan, evaluation, evidence = (source[k] for k in ("plan", "evaluation", "evidence"))
    basis = brief.basis(plan, evaluation, evidence)
    source_statements = [
        {
            **project(s, "id hypothesisId market kind role text"),
            "qualifications": s.get("qualifications", []),
            "originals": [
                project(b, "evidenceId quote context source") for b in s["bindings"]
            ],
        }
        for s in basis["statements"]
    ]
    scope = project(plan, "objective targetUsers hypotheses markets")
    seal = evaluation["boundEvaluation"]
    scopes = []
    for item in seal.get("scopes", []):

        def matches(s, item=item):
            return s["hypothesisId"] == item["hypothesisId"] and market(
                s["market"]
            ) == market(item["market"])

        candidates = [s for s in seal["statements"] if matches(s)]
        accepted = [s for s in basis["statements"] if matches(s)]
        represented = {ref for s in accepted for ref in s["selectionRefs"]}
        audit = next(
            (a for a in seal.get("sufficiencyAudit", []) if a["scopeId"] == item["id"]),
            None,
        )
        scopes.append(
            {
                "scopeId": item["id"],
                **project(item, "hypothesisId market"),
                "acceptedStatementIds": [s["id"] for s in accepted],
                "registeredCandidateCount": len(candidates),
                "reviewRecordCount": sum(
                    any(r["statementId"] == s["id"] for r in seal["reviews"])
                    for s in candidates
                ),
                "notPassedCandidateCount": len(candidates) - len(accepted),
                "unrepresentedSelectionCount": sum(
                    ref not in represented for ref in item["selectionRefs"]
                ),
                **(
                    {"unresolvedStatementCount": len(audit["unresolvedStatementIds"])}
                    if audit
                    else {}
                ),
                **project(item, "pendingReviews technicalFailures withheldOpposition"),
            }
        )
    assessment = {
        "evaluationHash": basis["evaluationHash"],
        **project(evaluation, "sufficiency opportunity"),
        "hypotheses": [
            {**project(h, "hypothesisId status"), "gaps": h.get("gaps") or []}
            for h in evaluation["hypotheses"]
        ],
        **project(evaluation, "needsUserEvidence needsPublicEvidence"),
        "scopes": scopes,
    }
    payload = {"protocol": "decision-brief-v1", "frame": basis["frame"], "scope": scope}
    if content is not None:
        check_content(content, evaluation, basis)
        payload.update(
            content=content,
            fragments=brief.fragments(content),
            globalChecks=list(brief.GLOBAL),
        )
    payload.update(
        sourceStatements=source_statements,
        synthesisRevision=SYNTHESIS,
        assessment=assessment,
        sourceLimitations=basis["sourceLimitations"],
    )
    purpose = (
        "research_decision_brief_review"
        if content is not None
        else "research_decision_brief"
    )
    contract = copy.deepcopy(CONTRACT[purpose])
    if content is not None:
        contract["schema"]["fields"]["checks"]["length"] = len(
            brief.fragments(content)
        ) + len(brief.GLOBAL)
    return {
        **contract,
        "purpose": purpose,
        "payload": payload,
        "policy": source.get("textPolicy"),
        "basis": basis,
    }


def check_content(content, evaluation, basis):
    content = brief.content_schema(content)
    registered = {s["id"]: s for s in basis["statements"]}
    options = {option["id"]: option for option in basis["frame"]["options"]}
    selected = options.get(content["recommendation"]["optionId"])
    require(
        selected is not None
        and all(
            c["optionId"] in options for c in content["nextStep"]["changeConditions"]
        ),
        "DECISION_BRIEF_UNKNOWN_OPTION",
    )
    assert selected is not None
    used = list(
        dict.fromkeys(
            ref for f in brief.fragments(content) for ref in f["statementIds"]
        )
    )
    require(set(used) <= registered.keys(), "DECISION_BRIEF_UNREVIEWED_REFERENCE")
    require(
        selected["action"] != "build"
        or evaluation["sufficiency"] == "sufficient"
        and evaluation["opportunity"] == "promising"
        and any(
            registered[r]["role"] == "support"
            for r in content["recommendation"]["statementIds"]
        ),
        "DECISION_BRIEF_BUILD_NOT_AUTHORIZED",
    )
    require(
        not basis["statements"] or content["recommendation"]["statementIds"],
        "DECISION_BRIEF_RECOMMENDATION_WITHOUT_BASIS",
    )
    require(
        basis["statements"] or selected["action"] not in ("prototype", "build"),
        "DECISION_BRIEF_NO_PRODUCT_BASIS",
    )
    opposition = [s["id"] for s in basis["statements"] if s["role"] == "oppose"]
    discussed = set(
        content["recommendation"]["statementIds"]
        + [
            r
            for item in content["findings"] + content["alternatives"]
            for r in item["statementIds"]
        ]
    )
    require(set(opposition) <= discussed, "DECISION_BRIEF_COUNTEREVIDENCE_OMITTED")
    require(
        not basis["sourceLimitations"] or content["unknowns"] or content["limitations"],
        "DECISION_BRIEF_LIMITATIONS_OMITTED",
    )
    return used, opposition


def refinements(ctx, value, path):
    if path or ctx["purpose"] != "research_decision_brief_review":
        return []
    ids = [f["id"] for f in ctx["payload"]["fragments"]] + list(brief.GLOBAL)
    return (
        []
        if len({c["id"] for c in value["checks"]}) == len(ids)
        and all(c["id"] in ids for c in value["checks"])
        else [{"code": "custom", "path": []}]
    )


def bind(source, content, checks, model, now):
    basis = brief.basis(source["plan"], source["evaluation"], source["evidence"])
    used, opposition = check_content(content, source["evaluation"], basis)
    require(
        all(c["verdict"] == "bounded" for c in checks), "DECISION_BRIEF_REVIEW_REJECTED"
    )
    result = {
        "protocol": "decision-brief-v1",
        "inputHash": basis["inputHash"],
        "evaluationHash": basis["evaluationHash"],
        "frame": basis["frame"],
        "content": content,
        "basisStatementIds": used,
        "counterEvidenceStatementIds": opposition,
        "sourceLimitations": basis["sourceLimitations"],
        "review": {
            "status": "pass",
            "reviewer": "model",
            "humanReview": False,
            "model": model,
            "inputHash": basis["inputHash"],
            "contentHash": bound_hash(content),
            "checks": checks,
        },
        "generatedAt": now,
    }
    brief.verify(result, source["plan"], source["evaluation"], source["evidence"])
    return result


def sequence(work):
    from ..legacy_experiment_execution import InvalidResponse

    if work["context"] is None:
        return None
    source, content = work["source"], None
    for phase in range(2):
        ctx = context(source, content)
        request = experiment_model.request(
            work["target"]["model"], ctx["payload"], ctx["policy"], system=ctx["system"]
        )
        for ordinal in range(2):
            value = yield {
                "purpose": ctx["purpose"],
                "request": request,
                "validation": {
                    "schema": ctx["schema"],
                    "strict_keys": True,
                    "refine_node": lambda value, path, ctx=ctx: refinements(
                        ctx, value, path
                    ),
                },
            }
            if not isinstance(value, InvalidResponse):
                break
            if ordinal or value.diagnostic["finishReason"] == "content_filter":
                raise ResearchError("DECISION_BRIEF_INVALID_STRUCTURE", 422)
            request = {
                **request,
                "messages": [
                    request["messages"][0],
                    {
                        "role": "user",
                        "content": stringify(
                            experiment_model.repair_input(
                                ctx["payload"], value.response, value.diagnostic
                            )
                        ),
                    },
                ],
            }
        if phase == 0:
            content = value
            check_content(content, source["evaluation"], ctx["basis"])
        else:
            require(
                all(c["verdict"] == "bounded" for c in value["checks"]),
                "DECISION_BRIEF_REVIEW_REJECTED",
            )
            return {"content": content, "checks": value["checks"]}


def literal(value):
    return re.sub(
        r"([\\`*_{}\[\]()#+.!|~\-])",
        r"\\\1",
        value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"),
    )


def source_link(value):
    try:
        url = URL(value)
        if url.protocol in ("http:", "https:"):
            return (
                "[原文来源](" + url.href.replace("(", "%28").replace(")", "%29") + ")"
            )
    except ValueError:
        pass
    return literal(value)


def render(value, source):
    brief.verify(value, source["plan"], source["evaluation"], source["evidence"])
    c = value["content"]
    options = {o["id"]: o["label"] for o in value["frame"]["options"]}

    def refs(ids):
        return (
            "依据：" + "、".join(map(literal, ids)) if ids else "尚待验证的解释或问题"
        )

    parts = [
        "# 判断简报",
        literal(value["frame"]["question"]),
        "当前建议：**" + literal(c["recommendation"]["headline"]) + "**",
        "选择：" + literal(options[c["recommendation"]["optionId"]]),
        "综合判断（推断）：" + literal(c["recommendation"]["rationale"]),
        refs(c["recommendation"]["statementIds"]),
        "研究范围：" + literal(value["frame"]["scope"]),
        "投入边界：" + literal(value["frame"]["investmentLimit"]),
        "## 关键发现及其影响",
    ]
    for item in c["findings"]:
        parts.extend(
            [
                "### " + literal(item["title"]),
                "判断含义（推断）：" + literal(item["implication"]),
                refs(item["statementIds"]),
            ]
        )
    parts.append("## 其他解释与现有办法")
    for item in c["alternatives"]:
        parts.extend(
            [
                literal(item["explanation"]),
                "对决定的影响（推断）：" + literal(item["implication"]),
                refs(item["statementIds"]),
            ]
        )
    parts.append("## 关键未知")
    for item in c["unknowns"]:
        parts.extend(
            [
                "### " + literal(item["question"]),
                "为什么影响选择：" + literal(item["decisionImpact"]),
                "取证方法：" + item["method"],
                refs(item["statementIds"]),
            ]
        )
    step = c["nextStep"]
    parts.extend(
        [
            "## 下一步验证建议（尚未执行）",
            literal(step["title"]),
            "所需材料：",
            *["- " + literal(t) for t in step["materials"]],
            "步骤：",
            *[f"{i + 1}. " + literal(t) for i, t in enumerate(step["steps"])],
            "观察记录：",
            *["- " + literal(t) for t in step["observations"]],
            "改变决定的条件（提案）：",
            *[
                "- " + literal(t["condition"]) + " → " + literal(options[t["optionId"]])
                for t in step["changeConditions"]
            ],
            "## 适用限制",
            *["- " + literal(t) for t in c["limitations"]],
            "## 已核验的原文表述",
            "模型核验不等于人工验收或原始事件已被独立核实；引用沿用原有角色和范围。",
        ]
    )
    statements = {
        s["id"]: s for s in source["evaluation"]["boundEvaluation"]["statements"]
    }
    for id in dict.fromkeys(
        value["basisStatementIds"] + value["counterEvidenceStatementIds"]
    ):
        s = statements[id]
        parts.extend(
            [
                "### " + literal(id) + " · " + s["role"] + " · " + s["kind"],
                literal(s["text"]),
                *[
                    "证据用途限制：" + literal(q["text"])
                    for q in s.get("qualifications", [])
                ],
            ]
        )
        for binding in s["bindings"]:
            parts.append(
                "> "
                + literal(binding["quote"]).replace("\n", "\n> ")
                + "\n\n来源："
                + source_link(binding["source"]["url"])
                + "；发表时间："
                + literal(binding["source"].get("publishedAt") or "未知")
                + "；语言："
                + literal(binding["source"]["language"])
            )
    parts.extend(
        [
            "## 上游研究限制（保留原文）",
            *["- " + literal(t) for t in value["sourceLimitations"]],
        ]
    )
    return "\n\n".join(parts)
