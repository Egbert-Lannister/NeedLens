"""Confirmed-scope dependency census and explicit historical reuse receipts."""

import copy
from typing import Any

from need2code.collation import key as collation_key

from ..approval import gaps as initial_gaps
from ..identity import UNDEFINED, bound_hash, stringify
from . import analysis_scope, coverage, evaluation, locators, qualifications, reviews
from .common import digest, market, require
from .experiment_model import project

POLICY = "confirmed-scope-reuse-v1"


def canonical(value):
    if isinstance(value, list):
        return [canonical(v) for v in value]
    if isinstance(value, dict):
        return {
            key: canonical(value[key])
            for key in sorted(value, key=collation_key)
            if value[key] is not UNDEFINED
        }
    return value


def hashed(value):
    return bound_hash(canonical(value))


def ordered(values):
    return sorted(
        (canonical(value) for value in values),
        key=lambda v: collation_key(stringify(v)),
    )


def source_identity(record):
    metadata = {
        key: value
        for key, value in (record.get("metadata") or {}).items()
        if key != "researchAnalysisV1"
    }
    return hashed(
        {
            **{
                key: value
                for key, value in record.items()
                if key not in ("id", "metadata")
            },
            "metadata": metadata,
        }
    )


def remap(value, mapping, field=None):
    if isinstance(value, str):
        return (
            mapping.get(value, value)
            if field in ("evidenceId", "evidenceIds")
            else value
        )
    if isinstance(value, list):
        return [remap(v, mapping, field) for v in value]
    if isinstance(value, dict):
        return {key: remap(v, mapping, key) for key, v in value.items()}
    return value


def dependency_context(source, scopes):
    identities = {e["id"]: source_identity(e) for e in source["evidence"]}
    done = set(source.get("processedKeys") or [])
    censuses: dict[tuple[str, str], Any] = {
        (scope["hypothesisId"], market(scope["market"])): {
            "complete": isinstance(source.get("processedKeys"), list),
            "entries": [],
        }
        for scope in scopes
    }
    inputs = {
        "userId": source["userId"],
        "runId": source["reviewScope"]["runId"],
        "revision": source["reviewScope"]["revision"],
        **project(source, "plan evidence corrections"),
        "hypothesisIds": list(dict.fromkeys(s["hypothesisId"] for s in scopes)),
    }
    discovered = set()
    originals = analysis_scope.chunks(source["evidence"])
    for hypothesis in source["plan"]["hypotheses"]:
        if hypothesis["id"] not in inputs["hypothesisIds"]:
            continue
        for chunk in originals:
            work = analysis_scope.work_for(inputs, chunk, hypothesis["id"])
            if work is None:
                continue
            require(work["key"] not in discovered, "BOUND_REUSE_ANALYSIS_LOOP")
            discovered.add(work["key"])
            census = censuses.get((work["hypothesisId"], market(work)))
            if census is None:
                continue
            registry = (chunk["record"].get("metadata") or {}).get(
                "researchAnalysisV1"
            ) or {}
            registration = next(
                (
                    r
                    for r in registry.get("registrations", [])
                    if r["key"] == work["key"]
                    and r["sourceDigest"] == work["sourceDigest"]
                    and r["planDigest"] == work["planDigest"]
                ),
                None,
            )
            valid = work["key"] in done and registration is not None
            census["complete"] = census["complete"] and valid
            census["entries"].append(
                {
                    "source": identities[chunk["record"]["id"]],
                    "chunk": chunk["key"][len(chunk["record"]["id"]) :],
                    "text": chunk["text"],
                    "complete": valid,
                    **(
                        project(registration, "outcome claimCount")
                        if registration
                        else {}
                    ),
                }
            )
    for census in censuses.values():
        census["entries"] = ordered(census["entries"])
    return identities, censuses


