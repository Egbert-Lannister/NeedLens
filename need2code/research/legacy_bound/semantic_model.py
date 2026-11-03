"""Original v3 semantic-review selection, fingerprints and model contract."""

import copy
import json
from importlib.resources import files

from need2code.compat import js_trim, utf16_length, utf16_slice

from ..identity import UNDEFINED, bound_hash, stringify
from ..persistence import ResearchError
from ..recovery_contracts import timestamp
from ..source_profile import profile
from . import analysis_scope, experiment_model
from .common import integer, region, require

CONTRACT = json.loads(
    files(__package__).joinpath("semantic_model_contract.json").read_text("utf-8")
)
project = experiment_model.project
AUDIENCE = "proposition-audience-v2"
FAILURE_POLICY = "isolated-check-failures-v1"


def policy_revision(context):
    require(
        context.get("audiencePolicy") in (None, AUDIENCE),
        "UNREGISTERED_SEMANTIC_AUDIENCE_POLICY",
    )
    return (
        "2026-10-15-source-fidelity-v6-proposition-audience"
        if context.get("audiencePolicy")
        else "2026-10-04-source-fidelity-v5-discovery-index"
    )


def attribution(item):
    value = (item.get("metadata") or {}).get("marketAttribution")
    return (
        {"marketAttribution": value, "marketIndependentlyVerified": False}
        if value in ("unknown", "user_attested")
        else {}
    )


def fingerprint(context, claim, bookkeeping=False):
    experiment_model.policy_name(context.get("textPolicy"))
    records = {
        e["id"]: e for e in context["evidence"] if not analysis_scope.excluded(e)
    }
    originals = []
    for citation in claim["citations"]:
        item = records.get(citation["evidenceId"])
        if item is None:
            originals.append({"unavailable": True})
            continue
        meta = item.get("metadata")
        if meta is not None and not bookkeeping:
            meta = {
                key: value for key, value in meta.items() if key != "researchAnalysisV1"
            }
        original = {
            "quote": citation["quote"],
            "textHash": bound_hash(item["text"]),
            **project(
                item,
                "sourceId externalId url title author kind language market contentHash hypothesisIds method completeness publishedAt retrievedAt",
            ),
        }
        if meta is not None and (meta or bookkeeping):
            original["metadata"] = meta
        if attribution({"metadata": meta}):
            original["marketAttributionProjectionPolicy"] = "bounded-user-market-v1"
        originals.append(original)
    corrections = []
    for value in context.get("corrections", []):
        if (
            not isinstance(value, dict)
            or value.get("hypothesisId") != claim["hypothesisId"]
        ):
            continue
        record = records.get(value.get("evidenceId"))
        if isinstance(value.get("evidenceId"), str) and (
            not record
            or not any(c["evidenceId"] == record["id"] for c in claim["citations"])
        ):
            continue
        corrections.append(
            {
                **project(value, "kind reason"),
                **({"source": project(record, "url contentHash")} if record else {}),
            }
        )
    plan = context["plan"]
    return bound_hash(
        {
            "protocolVersion": 1,
            **project(context, "textPolicy"),
            "semanticPolicyRevision": policy_revision(context),
            **project(plan, "objective targetUsers"),
            "hypothesis": next(
                (h for h in plan["hypotheses"] if h["id"] == claim["hypothesisId"]),
                UNDEFINED,
            ),
            **project(plan, "markets sourceIds assumptions"),
            "corrections": corrections,
            "claim": project(
                claim,
                "hypothesisId language region semanticKey interpretationPolicy storageKey statement stance limitations",
            ),
            "originals": originals,
        }
    )


def review_issues(context, value, requires):
    issues = []
    if not context.get("audiencePolicy") and value["audienceFit"] == "not_required":
        issues.append({"code": "custom", "path": ["audienceFit"]})
    allowed = (
        value["audienceFit"] == "match"
        or context.get("audiencePolicy") == AUDIENCE
        and not requires
        and value["audienceFit"] == "not_required"
    )
    if value["role"] in ("support", "oppose") and (
        not allowed
        or value["grounding"] != "explicit"
        or not value.get("groundedStatement")
    ):
        issues.append({"code": "custom", "path": ["role"]})
    if value["grounding"] == "unsupported" and value.get("groundedStatement"):
        issues.append({"code": "custom", "path": ["groundedStatement"]})
    return issues


