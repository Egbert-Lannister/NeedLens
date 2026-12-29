"""Locate observable failures without using labels or assuming unvisited facts."""

from collections import Counter

from scripts.inspect_public_claims import _payload


def loss_reason(plan, fresh, raw, used):
    """Diagnostic only. The live validator and workflow receipts remain definitive."""
    from need2code.research.public_inquiry import allocation as a

    if not isinstance(raw, dict):
        return "not_proposed"
    if fresh is None or raw.get("trigger") != fresh["ref"]:
        return "unbound_trigger"
    term = fresh.get("term", "")
    if not term:
        return "no_public_body_phrase"
    query = raw.get("query", "")
    if (
        not a.safe_phrase(term)
        or len(term) > 48
        or len(term.split()) > 4
        or term not in fresh["quote"]
    ):
        return "invalid_phrase"
    if a._UNSAFE.search(fresh["quote"].lower()):
        return "unsafe_witness"
    if not isinstance(query, str) or not a.safe_phrase(query):
        return "invalid_query"
    if term.casefold() not in query.casefold():
        return "missing_phrase"
    original = set().union(*(a.words(t["query"]) for t in plan["tests"]))
    terms = a.words(query)
    novel = terms - original
    if not novel:
        return "no_new_term"
    if not novel <= a.words(term):
        return "unapproved_extra_words"
    if (
        sum(len(w) > 2 and not w.isdigit() for w in (terms & original) - a.words(term))
        < 2
    ):
        return "insufficient_anchors"
    if any(terms == a.words(q) for q in used):
        return "repeated_query"
    return "other_binding_or_hypothesis"


def plan_outcome(rows):
    from need2code.research.public_inquiry import allocation as a

    initial = next(r for r in rows if r["stage"] == "plan")
    if any(r["stage"] == "book" for r in rows):
        return "booked"
    if "error" in initial["result"]:
        return initial["result"]["error"]
    raw = initial["result"].get("value")
    plan = a.parse(a.Plan, raw)
    if not plan:
        return "invalid_contract"
    if any(not a.safe_phrase(t.query) for t in plan.tests):
        return "query_boundary"
    if len({frozenset(a.words(t.query)) for t in plan.tests}) < 4:
        return "duplicate"
    return "not_admitted"


def opportunity(events, task):
    """One real search/read appointment. No relevance labels for unseen pages."""
    search = events[0]["result"]
    leads = search.get("leads", [])
    pages = [r for r in events if r["kind"] == "page"]
    stages = {r["stage"] for r in events}
    reads = [r for r in events if r["kind"] == "window"]
    selects = [r for r in events if r["stage"] == "select"]
    verified = next((r["request"] for r in events if r["stage"] == "verified"), None)
    if "error" in search:
        status = "search_error"
    elif not leads:
        status = (
            "access_or_seen"
            if search.get("history_exclusions")
            else "only_excluded"
            if search.get("excluded")
            else "no_leads"
        )
    elif not selects:
        status = "access_or_seen" if "unavailable_lead" in stages else "all_seen"
    elif "invalid_selection" in stages:
        status = "invalid_selection"
    elif not pages:
        status = "no_selection"
    elif not reads:
        status = "no_admitted_body"
    elif verified:
        status = "verified"
    else:
        status = next(
            (
                s
                for s in (
                    "suspected_disclosure",
                    "unbound_quote",
                    "invalid_analysis",
                    "rejected",
                    "no_finding",
                )
                if s in stages
            ),
            "unknown",
        )
    return {
        "slot": task["slot"],
        "origin": task["origin"],
        "status": status,
        "available_previews": len(leads),
        "selectable": len(_payload(selects[0])["candidates"]) if selects else 0,
        "publisher_excluded": search.get("publisher_exclusions"),
        "verdict_excluded": search.get("verdict_exclusions"),
        "page_attempts": len(pages),
        "page_results": [
            p["result"].get("error", p["result"].get("status")) for p in pages
        ],
        "pages_returned": sum(len(p["result"].get("pages", [])) for p in pages),
        "body_read": bool(reads),
        "double_review": "semantic" in stages and "fidelity" in stages,
        "ref": verified["ref"] if verified else None,
    }


