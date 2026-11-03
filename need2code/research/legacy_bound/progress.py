"""Append-only original v3 information credits and explicit legacy baselines."""

import copy
import json
import unicodedata

from need2code.compat import JS_SPACE_PATTERN, js_trim

from ..approval import GAP_KINDS
from ..identity import bound_hash, stringify
from ..source_profile import profile
from . import analysis_scope, bound_work, guardrails, semantic_model
from .common import array, digest, integer, object_fields, region, require
from .experiment_model import project

PROTOCOL = "source-content-progress-v2"
LIMITATION = "Credits are server accounting, not independent semantic verification. Within each hypothesis/market/fact/role, shared normalized original text makes a new batch's independence unconfirmed and receives one conservative credit per overlap group; it does not prove a common original author/source. Existing credits are never retroactively renamed or merged."
LEGACY_LIMITATION = " Legacy fact hashes remain archived and cannot be inverted into verified fact identities. Only exact-shape, current-approved-scope v1 milestones are seen-only exclusions, never promoted to current findings. Old evaluation counts are not comparable with this protocol or retroactively rewritten."
BASELINE_LIMITATION = " This round established a compatibility baseline: information delta is UNKNOWN. ResearchEvaluation.newEvidenceCount=0 is only a database compatibility placeholder (no credited measurement), NOT an observed zero. The legacy no-progress counter is audit-only; the v2 observed counter starts at 0 without claiming new information. Two subsequent measured zero-gain rounds are required for that stopping condition."


def fact_units(source):
    evidence = {e["id"]: e for e in source["evidence"]}
    require(len(evidence) == len(source["evidence"]), "DUPLICATE_INFORMATION_EVIDENCE")
    result = []
    for unit in semantic_model.units(source):
        review = bound_work.effective(unit)
        if not review or review["role"] not in ("support", "oppose"):
            continue
        claim, item = unit["claim"], unit["record"]
        quote = claim["citations"][unit["citationIndex"]]["quote"]
        if (
            analysis_scope.excluded(item)
            or profile(item)["discoveryOnly"]
            or not item.get("independentKey")
            or claim["hypothesisId"] not in item["hypothesisIds"]
            or claim["language"] != item["language"]
            or item.get("metadata", {}).get("languageVerified") is False
            or not js_trim(quote)
            or quote not in item["text"]
        ):
            continue
        if claim.get("region") and (
            item.get("metadata", {}).get("marketVerified") is not True
            or region(item.get("market")) != region(claim["region"])
        ):
            continue
        original = js_trim(
            JS_SPACE_PATTERN.sub(
                " ", unicodedata.normalize("NFKC", item["text"]).lower()
            )
        )
        if not original:
            continue
        scope = [
            claim["hypothesisId"],
            claim["language"],
            region(claim.get("region")),
            claim["semanticKey"],
            review["role"],
        ]
        result.append(
            {
                "upstreamFactKey": bound_hash(
                    [
                        "fact-upstream-v2",
                        scope,
                        guardrails.product_group(item) or item["independentKey"],
                    ]
                ),
                "contentFactKey": bound_hash(["fact-original-v2", scope, original]),
                "creditEligible": claim["relation"] != "duplicate",
            }
        )
    return result


