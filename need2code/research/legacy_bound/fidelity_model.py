"""Original quote-only second review; exact anchors never imply semantic truth."""

import copy
import json
import unicodedata
from importlib.resources import files
from typing import Any

from need2code.compat import utf16_length, utf16_slice

from ..identity import bound_hash, stringify
from ..persistence import ResearchError
from . import experiment_model, fidelity, semantic_model
from .common import require

POLICY = "2026-10-04-quote-only-applicability-v3"
CONTRACT = json.loads(
    files(__package__).joinpath("fidelity_model_contract.json").read_text("utf-8")
)
project = experiment_model.project


def fields(review):
    return (
        (
            [{"fieldRef": "statement", "text": review["groundedStatement"]}]
            if review.get("groundedStatement")
            else []
        )
        + [{"fieldRef": "reason", "text": review["reason"]}]
        + [
            {"fieldRef": f"limitation{i}", "text": text}
            for i, text in enumerate(review["limitations"])
        ]
    )


def binding(unit):
    require(bool(unit.get("review")), "LEGACY_FIDELITY_REQUIRES_REVIEW")
    experiment_model.policy_name(unit.get("textPolicy"))
    result = {
        **project(unit, "textPolicy"),
        "policyRevision": POLICY,
        "semanticFingerprint": unit["fingerprint"],
        "phase1OutputHash": bound_hash(
            {
                key: value
                for key, value in unit["review"].items()
                if key != "citationIndex"
            }
        ),
        "exactQuoteHash": bound_hash(
            unit["claim"]["citations"][unit["citationIndex"]]["quote"]
        ),
    }
    return {**result, "fingerprint": bound_hash(result)}


def role(prior, application, requires=False):
    if (
        prior == "irrelevant"
        or application["hypothesisFit"] == "irrelevant"
        or application["proposedRole"] == "irrelevant"
    ):
        return "irrelevant"
    if requires and application["audienceFit"] == "not_required":
        return "context"
    if (
        prior in ("support", "oppose")
        and application["proposedRole"] == prior
        and application["hypothesisFit"] == "direct"
        and application["audienceFit"] in ("match", "not_required")
        and application["quoteSpans"]
    ):
        return prior
    return "context"


def valid_application(quote, application):
    return all(
        fidelity.valid_span(quote, span) for span in application["quoteSpans"]
    ) and (
        application["proposedRole"] not in ("support", "oppose")
        or bool(application["quoteSpans"])
    )


def current(unit):
    if not unit.get("review"):
        return None
    expected = binding(unit)
    matches = [
        c
        for c in unit["claim"].get("quoteFidelityChecks", [])
        if isinstance(c, dict)
        and c.get("citationIndex") == unit["citationIndex"]
        and c.get("fingerprint") == expected["fingerprint"]
    ]
    if len(matches) != 1:
        return None
    value = matches[0]
    quote = unit["claim"]["citations"][unit["citationIndex"]]["quote"]
    try:
        fidelity.schema(value)
        require(
            value.get("textPolicy") == unit.get("textPolicy")
            and all(value.get(key) == entry for key, entry in expected.items()),
            "INVALID_FIDELITY",
        )
        require(
            value["verdict"]
            == fidelity.verdict(
                value["fields"], value["candidateRelation"], unit["review"]["role"]
            )
            and valid_application(quote, value["applicability"])
            and value["effectiveRole"]
            == role(
                unit["review"]["role"],
                value["applicability"],
                unit["hypothesisRequiresDirectFeedback"],
            ),
            "INVALID_FIDELITY",
        )
        fidelity.fields(unit["review"], quote, value["fields"])
    except (ResearchError, ValueError, TypeError, KeyError):
        return None
    # Zod returns schema-ordered objects. That order participates in subsequent
    # legacy reviewIdentity hashes, even when the stored JSON has another order.
    result = project(
        value,
        "protocolVersion textPolicy policyRevision citationIndex fingerprint semanticFingerprint phase1OutputHash exactQuoteHash candidateRelation verdict fields applicability effectiveRole model checkedAt",
    )
    result["fields"] = [
        {
            "fieldRef": field["fieldRef"],
            "assertions": [
                {
                    "fragment": a["fragment"],
                    "assessment": a["assessment"],
                    "quoteSpans": [
                        project(s, "start end text") for s in a["quoteSpans"]
                    ],
                }
                for a in field["assertions"]
            ],
        }
        for field in value["fields"]
    ]
    result["applicability"] = {
        **project(
            value["applicability"], "audienceFit hypothesisFit proposedRole reason"
        ),
        "quoteSpans": [
            project(s, "start end text") for s in value["applicability"]["quoteSpans"]
        ],
    }
    return result


