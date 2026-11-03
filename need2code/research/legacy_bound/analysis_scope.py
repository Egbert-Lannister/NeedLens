"""Exact saved-original analysis scheduling and completion identities."""

import re
from typing import Any

from need2code.compat import js_trim, utf16_length, utf16_slice
from need2code.research.identity import bound_hash
from need2code.research.legacy_materials import extend_collection
from need2code.research.source_profile import profile

from .common import region, require
from .experiment_model import canonical

PROTOCOL = "saved-original-hypothesis-analysis-v1"
CLAIM_POLICY = "source-bound-statement-identity-v1"
BATCH_POLICY = "scope-multiplex-v1"


def excluded(item):
    return any(
        (item.get("metadata") or {}).get(key) is True
        for key in ("excluded", "deleted", "superseded")
    )


def authorized(item, plan, hypothesis):
    meta = item.get("metadata") or {}
    method = item.get("method")
    return (
        item["sourceId"] in plan["sourceIds"]
        or hypothesis in item["hypothesisIds"]
        and (
            item["sourceId"] == "manual"
            and item["kind"] == "manual"
            and (
                method == "existing_project_import"
                and meta.get("imported") is True
                or method == "user_submitted_experiment"
                and meta.get("userAttested") is True
                or method == "user_supplement"
            )
            or item["sourceId"] == "survey"
            and item["kind"] == "survey"
            and method == "survey_response"
            or item["sourceId"] == "web"
            and item["kind"] == "article"
            and method == "existing_page_import"
        )
    )


def market(item, plan):
    meta = item.get("metadata") or {}
    markets = [m for m in plan["markets"] if m["language"] == item["language"]]
    return next(
        (
            m
            for m in markets
            if m.get("region")
            and meta.get("marketVerified") is True
            and region(m["region"]) == region(item.get("market"))
        ),
        None,
    ) or next((m for m in markets if not m.get("region")), None)


def claim_market(item, plan):
    if (
        excluded(item)
        or profile(item)["discoveryOnly"]
        or (item.get("metadata") or {}).get("languageVerified") is False
        or not set(item["hypothesisIds"]) & {h["id"] for h in plan["hypotheses"]}
    ):
        return None
    return market(item, plan)


def chunks(evidence):
    return [
        {
            "key": f"{item['id']}:{start}",
            "evidenceId": item["id"],
            "text": utf16_slice(item["text"], start, start + 4000),
            "record": item,
        }
        for item in evidence
        if not excluded(item)
        and not profile(item)["discoveryOnly"]
        and item["kind"] != "search_snippet"
        and js_trim(item["text"])
        for start in range(0, utf16_length(item["text"]), 3800)
    ]


def source_digest(item):
    metadata = {
        key: value
        for key, value in (item.get("metadata") or {}).items()
        if key != "researchAnalysisV1"
    }
    return bound_hash(
        canonical(
            {
                **{
                    key: value
                    for key, value in item.items()
                    if key not in ("hypothesisIds", "metadata")
                },
                "metadata": metadata,
            }
        )
    )


def work_for(inputs, chunk, hypothesis_id):
    plan, item = inputs["plan"], chunk["record"]
    extend_collection(item, [])  # validates retained server-owned provenance
    hypothesis = next((h for h in plan["hypotheses"] if h["id"] == hypothesis_id), None)
    if (
        hypothesis is None
        or not authorized(item, plan, hypothesis_id)
        or excluded(item)
        or item["kind"] == "search_snippet"
        or (item.get("metadata") or {}).get("languageVerified") is False
        or item["language"] not in ("en", "zh")
    ):
        return None
    selected_market = market(item, plan)
    if selected_market is None:
        return None
    corrections = [
        c
        for c in inputs.get("corrections", [])
        if isinstance(c, dict)
        and c.get("hypothesisId") == hypothesis_id
        and (not c.get("evidenceId") or c["evidenceId"] == item["id"])
    ]
    plan_digest = bound_hash(
        {
            "objective": plan["objective"],
            "targetUsers": plan["targetUsers"],
            "hypothesis": hypothesis,
            "markets": plan["markets"],
            "sourceIds": plan["sourceIds"],
            "assumptions": plan["assumptions"],
        }
    )
    source = source_digest(item)
    digest = bound_hash(
        {
            "protocol": PROTOCOL,
            "claimInterpretationPolicy": CLAIM_POLICY,
            "userId": inputs["userId"],
            "runId": inputs["runId"],
            "revision": inputs["revision"],
            "planDigest": plan_digest,
            "source": source,
            "chunk": {"key": chunk["key"], "text": chunk["text"]},
            "hypothesisId": hypothesis_id,
            "market": selected_market,
            "corrections": corrections,
        }
    )
    return {
        "key": "analysis-v1:" + digest,
        "chunk": chunk,
        "hypothesisId": hypothesis_id,
        "language": selected_market["language"],
        **(
            {"region": selected_market["region"]} if "region" in selected_market else {}
        ),
        "inputDigest": digest,
        "sourceDigest": source,
        "planDigest": plan_digest,
    }


