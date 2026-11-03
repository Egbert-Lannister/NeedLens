"""Revalidate saved statement reviews without promoting failed interpretations."""

import copy
import re

from need2code.compat import js_trim, utf16_length

from ..identity import bound_hash, text_hash
from . import locators, qualifications
from .common import (
    array,
    canonical_hash,
    digest,
    market,
    object_fields,
    require,
    string,
)

LOCATOR = "bound-statement-locators-v2"
LEGACY = "bound-statement-entailment-v1"
AUDIENCE = "proposition-audience-v2"


def opposing(statement, selections):
    eligible = [
        s
        for s in selections
        if s["role"] == "oppose"
        and s["hypothesisId"] == statement["hypothesisId"]
        and market(s["market"]) == market(statement["market"])
    ]
    eligible.sort(key=lambda s: bound_hash([s["quote"], s["source"], s["context"]]))
    return [
        {
            "selectionRef": selection["ref"],
            "evidenceId": selection["evidenceId"],
            "role": selection["role"],
            "sourceRef": selection["sourceRef"],
            "source": selection["source"],
            "context": selection["context"],
            "quotes": [
                {"quoteRef": f"ce{i}:q{j}", **part}
                for j, part in enumerate(locators.slices(selection["quote"], 600, 64))
            ],
        }
        for i, selection in enumerate(eligible)
    ]


def omission(statement, unit, check, selections):
    visible = opposing(statement, selections)
    witnesses = check.get("omissionWitnesses")
    require(array(witnesses), "BOUND_OMISSION_WITNESS_REQUIRED")
    disposition = check["applicability"]["counterevidence"]
    require(
        bool(witnesses) == (disposition == "omitted"),
        "BOUND_OMISSION_WITNESS_DISPOSITION",
    )
    require(
        disposition != "not_available" or not visible,
        "BOUND_VISIBLE_COUNTEREVIDENCE_NOT_UNAVAILABLE",
    )
    quotes = {
        q["quoteRef"]
        for original in [*unit["originals"], *visible]
        for q in original["quotes"]
    }
    fragments = {f["fragmentRef"] for f in unit["fragments"]}
    seen = set()
    for witness in witnesses:
        key = (witness["fragmentRef"], witness["quoteRef"])
        require(
            key[0] in fragments
            and key[1] in quotes
            and key not in seen
            and string(witness["explanation"], 24, 2048, trim=True),
            "BOUND_OMISSION_WITNESS_NOT_VISIBLE",
        )
        seen.add(key)


def policy_hash(context, statement_market):
    result = {"protocol": "locator-v2"}
    if context.get("textPolicy"):
        result["textPolicy"] = context["textPolicy"]
    if context.get("counterevidencePolicy"):
        require(
            isinstance(context.get("selections"), list),
            "BOUND_COUNTEREVIDENCE_REGISTRY_REQUIRED",
        )
        visible = [
            {k: v for k, v in item.items() if k not in ("selectionRef", "evidenceId")}
            for item in opposing(
                {
                    "hypothesisId": context["hypothesis"]["id"],
                    "market": statement_market,
                },
                context["selections"],
            )
        ]
        result.update(
            counterevidencePolicy=context["counterevidencePolicy"],
            visibleCounterevidenceHash=bound_hash(visible),
        )
    for key in ("statementSemanticPolicy", "reviewContractPolicy"):
        if context.get(key):
            result[key] = context[key]
    result.update(
        hypothesis=context["hypothesis"],
        audiencePolicy=context.get("audiencePolicy", AUDIENCE),
    )
    return bound_hash(result)


def selection(value):
    code = "BOUND_REVIEW_UNREGISTERED_INPUT"
    require(
        isinstance(value, dict)
        and all(
            value.get(k)
            for k in ("ref", "evidenceId", "sourceRef", "reviewIdentity", "contentHash")
        ),
        code,
    )
    require(
        value.get("role") in ("support", "oppose", "context")
        and isinstance(value.get("quote"), str)
        and bool(js_trim(value["quote"]))
        and value.get("quoteSha256") == text_hash(value["quote"])
        and digest(value.get("textSha256"))
        and isinstance(value.get("context"), dict)
        and all(isinstance(value["context"].get(k), str) for k in ("before", "after"))
        and isinstance(value.get("source"), dict)
        and isinstance(value.get("market"), dict)
        and value["source"].get("language") == value["market"].get("language"),
        code,
    )