def facts(prior, units):
    credits = copy.deepcopy(prior["credits"])
    upstreams = {c["upstreamFactKey"] for c in credits}
    seen = set(prior["seenContentFactKeys"])
    seen.update(u["contentFactKey"] for u in units if u["upstreamFactKey"] in upstreams)
    candidates = [
        u
        for u in units
        if u["creditEligible"]
        and u["upstreamFactKey"] not in upstreams
        and u["contentFactKey"] not in seen
    ]
    by_upstream: dict[str, set[str]] = {}
    by_content: dict[str, set[str]] = {}
    for u in candidates:
        by_upstream.setdefault(u["upstreamFactKey"], set()).add(u["contentFactKey"])
        by_content.setdefault(u["contentFactKey"], set()).add(u["upstreamFactKey"])
    visited, new_keys = set(), []
    for first in sorted(by_upstream):
        if first in visited:
            continue
        queue = [first]
        visited.add(first)
        for item in queue:
            for content in by_upstream[item]:
                for upstream in by_content[content]:
                    if upstream not in visited:
                        visited.add(upstream)
                        queue.append(upstream)
        upstream = min(queue)
        content = min(by_upstream[upstream])
        key = bound_hash(["fact-credit-v2", upstream])
        credits.append(
            {"key": key, "upstreamFactKey": upstream, "contentFactKey": content}
        )
        new_keys.append(key)
    seen.update(u["contentFactKey"] for u in units)
    return {
        "ledger": {"credits": credits, "seenContentFactKeys": sorted(seen)},
        "newKeys": new_keys,
    }


def milestones(evaluation, gaps, evidence):
    records = {e["id"]: e for e in evidence}
    if len(records) != len(evidence):
        return []
    keys = set()
    for finding in evaluation["hypotheses"]:
        if finding["status"] == "insufficient":
            continue
        supports, opposes = (
            finding["supportingEvidenceIds"],
            finding["opposingEvidenceIds"],
        )
        referenced = [*supports, *opposes]
        citations = finding.get("citations", [])
        if not referenced or set(supports) & set(opposes):
            continue

        def original(item):
            return (
                not analysis_scope.excluded(item)
                and bool(js_trim(item["text"]))
                and item["completeness"] != "snippet"
                and (
                    item["kind"] in ("user_statement", "review", "discussion", "survey")
                    or item["kind"] == "manual"
                    and item.get("metadata", {}).get("directFeedbackVerified") is True
                )
            )

        if any(
            i not in records
            or not original(records[i])
            or finding["hypothesisId"] not in records[i]["hypothesisIds"]
            or not any(
                c["evidenceId"] == i
                and js_trim(c["quote"])
                and c["quote"] in records[i]["text"]
                for c in citations
            )
            for i in referenced
        ):
            continue
        if any(
            c["evidenceId"] not in referenced
            or not js_trim(c["quote"])
            or c["quote"] not in records[c["evidenceId"]]["text"]
            for c in citations
        ):
            continue
        for gap in (g for g in gaps if g["hypothesisId"] == finding["hypothesisId"]):

            def exact(i, gap=gap):
                e = records[i]
                return (
                    e["language"] == gap["language"]
                    and e.get("metadata", {}).get("languageVerified") is not False
                    and (
                        not gap.get("region")
                        or e.get("metadata", {}).get("marketVerified") is True
                        and region(e.get("market")) == region(gap["region"])
                    )
                )

            support, oppose = (
                [records[i] for i in supports if exact(i)],
                [records[i] for i in opposes if exact(i)],
            )
            backed = (
                bool(support) and not oppose
                if finding["status"] == "supported"
                else bool(oppose) and not support
                if finding["status"] == "refuted"
                else any(
                    s["id"] != o["id"]
                    and s["contentHash"] != o["contentHash"]
                    and s["text"] != o["text"]
                    for s in support
                    for o in oppose
                )
            )
            if not backed:
                continue
            scope = [
                finding["hypothesisId"],
                gap["language"],
                region(gap.get("region")),
            ]
            keys.add(stringify(["evaluation-state-v1", *scope, finding["status"]]))
            if gap["status"] != "answered" or finding["gaps"]:
                continue
            if gap["kind"] == "payment_behavior" and not any(
                e.get("metadata", {}).get("paymentVerified") is True
                or e["kind"] == "manual"
                and e.get("metadata", {}).get("resultKind") == "observed"
                and e.get("metadata", {}).get("directFeedbackVerified") is True
                for e in [*support, *oppose]
            ):
                continue
            keys.add(stringify(["evaluation-gap-v1", *scope, gap["kind"], "answered"]))
    return sorted(keys, key=lambda k: k.encode("utf-16-be", "surrogatepass"))


