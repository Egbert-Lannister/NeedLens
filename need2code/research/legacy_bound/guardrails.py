"""Original post-evaluation restrictions and upstream independence counting."""

import copy
import re
import unicodedata
from urllib.parse import parse_qs

from ada_url import URL

from need2code.compat import JS_SPACE_PATTERN, js_trim

from ..source_profile import profile
from . import references
from .common import require


def product_group(item):
    if item["kind"] != "product_description":
        return None
    try:
        url = URL(item.get("canonicalUrl") or item["url"])
        apple = re.search(r"/id([0-9]+)(?:/|$)", url.pathname)
        if (
            item["sourceId"] == "appstore"
            and url.hostname == "apps.apple.com"
            and apple
        ):
            return "appstore:product:" + apple[1]
        app = parse_qs(url.search.lstrip("?")).get("id", [""])[0]
        if (
            item["sourceId"] == "googleplay"
            and url.hostname == "play.google.com"
            and url.pathname == "/store/apps/details"
            and re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_.]*", app)
        ):
            return "googleplay:product:" + app
    except ValueError:
        pass
    return None


def independent_count(evidence):
    parents = list(range(len(evidence)))

    def root(index):
        while parents[index] != index:
            parents[index] = parents[parents[index]]
            index = parents[index]
        return index

    upstream: dict[str, int] = {}
    contents: dict[str, int] = {}
    for index, item in enumerate(evidence):
        for key, registry in (
            (
                product_group(item) or item.get("independentKey") or "unknown-upstream",
                upstream,
            ),
            (item.get("contentHash"), contents),
        ):
            if not key:
                continue
            if key in registry:
                parents[root(index)] = root(registry[key])
            else:
                registry[key] = index
    return len({root(index) for index in parents})


def direct(item):
    return (
        not profile(item)["discoveryOnly"]
        and (
            item["kind"] in ("user_statement", "survey", "review", "discussion")
            or item["kind"] == "manual"
            and (item.get("metadata") or {}).get("directFeedbackVerified") is True
        )
        and item["completeness"] != "snippet"
    )


def clean(value):
    return js_trim(JS_SPACE_PATTERN.sub(" ", unicodedata.normalize("NFKC", value)))


def add(values, value):
    if value not in values:
        values.append(value)


def enforce(value, plan, evidence, payment):
    references.verify(value, plan, evidence)
    result = copy.deepcopy(value)
    by_id = {e["id"]: e for e in evidence}
    usable = [e for e in evidence if js_trim(e["text"])]
    for finding in result["hypotheses"]:
        hypothesis = next(
            h for h in plan["hypotheses"] if h["id"] == finding["hypothesisId"]
        )
        support, oppose = (
            [by_id[key] for key in finding[field]]
            for field in ("supportingEvidenceIds", "opposingEvidenceIds")
        )
        if support and oppose:
            finding["status"] = "conflicted"
        if (
            finding["status"] == "supported"
            and not support
            or finding["status"] == "refuted"
            and not oppose
            or finding["status"] == "conflicted"
            and (not support or not oppose)
        ):
            finding["status"] = "insufficient"
            add(
                finding["gaps"],
                "The claimed conclusion has no corresponding supporting/opposing evidence.",
            )
        if hypothesis["requiresDirectFeedback"] and not any(
            direct(e) for e in [*support, *oppose]
        ):
            finding["status"] = "insufficient"
            add(
                finding["gaps"],
                "Direct feedback from relevant users is missing; snippets and marketing do not establish demand.",
            )
            result["needsUserEvidence"] = True
        if finding["status"] == "supported" and independent_count(support) < 2:
            add(
                finding["gaps"],
                "Support comes from fewer than two independent upstream sources; repeated posts are not corroboration.",
            )
            if result["sufficiency"] == "sufficient":
                result["sufficiency"] = "partial"
    core = [
        f
        for f in result["hypotheses"]
        if any(
            h["id"] == f["hypothesisId"] and h["importance"] == "core"
            for h in plan["hypotheses"]
        )
    ]
    if any(f["status"] in ("insufficient", "conflicted") for f in core):
        if result["sufficiency"] == "sufficient":
            result["sufficiency"] = "partial" if usable else "insufficient"
        result["opportunity"] = "uncertain"
    if result["opportunity"] == "unpromising" and not any(
        f["status"] == "refuted" for f in core
    ):
        result["opportunity"] = "uncertain"
        add(
            result["unknowns"],
            "Absence of evidence is not evidence that the opportunity should be rejected.",
        )
    cited = {
        c["evidenceId"]
        for finding in result["hypotheses"]
        for c in finding.get("citations", [])
    }
    for market in plan["markets"]:
        found = any(
            f["language"] == market["language"]
            and any(
                key in cited
                and js_trim(by_id[key]["text"])
                and (by_id[key].get("metadata") or {}).get("languageVerified")
                is not False
                and (
                    not market.get("region")
                    or (by_id[key].get("metadata") or {}).get("marketVerified")
                    is not False
                    and clean(by_id[key].get("market", "")).lower()
                    == clean(market["region"]).lower()
                )
                for key in f["evidenceIds"]
            )
            for f in result["marketFindings"]
        )
        if not found:
            label = market["language"] + (
                " / " + market["region"] if market.get("region") else ""
            )
            add(
                result["unknowns"],
                f"Market coverage is incomplete: {label}. Do not transfer conclusions from another market.",
            )
            if result["sufficiency"] == "sufficient":
                result["sufficiency"] = "partial" if usable else "insufficient"
    require(
        all(key in by_id and key in cited for key in payment or []),
        "PAYMENT_CLAIM_LACKS_CITED_EVIDENCE",
    )
    if payment is not None:
        add(
            result["unknowns"],
            "Willingness to pay / actual payment remains unknown; public interest, prices and competitor existence are not payment proof."
            if not any(direct(by_id[key]) for key in payment)
            else "Actual willingness to pay and conversion remain unverified. Cited payment-related statements, including public posts and user-provided self-reports, are signals rather than independently verified purchases or proof that the wider target audience will pay; confirming direct feedback does not verify payment. Confirm through first-hand behavioral validation.",
        )
    if not usable:
        result.update(
            sufficiency="insufficient",
            opportunity="uncertain",
            summary="No usable evidence has been collected. The research is inconclusive, not a negative opportunity verdict.",
        )
        add(
            result["nextActions"],
            "Collect relevant primary evidence or request user-provided interviews, survey responses, or source material.",
        )
    if result["sufficiency"] != "sufficient" and result["opportunity"] == "promising":
        add(
            result["unknowns"],
            "Positive signals are provisional; the available evidence does not authorize a validated MVP.",
        )
    if usable and (
        result["sufficiency"] != value["sufficiency"]
        or result["opportunity"] != value["opportunity"]
    ):
        result["summary"] += (
            f"\nEvidence-quality review: sufficiency={result['sufficiency']}; opportunity={result['opportunity']}. Review the hypothesis gaps and market limitations before drawing a conclusion."
        )
    # Bound compilation registers an empty task list; replanning is a separate
    # foreground operation with its own original task validator.
    require(result["suggestedTasks"] == [], "BOUND_COMPILE_UNREGISTERED_TASKS")
    return result
