"""Legacy quote-fidelity localization and audit schemas (UTF-16, not codepoints)."""

import re
import unicodedata

from need2code.compat import js_trim, utf16_length, utf16_slice

from ..recovery_contracts import timestamp
from .common import array, digest, integer, object_fields, present, require, string

CODE = "INVALID_LEGACY_QUOTE_FIDELITY"
ROLES = ("support", "oppose", "context", "irrelevant")


def spans(value):
    require(array(value, 0, 4), CODE)
    for span in value:
        object_fields(span, ("start", "end", "text"), code=CODE)
        require(
            integer(span["start"])
            and integer(span["end"], 1)
            and string(span["text"], 1, 1600),
            CODE,
        )


def valid_span(quote, span):
    return (
        0 <= span["start"] < span["end"] <= utf16_length(quote)
        and utf16_slice(quote, span["start"], span["end"]) == span["text"]
    )


def schema(value):
    object_fields(
        value,
        (
            "protocolVersion",
            "policyRevision",
            "citationIndex",
            "fingerprint",
            "semanticFingerprint",
            "phase1OutputHash",
            "exactQuoteHash",
            "candidateRelation",
            "verdict",
            "fields",
            "applicability",
            "effectiveRole",
            "model",
            "checkedAt",
        ),
        ("textPolicy",),
        CODE,
    )
    require(
        type(value["protocolVersion"]) is int
        and value["protocolVersion"] == 1
        and value.get("textPolicy") in (None, "bounded-narrative-v1")
        and string(value["policyRevision"], 1, 100_000)
        and integer(value["citationIndex"])
        and all(
            digest(value[k])
            for k in (
                "fingerprint",
                "semanticFingerprint",
                "phase1OutputHash",
                "exactQuoteHash",
            )
        )
        and value["candidateRelation"]
        in ("preserved", "narrowed", "changed", "uncertain")
        and value["verdict"] in ("passed", "rejected", "uncertain")
        and value["effectiveRole"] in ROLES
        and string(value["model"], 1, 100_000)
        and timestamp(value["checkedAt"]) is not None
        and value["checkedAt"].endswith("Z")
        and array(value["fields"], 1, 6),
        CODE,
    )
    for field in value["fields"]:
        object_fields(field, ("fieldRef", "assertions"), code=CODE)
        require(
            string(field["fieldRef"], 1, 100_000) and array(field["assertions"], 1, 16),
            CODE,
        )
        for assertion in field["assertions"]:
            object_fields(
                assertion, ("fragment", "assessment", "quoteSpans"), code=CODE
            )
            require(
                string(assertion["fragment"], 1, 1200)
                and assertion["assessment"]
                in (
                    "supported",
                    "bounded_absence",
                    "interpretive",
                    "unsupported",
                    "uncertain",
                ),
                CODE,
            )
            spans(assertion["quoteSpans"])
    application = object_fields(
        value["applicability"],
        ("audienceFit", "hypothesisFit", "proposedRole", "reason", "quoteSpans"),
        code=CODE,
    )
    # evaluator.ts deliberately uses the historical base schema (900 units),
    # even when the receipt carries a textPolicy. Match it, do not relax it.
    require(
        application["audienceFit"] in ("match", "mismatch", "uncertain", "not_required")
        and application["hypothesisFit"]
        in ("direct", "contextual", "irrelevant", "uncertain")
        and application["proposedRole"] in ROLES
        and string(application["reason"], 1, 900),
        CODE,
    )
    spans(application["quoteSpans"])


def verdict(fields, relation, role):
    assessments = [a["assessment"] for f in fields for a in f["assertions"]]
    if (
        relation == "changed"
        or relation == "narrowed"
        and role in ("support", "oppose")
        or "unsupported" in assessments
    ):
        return "rejected"
    return (
        "uncertain"
        if relation == "uncertain" or "uncertain" in assessments
        else "passed"
    )


def fields(review, quote, values):
    originals = []
    if review.get("groundedStatement"):
        originals.append(("statement", review["groundedStatement"]))
    originals.append(("reason", review["reason"]))
    originals += [
        (f"limitation{i}", text) for i, text in enumerate(review["limitations"])
    ]
    require(len(values) == len(originals) == len({f["fieldRef"] for f in values}), CODE)
    for field_ref, text in originals:
        field = next((f for f in values if f["fieldRef"] == field_ref), None)
        field = present(field, CODE)
        raw = text.encode("utf-16-le", "surrogatepass")
        covered = bytearray(len(raw) // 2)
        for assertion in field["assertions"]:
            fragment = assertion["fragment"].encode("utf-16-le", "surrogatepass")
            require(
                fragment in raw
                and all(valid_span(quote, s) for s in assertion["quoteSpans"])
                and (
                    assertion["assessment"] != "supported"
                    or bool(assertion["quoteSpans"])
                ),
                CODE,
            )
            # Search aligned UTF-16 units, allowing overlapping occurrences.
            for start in range(0, len(raw) - len(fragment) + 1, 2):
                if raw[start : start + len(fragment)] == fragment:
                    covered[start // 2 : (start + len(fragment)) // 2] = b"\x01" * (
                        len(fragment) // 2
                    )
        # The original iterates JS text[i], so astral surrogate units are not
        # themselves Unicode letters/numbers. Preserve that old rule exactly.
        require(
            all(
                covered[i]
                or unicodedata.category(utf16_slice(text, i, i + 1))[0]
                not in ("L", "N")
                for i in range(len(covered))
            ),
            CODE,
        )


FIDELITY_PATHS = {
    "checks",
    "unitRef",
    "candidateRelation",
    "fields",
    "fieldRef",
    "assertions",
    "fragment",
    "assessment",
    "quoteSnippets",
    "applicability",
    "audienceFit",
    "hypothesisFit",
    "proposedRole",
    "reason",
    "[key]",
}


def failure(value):
    from .failures import attempts

    object_fields(
        value,
        (
            "protocolVersion",
            "status",
            "runId",
            "revision",
            "claimId",
            "citationIndex",
            "policyRevision",
            "fingerprint",
            "semanticFingerprint",
            "phase1OutputHash",
            "exactQuoteHash",
            "batchFingerprint",
            "requestPayloadSha256",
            "batchUnitFingerprints",
            "unitRef",
            "errorCode",
            "attempts",
            "failedAt",
        ),
        ("textPolicy",),
        CODE,
    )
    require(
        type(value["protocolVersion"]) is int
        and value["protocolVersion"] == 1
        and value["status"] == "check_failed"
        and value.get("textPolicy") in (None, "bounded-narrative-v1")
        and string(value["runId"])
        and string(value["claimId"])
        and integer(value["revision"], 1)
        and integer(value["citationIndex"])
        and string(value["policyRevision"], 1, 100_000)
        and all(
            digest(value[k])
            for k in (
                "fingerprint",
                "semanticFingerprint",
                "phase1OutputHash",
                "exactQuoteHash",
                "batchFingerprint",
                "requestPayloadSha256",
            )
        )
        and array(value["batchUnitFingerprints"], 1, 4)
        and all(digest(x) for x in value["batchUnitFingerprints"])
        and isinstance(value["unitRef"], str)
        and re.fullmatch(r"u[0-3]", value["unitRef"]) is not None
        and timestamp(value["failedAt"]) is not None
        and value["failedAt"].endswith("Z"),
        CODE,
    )
    attempts(value["attempts"], value["errorCode"], FIDELITY_PATHS, fidelity=True)


def nonempty(value):
    return isinstance(value, str) and bool(js_trim(value))