def statement(value, context):
    code = "BOUND_REVIEW_UNREGISTERED_INPUT"
    policy = context.get("textPolicy")
    require(policy in (None, "bounded-narrative-v1"), "RESEARCH_TEXT_POLICY_INVALID")
    require(
        isinstance(value, dict)
        and value.get("id")
        and value.get("hypothesisId")
        and value.get("kind") in ("fact", "inference")
        and value.get("role") in ("support", "oppose", "context")
        and isinstance(value.get("text"), str)
        and bool(js_trim(value["text"]))
        and utf16_length(value["text"]) <= (2048 if policy else 1200)
        and array(value.get("selectionRefs"), 1, 12)
        and len(set(value["selectionRefs"])) == len(value["selectionRefs"])
        and array(value.get("bindings"))
        and len(value["bindings"]) == len(value["selectionRefs"]),
        code,
    )
    for index, binding in enumerate(value["bindings"]):
        selection(binding)
        require(
            binding["ref"] == value["selectionRefs"][index]
            and binding["hypothesisId"] == value["hypothesisId"]
            and market(binding["market"]) == market(value["market"])
            and binding["role"] == value["role"],
            code,
        )
    qualifications.verify(value, context.get("statementSemanticPolicy"))


def parse_check(value, context, locator):
    required = (
        ["statementRef"]
        if locator
        else ["statementId", "statementSha256", "bindingsSha256"]
    )
    required += ["atomic", "assertions", "applicability", "reason", "limitations"]
    if context.get("counterevidencePolicy"):
        required.append("omissionWitnesses")
    if context.get("statementSemanticPolicy"):
        required.append("qualificationChecks")
    object_fields(value, required)
    parsed = copy.deepcopy(value)
    code = "BOUND_REVIEW_STALE_OR_INVALID"
    require(
        (
            string(value["statementRef"], 1, 40)
            if locator
            else string(value["statementId"])
            and digest(value["statementSha256"])
            and digest(value["bindingsSha256"])
        )
        and type(value["atomic"]) is bool
        and array(value["assertions"], 1, 16),
        code,
    )
    for assertion in value["assertions"]:
        object_fields(
            assertion,
            ("fragmentRef", "assessment", "quoteRefs")
            if locator
            else ("fragment", "assessment", "quoteSnippets"),
        )
        require(
            assertion["assessment"] in ("supported", "unsupported", "uncertain"), code
        )
        if locator:
            require(
                string(assertion["fragmentRef"], 1, 80)
                and array(assertion["quoteRefs"], 0, 64)
                and all(string(ref, 1, 80) for ref in assertion["quoteRefs"]),
                code,
            )
        else:
            require(
                string(assertion["fragment"], 1, 1200)
                and array(
                    assertion["quoteSnippets"],
                    0,
                    64 if context.get("reviewProtocol") == "locator-v2" else 8,
                ),
                code,
            )
            for snippet in assertion["quoteSnippets"]:
                object_fields(snippet, ("selectionRef", "text"))
                require(
                    string(snippet["selectionRef"])
                    and string(snippet["text"], 1, 1600)
                    and bool(js_trim(snippet["text"])),
                    code,
                )
    applicability = object_fields(
        value["applicability"],
        (
            "hypothesisFit",
            "audienceFit",
            "actor",
            "market",
            "role",
            "modality",
            "counterevidence",
        ),
    )
    require(
        applicability["hypothesisFit"]
        in ("direct", "contextual", "irrelevant", "uncertain")
        and applicability["audienceFit"]
        in ("match", "mismatch", "uncertain", "not_required")
        and all(
            applicability[k] in ("preserved", "violated", "uncertain")
            for k in ("actor", "market", "role", "modality")
        )
        and applicability["counterevidence"]
        in (
            "addressed",
            "not_applicable",
            "omitted",
            "uncertain",
            *(["not_available"] if context.get("counterevidencePolicy") else []),
        ),
        code,
    )
    require(
        string(
            value["reason"], 1, 2048 if context.get("textPolicy") else 900, trim=True
        )
        and array(value["limitations"], 0, 6)
        and all(
            string(limit, 1, 1024 if context.get("textPolicy") else 480, trim=True)
            for limit in value["limitations"]
        ),
        code,
    )
    parsed["reason"] = js_trim(value["reason"])
    parsed["limitations"] = [js_trim(limit) for limit in value["limitations"]]
    if "omissionWitnesses" in value:
        require(array(value["omissionWitnesses"], 0, 16), code)
        for witness in parsed["omissionWitnesses"]:
            object_fields(witness, ("fragmentRef", "quoteRef", "explanation"))
            require(
                string(witness["fragmentRef"], 1, 80)
                and string(witness["quoteRef"], 1, 80)
                and string(witness["explanation"], 24, 2048, trim=True),
                code,
            )
            witness["explanation"] = js_trim(witness["explanation"])
    if "qualificationChecks" in value:
        require(array(value["qualificationChecks"], 0, 16), code)
        for qualification in parsed["qualificationChecks"]:
            qualifications.check_schema(qualification)
            qualification["reason"] = js_trim(qualification["reason"])
    return parsed


