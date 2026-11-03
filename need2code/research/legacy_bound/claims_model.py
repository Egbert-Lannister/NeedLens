"""Original passage-selection model contract and source-bound claim identities."""

import copy
import json
import unicodedata
from importlib.resources import files

from need2code.compat import JS_SPACE_PATTERN, js_trim, utf16_length, utf16_slice
from need2code.research.identity import bound_hash, stringify
from need2code.research.persistence import ResearchError

from . import analysis_scope as scope
from . import experiment_model
from .common import region, require

CONTRACT = json.loads(
    files(__package__).joinpath("claims_model_contract.json").read_text("utf-8")
)


def storage_key(claim):
    statement = js_trim(
        JS_SPACE_PATTERN.sub(" ", unicodedata.normalize("NFKC", claim["statement"]))
    )
    return "interpretation-v1:" + bound_hash(
        [
            scope.CLAIM_POLICY,
            claim["hypothesisId"],
            claim["language"],
            region(claim.get("region")),
            claim["semanticKey"],
            claim["stance"],
            statement,
        ]
    )


def current_identity(claim):
    return claim.get("interpretationPolicy") == scope.CLAIM_POLICY and claim.get(
        "storageKey"
    ) == storage_key(claim)


def eligible_prior(plan, evidence, claims):
    originals = {item["id"]: item for item in evidence}

    def permitted(claim, citation):
        item = originals.get(citation["evidenceId"])
        if (
            item is None
            or item["kind"] == "search_snippet"
            or claim["hypothesisId"] not in item["hypothesisIds"]
            or not scope.authorized(item, plan, claim["hypothesisId"])
            or not js_trim(citation["quote"])
            or citation["quote"] not in item["text"]
        ):
            return False
        market = scope.claim_market(item, plan)
        return (
            market is not None
            and market["language"] == claim["language"]
            and region(market.get("region")) == region(claim.get("region"))
        )

    return [
        c
        for c in claims
        if current_identity(c)
        and c["hypothesisId"] in {h["id"] for h in plan["hypotheses"]}
        and c["citations"]
        and all(permitted(c, citation) for citation in c["citations"])
        and set(c["evidenceIds"]) == {q["evidenceId"] for q in c["citations"]}
    ]


