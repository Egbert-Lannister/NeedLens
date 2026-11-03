"""Original bound-evaluation input registration and sealed work identities."""

import copy
from typing import Any

from need2code.compat import js_trim, utf16_length, utf16_slice

from ..identity import bound_hash, text_hash
from . import analysis_scope, evaluation, fidelity_model, semantic_model
from .common import integer, market, require
from .experiment_model import project

PROTOCOL = "bound-statements-v1"
POLICY_KEYS = "audiencePolicy scopeReusePolicy sufficiencyPolicy textPolicy reviewFailurePolicy citationRolePolicy counterevidencePolicy reportPresentationPolicy statementSemanticPolicy reviewContractPolicy qualificationDraftPolicy"


def input_fingerprint(source, protocol=None):
    protocol = protocol or source.get("reviewProtocol", "locator-v2")
    return bound_hash(
        {
            "protocol": PROTOCOL,
            **project(source, "userId reviewScope"),
            **({"reviewProtocol": protocol} if protocol != "legacy-v1" else {}),
            **project(source, "audiencePolicy"),
            **project(source, "plan evidence claims"),
            **{
                key: source.get(key) or []
                for key in (
                    "corrections",
                    "sourceStatuses",
                    "gaps",
                    "dirtyHypothesisIds",
                )
            },
            **(
                {
                    "scopeReusePolicy": source["scopeReusePolicy"],
                    "processedKeys": source.get("processedKeys") or [],
                    "reuseParent": source.get("reuseParent") or None,
                }
                if source.get("scopeReusePolicy")
                else {}
            ),
            **project(
                source,
                "sufficiencyPolicy textPolicy reviewFailurePolicy citationRolePolicy counterevidencePolicy reportPresentationPolicy statementSemanticPolicy reviewContractPolicy qualificationDraftPolicy",
            ),
        }
    )


def seal(work):
    content = {key: value for key, value in work.items() if key != "checkpointHash"}
    return {**content, "checkpointHash": bound_hash(content)}


def verify(source, work):
    protocol = work.get("reviewProtocol", "legacy-v1")
    require(
        protocol in ("legacy-v1", "locator-v2")
        and (not source.get("reviewProtocol") or source["reviewProtocol"] == protocol)
        and all(source.get(key) == work.get(key) for key in POLICY_KEYS.split())
        and work.get("protocol") == PROTOCOL
        and work.get("inputFingerprint") == input_fingerprint(source, protocol),
        "BOUND_EVALUATION_STALE_INPUT",
    )
    require(
        seal(work)["checkpointHash"] == work.get("checkpointHash"),
        "BOUND_EVALUATION_CHECKPOINT_CHANGED",
    )


def effective(unit):
    check = fidelity_model.current(unit)
    if not check or check["verdict"] != "passed":
        return None
    fit = check["applicability"]["audienceFit"]
    return {
        **unit["review"],
        "role": check["effectiveRole"],
        "audienceFit": "uncertain" if fit == "not_required" else fit,
    }


def non_opposition(unit):
    check, review = fidelity_model.current(unit), unit.get("review")
    application = check.get("applicability") if check else None
    if (
        not review
        or review["role"] == "oppose"
        or not check
        or check["verdict"] != "passed"
        or check["candidateRelation"] != "preserved"
        or not application
        or not application["quoteSpans"]
        or check["effectiveRole"] == "oppose"
    ):
        return None
    irrelevant = (
        review["role"]
        == application["hypothesisFit"]
        == application["proposedRole"]
        == check["effectiveRole"]
        == "irrelevant"
    )
    context = (
        review["role"]
        == application["proposedRole"]
        == check["effectiveRole"]
        == "context"
        and application["hypothesisFit"] == "contextual"
        and application["audienceFit"] != "uncertain"
    )
    if not irrelevant and not context:
        return None
    return {
        "claimIdentity": bound_hash(
            {
                "id": unit["claim"]["id"],
                "fingerprint": unit["fingerprint"],
                "statement": unit["claim"]["statement"],
            }
        ),
        "citationIndex": unit["citationIndex"],
        "evidenceId": unit["record"]["id"],
        "quoteSha256": text_hash(
            unit["claim"]["citations"][unit["citationIndex"]]["quote"]
        ),
        "reviewIdentity": bound_hash({"review": review, "check": check}),
        "reason": "reviewed_irrelevant" if irrelevant else "reviewed_context_only",
    }