def disposition(candidate, check, context=None):
    a = check["applicability"]
    limits = check.get("qualificationChecks", [])
    preservation = [a[k] for k in ("actor", "market", "role", "modality")]
    factual_not_required = (
        bool(context)
        and context.get("audiencePolicy", AUDIENCE) == AUDIENCE
        and not context["hypothesis"]["requiresDirectFeedback"]
    )
    if (
        not check["atomic"]
        or any(v["assessment"] == "unsupported" for v in check["assertions"] + limits)
        or "violated" in preservation
        or a["hypothesisFit"] == "irrelevant"
        or a["audienceFit"] == "mismatch"
        or a["counterevidence"] == "omitted"
        or candidate["role"] != "context"
        and (
            a["hypothesisFit"] == "contextual"
            or a["audienceFit"] == "not_required"
            and not factual_not_required
        )
    ):
        return "needs_revision"
    if (
        any(v["assessment"] == "uncertain" for v in check["assertions"] + limits)
        or "uncertain" in preservation
        or any(
            a[k] == "uncertain"
            for k in ("hypothesisFit", "audienceFit", "counterevidence")
        )
    ):
        return "uncertain"
    used = {
        q["selectionRef"]
        for a in check["assertions"]
        if a["assessment"] == "supported"
        for q in a["quoteSnippets"]
    }
    return (
        "needs_revision"
        if any(b["ref"] not in used for b in candidate["bindings"])
        else "pass"
    )


def verify_original(candidate, review, context):
    statement(candidate, context)
    require(
        review.get("textPolicy") == context.get("textPolicy"),
        "BOUND_REVIEW_TEXT_POLICY_CHANGED",
    )
    v2 = review.get("protocol") == LOCATOR
    require(
        review.get("protocol") in (LEGACY, LOCATOR)
        and all(review.get(k) == v for k, v in locators.identity(candidate).items())
        and review.get("status") in ("pass", "needs_revision", "uncertain", "failed")
        and isinstance(review.get("reason"), str)
        and bool(js_trim(review["reason"]))
        and array(review.get("limitations"))
        and all(isinstance(v, str) for v in review["limitations"]),
        "BOUND_REVIEW_STALE_OR_INVALID",
    )
    require(
        (context.get("reviewProtocol") == "locator-v2") == v2,
        "BOUND_REVIEW_PROTOCOL_CHANGED",
    )
    if v2:
        require(
            context["hypothesis"]["id"] == candidate["hypothesisId"]
            and type(context["hypothesis"].get("requiresDirectFeedback")) is bool
            and review.get("policyHash") == policy_hash(context, candidate["market"]),
            "BOUND_REVIEW_POLICY_CHANGED",
        )
    require(
        review["status"] == "failed" or not review.get("technicalFailure"),
        "BOUND_REVIEW_INVALID_FAILURE",
    )
    if review["status"] == "failed":
        if review.get("technicalFailure") or context.get("reviewFailurePolicy"):
            from .failures import verify_bound_failure

            verify_bound_failure(candidate, review, context)
        require(
            not any(k in review for k in ("check", "locatorCheck", "locatorUnit"))
            and review.get("failureCode")
            in (
                "invalid_model_output",
                "model_output_truncated",
                "invalid_review_response",
            ),
            "BOUND_REVIEW_INVALID_FAILURE",
        )
        return
    if v2:
        check = parse_check(review.get("locatorCheck"), context, True)
        unit = review.get("locatorUnit")
        require(
            isinstance(unit, dict)
            and isinstance(unit.get("statementRef"), str)
            and re.fullmatch(r"s\d+", unit["statementRef"], re.ASCII) is not None,
            "BOUND_REVIEW_STALE_OR_INVALID",
        )
        require(
            bound_hash(unit)
            == bound_hash(locators.register(candidate, int(unit["statementRef"][1:]))),
            "BOUND_REVIEW_STALE_OR_INVALID",
        )
        normalized = locators.normalize(candidate, unit, check)
        qualifications.checks(
            candidate,
            unit,
            check.get("qualificationChecks"),
            context.get("statementSemanticPolicy"),
        )
        if context.get("counterevidencePolicy"):
            omission(candidate, unit, check, context.get("selections", []))
        require(
            bound_hash(normalized) == bound_hash(review.get("check")),
            "BOUND_REVIEW_STALE_OR_INVALID",
        )
    parsed = parse_check(
        review.get("check"),
        context if v2 else {"textPolicy": context.get("textPolicy")},
        False,
    )
    offset = 0
    bindings = {b["ref"]: b for b in candidate["bindings"]}
    for assertion in parsed["assertions"]:
        start = candidate["text"].find(assertion["fragment"], offset)
        require(
            start >= 0 and not js_trim(candidate["text"][offset:start]),
            "BOUND_REVIEW_STALE_OR_INVALID",
        )
        offset = start + len(assertion["fragment"])
        require(
            assertion["assessment"] != "supported" or bool(assertion["quoteSnippets"]),
            "BOUND_REVIEW_STALE_OR_INVALID",
        )
        require(
            all(
                q["selectionRef"] in bindings
                and q["text"] in bindings[q["selectionRef"]]["quote"]
                for q in assertion["quoteSnippets"]
            ),
            "BOUND_REVIEW_STALE_OR_INVALID",
        )
    require(
        not js_trim(candidate["text"][offset:])
        and all(parsed[k] == v for k, v in locators.identity(candidate).items())
        and disposition(candidate, parsed, context if v2 else None) == review["status"]
        and parsed["reason"] == review["reason"]
        and bound_hash(parsed["limitations"]) == bound_hash(review["limitations"]),
        "BOUND_REVIEW_STALE_OR_INVALID",
    )