def context(plan, chunks, previous, corrections, policy, batch):
    require(batch in (None, scope.BATCH_POLICY), "UNREGISTERED_SCOPE_BATCH_POLICY")
    eligible = [chunk for chunk in chunks if scope.claim_market(chunk["record"], plan)]
    passages = scope.passages(eligible)
    ids = [
        h["id"]
        for h in plan["hypotheses"]
        if any(h["id"] in chunk["record"]["hypothesisIds"] for chunk in eligible)
    ]
    if not passages or not ids:
        return None
    if batch:
        require(
            len(eligible) <= 2
            and len({c["key"] for c in eligible}) == len(eligible)
            and len(ids) <= 3
            and all(
                utf16_length(c["text"]) <= 4000
                and stringify(scope.claim_market(c["record"], plan))
                == stringify(scope.claim_market(eligible[0]["record"], plan))
                for c in eligible
            ),
            "MULTIPLEX_CLAIM_SCOPE_CHANGED",
        )
    catalog = {f"p{index}": passage for index, passage in enumerate(passages)}
    registered = copy.deepcopy(CONTRACT[stringify([policy, batch, len(ids)])])
    records = {chunk["record"]["id"]: chunk["record"] for chunk in eligible}
    source_refs = {key: f"s{index}" for index, key in enumerate(records)}
    sources = []
    for item in records.values():
        attribution = (item.get("metadata") or {}).get("marketAttribution")
        sources.append(
            {
                "ref": source_refs[item["id"]],
                **({"title": item["title"]} if "title" in item else {}),
                "url": item["url"],
                "sourceId": item["sourceId"],
                "kind": item["kind"],
                **(
                    {
                        "marketAttribution": attribution,
                        "marketIndependentlyVerified": False,
                    }
                    if attribution in ("user_attested", "unknown")
                    else {}
                ),
                "originalOpening": utf16_slice(item["text"], 0, 1200),
                "openingIsPartial": utf16_length(item["text"]) > 1200,
            }
        )
    contexts = [
        {
            "ref": ref,
            "sourceRef": source_refs[p["evidenceId"]],
            "quote": p["quote"],
            "allowedHypothesisIds": [
                key for key in p["chunk"]["record"]["hypothesisIds"] if key in ids
            ],
            "language": p["chunk"]["record"]["language"],
            **(
                {"market": scope.claim_market(p["chunk"]["record"], plan)["region"]}
                if "region" in scope.claim_market(p["chunk"]["record"], plan)
                else {}
            ),
            "kind": p["chunk"]["record"]["kind"],
            "completeness": p["chunk"]["record"]["completeness"],
            "independentKey": p["chunk"]["record"]["independentKey"],
        }
        for ref, p in catalog.items()
    ]
    known = [
        {
            key: c[key]
            for key in (
                "hypothesisId",
                "language",
                "region",
                "semanticKey",
                "statement",
                "stance",
                "independentKeys",
            )
            if key in c
        }
        for c in previous
        if any(
            c["hypothesisId"] in chunk["record"]["hypothesisIds"]
            and c["language"] == chunk["record"]["language"]
            and (
                not batch
                or region(scope.claim_market(chunk["record"], plan).get("region"))
                == region(c.get("region"))
            )
            for chunk in eligible
        )
    ]
    required = [
        {
            "hypothesisId": key,
            "passageRefs": [
                ref
                for ref, p in catalog.items()
                if key in p["chunk"]["record"]["hypothesisIds"]
            ],
        }
        for key in ids
    ]
    limits = registered["outputLimits"]
    limits["maxPassageRefsPerClaim"], limits["allowedHypothesisIds"] = len(catalog), ids
    if batch:
        limits["requiredScopeCoverage"] = required
    goal = {
        "objective": plan["objective"],
        "targetUsers": plan["targetUsers"],
        "markets": plan["markets"],
        "hypotheses": [h for h in plan["hypotheses"] if h["id"] in ids],
    }
    payload = {
        "goal": goal,
        "sourceContext": sources,
        "passages": contexts,
        "knownClaims": known,
        "outputLimits": limits,
        "corrections": corrections,
    }
    if batch and experiment_model.utf8_size(stringify(payload)) > 128 * 1024:
        raise ResearchError("SCOPE_BATCH_PAYLOAD_TOO_LARGE_NO_TRUNCATION")
    schema = registered["schema"]
    claim_fields = schema["fields"]["claims"]["item"]["fields"]
    claim_fields["hypothesisId"]["values"] = ids
    claim_fields["passageRefs"]["item"]["values"] = list(catalog)
    claim_fields["passageRefs"]["max"] = len(catalog)
    if batch:
        coverage = schema["fields"]["scopeCoverage"]
        coverage["length"] = len(ids)
        coverage["item"]["fields"]["hypothesisId"]["values"] = ids
        coverage["item"]["fields"]["passageRefs"]["item"]["values"] = list(catalog)
    compact = {
        ref: {
            "evidenceId": p["evidenceId"],
            "quote": p["quote"],
            "independentKey": p["chunk"]["record"]["independentKey"],
            "hypothesisIds": p["chunk"]["record"]["hypothesisIds"],
            "market": scope.claim_market(p["chunk"]["record"], plan),
        }
        for ref, p in catalog.items()
    }
    return {
        "payload": payload,
        "system": registered["system"],
        "schema": schema,
        "catalog": compact,
        "required": required,
        "plan": plan,
        "policy": policy,
        "batch": batch,
    }