def dependency(source, scope, context):
    identities, censuses = context
    analysis = censuses[(scope["hypothesisId"], market(scope["market"]))]
    claims = [
        c
        for c in source["claims"]
        if c["hypothesisId"] == scope["hypothesisId"]
        and market(c) == market(scope["market"])
    ]
    evidence = [
        e
        for e in source["evidence"]
        if scope["hypothesisId"] in e["hypothesisIds"]
        and e["language"] == scope["market"]["language"]
        or any(e["id"] in c["evidenceIds"] for c in claims)
    ]
    gaps = [
        {key: value for key, value in g.items() if key not in ("status", "limitation")}
        for g in source.get("gaps", list(initial_gaps(source["plan"])))
        if g["hypothesisId"] == scope["hypothesisId"]
        and market(g) == market(scope["market"])
    ]
    normalized = [
        remap({key: value for key, value in claim.items() if key != "id"}, identities)
        for claim in claims
    ]
    corrections = [
        c
        for c in source.get("corrections", [])
        if isinstance(c, dict) and c.get("hypothesisId") == scope["hypothesisId"]
    ]
    plan = source["plan"]
    dependencies = {
        "protocol": POLICY,
        "owner": source["userId"],
        "runId": source["reviewScope"]["runId"],
        **project(plan, "objective targetUsers"),
        "hypothesis": next(
            h for h in plan["hypotheses"] if h["id"] == scope["hypothesisId"]
        ),
        "market": scope["market"],
        "approvedMarkets": plan["markets"],
        "sourceIds": ordered(plan["sourceIds"]),
        "assumptions": plan["assumptions"],
        "reviewProtocol": source.get("reviewProtocol") or "legacy-v1",
        **project(
            source,
            "audiencePolicy scopeReusePolicy sufficiencyPolicy textPolicy reviewFailurePolicy citationRolePolicy counterevidencePolicy reportPresentationPolicy statementSemanticPolicy reviewContractPolicy qualificationDraftPolicy",
        ),
        "evidence": ordered(identities[e["id"]] for e in evidence),
        "analysis": analysis["entries"],
        "claims": ordered(normalized),
        "corrections": ordered(remap(c, identities) for c in corrections),
        "gaps": ordered(gaps),
        "sourceStatuses": ordered(source.get("sourceStatuses") or []),
        **project(scope, "technicalFailures pendingReviews withheldOpposition"),
    }
    return {
        "analysisComplete": analysis["complete"],
        "dependencyHash": hashed(dependencies),
    }


def selection_identity(selection):
    return hashed(
        {
            key: value
            for key, value in selection.items()
            if key not in ("ref", "evidenceId")
        }
    )