def current_failure(unit, source):
    from .failures import ordered_attempts

    scope = source.get("reviewScope")
    if (
        not scope
        or not unit.get("review")
        or not unit["claim"].get("id")
        or current(unit)
    ):
        return None
    expected = binding(unit)
    matches = [
        f
        for f in unit["claim"].get("quoteFidelityFailures", [])
        if isinstance(f, dict)
        and all(
            f.get(key) == value
            for key, value in {
                **scope,
                "claimId": unit["claim"]["id"],
                "citationIndex": unit["citationIndex"],
                "fingerprint": expected["fingerprint"],
            }.items()
        )
    ]
    if len(matches) != 1:
        return None
    value = matches[0]
    try:
        fidelity.failure(value)
        require(
            all(value.get(key) == entry for key, entry in expected.items()),
            "INVALID_FAILURE",
        )
        hashes = value["batchUnitFingerprints"]
        require(
            value["unitRef"] in [f"u{i}" for i in range(len(hashes))]
            and hashes[int(value["unitRef"][1:])] == expected["fingerprint"]
            and len(set(hashes)) == len(hashes),
            "INVALID_FAILURE",
        )
        require(
            value["batchFingerprint"]
            == bound_hash(
                {
                    "protocolVersion": 1,
                    **scope,
                    "requestPayloadSha256": value["requestPayloadSha256"],
                    "batchUnitFingerprints": hashes,
                }
            ),
            "INVALID_FAILURE",
        )
    except (ResearchError, ValueError, TypeError, KeyError):
        return None
    result = project(
        value,
        "protocolVersion textPolicy status runId revision claimId citationIndex policyRevision fingerprint semanticFingerprint phase1OutputHash exactQuoteHash batchFingerprint requestPayloadSha256 batchUnitFingerprints unitRef errorCode attempts failedAt",
    )
    result["attempts"] = ordered_attempts(value["attempts"])
    return result


def select(source):
    semantic_model.registered(source)
    pending = [
        u
        for u in semantic_model.units(source)
        if u.get("review") and not current(u) and not current_failure(u, source)
    ]
    if source.get("inflightWork"):
        from . import inflight

        inherited = inflight.select(
            source["inflightWork"],
            "quote_fidelity",
            pending,
            lambda u: stringify(
                [u["claim"]["id"], u["citationIndex"], binding(u)["fingerprint"]]
            ),
        )
        require(
            not inherited
            or semantic_model.same_quote(inherited, "scope-multiplex-v1", 4)
            == inherited,
            "INFLIGHT_WORK_REVIEW_SCOPE_CHANGED",
        )
        return inherited
    if pending and not source.get("scopeBatchPolicy"):
        pending = [
            u
            for u in pending
            if u["claim"].get("region", "") == pending[0]["claim"].get("region", "")
        ]
    return semantic_model.same_quote(pending, source.get("scopeBatchPolicy"), 4)


def context(source):
    batch = select(source)
    if not batch:
        return None
    first, plan = batch[0], source["plan"]
    multiplex = source.get("scopeBatchPolicy")
    payload = {
        "policyRevision": POLICY,
        **project(plan, "objective targetUsers"),
        **(
            {
                "scopeBatchPolicy": multiplex,
                "hypotheses": [
                    h
                    for h in plan["hypotheses"]
                    if any(u["claim"]["hypothesisId"] == h["id"] for u in batch)
                ],
            }
            if multiplex
            else {
                "hypothesis": next(
                    h
                    for h in plan["hypotheses"]
                    if h["id"] == first["claim"]["hypothesisId"]
                )
            }
        ),
        "market": project(first["claim"], "language region"),
        "sourceIdentity": project(first["record"], "sourceId url kind"),
        "exactQuote": first["claim"]["citations"][first["citationIndex"]]["quote"],
        "units": [
            {
                "unitRef": f"u{i}",
                **(
                    {
                        "hypothesis": next(
                            h
                            for h in plan["hypotheses"]
                            if h["id"] == u["claim"]["hypothesisId"]
                        )
                    }
                    if multiplex
                    else {}
                ),
                "originalCandidate": project(
                    u["claim"], "statement stance limitations"
                ),
                "phaseOneClassification": project(
                    u["review"], "role grounding audienceFit"
                ),
                "fields": fields(u["review"]),
            }
            for i, u in enumerate(batch)
        ],
    }
    require(
        not multiplex or experiment_model.utf8_size(stringify(payload)) <= 128 * 1024,
        "SCOPE_BATCH_PAYLOAD_TOO_LARGE_NO_TRUNCATION",
    )
    contract = copy.deepcopy(CONTRACT[stringify([source.get("textPolicy"), multiplex])])
    schema = contract["schema"]
    schema["fields"]["checks"]["length"] = len(batch)
    schema["fields"]["checks"]["item"]["fields"]["unitRef"]["values"] = [
        f"u{i}" for i in range(len(batch))
    ]
    return {
        "policy": source.get("textPolicy"),
        "payload": payload,
        "schema": schema,
        "system": contract["system"],
        "batch": batch,
    }


def spans(quote, snippets):
    result = []
    for text in snippets:
        index = quote.find(text)
        start = utf16_length(quote[:index]) if index >= 0 else -1
        result.append({"start": start, "end": start + utf16_length(text), "text": text})
    return result


def application(quote, value):
    return {
        **{key: item for key, item in value.items() if key != "quoteSnippets"},
        "quoteSpans": spans(quote, value["quoteSnippets"]),
    }


