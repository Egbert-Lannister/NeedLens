"""Replay a saved Python evaluation from original bindings and review receipts.

This performs no model/network requests and never re-signs a historical seal.
The audit supplement is required for approval of newly compiled evaluations.
"""

import json
from collections import Counter
from types import SimpleNamespace

from . import analysis, analysis_budget, material_routes
from .approval import gaps
from .delivery_policy import supports
from .identity import bound_hash, stringify
from .persistence import ResearchError


def assert_equal(left, right, reason):
    if bound_hash(left) != bound_hash(right):
        raise ResearchError(reason)


def _scope_rank(scope):
    hypothesis = scope.get("hypothesis") or {}
    market = scope.get("market") or {}
    return (
        hypothesis.get("id") or "",
        market.get("language") or "",
        market.get("region") or "",
    )


def scope_coverage(saved_scopes, expected):
    """The same hypothesis and market pairs cover the plan in any finish order."""
    assert_equal(
        sorted(saved_scopes, key=_scope_rank),
        sorted(expected, key=_scope_rank),
        "EVALUATION_SCOPE_COVERAGE",
    )


def review_context(source, phase, claim_id, before, original):
    """Reconstruct one input in protocol order. Key order is part of the seal."""
    manifest = source.get("analysisAdmission")
    context = {
        "protocol": analysis.PROTOCOL,
        "plan": source["plan"],
        "corrections": source["corrections"],
        "phase": phase,
    }
    if manifest is not None:
        context["analysisAdmission"] = analysis_budget.binding(
            manifest, before["analysisWorkKey"]
        )
        context["domainResponseRepair"] = "research-domain-response-repair-v1"
    context.update(claimId=claim_id, claim=before, materials=[original])
    context.update(analysis.review_direction(context, source))
    return context


def verify_claims(source, *, admission_materials=None):
    from .evaluation import observations

    materials = {item["id"]: item for item in source["evidence"]}
    if len(materials) != len(source["evidence"]):
        raise ResearchError("EVALUATION_DUPLICATE_ORIGINAL")
    manifest = source.get("analysisAdmission")
    if (manifest or {}).get("optionalFailureReport") != source.get(
        "optionalFailureReport"
    ):
        raise ResearchError("EVALUATION_OPTIONAL_FAILURE_CHANGED")
    if manifest is not None:
        originals = (
            source["evidence"] if admission_materials is None else admission_materials
        )
        analysis_budget.verify(manifest, source["plan"], originals)
        # Feedback may replay one original at a time. The admission itself is
        # still verified against the complete authorized corpus, never rebuilt
        # from that projection or trusted solely because its hash is present.
        by_id = {item["id"]: item for item in originals}
        if any(by_id.get(item["id"]) != item for item in source["evidence"]):
            raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
    work = {
        item["key"]: item
        for item in analysis_budget.replay_works(
            source["plan"], source["evidence"], (manifest or {}).get("checkpoints")
        )
        if manifest is None or item["key"] in manifest["admittedKeys"]
    }
    if not set(work) <= set(source["processedKeys"]):
        raise ResearchError("ANALYSIS_INCOMPLETE")
    if manifest is not None:
        counts = Counter(row["data"].get("analysisWorkKey") for row in source["claims"])
        if any(count > analysis_budget.MAX_CLAIMS for count in counts.values()):
            raise ResearchError("ANALYSIS_CLAIM_LIMIT_CHANGED")
    rows, failures, identities = [], [], set()
    for row in source["claims"]:
        if row["id"] in identities:
            raise ResearchError("EVALUATION_DUPLICATE_CLAIM")
        identities.add(row["id"])
        claim = row["data"]
        if manifest is not None:
            if claim.get("analysisAdmission") != analysis_budget.binding(
                manifest, claim.get("analysisWorkKey")
            ):
                raise ResearchError("ANALYSIS_ADMISSION_CHANGED")
        elif "analysisAdmission" in claim:
            raise ResearchError("ANALYSIS_ADMISSION_REQUIRED")
        base = {
            key: value
            for key, value in claim.items()
            if key not in ("storageKey", "semanticReview", "quoteFidelity")
        }
        if claim["storageKey"] != "python-claim:" + bound_hash(base):
            raise ResearchError("CLAIM_IDENTITY_CHANGED")
        unit = work.get(claim["analysisWorkKey"])
        if not unit:
            raise ResearchError("CLAIM_ORIGINAL_UNAVAILABLE")
        original = analysis_budget.review_original(
            manifest, materials[unit["evidenceId"]], unit["hypothesis"]["id"]
        )
        assert_equal(claim["evidenceIds"], [original["id"]], "CLAIM_ORIGINAL_CHANGED")
        assert_equal(
            claim["independentKeys"],
            [original["independentKey"]],
            "CLAIM_INDEPENDENCE_CHANGED",
        )
        assert_equal(
            [claim["hypothesisId"], claim["language"], claim.get("region")],
            [
                unit["hypothesis"]["id"],
                unit["market"]["language"],
                unit["market"].get("region"),
            ],
            "CLAIM_SCOPE_CHANGED",
        )
        passage_bindings = [
            {key: value for key, value in item.items() if key != "ref"}
            for item in analysis.citable_passages(unit, (manifest or {}).get("profile"))
        ]
        if (
            not claim["citations"]
            or len(claim["citations"]) > 8
            or any(citation not in passage_bindings for citation in claim["citations"])
            or len({bound_hash(citation) for citation in claim["citations"]})
            != len(claim["citations"])
        ):
            raise ResearchError("CLAIM_QUOTE_BINDING_CHANGED")
        for phase, key in (
            ("semantic", "semanticReview"),
            ("fidelity", "quoteFidelity"),
        ):
            review = claim[key]
            if review.get("status") == "blocked_by_semantic_failure":
                if (
                    key != "quoteFidelity"
                    or claim["semanticReview"].get("status") != "technical_failed"
                    or review.get("citations")
                ):
                    raise ResearchError("REVIEW_FAILURE_RECEIPT_INVALID")
                continue
            before = {
                name: value
                for name, value in claim.items()
                if name
                not in (
                    ("semanticReview", "quoteFidelity")
                    if phase == "semantic"
                    else ("quoteFidelity",)
                )
            }
            context = review_context(source, phase, row["id"], before, original)
            if review.get("protocol") != analysis.PROTOCOL or review.get(
                "inputHash"
            ) != bound_hash(context):
                raise ResearchError("REVIEW_INPUT_CHANGED")
            if review.get("status") == "technical_failed":
                if (
                    not review.get("attemptIds")
                    or not review.get("errorCode")
                    or review.get("citations")
                ):
                    raise ResearchError("REVIEW_FAILURE_RECEIPT_INVALID")
                failures.append(
                    {
                        "claimId": row["id"],
                        "hypothesisId": claim["hypothesisId"],
                        "phase": key,
                        "errorCode": review["errorCode"],
                    }
                )
                continue
            payload = {
                name: value
                for name, value in review.items()
                if name not in ("protocol", "inputHash", "reviewedAt")
            }
            analysis.validate_canonical(stringify(payload), context)
        rows.append(SimpleNamespace(pk=row["id"], data=stringify(claim)))
    assert_equal(
        observations(rows), source["observations"], "EVALUATION_OBSERVATION_CHANGED"
    )
    assert_equal(
        failures,
        source["technicalReviewFailures"],
        "EVALUATION_FAILURE_COVERAGE_CHANGED",
    )
    if manifest is not None and admission_materials is None:
        from . import adaptive_reading

        adaptive_reading.verify_history(manifest, source)