def registered(context):
    key = stringify(
        [
            context.get("textPolicy"),
            context.get("audiencePolicy"),
            context.get("scopeBatchPolicy"),
        ]
    )
    require(key in CONTRACT, "UNREGISTERED_SEMANTIC_REVIEW_POLICY")
    return copy.deepcopy(CONTRACT[key])


def valid_review(context, value, requires):
    if not isinstance(value, dict):
        return False
    permitted = {
        "citationIndex",
        "audienceFit",
        "grounding",
        "role",
        "groundedStatement",
        "reason",
        "limitations",
        "model",
        "reviewedAt",
        "textPolicy",
    }
    if (
        set(value) - permitted
        or value.get("textPolicy") != context.get("textPolicy")
        or not integer(value.get("citationIndex"))
        or not isinstance(value.get("model"), str)
        or not value["model"]
        or timestamp(value.get("reviewedAt")) is None
        or not value["reviewedAt"].endswith("Z")
    ):
        return False
    schema = registered(context)["schema"]["fields"]["reviews"]["item"]
    candidate = {
        "unitRef": "u0",
        **project(
            value, "audienceFit grounding role groundedStatement reason limitations"
        ),
    }
    result = experiment_model.inspect_response(
        {"content": stringify(candidate), "finishReason": "stop"},
        context.get("textPolicy"),
        schema=schema,
    )
    return "data" in result and not review_issues(context, result["data"], requires)


def units(context):
    records = {
        e["id"]: e for e in context["evidence"] if not analysis_scope.excluded(e)
    }
    result = []
    for ci, claim in enumerate(context["claims"]):
        hypothesis = next(
            (
                h
                for h in context["plan"]["hypotheses"]
                if h["id"] == claim["hypothesisId"]
            ),
            None,
        )
        if hypothesis is None or not any(
            m["language"] == claim["language"]
            and region(m.get("region")) == region(claim.get("region"))
            for m in context["plan"]["markets"]
        ):
            continue
        digest = fingerprint(context, claim)
        saved = claim.get("semanticReview") or {}
        bound = saved.get("fingerprint") == digest or saved.get(
            "fingerprint"
        ) == fingerprint(context, claim, True)
        cached = (
            saved.get("citations", [])
            if saved.get("protocolVersion") == 1
            and saved.get("policyRevision") == policy_revision(context)
            and saved.get("textPolicy") == context.get("textPolicy")
            and bound
            else []
        )
        valid = isinstance(cached, list) and all(
            valid_review(context, r, hypothesis["requiresDirectFeedback"])
            and r["citationIndex"] < len(claim["citations"])
            for r in cached
        )
        if not valid or len({r["citationIndex"] for r in cached}) != len(cached):
            cached = []
        for qi, citation in enumerate(claim["citations"]):
            item = records.get(citation["evidenceId"])
            if item is None:
                continue
            meta = item.get("metadata") or {}
            if (
                profile(item)["discoveryOnly"]
                or meta.get("languageVerified") is False
                or item["language"] not in ("zh", "en")
                or item["language"] != claim["language"]
                or claim["hypothesisId"] not in item["hypothesisIds"]
                or not js_trim(citation["quote"])
                or citation["quote"] not in item["text"]
                or claim.get("region")
                and (
                    meta.get("marketVerified") is not True
                    or region(item.get("market")) != region(claim["region"])
                )
            ):
                continue
            review = next((r for r in cached if r["citationIndex"] == qi), None)
            result.append(
                {
                    **project(context, "textPolicy"),
                    "claimIndex": ci,
                    "citationIndex": qi,
                    "fingerprint": digest,
                    "claim": claim,
                    "record": item,
                    "hypothesisRequiresDirectFeedback": hypothesis[
                        "requiresDirectFeedback"
                    ],
                    **({"review": review} if review else {}),
                }
            )
    return result


def same_quote(pending, batch, limit):
    if not pending:
        return []
    first = pending[0]
    result = []
    hypotheses: set[str] = set()
    for unit in pending:
        claim, base = unit["claim"], first["claim"]
        if (
            unit["record"]["id"] != first["record"]["id"]
            or claim["language"] != base["language"]
            or region(claim.get("region")) != region(base.get("region"))
            or claim["citations"][unit["citationIndex"]]["quote"]
            != base["citations"][first["citationIndex"]]["quote"]
        ):
            continue
        if (
            not batch
            and claim["hypothesisId"] != base["hypothesisId"]
            or batch
            and claim["hypothesisId"] not in hypotheses
            and len(hypotheses) == 3
        ):
            continue
        hypotheses.add(claim["hypothesisId"])
        result.append(unit)
        if len(result) == limit:
            break
    return result