def apply(source, work):
    if not source.get("scopeReusePolicy"):
        return work
    require(source["scopeReusePolicy"] == POLICY, "BOUND_REUSE_POLICY_INVALID")
    context = dependency_context(source, work["scopes"])
    work["scopeReusePolicy"] = POLICY
    work["scopeReceipts"] = [
        {
            "protocol": POLICY,
            "scopeId": scope["id"],
            **dependency(source, scope, context),
            "ownerId": source["userId"],
            **source["reviewScope"],
        }
        for scope in work["scopes"]
    ]
    base = source.get("reuseParent")
    if not base:
        return work
    require(
        base["ownerId"] == source["userId"]
        and base["runId"] == source["reviewScope"]["runId"]
        and base["revision"] + 1 == source["reviewScope"]["revision"]
        and base["snapshotId"]
        and digest(base["snapshotHash"]),
        "BOUND_REUSE_PARENT_SCOPE",
    )
    evaluation.verify(base["evaluation"], base["plan"], base["evidence"])
    seal = base["evaluation"]["boundEvaluation"]
    policies = [
        "scopeReusePolicy",
        "reviewProtocol",
        "audiencePolicy",
        "sufficiencyPolicy",
        "textPolicy",
        "reviewFailurePolicy",
        "citationRolePolicy",
        "counterevidencePolicy",
        "reportPresentationPolicy",
        "statementSemanticPolicy",
        "reviewContractPolicy",
        "qualificationDraftPolicy",
    ]
    if any(seal.get(key) != work.get(key) for key in policies):
        return work
    coverage.receipts(seal, base["plan"])
    mapping = {m["from"]: m["to"] for m in base["evidenceIdMap"]}
    require(
        len(mapping) == len(base["evidenceIdMap"]) == len(set(mapping.values()))
        and all(e["id"] in mapping for e in base["evidence"]),
        "BOUND_REUSE_EVIDENCE_MAP",
    )
    for scope in work["scopes"]:
        receipt = next(r for r in work["scopeReceipts"] if r["scopeId"] == scope["id"])
        parent_scope = next(
            (
                s
                for s in seal["scopes"]
                if s["hypothesisId"] == scope["hypothesisId"]
                and market(s["market"]) == market(scope["market"])
            ),
            None,
        )
        prior = next(
            (
                r
                for r in seal["scopeReceipts"]
                if parent_scope and r["scopeId"] == parent_scope["id"]
            ),
            None,
        )
        if (
            scope["hypothesisId"] in source.get("dirtyHypothesisIds", [])
            or not receipt["analysisComplete"]
            or not prior
            or not prior["analysisComplete"]
            or prior["ownerId"] != source["userId"]
            or prior["runId"] != base["runId"]
            or prior["revision"] != base["revision"]
            or prior["dependencyHash"] != receipt["dependencyHash"]
            or scope["pendingReviews"]
            or scope["technicalFailures"]
            or scope["withheldOpposition"]
        ):
            continue
        assert parent_scope is not None
        old_selections = [
            s for s in seal["selections"] if s["ref"] in parent_scope["selectionRefs"]
        ]
        current = [s for s in work["selections"] if s["ref"] in scope["selectionRefs"]]
        refs = {}
        for old in old_selections:
            matches = [
                s
                for s in current
                if s["evidenceId"] == mapping.get(old["evidenceId"])
                and selection_identity(s) == selection_identity(old)
            ]
            if len(matches) == 1:
                refs[old["ref"]] = matches[0]
        if len(refs) != len(old_selections) or len(
            {s["ref"] for s in refs.values()}
        ) != len(current):
            continue
        old_statements = [
            s
            for s in seal["statements"]
            if s["hypothesisId"] == scope["hypothesisId"]
            and market(s["market"]) == market(scope["market"])
        ]
        assessment = next(
            (a for a in seal["scopeAssessments"] if a["scopeId"] == parent_scope["id"]),
            None,
        )
        gap_review = next(
            (a for a in seal["gapReviews"] if a["scopeId"] == parent_scope["id"]), None
        )
        if (
            not assessment
            or not gap_review
            or any(
                next(
                    (
                        r["status"]
                        for r in seal["reviews"]
                        if r["statementId"] == s["id"]
                    ),
                    None,
                )
                == "failed"
                for s in old_statements
            )
        ):
            continue
        origin = {
            **project(base, "snapshotId snapshotHash revision"),
            "compileHash": seal["compileHash"],
            "scopeId": parent_scope["id"],
        }
        statement_ids = {}
        hypothesis = next(
            h for h in source["plan"]["hypotheses"] if h["id"] == scope["hypothesisId"]
        )
        for old in old_statements:
            old_review = next(
                r for r in seal["reviews"] if r["statementId"] == old["id"]
            )
            reviews.verify(old, old_review, {**seal, "hypothesis": hypothesis})
            require(
                all(b["ref"] in refs for b in old["bindings"]),
                "BOUND_REUSE_STATEMENT_REFERENCE",
            )
            bindings = [refs[b["ref"]] for b in old["bindings"]]
            new = {
                **old,
                "id": "br-" + hashed([source["reviewScope"], origin, old["id"]])[:32],
                "bindings": bindings,
                "selectionRefs": [b["ref"] for b in bindings],
                **(
                    {"qualifications": qualifications.remap(old, bindings)}
                    if "qualifications" in old
                    else {}
                ),
            }
            statement_ids[old["id"]] = new["id"]
            original_statement = old_review.get("reuse", {}).get(
                "originalStatement", old
            )
            original_review = coverage.original_review(old_review)
            body = {
                "protocol": "confirmed-scope-review-reuse-v1",
                "scopeDependencyHash": receipt["dependencyHash"],
                "source": origin,
                "originalStatement": original_statement,
                "originalReview": original_review,
                "selectionMapping": [
                    {"from": b["ref"], "to": bindings[i]["ref"]}
                    for i, b in enumerate(original_statement["bindings"])
                ],
            }
            review = {
                **locators.identity(new),
                **project(original_review, "status reason limitations"),
                "reuse": {**body, "receiptHash": hashed(body)},
            }
            reviews.verify(new, review, {**work, "hypothesis": hypothesis})
            work["statements"].append(new)
            work["reviews"].append(review)

        def ids(values, statement_ids=statement_ids):
            require(
                all(value in statement_ids for value in values),
                "BOUND_REUSE_ASSESSMENT_REFERENCE",
            )
            return [statement_ids[value] for value in values]

        work["scopeAssessments"].append(
            {
                **assessment,
                "scopeId": scope["id"],
                "statementIds": ids(assessment["statementIds"]),
                "gaps": [
                    {**g, "statementIds": ids(g["statementIds"])}
                    for g in assessment["gaps"]
                ],
            }
        )
        work["gapReviews"].append({**gap_review, "scopeId": scope["id"]})
        receipt["reusedFrom"] = {**origin, "dependencyHash": prior["dependencyHash"]}
        for task in work["tasks"]:
            if task.get("scopeId") == scope["id"]:
                task["status"] = "completed"
    work["stage"] = next(
        (t["kind"] for t in work["tasks"] if t["status"] == "pending"), "completed"
    )
    coverage.receipts(work, source["plan"])
    return copy.deepcopy(work)