def flow(rows, *, interrupted=False):
    active = None
    searches, transitions = [], []
    plan = {}
    verified = {}
    used = []
    booked = []
    for i, row in enumerate(rows):
        stage = row["stage"]
        if stage == "book":
            booked = row["request"]["tickets"]
        if stage == "dispatch":
            if active is not None:
                raise ValueError("In-flight slot reused")
            active = i
            used.append(row["request"]["task"]["query"])
        if stage == "settled":
            if active is None:
                raise ValueError("Missing attempt")
            searches.append(opportunity(rows[active + 1 : i], row["request"]["task"]))
            active = None
        if stage == "verified":
            f = row["request"]
            verified[f["ref"]] = f
        if stage == "revise":
            data = _payload(row)
            plan = {"tests": booked, **data["initial"]}
            output = row["result"].get("value")
            proposal = output.get("probe") if isinstance(output, dict) else None
            following = rows[i + 1]
            event = following["request"]
            reason = event.get("reason", following["stage"])
            cause = reason
            if reason == "proposal_only":
                fresh = verified.get(data["fresh"][0])
                cause = loss_reason(
                    plan,
                    fresh,
                    event.get("proposal", proposal),
                    [*used, *(t["query"] for t in event["before"])],
                )
            if (
                proposal
                and "reason" in event
                and not event.get("proposal")
                and "queryUnits" in data
            ):
                cause = "unresolved_selector"
            after = event.get("after", [])
            before = event.get("before", [])
            transitions.append(
                {
                    "trigger": data["fresh"][0],
                    "proposed": bool(proposal),
                    "menu_supplied": "queryUnits" in data,
                    "reason": reason,
                    "detail": cause,
                    "order_changed": before != after,
                    "first_changed": bool(before and after and before[0] != after[0]),
                    "transfer": bool(event.get("transfer")),
                }
            )
    if interrupted and active is not None:
        current = opportunity(rows[active + 1 :], rows[active]["request"]["task"])
        searches.append(dict(current, status="interrupted", page_attempts=None))
    elif interrupted or active is not None:
        raise ValueError("Unregistered or inconsistent interruption")
    return {"plan": plan_outcome(rows), "slots": searches, "transitions": transitions}


def totals(arms):
    records = [item["flow"] for item in arms]
    options = [t for r in records for t in r["slots"]]
    updates = [t for r in records for t in r["transitions"]]
    return {
        "plan": dict(Counter(r["plan"] for r in records)),
        "search_outcomes": dict(Counter(r["status"] for r in options)),
        **{
            k: sum(r[k] for r in options)
            if all(r[k] is not None for r in options)
            else None
            for k in (
                "available_previews",
                "selectable",
                "page_attempts",
                "pages_returned",
                "body_read",
                "double_review",
            )
        },
        "page_results": dict(
            Counter(str(s) for r in options for s in r["page_results"])
        ),
        "decisions": dict(Counter(r["detail"] for r in updates)),
        **{
            k: sum(x[k] for x in updates)
            for k in ("menu_supplied", "proposed", "first_changed", "transfer")
        },
        "verified": sum(len(item["trace"]["verified"]) for item in arms),
        "cited": sum(len(item["trace"]["cited"]) for item in arms),
        "opposing": sum(len(item["trace"]["opposing"]) for item in arms),
        "opposing_cited": sum(len(item["trace"]["cited_opposing"]) for item in arms),
        "refusals_over_review": sum(
            bool(
                item["answer"]
                and item["answer"]["verdict"] == "insufficient"
                and (item["trace"].get("draft") or {}).get("verdict") == "insufficient"
                and (item["trace"].get("review") or {}).get("accept") is False
            )
            for item in arms
        ),
    }