def prepare(source):
    from . import bound_reuse

    plan, evidence, scope = (
        source["plan"],
        source["evidence"],
        source.get("reviewScope") or {},
    )
    require(
        scope.get("runId") and integer(scope.get("revision"), 1),
        "BOUND_EVALUATION_REQUIRES_REVISION",
    )
    require(
        source.get("userId")
        and plan["hypotheses"]
        and plan["markets"]
        and len({h["id"] for h in plan["hypotheses"]}) == len(plan["hypotheses"])
        and len({market(m) for m in plan["markets"]}) == len(plan["markets"])
        and len({e["id"] for e in evidence}) == len(evidence),
        "BOUND_EVALUATION_INVALID_SCOPE",
    )
    gaps = source.get("gaps", [])
    require(
        len({g["id"] for g in gaps}) == len(gaps)
        and all(
            g["hypothesisId"] in {h["id"] for h in plan["hypotheses"]}
            and market(g) in {market(m) for m in plan["markets"]}
            for g in gaps
        ),
        "BOUND_EVALUATION_GAP_SCOPE",
    )
    protocol = source.get("reviewProtocol", "locator-v2")
    require(protocol in ("legacy-v1", "locator-v2"), "BOUND_EVALUATION_REVIEW_PROTOCOL")
    for key in (
        "counterevidencePolicy",
        "reportPresentationPolicy",
        "statementSemanticPolicy",
        "reviewContractPolicy",
        "qualificationDraftPolicy",
        "audiencePolicy",
    ):
        require(
            key not in source or source[key] == evaluation.POLICIES[key],
            "BOUND_EVALUATION_POLICY_INVALID",
        )
        if key in source and key not in ("reportPresentationPolicy", "audiencePolicy"):
            require(protocol == "locator-v2", "BOUND_EVALUATION_REVIEW_PROTOCOL")
    require(
        not source.get("qualificationDraftPolicy")
        or source.get("statementSemanticPolicy") == "evidence-use-qualifications-v1",
        "BOUND_EVALUATION_QUALIFICATION_DRAFT_POLICY",
    )
    review_input = project(
        source,
        "plan evidence claims corrections reviewScope textPolicy reviewFailurePolicy audiencePolicy",
    )
    all_units = semantic_model.units(review_input)
    selections: list[dict[str, Any]] = []
    scopes: list[dict[str, Any]] = []
    for hi, hypothesis in enumerate(plan["hypotheses"]):
        for mi, approved_market in enumerate(plan["markets"]):
            scoped = [
                u
                for u in all_units
                if u["claim"]["hypothesisId"] == hypothesis["id"]
                and market(u["claim"]) == market(approved_market)
            ]
            grouped: dict[str, list[Any]] = {}
            for unit in scoped:
                role = effective(unit)
                if (
                    not role
                    or role["role"] == "irrelevant"
                    or role["grounding"] == "unsupported"
                    or analysis_scope.excluded(unit["record"])
                ):
                    continue
                quote = unit["claim"]["citations"][unit["citationIndex"]]["quote"]
                grouped.setdefault(
                    bound_hash([unit["record"]["id"], quote, role["role"]]), []
                ).append(unit)
            refs = []
            selected_market = {
                "language": approved_market["language"],
                **(
                    {"region": approved_market["region"]}
                    if approved_market.get("region")
                    else {}
                ),
            }
            for group in grouped.values():
                first = group[0]
                record = first["record"]
                quote = first["claim"]["citations"][first["citationIndex"]]["quote"]
                require(
                    quote in record["text"] and js_trim(quote),
                    "BOUND_EVALUATION_ORIGINAL_ANCHOR",
                )
                at = utf16_length(record["text"][: record["text"].index(quote)])
                ref = f"b{len(selections)}"
                refs.append(ref)
                selections.append(
                    {
                        "ref": ref,
                        "hypothesisId": hypothesis["id"],
                        "market": selected_market,
                        "role": effective(first)["role"],
                        "evidenceId": record["id"],
                        "quote": quote,
                        "sourceRef": record["independentKey"],
                        "reviewIdentity": bound_hash(
                            [
                                {
                                    "fingerprint": u["fingerprint"],
                                    "review": u["review"],
                                    "fidelity": fidelity_model.current(u),
                                }
                                for u in group
                            ]
                        ),
                        "contentHash": record["contentHash"],
                        "textSha256": text_hash(record["text"]),
                        "quoteSha256": text_hash(quote),
                        "context": {
                            "before": utf16_slice(record["text"], max(0, at - 250), at),
                            "after": utf16_slice(
                                record["text"],
                                at + utf16_length(quote),
                                at + utf16_length(quote) + 250,
                            ),
                        },
                        "source": project(
                            record,
                            "sourceId url kind author publishedAt retrievedAt completeness language market independentKey",
                        ),
                    }
                )
            opposing = [
                c
                for c in source["claims"]
                if c["hypothesisId"] == hypothesis["id"]
                and market(c) == market(approved_market)
                and c["stance"] == "oppose"
            ]
            dismissed, withheld = [], 0
            for claim in opposing:
                if not claim["citations"]:
                    withheld += 1
                    continue
                for ci, quote in enumerate(claim["citations"]):
                    if any(
                        s["ref"] in refs
                        and s["role"] == "oppose"
                        and s["evidenceId"] == quote["evidenceId"]
                        and s["quote"] == quote["quote"]
                        for s in selections
                    ):
                        continue
                    unit = next(
                        (
                            u
                            for u in scoped
                            if u["claim"] is claim and u["citationIndex"] == ci
                        ),
                        None,
                    )
                    dismissal = non_opposition(unit) if unit else None
                    if not dismissal:
                        withheld += 1
                        break
                    dismissed.append(dismissal)
            scopes.append(
                {
                    "id": f"h{hi}m{mi}",
                    "hypothesisId": hypothesis["id"],
                    "market": selected_market,
                    "selectionRefs": refs,
                    "technicalFailures": sum(
                        bool(
                            fidelity_model.current_failure(u, review_input)
                            or semantic_model.current_failure(u, review_input)
                        )
                        for u in scoped
                    ),
                    "pendingReviews": sum(
                        not fidelity_model.current(u)
                        and not fidelity_model.current_failure(u, review_input)
                        and not semantic_model.current_failure(u, review_input)
                        for u in scoped
                    ),
                    "withheldOpposition": withheld,
                    "reviewedNonOpposition": dismissed,
                }
            )
    tasks = []
    for registered in scopes:
        for offset in range(0, len(registered["selectionRefs"]), 12):
            tasks.append(
                {
                    "id": f"{registered['id']}-draft-{offset // 12}",
                    "kind": "draft",
                    "scopeId": registered["id"],
                    "selectionRefs": registered["selectionRefs"][offset : offset + 12],
                    "status": "pending",
                }
            )
        tasks.extend(
            {
                "id": f"{registered['id']}-{suffix}",
                "kind": kind,
                "scopeId": registered["id"],
                "status": "pending",
            }
            for suffix, kind in (
                ("assess", "assess_scope"),
                ("gap-review", "review_gaps"),
            )
        )
    tasks.append({"id": "aggregate", "kind": "aggregate", "status": "pending"})
    summary = semantic_model.summary(review_input)
    summary["limitations"].append(
        f"Bound evaluation processes all {len(selections)} eligible registered original/role selections in pages of at most 12; no eligible selection is discarded by a global model window. Completed generation/review is not complete source discovery or human acceptance."
    )
    dismissed_count = sum(len(s["reviewedNonOpposition"]) for s in scopes)
    if dismissed_count:
        summary["limitations"].append(
            f"{dismissed_count} original AI opposition proposals have current, quote-anchored non-opposition review classifications. Their original proposals and both review levels remain auditable; this does not prove that real-world counterevidence is absent."
        )
    work = {
        "protocol": PROTOCOL,
        "inputFingerprint": input_fingerprint(source),
        **({"reviewProtocol": protocol} if protocol == "locator-v2" else {}),
        **project(source, POLICY_KEYS),
        "status": "working",
        "stage": tasks[0]["kind"],
        "sequence": 0,
        "scopes": scopes,
        "selections": selections,
        "tasks": tasks,
        "statements": [],
        "reviews": [],
        "draftAudits": [],
        "reviewAudits": [],
        "scopeAssessments": [],
        "gapReviews": [],
        "scopeAudits": [],
        "semanticReviewSummary": summary,
    }
    return seal(bound_reuse.apply(source, work))


def completed(work, task_id):
    value = copy.deepcopy(work)
    task = next(t for t in value["tasks"] if t["id"] == task_id)
    task["status"] = "completed"
    value["sequence"] += 1
    pending = next((t for t in value["tasks"] if t["status"] == "pending"), None)
    value["stage"] = pending["kind"] if pending else "completed"
    if pending is None:
        value["status"] = "completed"
    return seal(value)