def select(context):
    registered(context)
    pending = [
        u
        for u in units(context)
        if not u.get("review") and not current_failure(u, context)
    ]
    if context.get("inflightWork"):
        from . import inflight

        inherited = inflight.select(
            context["inflightWork"],
            "semantic_review",
            pending,
            lambda u: stringify(
                [u["claim"]["id"], u["citationIndex"], u["fingerprint"]]
            ),
        )
        require(
            not inherited
            or same_quote(inherited, "scope-multiplex-v1", 8) == inherited,
            "INFLIGHT_WORK_REVIEW_SCOPE_CHANGED",
        )
        return inherited
    return same_quote(pending, context.get("scopeBatchPolicy"), 8)


def current_failure(unit, context):
    # Invalid receipts cannot suppress required review work. Valid old failures
    # are checked against the complete scope and batch identities below.
    from . import failures
    from .common import digest, object_fields, string

    if (
        context.get("reviewFailurePolicy") != FAILURE_POLICY
        or not context.get("reviewScope")
        or unit.get("review")
    ):
        return None
    scope = context["reviewScope"]
    expected = failure_binding(unit, scope)
    matches = [
        f
        for f in unit["claim"].get("semanticReviewFailures", [])
        if isinstance(f, dict) and f.get("fingerprint") == expected["fingerprint"]
    ]
    if len(matches) != 1:
        return None
    value = matches[0]
    try:
        required = [
            "protocolVersion",
            "policyRevision",
            "status",
            "runId",
            "revision",
            "claimId",
            "citationIndex",
            "evidenceId",
            "hypothesisId",
            "fingerprint",
            "semanticFingerprint",
            "exactQuoteHash",
            "requestPayloadSha256",
            "batchFingerprint",
            "batchUnitFingerprints",
            "unitRef",
            "errorCode",
            "attempts",
            "failedAt",
        ]
        object_fields(value, required)
        require(
            value["protocolVersion"] == 1
            and value["policyRevision"] == FAILURE_POLICY
            and value["status"] == "check_failed",
            "INVALID_FAILURE",
        )
        require(
            all(
                value[key] == entry
                for key, entry in {
                    **scope,
                    **expected,
                    "claimId": unit["claim"]["id"],
                    "citationIndex": unit["citationIndex"],
                    "evidenceId": unit["record"]["id"],
                    "hypothesisId": unit["claim"]["hypothesisId"],
                }.items()
            ),
            "INVALID_FAILURE",
        )
        require(
            all(
                string(value[key], 1, 256)
                for key in ("runId", "claimId", "evidenceId", "hypothesisId")
            )
            and integer(value["revision"], 1),
            "INVALID_FAILURE",
        )
        hashes = value["batchUnitFingerprints"]
        require(
            isinstance(hashes, list)
            and 1 <= len(hashes) <= 8
            and all(digest(h) for h in hashes)
            and len(set(hashes)) == len(hashes),
            "INVALID_FAILURE",
        )
        require(
            value["unitRef"] in [f"u{i}" for i in range(len(hashes))]
            and hashes[int(value["unitRef"][1:])] == expected["fingerprint"],
            "INVALID_FAILURE",
        )
        require(
            digest(value["requestPayloadSha256"])
            and value["batchFingerprint"]
            == bound_hash(
                {
                    "policyRevision": FAILURE_POLICY,
                    **scope,
                    "requestPayloadSha256": value["requestPayloadSha256"],
                    "batchUnitFingerprints": hashes,
                }
            ),
            "INVALID_FAILURE",
        )
        require(
            timestamp(value["failedAt"]) is not None
            and value["failedAt"].endswith("Z"),
            "INVALID_FAILURE",
        )
        failures.attempts(value["attempts"], value["errorCode"])
    except (ResearchError, TypeError, ValueError, KeyError):
        return None
    result = project(
        value,
        "protocolVersion policyRevision status runId revision claimId citationIndex evidenceId hypothesisId fingerprint semanticFingerprint exactQuoteHash requestPayloadSha256 batchFingerprint batchUnitFingerprints unitRef errorCode attempts failedAt",
    )
    result["attempts"] = failures.ordered_attempts(value["attempts"])
    return result