def refinements(context, value, path):
    issues = []
    if len(path) == 3 and path[0] == "claims" and path[2] == "passageRefs":
        if len(value) != len(set(value)):
            issues.append({"code": "custom", "path": path})
    elif len(path) == 2 and path[0] == "claims":
        if any(
            value["hypothesisId"] not in context["catalog"][ref]["hypothesisIds"]
            for ref in value["passageRefs"]
        ):
            issues.append({"code": "custom", "path": [*path, "passageRefs"]})
    elif not path and context["batch"]:
        coverage = value["scopeCoverage"]
        if len({row["hypothesisId"] for row in coverage}) != len(context["required"]):
            issues.append({"code": "custom", "path": ["scopeCoverage"]})
        for required in context["required"]:
            got = next(
                (
                    row
                    for row in coverage
                    if row["hypothesisId"] == required["hypothesisId"]
                ),
                None,
            )
            if (
                got is None
                or len(got["passageRefs"]) != len(required["passageRefs"])
                or len(set(got["passageRefs"])) != len(got["passageRefs"])
                or set(got["passageRefs"]) != set(required["passageRefs"])
            ):
                issues.append({"code": "custom", "path": ["scopeCoverage"]})
            if (
                sum(
                    c["hypothesisId"] == required["hypothesisId"]
                    for c in value["claims"]
                )
                > 8
            ):
                issues.append({"code": "custom", "path": ["claims"]})
    return issues


def request(model, context):
    return experiment_model.request(
        model, context["payload"], context["policy"], system=context["system"]
    )


def bind(value, context):
    result = []
    for claim in value["claims"]:
        chosen = [
            context["catalog"][ref] for ref in dict.fromkeys(claim["passageRefs"])
        ]
        market = chosen[0]["market"]
        require(all(p["market"] == market for p in chosen), "CLAIM_MARKET_CHANGED")
        item = {
            **{key: value for key, value in claim.items() if key != "passageRefs"},
            "language": market["language"],
            **({"region": market["region"]} if "region" in market else {}),
            "citations": [
                {"evidenceId": p["evidenceId"], "quote": p["quote"]} for p in chosen
            ],
            "evidenceIds": list(dict.fromkeys(p["evidenceId"] for p in chosen)),
            "independentKeys": list(dict.fromkeys(p["independentKey"] for p in chosen)),
        }
        item.update(
            interpretationPolicy=scope.CLAIM_POLICY, storageKey=storage_key(item)
        )
        if context["policy"]:
            item["textPolicy"] = context["policy"]
        result.append(item)
    return result


def merge(existing, incoming):
    item = {
        **incoming,
        "interpretationPolicy": scope.CLAIM_POLICY,
        "storageKey": storage_key(incoming),
    }
    if (
        not existing
        or not current_identity(existing)
        or existing["storageKey"] != item["storageKey"]
    ):
        return item
    citations = list(existing["citations"])
    for cite in incoming["citations"]:
        if cite not in citations:
            citations.append(cite)
    return {
        **existing,
        "citations": citations,
        **{
            key: list(dict.fromkeys([*existing[key], *incoming[key]]))
            for key in ("evidenceIds", "independentKeys", "limitations")
        },
    }


def sequence(work):
    from need2code.research.legacy_experiment_execution import InvalidResponse

    context = work["context"]
    if context is None:
        return []
    current = work["request"]
    for attempt in range(2):
        outcome = yield {
            "purpose": "research_claims",
            "request": current,
            "validation": {
                "schema": context["schema"],
                "refine_node": lambda value, path: refinements(context, value, path),
            },
        }
        if not isinstance(outcome, InvalidResponse):
            return bind(outcome, context)
        if attempt == 1 or outcome.diagnostic["finishReason"] == "content_filter":
            raise ResearchError("INVALID_LEGACY_CLAIM_OUTPUT", 422)
        payload = experiment_model.repair_input(
            context["payload"], outcome.response, outcome.diagnostic
        )
        current = {
            **current,
            "messages": [
                current["messages"][0],
                {"role": "user", "content": stringify(payload)},
            ],
        }
