"""Read-only citation context and revision differences, without re-signing history."""

from itertools import pairwise

from need2code.compat import js_trim, utf16_length, utf16_slice


def evaluation_view(value):
    if value.get("protocol") != "python-bound-evaluation-v1":
        return {"hypotheses": [], "unknowns": [], **value}
    # Present the new protocol's per-market coverage without changing its seal
    # or calling a sufficient-coverage result proven market demand.
    hypotheses = []
    for scope in value["scopes"]:
        citations = [
            {**item["citation"], "role": item["role"]}
            for item in scope["observations"]
            if scope["reviewAccepted"]
        ]
        hypotheses.append(
            {
                "hypothesisId": scope["hypothesis"]["id"],
                "language": scope["market"]["language"],
                **(
                    {"region": scope["market"]["region"]}
                    if scope["market"].get("region")
                    else {}
                ),
                "status": scope["sufficiency"],
                "rationale": f"Evidence coverage: {scope['sufficiency']}; opportunity: {scope['opportunity']}; independent review accepted: {scope['reviewAccepted']}.",
                "citations": [c for c in citations if c["role"] != "context"],
                "contextCitations": [c for c in citations if c["role"] == "context"],
            }
        )
    return {
        "hypotheses": hypotheses,
        "unknowns": [
            f"{g['hypothesisId']} / {g['language']} / {g['kind']}: {g['status']}"
            for g in value["gaps"]
            if g["status"] != "answered"
        ],
    }


def conclusions(evaluation, evidence):
    evaluation = evaluation_view(evaluation)

    def enrich(citation, hypothesis):
        record = next((e for e in evidence if e["id"] == citation["evidenceId"]), None)
        quote = citation["quote"]
        at = record["text"].find(quote) if record else -1
        exact = (
            record is not None
            and at >= 0
            and bool(js_trim(quote))
            and hypothesis in record["hypothesisIds"]
        )
        source = None
        if record:
            start = utf16_length(record["text"][:at]) if at >= 0 else -1
            source = {
                k: record[k]
                for k in (
                    "url",
                    "title",
                    "author",
                    "language",
                    "market",
                    "kind",
                    "completeness",
                    "metadata",
                    "retrievedAt",
                )
                if k in record
            }
            source["context"] = (
                utf16_slice(
                    record["text"],
                    max(0, start - 300),
                    start + utf16_length(quote) + 300,
                )
                if at >= 0
                else ""
            )
        return {
            **citation,
            "exists": record is not None,
            "exact": exact,
            "source": source,
        }

    return [
        {
            **h,
            "sources": [enrich(c, h["hypothesisId"]) for c in h.get("citations", [])],
            "contextSources": [
                enrich(c, h["hypothesisId"]) for c in h.get("contextCitations", [])
            ],
            "semanticAudits": [
                enrich(a, h["hypothesisId"])
                for a in evaluation.get("semanticReviewSummary", {}).get("audits", [])
                if a["hypothesisId"] == h["hypothesisId"]
            ],
        }
        for h in evaluation.get("hypotheses", [])
    ]


def comparison(snapshots, revisions):
    def compact(item):
        return {
            "evidenceId": item["id"],
            **{
                k: item[k]
                for k in ("url", "contentHash", "language", "market")
                if k in item
            },
        }

    result = []
    for current, previous in pairwise(snapshots):
        before, after = (
            evaluation_view(previous["evaluation"]),
            evaluation_view(current["evaluation"]),
        )
        old, new = previous["evidence"], current["evidence"]
        old_hashes, new_hashes = (
            {e["contentHash"] for e in old},
            {e["contentHash"] for e in new},
        )
        reason = next(
            (r for r in revisions if r["revision"] == current["revision"]), None
        )
        changes = []
        for h in after["hypotheses"]:
            prior = next(
                (
                    p
                    for p in before["hypotheses"]
                    if p["hypothesisId"] == h["hypothesisId"]
                    and p.get("language") == h.get("language")
                    and p.get("region") == h.get("region")
                ),
                None,
            )
            if not prior or any(
                prior.get(k) != h.get(k) for k in ("status", "rationale")
            ):
                changes.append(
                    {
                        "hypothesisId": h["hypothesisId"],
                        **({"before": prior} if prior else {}),
                        "after": h,
                    }
                )
        result.append(
            {
                "fromRevision": previous["revision"],
                "toRevision": current["revision"],
                "reason": reason["kind"] if reason else "research",
                "reasonDetail": reason["data"] if reason else None,
                "evidenceChanges": {
                    "added": [
                        compact(e) for e in new if e["contentHash"] not in old_hashes
                    ],
                    "removed": [
                        compact(e) for e in old if e["contentHash"] not in new_hashes
                    ],
                    **{
                        key: [
                            compact(e)
                            for e in new
                            if (e.get("metadata", {}).get("excluded") is True)
                            == excluded
                            and any(
                                p["contentHash"] == e["contentHash"]
                                and (p.get("metadata", {}).get("excluded") is True)
                                != excluded
                                for p in old
                            )
                        ]
                        for key, excluded in (("excluded", True), ("restored", False))
                    },
                },
                "changedHypotheses": changes,
                "unknowns": after["unknowns"],
            }
        )
    return result