def failure_binding(unit, scope):
    exact = bound_hash(unit["claim"]["citations"][unit["citationIndex"]]["quote"])
    semantic = unit["fingerprint"]
    return {
        "exactQuoteHash": exact,
        "semanticFingerprint": semantic,
        "fingerprint": bound_hash(
            {
                "policyRevision": FAILURE_POLICY,
                **scope,
                "claimId": unit["claim"]["id"],
                "citationIndex": unit["citationIndex"],
                "evidenceId": unit["record"]["id"],
                "hypothesisId": unit["claim"]["hypothesisId"],
                "semanticFingerprint": semantic,
                "exactQuoteHash": exact,
            }
        ),
    }


def context(source):
    batch = select(source)
    if not batch:
        return None
    contract = registered(source)
    plan = source["plan"]
    wire_units = []
    for i, unit in enumerate(batch):
        claim, item = unit["claim"], unit["record"]
        quote = claim["citations"][unit["citationIndex"]]["quote"]
        at = utf16_length(item["text"][: item["text"].index(quote)])
        wire_units.append(
            {
                "unitRef": f"u{i}",
                "originalUnverifiedStatement": claim["statement"],
                "originalProposedStance": claim["stance"],
                "originalClaimLimitations": claim["limitations"],
                **(
                    {
                        "hypothesis": next(
                            h
                            for h in plan["hypotheses"]
                            if h["id"] == claim["hypothesisId"]
                        )
                    }
                    if source.get("scopeBatchPolicy")
                    else {}
                ),
                "quote": quote,
                "before": utf16_slice(item["text"], max(0, at - 600), at),
                "after": utf16_slice(
                    item["text"],
                    at + utf16_length(quote),
                    at + utf16_length(quote) + 600,
                ),
                "sourceContext": {
                    **project(item, "title url sourceId kind author"),
                    "originalOpening": utf16_slice(item["text"], 0, 1400),
                    "openingIsPartial": utf16_length(item["text"]) > 1400,
                    "language": item["language"],
                    **(
                        {"region": item["market"]}
                        if (item.get("metadata") or {}).get("marketVerified") is True
                        and "market" in item
                        else {}
                    ),
                    **attribution(item),
                    **project(item, "publishedAt retrievedAt completeness method"),
                },
            }
        )
    corrections = []
    for correction in source.get("corrections", []):
        if not isinstance(correction, dict):
            continue
        refs = [
            f"u{i}"
            for i, u in enumerate(batch)
            if correction.get("hypothesisId") == u["claim"]["hypothesisId"]
            and (
                not isinstance(correction.get("evidenceId"), str)
                or correction["evidenceId"] == u["record"]["id"]
            )
        ]
        if refs:
            corrections.append({"unitRefs": refs, **project(correction, "kind reason")})
    payload = {
        "semanticPolicyRevision": policy_revision(source),
        "outputLimits": {**contract["outputLimits"], "reviews": len(batch)},
        "evidenceIsolation": "All units come from one original record. Each grounded statement uses only that unit's quote, not neighboring units or orientation context.",
        **project(plan, "objective targetUsers"),
        **(
            {
                "scopeBatchPolicy": source["scopeBatchPolicy"],
                "hypotheses": [
                    h
                    for h in plan["hypotheses"]
                    if any(u["claim"]["hypothesisId"] == h["id"] for u in batch)
                ],
            }
            if source.get("scopeBatchPolicy")
            else {
                "hypothesis": next(
                    h
                    for h in plan["hypotheses"]
                    if h["id"] == batch[0]["claim"]["hypothesisId"]
                )
            }
        ),
        "market": project(batch[0]["claim"], "language region"),
        "units": wire_units,
        "corrections": corrections,
    }
    require(
        not source.get("scopeBatchPolicy")
        or experiment_model.utf8_size(stringify(payload)) <= 128 * 1024,
        "SCOPE_BATCH_PAYLOAD_TOO_LARGE_NO_TRUNCATION",
    )
    schema = contract["schema"]
    schema["fields"]["reviews"]["length"] = len(batch)
    schema["fields"]["reviews"]["item"]["fields"]["unitRef"]["values"] = [
        f"u{i}" for i in range(len(batch))
    ]
    return {
        "policy": source.get("textPolicy"),
        "audiencePolicy": source.get("audiencePolicy"),
        "payload": payload,
        "schema": schema,
        "system": contract["system"],
        "batch": batch,
    }


def refinements(ctx, value, path):
    if len(path) == 2 and path[0] == "reviews":
        unit = ctx["batch"][int(value["unitRef"][1:])]
        return [
            {**issue, "path": [*path, *issue["path"]]}
            for issue in review_issues(
                ctx, value, unit["hypothesisRequiresDirectFeedback"]
            )
        ]
    if not path and len({v["unitRef"] for v in value["reviews"]}) != len(ctx["batch"]):
        return [{"code": "custom", "path": ["reviews"]}]
    return []