def convert_fields(quote, value):
    return [
        {
            "fieldRef": f["fieldRef"],
            "assertions": [
                {
                    "fragment": a["fragment"],
                    "assessment": a["assessment"],
                    "quoteSpans": spans(quote, a["quoteSnippets"]),
                }
                for a in f["assertions"]
            ],
        }
        for f in value
    ]


def field_issues(review, quote, values):
    originals = fields(review)
    if len(values) != len(originals) or len({f["fieldRef"] for f in values}) != len(
        values
    ):
        return [{"rule": "field_set", "path": ["fields"]}]
    issues = []
    for original in originals:
        index = next(
            (i for i, f in enumerate(values) if f["fieldRef"] == original["fieldRef"]),
            None,
        )
        if index is None:
            issues.append(
                {
                    "rule": "field_set",
                    "path": ["fields"],
                    "fieldRef": original["fieldRef"],
                }
            )
            continue
        text = original["text"]
        covered: set[int] = set()
        initial = len(issues)

        def fail(rule, path, index=index, original=original):
            issues.append(
                {
                    "rule": rule,
                    "path": ["fields", index, *path],
                    "fieldRef": original["fieldRef"],
                }
            )

        for ai, assertion in enumerate(values[index]["assertions"]):
            fragment = assertion["fragment"]
            if fragment not in text:
                fail("nonliteral_fragment", ["assertions", ai, "fragment"])
                break
            at = text.find(fragment)
            while at >= 0:
                start = utf16_length(text[:at])
                covered.update(range(start, start + utf16_length(fragment)))
                at = text.find(fragment, at + 1)
            if assertion["assessment"] == "supported" and not assertion["quoteSpans"]:
                fail("missing_support_anchor", ["assertions", ai, "quoteSnippets"])
                break
            bad = next(
                (
                    i
                    for i, s in enumerate(assertion["quoteSpans"])
                    if not fidelity.valid_span(quote, s)
                ),
                None,
            )
            if bad is not None:
                fail(
                    "nonliteral_quote_snippet", ["assertions", ai, "quoteSnippets", bad]
                )
                break
        if len(issues) == initial and any(
            i not in covered
            and unicodedata.category(utf16_slice(text, i, i + 1))[0] in ("L", "N")
            for i in range(utf16_length(text))
        ):
            fail("field_coverage", ["assertions"])
    return issues


def refinements(ctx, value, path):
    if path:
        return []
    issues: list[dict[str, Any]] = []
    if len({c["unitRef"] for c in value["checks"]}) != len(ctx["batch"]):
        issues.append({"code": "custom", "path": []})
    quote = ctx["payload"]["exactQuote"]
    for i, check in enumerate(value["checks"]):
        unit = ctx["batch"][int(check["unitRef"][1:])]
        for issue in field_issues(
            unit["review"], quote, convert_fields(quote, check["fields"])
        ):
            issues.append(
                {
                    "code": "custom",
                    "path": ["checks", i, *issue["path"]],
                    "fidelity": {
                        "rule": issue["rule"],
                        "unitRef": check["unitRef"],
                        **project(issue, "fieldRef"),
                    },
                }
            )
        if not valid_application(quote, application(quote, check["applicability"])):
            issues.append(
                {
                    "code": "custom",
                    "path": ["checks", i, "applicability"],
                    "fidelity": {
                        "rule": "invalid_applicability_anchor",
                        "unitRef": check["unitRef"],
                    },
                }
            )
    return issues


def request(model, ctx):
    return experiment_model.request(
        model, ctx["payload"], ctx["policy"], system=ctx["system"]
    )


def bind(source, ctx, value, model, now):
    updated: dict[int, Any] = {}
    quote = ctx["payload"]["exactQuote"]
    for entry in value["checks"]:
        unit = ctx["batch"][int(entry["unitRef"][1:])]
        ci = unit["claimIndex"]
        claim = updated.get(ci, {**unit["claim"]})
        bound = binding(unit)
        converted, applies = (
            convert_fields(quote, entry["fields"]),
            application(quote, entry["applicability"]),
        )
        retained = [
            c
            for c in claim.get("quoteFidelityChecks", [])
            if c["citationIndex"] != unit["citationIndex"]
            or c["fingerprint"] != bound["fingerprint"]
        ]
        claim["quoteFidelityChecks"] = [
            *retained,
            {
                "protocolVersion": 1,
                **bound,
                "citationIndex": unit["citationIndex"],
                "candidateRelation": entry["candidateRelation"],
                "verdict": fidelity.verdict(
                    converted, entry["candidateRelation"], unit["review"]["role"]
                ),
                "fields": converted,
                "applicability": applies,
                "effectiveRole": role(
                    unit["review"]["role"],
                    applies,
                    unit["hypothesisRequiresDirectFeedback"],
                ),
                "model": model,
                "checkedAt": now,
            },
        ]
        updated[ci] = claim
    return [updated.get(i, c) for i, c in enumerate(source["claims"])]


def sequence(work):
    import sys

    from . import review_sequence

    return (
        yield from review_sequence.sequence(
            work, sys.modules[__name__], "research_v3_quote_fidelity"
        )
    )