def select(inputs):
    policy = inputs.get("scopeBatchPolicy")
    require(policy in (None, BATCH_POLICY), "UNREGISTERED_SCOPE_BATCH_POLICY")
    allowed = {h["id"] for h in inputs["plan"]["hypotheses"]}
    require(
        inputs["userId"]
        and inputs["runId"]
        and type(inputs["revision"]) is int
        and 1 <= inputs["revision"] < 2**53
        and set(inputs.get("hypothesisIds", [])) <= allowed,
        "INVALID_ANALYSIS_SCOPE",
    )
    hypotheses = [
        h
        for h in inputs["plan"]["hypotheses"]
        if not inputs.get("hypothesisIds") or h["id"] in inputs["hypothesisIds"]
    ]
    originals, done = chunks(inputs["evidence"]), set(inputs["processedKeys"])
    if inputs.get("inflightWork"):
        from . import inflight

        registration = inputs["inflightWork"]
        inflight.owner(
            registration, inputs["userId"], inputs["runId"], inputs["revision"]
        )
        pending = [
            w
            for h in hypotheses
            for chunk in originals
            if (w := work_for(inputs, chunk, h["id"])) is not None
            and w["key"] not in done
        ]
        selected = inflight.select(
            registration, "analysis", pending, lambda w: w["key"]
        )
        prepare_chunks(selected, policy)
        return selected
    seed: list[dict[str, Any]] = []
    for hypothesis in hypotheses:
        for chunk in originals:
            work = work_for(inputs, chunk, hypothesis["id"])
            if (
                work is None
                or work["key"] in done
                or seed
                and (
                    work["language"] != seed[0]["language"]
                    or region(work.get("region")) != region(seed[0].get("region"))
                )
            ):
                continue
            seed.append(work)
            if len(seed) == 2:
                break
        if seed:
            break
    if policy is None or not seed:
        return seed
    result, count = [], 0
    for hypothesis in hypotheses:
        scoped = [
            w
            for seed_work in seed
            if (w := work_for(inputs, seed_work["chunk"], hypothesis["id"])) is not None
            and w["key"] not in done
            and w["language"] == seed[0]["language"]
            and region(w.get("region")) == region(seed[0].get("region"))
        ]
        if scoped:
            result.extend(scoped)
            count += 1
        if count == 3:
            break
    return result


def prepare_chunks(works, policy):
    if policy == BATCH_POLICY:
        unique: dict[str, dict[str, Any]] = {}
        for work in works:
            chunk = work["chunk"]
            previous = unique.get(chunk["key"])
            ids = previous["record"]["hypothesisIds"] if previous else []
            unique[chunk["key"]] = {
                **chunk,
                "record": {
                    **chunk["record"],
                    "hypothesisIds": list(dict.fromkeys([*ids, work["hypothesisId"]])),
                },
            }
        return list(unique.values())
    return [
        {
            **work["chunk"],
            "record": {
                **work["chunk"]["record"],
                "hypothesisIds": list(
                    dict.fromkeys(
                        [
                            *work["chunk"]["record"]["hypothesisIds"],
                            work["hypothesisId"],
                        ]
                    )
                ),
            },
        }
        for work in works
    ]


def passages(originals):
    result = []
    for chunk in originals:
        start, length = 0, utf16_length(chunk["text"])
        while start < length:
            end = min(start + 800, length)
            if end < length:
                candidate = utf16_slice(chunk["text"], start, end)
                breaks = list(re.finditer(r"[\n。！？.!?](?:\s|$)", candidate))
                last = utf16_length(candidate[: breaks[-1].start()]) if breaks else -1
                if last >= 200:
                    end = start + last + 1
            quote = utf16_slice(chunk["text"], start, end)
            if js_trim(quote):
                result.append(
                    {
                        "quoteRef": f"{chunk['key']}:passage:{start}",
                        "evidenceId": chunk["evidenceId"],
                        "quote": quote,
                        "chunk": chunk,
                    }
                )
            start = end
    return result


def register(item, works, claims):
    for claim in claims:
        require(
            claim["citations"]
            and all(
                js_trim(cite["quote"])
                and any(
                    w["hypothesisId"] == claim["hypothesisId"]
                    and w["language"] == claim["language"]
                    and region(w.get("region")) == region(claim.get("region"))
                    and w["chunk"]["evidenceId"] == cite["evidenceId"]
                    and cite["quote"] in w["chunk"]["text"]
                    for w in works
                )
                for cite in claim["citations"]
            ),
            "CLAIM_OUTSIDE_REGISTERED_SCOPE",
        )
    extend_collection(item, [])
    registry = (item.get("metadata") or {}).get("researchAnalysisV1") or {
        "protocol": PROTOCOL,
        "collectionHypothesisIds": item["hypothesisIds"],
        "registrations": [],
    }
    entries, hypotheses = list(registry["registrations"]), list(item["hypothesisIds"])
    for work in works:
        if work["chunk"]["evidenceId"] != item["id"]:
            continue
        require(
            source_digest(item) == work["sourceDigest"], "ANALYSIS_ORIGINAL_CHANGED"
        )
        related = [
            c
            for c in claims
            if c["hypothesisId"] == work["hypothesisId"]
            and any(
                q["evidenceId"] == item["id"] and q["quote"] in work["chunk"]["text"]
                for q in c["citations"]
            )
        ]
        entry = {
            key: work[key]
            for key in (
                "key",
                "hypothesisId",
                "language",
                "region",
                "sourceDigest",
                "planDigest",
            )
            if key in work
        }
        entry.update(
            outcome="candidate_claims" if related else "no_candidate_claims",
            claimCount=len(related),
        )
        old = next((e for e in entries if e["key"] == work["key"]), None)
        require(
            old is None or bound_hash(old) == bound_hash(entry),
            "ANALYSIS_COMPLETION_CHANGED",
        )
        if old is None:
            entries.append(entry)
        if related and work["hypothesisId"] not in hypotheses:
            hypotheses.append(work["hypothesisId"])
    return {
        **item,
        "hypothesisIds": hypotheses,
        "metadata": {
            **item.get("metadata", {}),
            "researchAnalysisV1": {**registry, "registrations": entries},
        },
    }