def request(model, ctx):
    return experiment_model.request(
        model, ctx["payload"], ctx["policy"], system=ctx["system"]
    )


def bind(source, ctx, value, model, now):
    updated = {}
    for entry in value["reviews"]:
        unit = ctx["batch"][int(entry["unitRef"][1:])]
        ci = unit["claimIndex"]
        if ci not in updated:
            updated[ci] = {
                **unit["claim"],
                "semanticReview": {
                    "protocolVersion": 1,
                    **project(source, "textPolicy"),
                    "policyRevision": policy_revision(source),
                    "fingerprint": unit["fingerprint"],
                    "citations": [
                        copy.deepcopy(u["review"])
                        for u in units(source)
                        if u["claimIndex"] == ci and u.get("review")
                    ],
                },
            }
        updated[ci]["semanticReview"]["citations"].append(
            {
                **{k: v for k, v in entry.items() if k != "unitRef"},
                **project(source, "textPolicy"),
                "citationIndex": unit["citationIndex"],
                "model": model,
                "reviewedAt": now,
            }
        )
    return [updated.get(i, c) for i, c in enumerate(source["claims"])]


def summary(source):
    from . import fidelity_model

    all_units = units(source)
    reviewed = [u for u in all_units if u.get("review")]
    failed = [
        {**f, "quote": u["claim"]["citations"][u["citationIndex"]]["quote"]}
        for u in all_units
        if (f := current_failure(u, source))
    ]
    checks = [fidelity_model.current(u) for u in reviewed]
    technical = sum(bool(fidelity_model.current_failure(u, source)) for u in reviewed)
    unavailable = sum(len(c["citations"]) for c in source["claims"]) - len(all_units)
    originals = len(
        {e["id"] for e in source["evidence"] if not analysis_scope.excluded(e)}
    )
    represented = len({u["record"]["id"] for u in all_units})
    return {
        "reviewer": "ai",
        "protocolVersion": 1,
        "totalCitationUnits": len(all_units),
        "reviewedCitationUnits": len(reviewed),
        "pendingCitationUnits": len(all_units) - len(reviewed),
        "quoteFidelity": {
            "policyRevision": fidelity_model.POLICY,
            "total": len(all_units),
            "pending": len(all_units) - sum(bool(c) for c in checks) - technical,
            **{
                status: sum(c is not None and c["verdict"] == status for c in checks)
                for status in ("passed", "rejected", "uncertain")
            },
            "technicalFailed": technical,
        },
        **(
            {
                "semanticReviewFailures": {
                    "policyRevision": FAILURE_POLICY,
                    "failedCitationUnits": len(failed),
                    "audits": failed,
                }
            }
            if source.get("reviewFailurePolicy") == FAILURE_POLICY
            else {}
        ),
        "limitations": [
            f"Semantic policy revision: {policy_revision(source)}. Reviews from previous policies require re-review; historical audits are preserved.",
            "AI semantic review is an interpretation check, not a new fact, independent source or human acceptance.",
            f"Candidate-claim coverage: {represented} of {originals} currently authorized original records have eligible claim-citation units; {originals - represented} have no eligible candidate units. Completing all units is not a full semantic reading of every original; missing candidate claims does not establish that an original contains no useful information.",
            *(
                [
                    f"{unavailable} citation units were unavailable or outside the verified original/hypothesis/market scope; prior review text was not reused."
                ]
                if unavailable
                else []
            ),
        ],
        "audits": [
            {
                "hypothesisId": u["claim"]["hypothesisId"],
                "evidenceId": u["record"]["id"],
                "quote": u["claim"]["citations"][u["citationIndex"]]["quote"],
                "originalStatement": u["claim"]["statement"],
                **{
                    key: value
                    for key, value in u["review"].items()
                    if key != "citationIndex"
                },
                **(
                    {"quoteFidelity": check}
                    if (check := fidelity_model.current(u))
                    else {}
                ),
                **(
                    {"quoteFidelityFailure": failure}
                    if (failure := fidelity_model.current_failure(u, source))
                    else {}
                ),
            }
            for u in reviewed
        ],
    }


def sequence(work):
    import sys

    from . import review_sequence

    return (
        yield from review_sequence.sequence(
            work, sys.modules[__name__], "research_v3_semantic_review"
        )
    )