def empty():
    return {
        "protocol": PROTOCOL,
        "facts": {"credits": [], "seenContentFactKeys": []},
        "milestoneKeys": [],
        "observedNoProgressRounds": 0,
    }


def checked(value):
    code = "INVALID_INFORMATION_PROGRESS_LEDGER"
    object_fields(
        value,
        ("protocol", "facts", "milestoneKeys", "observedNoProgressRounds"),
        ("legacy",),
        code,
    )
    require(
        value["protocol"] == PROTOCOL
        and integer(value["observedNoProgressRounds"])
        and array(value["milestoneKeys"])
        and all(isinstance(k, str) for k in value["milestoneKeys"])
        and len(set(value["milestoneKeys"])) == len(value["milestoneKeys"]),
        code,
    )
    ledger = object_fields(
        value["facts"], ("credits", "seenContentFactKeys"), code=code
    )
    require(
        array(ledger["credits"])
        and array(ledger["seenContentFactKeys"])
        and all(digest(k) for k in ledger["seenContentFactKeys"])
        and len(set(ledger["seenContentFactKeys"]))
        == len(ledger["seenContentFactKeys"]),
        code,
    )
    upstreams, witnesses = set(), set()
    for c in ledger["credits"]:
        object_fields(c, ("key", "upstreamFactKey", "contentFactKey"), code=code)
        require(
            all(digest(k) for k in c.values())
            and c["upstreamFactKey"] not in upstreams
            and c["contentFactKey"] not in witnesses
            and c["key"] == bound_hash(["fact-credit-v2", c["upstreamFactKey"]])
            and c["contentFactKey"] in ledger["seenContentFactKeys"],
            code,
        )
        upstreams.add(c["upstreamFactKey"])
        witnesses.add(c["contentFactKey"])
    if "legacy" in value:
        old = value["legacy"]
        object_fields(
            old,
            (
                "informationKeys",
                "lastEvidenceCount",
                "noProgressRounds",
                "revision",
                "round",
                "legacyStateSha256",
                "basisSha256",
                "reason",
                "migratedMilestoneKeys",
                "milestoneMigrationRule",
            ),
            code=code,
        )
        require(
            all(
                integer(old[k], 1 if k in ("revision", "round") else 0)
                for k in ("revision", "round", "lastEvidenceCount", "noProgressRounds")
            )
            and all(
                array(old[k]) and all(isinstance(v, str) for v in old[k])
                for k in ("informationKeys", "migratedMilestoneKeys")
            )
            and digest(old["basisSha256"])
            and old["reason"] == "unrecoverable_legacy_key_identity"
            and old["milestoneMigrationRule"] == "exact_shape_approved_scope_v1"
            and old["legacyStateSha256"]
            == bound_hash(
                project(old, "informationKeys lastEvidenceCount noProgressRounds")
            )
            and len(set(old["migratedMilestoneKeys"]))
            == len(old["migratedMilestoneKeys"])
            and set(old["migratedMilestoneKeys"]) <= set(old["informationKeys"]),
            code,
        )
    # Keep the schema's property order when old JSON was reordered.
    result = project(
        value, "protocol facts milestoneKeys observedNoProgressRounds legacy"
    )
    result["facts"] = {
        "credits": [
            project(c, "key upstreamFactKey contentFactKey") for c in ledger["credits"]
        ],
        "seenContentFactKeys": ledger["seenContentFactKeys"],
    }
    if "legacy" in result:
        result["legacy"] = project(
            result["legacy"],
            "informationKeys lastEvidenceCount noProgressRounds revision round legacyStateSha256 basisSha256 reason migratedMilestoneKeys milestoneMigrationRule",
        )
    return copy.deepcopy(result)