def verify(candidate, review, context):
    qualifications.verify(candidate, context.get("statementSemanticPolicy"))
    if not review.get("reuse"):
        verify_original(candidate, review, context)
        return
    require(
        context.get("scopeReusePolicy") == "confirmed-scope-reuse-v1",
        "BOUND_REUSE_POLICY_REQUIRED",
    )
    receipt = review["reuse"]
    require(
        receipt.get("protocol") == "confirmed-scope-review-reuse-v1"
        and receipt.get("receiptHash")
        == canonical_hash({k: v for k, v in receipt.items() if k != "receiptHash"})
        and not receipt["originalReview"].get("reuse"),
        "BOUND_REUSE_RECEIPT_INVALID",
    )
    original, old_review = receipt["originalStatement"], receipt["originalReview"]
    verify_original(original, old_review, context)
    require(
        canonical_hash(candidate.get("qualifications"))
        == canonical_hash(qualifications.remap(original, candidate["bindings"])),
        "BOUND_REUSE_QUALIFICATION_CHANGED",
    )
    require(
        all(
            original[k] == candidate[k]
            for k in ("hypothesisId", "text", "kind", "role")
        )
        and market(original["market"]) == market(candidate["market"])
        and all(review[k] == old_review[k] for k in ("status", "reason"))
        and canonical_hash(review["limitations"])
        == canonical_hash(old_review["limitations"])
        and all(review.get(k) == v for k, v in locators.identity(candidate).items()),
        "BOUND_REUSE_STATEMENT_CHANGED",
    )
    mapping = receipt["selectionMapping"]
    count = len(original["bindings"])
    require(
        len(mapping) == count == len(candidate["bindings"])
        and len({m["from"] for m in mapping})
        == count
        == len({m["to"] for m in mapping}),
        "BOUND_REUSE_BINDING_MAP",
    )
    for i, binding in enumerate(original["bindings"]):
        matched = next((m for m in mapping if m["from"] == binding["ref"]), None)
        current = candidate["bindings"][i]
        source_identity = lambda b: canonical_hash(
            {k: v for k, v in b.items() if k not in ("ref", "evidenceId")}
        )
        require(
            matched is not None
            and matched["to"] == current["ref"] == candidate["selectionRefs"][i]
            and source_identity(binding) == source_identity(current),
            "BOUND_REUSE_ORIGINAL_CHANGED",
        )
