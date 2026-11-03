"""Legacy scope reuse receipts and resolved-original coverage calculations."""

from ..identity import bound_hash
from . import reviews
from .common import canonical_hash, digest, integer, market, present, require


def original_review(review):
    seen: set[int] = set()
    while review.get("reuse"):
        require(id(review) not in seen and len(seen) <= 100, "BOUND_REUSE_REVIEW_CYCLE")
        seen.add(id(review))
        review = review["reuse"]["originalReview"]
    return review


def definitive_rejection(review, counter_policy):
    if review["status"] != "needs_revision" or review["limitations"]:
        return False
    check = original_review(review).get("check")
    if (
        not check
        or not check["atomic"]
        or not check["assertions"]
        or any(a["assessment"] == "uncertain" for a in check["assertions"])
        or any(
            q["assessment"] != "warranted" for q in check.get("qualificationChecks", [])
        )
    ):
        return False
    a = check["applicability"]
    allowed = ["addressed", "not_applicable"] + (
        ["not_available"] if counter_policy == "visible-omission-witness-v1" else []
    )
    if "uncertain" in a.values() or a["counterevidence"] not in allowed:
        return False
    return (
        all(a["assessment"] == "unsupported" for a in check["assertions"])
        or a["hypothesisFit"] == "irrelevant"
    )


def scope_coverage(plan, work, scope, validated=False):
    require(
        work.get("sufficiencyPolicy") in (None, "resolved-original-coverage-v2"),
        "BOUND_SUFFICIENCY_POLICY_INVALID",
    )
    statements = [
        s
        for s in work["statements"]
        if s["hypothesisId"] == scope["hypothesisId"]
        and market(s["market"]) == market(scope["market"])
    ]
    verified = {}
    for statement in statements:
        matches = [r for r in work["reviews"] if r["statementId"] == statement["id"]]
        if len(matches) != 1:
            continue
        if not validated:
            hypothesis = next(
                h for h in plan["hypotheses"] if h["id"] == statement["hypothesisId"]
            )
            reviews.verify(
                statement,
                matches[0],
                {
                    **work,
                    "hypothesis": hypothesis,
                    "reviewProtocol": work.get("reviewProtocol", "legacy-v1"),
                },
            )
        verified[statement["id"]] = matches[0]
    accepted = [
        s for s in statements if verified.get(s["id"], {}).get("status") == "pass"
    ]
    represented = {ref for s in accepted for ref in s["selectionRefs"]}
    audit = {
        "scopeId": scope["id"],
        "unrepresentedSelectionRefs": [
            ref for ref in scope["selectionRefs"] if ref not in represented
        ],
        "unresolvedStatementIds": [],
        "retainedRejected": [],
    }
    for statement in statements:
        if statement in accepted:
            continue
        review = verified.get(statement["id"])
        covering = [
            s
            for s in accepted
            if any(
                bound_hash(b) == bound_hash(approved)
                for b in statement["bindings"]
                for approved in s["bindings"]
            )
        ]
        full = bool(statement["bindings"]) and all(
            any(bound_hash(b) == bound_hash(a) for s in covering for a in s["bindings"])
            for b in statement["bindings"]
        )
        if (
            work.get("sufficiencyPolicy") == "resolved-original-coverage-v2"
            and review
            and definitive_rejection(review, work.get("counterevidencePolicy"))
            and full
        ):
            audit["retainedRejected"].append(
                {
                    "statementId": statement["id"],
                    "reviewHash": bound_hash(review),
                    "coveredByStatementIds": [s["id"] for s in covering],
                    "reason": "definitively_rejected_and_originals_covered",
                }
            )
        else:
            audit["unresolvedStatementIds"].append(statement["id"])
    return {"accepted": accepted, "audit": audit}


def receipts(work, plan):
    records = work.get("scopeReceipts")
    if "scopeReusePolicy" not in work:
        require(
            "scopeReceipts" not in work
            and not any(r.get("reuse") for r in work["reviews"]),
            "BOUND_REUSE_UNMARKED_RECORD",
        )
        return
    require(
        work["scopeReusePolicy"] == "confirmed-scope-reuse-v1"
        and isinstance(records, list)
        and len(records) == len(work["scopes"]) == len({r["scopeId"] for r in records}),
        "BOUND_REUSE_SCOPE_COVERAGE",
    )
    for scope in work["scopes"]:
        record = next((r for r in records if r["scopeId"] == scope["id"]), None)
        record = present(record, "BOUND_REUSE_SCOPE_IDENTITY")
        require(
            record.get("protocol") == "confirmed-scope-reuse-v1"
            and record.get("ownerId")
            and record.get("runId")
            and integer(record.get("revision"), 1)
            and digest(record.get("dependencyHash"))
            and any(h["id"] == scope["hypothesisId"] for h in plan["hypotheses"])
            and all(
                all(r[k] == record[k] for k in ("ownerId", "runId", "revision"))
                for r in records
            ),
            "BOUND_REUSE_SCOPE_IDENTITY",
        )
        parent = record.get("reusedFrom")
        if parent:
            require(
                record.get("analysisComplete")
                and parent["revision"] == record["revision"] - 1
                and parent["dependencyHash"] == record["dependencyHash"]
                and parent.get("snapshotId")
                and digest(parent.get("snapshotHash"))
                and digest(parent.get("compileHash")),
                "BOUND_REUSE_PARENT_IDENTITY",
            )
        for statement in work["statements"]:
            if statement["hypothesisId"] != scope["hypothesisId"] or market(
                statement["market"]
            ) != market(scope["market"]):
                continue
            review: dict = next(
                (r for r in work["reviews"] if r["statementId"] == statement["id"]), {}
            )
            reuse = review.get("reuse")
            if parent:
                require(
                    reuse
                    and reuse["scopeDependencyHash"] == record["dependencyHash"]
                    and canonical_hash(reuse["source"])
                    == canonical_hash(
                        {k: v for k, v in parent.items() if k != "dependencyHash"}
                    ),
                    "BOUND_REUSE_REVIEW_SCOPE",
                )
            else:
                require(not reuse, "BOUND_REUSE_UNREGISTERED_REVIEW")
