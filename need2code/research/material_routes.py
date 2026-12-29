"""Cross-scope material accounting, derived only from frozen evaluation inputs.

Routing can explain where an original went. It never makes text or a citation
from another scope eligible, grants access, or counts toward sufficiency.
"""

from collections import defaultdict
from itertools import groupby

from .delivery_policy import CONTEXTUAL_VERSIONS
from .identity import bound_hash

INSTRUCTIONS = (
    "materialRoutes accounts for all originals, excluding search leads. "
    "Its m labels and other scopes are bookkeeping only, never evidence. "
    "Only this scope's evidence keys (e1, e2, ...) may be assigned or cited. "
    "Columns in each route follow scopeOrder. A range denotes consecutive "
    "materials. Skipped, ineligible, no-claim or unverified originals, and "
    "observations routed to other scopes, cannot answer this question. "
    "Do not confuse those coverage limits with omitted local observations. "
    "Check every local assignment and omission independently. Never assume "
    "that all project materials yielded evidence for every question. "
    "Reject unjustified omissions or unsupported decisions."
)


def enabled(source):
    return source.get("analysisAdmission", {}).get("selection") in CONTEXTUAL_VERSIONS


def originals(source):
    return (m for m in source["evidence"] if m["kind"] != "search_snippet")


def _scope(hypothesis_id, market):
    return (hypothesis_id, bound_hash(market))


def _disposition(entry, routed=False):
    draft = entry.get("draft") or {}
    used = {
        ref
        for judgment in draft.get("judgments", [])
        for ref in judgment["observationRefs"]
    }
    omitted = {item["ref"] for item in draft.get("omitted", [])}
    review = entry.get("review")
    accepted = review is not None and (
        review["omissionsAccepted"]
        and review["decisionAccepted"]
        and all(j["verdict"] == "passed" for j in review["judgments"])
    )
    local_refs, outcome = set(), None
    if routed and draft.get("proposition"):
        from .prediction_assessment import result

        # Keep question use orthogonal to the judgments. This status does
        # not clear a gap or alter its assigned/omitted/retained counts.
        outcome = (
            "assigned"
            if review is None
            else ("retained" if result(draft, review) else "rejected")
        )
        local_refs = set(draft["proposition"]["refs"])
    return used, omitted, accepted, review is not None, local_refs, outcome


def _cell(scope, units, processed, claims, observations, decision):
    used, omitted, accepted, reviewed, local_refs, outcome = decision
    selected = [u for u in units if u["admitted"]]
    read = [u for u in selected if u["key"] in processed]
    extracted = [claims[u["key"]] for u in read if u["key"] in claims]
    refs = {ref for key in extracted for ref in observations.get(key, ())}
    assigned = len(refs & used)
    local = refs.intersection(local_refs)
    if assigned:
        status = "retained" if accepted else "rejected" if reviewed else "assigned"
    elif refs:
        status = "omitted" if refs <= omitted else "available"
    elif extracted:
        status = "unverified"
    elif read:
        status = "no_claim"
    elif selected:
        status = "pending"
    else:
        status = "skipped" if units else "not_eligible"
    return {
        "hypothesisId": scope["hypothesisId"],
        "market": scope["market"],
        "status": status,
        **(
            {
                "propositionStatus": outcome,
                "propositionUsed": len(local),
            }
            if local
            else {}
        ),
        "read": len(read),
        "available": len(refs),
        "used": assigned,
        "omitted": len(refs & omitted),
        "retained": assigned if accepted else 0,
        "skipReasons": sorted({u["reason"] for u in units if not u["admitted"]}),
    }


def rows(source, reviews=None):
    """One row per original. Scope identity includes the complete market.

    Use with verified inputs only. An original may supply several windows
    and observations, including both used and omitted observations.
    """
    from .prediction_assessment import ROUTING

    routed = source.get("propositionReview") in ROUTING
    admission = source.get("analysisAdmission") or {}
    grouped = defaultdict(list)
    for unit in admission.get("units", []):
        scope = _scope(unit["hypothesisId"], unit["market"])
        grouped[unit["evidenceId"], scope].append(unit)
    claims = {c["data"]["analysisWorkKey"]: c["id"] for c in source.get("claims", [])}
    processed = set(source.get("processedKeys", []))
    observations = defaultdict(list)
    for item in source.get("observations", []):
        observations[item["claimId"]].append(item["ref"])
    decisions = {
        _scope(e["scope"]["hypothesis"]["id"], e["scope"]["market"]): _disposition(
            e, routed
        )
        for e in (reviews or {}).get("scopes", [])
    }
    scopes = [
        (_scope(s["hypothesisId"], s["market"]), s) for s in admission.get("scopes", [])
    ]
    empty = _disposition({})
    return [
        {
            "materialKey": f"m{index}",
            "evidenceId": item["id"],
            "sourceId": item["sourceId"],
            "project": item["sourceId"] in ("manual", "survey")
            or item.get("method")
            in ("existing_page_import", "existing_project_import"),
            "scopes": [
                _cell(
                    info,
                    grouped.get((item["id"], key), ()),
                    processed,
                    claims,
                    observations,
                    decisions.get(key, empty),
                )
                for key, info in scopes
            ],
        }
        for index, item in enumerate(originals(source), 1)
    ]


def _ranges(numbers):
    parts = []
    for _, seq in groupby(enumerate(numbers), lambda pair: pair[1] - pair[0]):
        values = [value for _, value in seq]
        parts.append(
            f"m{values[0]}" if len(values) == 1 else f"m{values[0]}-m{values[-1]}"
        )
    return ",".join(parts)


def summary(source, reviews, scope):
    """Compact identical routes. No cross-scope text, URLs, IDs or claim refs."""
    columns = [
        {"hypothesisId": s["hypothesisId"], "market": s["market"]}
        for s in source["analysisAdmission"]["scopes"]
    ]
    grouped = defaultdict(list)
    for i, row in enumerate(rows(source, reviews), 1):
        kind = "project" if row["project"] else "external"
        statuses = tuple(
            s["status"]
            + (
                "+proposition_" + s["propositionStatus"]
                if "propositionStatus" in s
                else ""
            )
            for s in row["scopes"]
        )
        grouped[kind, statuses].append(i)
    return {
        "scopeOrder": columns,
        "currentColumn": 1
        + columns.index(
            {"hypothesisId": scope["hypothesis"]["id"], "market": scope["market"]}
        ),
        "projectCount": sum(
            len(ids) for (k, _), ids in grouped.items() if k == "project"
        ),
        "routes": [
            {"origin": kind, "materials": _ranges(ids), "statuses": list(statuses)}
            for (kind, statuses), ids in grouped.items()
        ],
    }