def exclusions(keys, scopes):
    result = []
    for key in dict.fromkeys(keys):
        try:
            value = json.loads(key)
        except (ValueError, TypeError):
            continue
        if (
            not isinstance(value, list)
            or not all(isinstance(v, str) for v in value)
            or stringify(value) != key
            or len(value) not in (5, 6)
        ):
            continue
        protocol, hypothesis, language, place, kind = value[:5]
        if not any(
            s["hypothesisId"] == hypothesis
            and s["language"] == language
            and region(s.get("region")) == place
            for s in scopes
        ):
            continue
        if (
            protocol == "evaluation-state-v1"
            and len(value) == 5
            and kind in ("supported", "refuted", "conflicted")
            or protocol == "evaluation-gap-v1"
            and len(value) == 6
            and kind in GAP_KINDS
            and value[5] == "answered"
        ):
            result.append(key)
    return result


def advance(state, units, milestone_keys, has_prior=False, scopes=None):
    scopes = scopes or []
    basis = bound_hash(
        {
            "revision": state["revision"],
            "round": state["round"],
            "units": units,
            "milestones": milestone_keys,
            "approvedScopes": scopes,
        }
    )
    legacy = not state.get("informationProgress") and bool(
        has_prior
        or state.get("informationKeys")
        or state["lastEvidenceCount"]
        or state["noProgressRounds"]
    )
    previous = (
        checked(state["informationProgress"])
        if state.get("informationProgress")
        else empty()
    )
    fact = facts(previous["facts"], units)
    excluded = exclusions(
        state.get("informationKeys", [])
        if legacy
        else previous.get("legacy", {}).get("migratedMilestoneKeys", []),
        scopes,
    )
    known = set(previous["milestoneKeys"]) | set(excluded)
    new = [k for k in dict.fromkeys(milestone_keys) if k not in known]
    value = {
        **previous,
        "facts": fact["ledger"],
        "milestoneKeys": list(
            dict.fromkeys([*previous["milestoneKeys"], *milestone_keys])
        ),
    }
    if legacy:
        prior = {
            "informationKeys": state.get("informationKeys", []),
            "lastEvidenceCount": state["lastEvidenceCount"],
            "noProgressRounds": state["noProgressRounds"],
        }
        value["legacy"] = {
            **prior,
            "revision": state["revision"],
            "round": state["round"],
            "legacyStateSha256": bound_hash(prior),
            "basisSha256": basis,
            "reason": "unrecoverable_legacy_key_identity",
            "migratedMilestoneKeys": excluded,
            "milestoneMigrationRule": "exact_shape_approved_scope_v1",
        }
    keys = [*[c["key"] for c in value["facts"]["credits"]], *value["milestoneKeys"]]
    delta = 0 if legacy else len(fact["newKeys"]) + len(new)
    value["observedNoProgressRounds"] = (
        0 if legacy or delta else previous["observedNoProgressRounds"] + 1
    )
    audit = {
        "protocol": PROTOCOL,
        "measurement": "compatibility_baseline" if legacy else "measured",
        "newInformationCount": None if legacy else delta,
        "creditedDelta": delta,
        "totalCreditedKeys": len(keys),
        "basisSha256": basis,
        "observedNoProgressRounds": value["observedNoProgressRounds"],
        "limitation": LIMITATION,
    }
    if "legacy" in value:
        audit.update(
            legacyKeyCount=len(value["legacy"]["informationKeys"]),
            legacyStateSha256=value["legacy"]["legacyStateSha256"],
            legacyMilestoneExclusionCount=len(excluded),
            legacyMilestoneExclusionSha256=bound_hash(excluded),
        )
        audit["limitation"] += LEGACY_LIMITATION
    if legacy:
        audit["limitation"] += BASELINE_LIMITATION
    return {
        "informationProgress": value,
        "informationKeys": keys,
        "lastEvidenceCount": len(keys),
        "noProgressRounds": state["noProgressRounds"]
        if legacy
        else value["observedNoProgressRounds"],
        "audit": audit,
        "creditedDelta": delta,
    }