def derive(source, saved):
    from . import decision_basis, prediction_assessment
    from .evaluation import validate_canonical

    reading = source.get("analysisAdmission") or {}
    if reading.get("selection") in analysis_budget.READING_VERSIONS and not reading.get(
        "stopReason"
    ):
        raise ResearchError("ANALYSIS_INCOMPLETE")
    plan = source["plan"]
    if saved["inputHash"] != bound_hash(source):
        raise ResearchError("EVALUATION_INPUT_CHANGED")
    expected = [
        {"hypothesis": h, "market": market}
        for h in plan["hypotheses"]
        for market in plan["markets"]
    ]
    scope_coverage([scope["scope"] for scope in saved["scopes"]], expected)
    all_gaps = list(gaps(plan))
    results, required, suggested = [], [], []
    for entry in saved["scopes"]:
        scope = entry["scope"]
        if entry["key"] != bound_hash(scope):
            raise ResearchError("EVALUATION_SCOPE_IDENTITY_CHANGED")
        available = [
            item
            for item in source["observations"]
            if item["hypothesisId"] == scope["hypothesis"]["id"]
            and item["language"] == scope["market"]["language"]
            and analysis.region(item.get("region"))
            == analysis.region(scope["market"].get("region"))
        ]
        requirements = [
            item
            for item in all_gaps
            if item["hypothesisId"] == scope["hypothesis"]["id"]
            and item["language"] == scope["market"]["language"]
            and analysis.region(item.get("region"))
            == analysis.region(scope["market"].get("region"))
        ]
        context = {
            "phase": "draft",
            "available": available,
            "gaps": requirements,
            "inputs": source,
        }
        if supports(
            source.get("analysisAdmission", {}).get("deliveryContract"),
            "unsupportedDraftDecision",
        ):
            context["analysisAdmission"] = analysis_budget.binding(
                source["analysisAdmission"]
            )
        draft = validate_canonical(entry["draft"], context)
        review = validate_canonical(
            entry["review"], {**context, "phase": "review", "draft": draft}
        )
        valid = (
            review["omissionsAccepted"]
            and review["decisionAccepted"]
            and all(item["verdict"] == "passed" for item in review["judgments"])
        )
        judgments = []
        for item, checked, original_gap in zip(
            draft["judgments"], review["judgments"], requirements, strict=True
        ):
            status = (
                item["status"] if valid and checked["verdict"] == "passed" else "open"
            )
            judgments.append({**item, "status": status})
            required.append(
                {
                    **original_gap,
                    "status": status,
                    "observationRefs": item["observationRefs"],
                    "reviewVerdict": checked["verdict"],
                    **(
                        {
                            "proposalStatus": item["proposalStatus"],
                            "admissionReason": item["admissionReason"],
                        }
                        if "proposalStatus" in item
                        else {}
                    ),
                }
            )
        by_ref = {item["ref"]: item for item in available}
        selected = [
            by_ref[ref]
            for ref in dict.fromkeys(
                ref for judgment in judgments for ref in judgment["observationRefs"]
            )
        ]
        sufficient = valid and all(item["status"] == "answered" for item in judgments)
        sufficient &= not analysis_budget.scope_limited(
            source, scope["hypothesis"], scope["market"]
        )
        if scope["hypothesis"]["requiresDirectFeedback"]:
            direct = {
                item["id"]
                for item in source["evidence"]
                if item["kind"] == "survey"
                or item.get("metadata", {}).get("directFeedbackVerified") is True
            }
            sufficient &= any(
                item["citation"]["evidenceId"] in direct for item in selected
            )
        results.append(
            {
                **scope,
                **prediction_assessment.result(draft, review),
                "judgments": judgments,
                "observations": selected,
                "sufficiency": "sufficient" if sufficient else "insufficient",
                "opportunity": decision_basis.opportunity(
                    scope["hypothesis"],
                    draft["opportunity"],
                    selected,
                    reading=source.get("analysisAdmission"),
                )
                if valid
                else "unknown",
                "optionId": draft["optionId"] if valid else None,
                "needsPublicEvidence": draft["needsPublicEvidence"] if valid else False,
                "needsUserEvidence": draft["needsUserEvidence"] or not sufficient,
                "reviewAccepted": valid,
            }
        )
        if valid and draft["needsPublicEvidence"]:
            suggested.extend(draft["suggestedTasks"])
    core = [item for item in results if item["hypothesis"]["importance"] == "core"]
    if not core:
        raise ResearchError("EVALUATION_CORE_SCOPE_MISSING")
    opportunities = {item["opportunity"] for item in core}
    result = {
        "scopes": results,
        "gaps": required,
        "sufficiency": "sufficient"
        if all(item["sufficiency"] == "sufficient" for item in core)
        else "insufficient",
        "opportunity": "promising"
        if opportunities == {"promising"}
        else "unpromising"
        if opportunities == {"unpromising"}
        else "unknown"
        if opportunities <= {"unknown"}
        else "mixed",
        "needsPublicEvidence": any(item["needsPublicEvidence"] for item in results),
        "needsUserEvidence": any(item["needsUserEvidence"] for item in results),
        "suggestedTasks": suggested,
        "sourceStatuses": source["sourceStatuses"],
        "technicalReviewFailures": source["technicalReviewFailures"],
    }
    result["opportunity"] = decision_basis.aggregate(
        results, result["opportunity"], reading=source.get("analysisAdmission")
    )
    if material_routes.enabled(source):
        result["materialRoutesHash"] = bound_hash(material_routes.rows(source, saved))
    if "analysisAdmission" in source:
        result["analysisCoverage"] = source["analysisAdmission"]
    if "optionalFailureReport" in source:
        from . import optional_failure

        optional_failure.verify_report(source["optionalFailureReport"])
        result["optionalFailureReport"] = source["optionalFailureReport"]
    return result


def verify(value, plan, materials):
    if value.get("auditProtocol") != "python-evaluation-audit-v1":
        raise ResearchError("EVALUATION_AUDIT_REQUIRED")
    try:
        source = value["inputSnapshot"]
        assert_equal(source["plan"], plan, "EVALUATION_PLAN_CHANGED")
        assert_equal(source["evidence"], materials, "EVALUATION_ORIGINAL_CHANGED")
        if value["inputHash"] != bound_hash(source):
            raise ResearchError("EVALUATION_INPUT_CHANGED")
        verify_claims(source)
        derived = derive(source, value["reviews"])
        assert_equal(
            {key: value[key] for key in derived},
            derived,
            "EVALUATION_DERIVATION_CHANGED",
        )
    except (KeyError, TypeError, ValueError, StopIteration, json.JSONDecodeError):
        raise ResearchError("EVALUATION_AUDIT_MALFORMED") from None
    return value
