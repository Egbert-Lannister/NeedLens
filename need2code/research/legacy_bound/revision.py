"""Original revision transfer: remap owned references, never re-sign old seals."""

import copy
import json
import re

from ..identity import bound_hash
from ..legacy_materials import extend_collection
from . import analysis_scope
from .common import require
from .experiment_model import canonical


def narrative(text, mapping, invalidate):
    def replace(match):
        if match[1] in mapping:
            return "[evidence:" + mapping[match[1]] + "]"
        invalidate()
        return "[unavailable evidence reference; reassessment required]"

    return re.sub(r"\[evidence:([^\]\r\n]+)\]", replace, text)


def evaluation(source, mapping):
    invalid = []

    def remap(text, hypothesis=None):
        return narrative(text, mapping, lambda: invalid.append(hypothesis))

    def unknown(text):
        if not re.match(
            r"Counterevidence candidate (?:remains unaddressed|interpretation not adopted) for ",
            text,
        ):
            return remap(text)
        result, at = "", 0
        for match in re.finditer(r'Original passage: ("(?:\\[\s\S]|[^"\\])*")', text):
            prefix = text[at : match.start()]
            try:
                json.loads(match[1])
                if "Original passage:" in prefix:
                    raise ValueError("Invalid quoted notice")
            except ValueError:
                invalid.append(None)
                return "Prior counterevidence could not be safely remapped; reassessment is required."
            result += remap(prefix) + match[0]
            at = match.end()
        tail = text[at:]
        if "Original passage:" in tail:
            invalid.append(None)
            return "Prior counterevidence could not be safely remapped; reassessment is required."
        return result + remap(tail)

    mapped = {k: v for k, v in source.items() if k != "boundEvaluation"}
    mapped.update(
        summary=remap(source["summary"]),
        hypotheses=[
            {
                **h,
                "rationale": remap(h["rationale"], h["hypothesisId"]),
                "gaps": [remap(g, h["hypothesisId"]) for g in h["gaps"]],
                "supportingEvidenceIds": [
                    mapping.get(id, id) for id in h["supportingEvidenceIds"]
                ],
                "opposingEvidenceIds": [
                    mapping.get(id, id) for id in h["opposingEvidenceIds"]
                ],
                "citations": [
                    {**c, "evidenceId": mapping.get(c["evidenceId"], c["evidenceId"])}
                    for c in h.get("citations", [])
                ],
                **(
                    {
                        "contextCitations": [
                            {
                                **c,
                                "evidenceId": mapping.get(
                                    c["evidenceId"], c["evidenceId"]
                                ),
                            }
                            for c in h["contextCitations"]
                        ]
                    }
                    if "contextCitations" in h
                    else {}
                ),
            }
            for h in source["hypotheses"]
        ],
        marketFindings=[
            {
                **m,
                "summary": remap(m["summary"]),
                "evidenceIds": [mapping.get(id, id) for id in m["evidenceIds"]],
            }
            for m in source["marketFindings"]
        ],
        conflicts=[remap(t) for t in source["conflicts"]],
        unknowns=[unknown(t) for t in source["unknowns"]],
        nextActions=[remap(t) for t in source["nextActions"]],
    )
    if source.get("semanticReviewSummary"):
        mapped["semanticReviewSummary"] = {
            **source["semanticReviewSummary"],
            "audits": [
                {**a, "evidenceId": mapping.get(a["evidenceId"], a["evidenceId"])}
                for a in source["semanticReviewSummary"]["audits"]
            ],
        }
    if invalid:
        mapped["unknowns"].append(
            "One or more prior narrative references are unavailable in this revision. Affected findings require reassessment; no replacement evidence identity was inferred."
        )
    return mapped, invalid


def registry(record):
    extend_collection(record, [])
    return copy.deepcopy(
        (record.get("metadata") or {}).get("researchAnalysisV1")
        or {
            "protocol": analysis_scope.PROTOCOL,
            "collectionHypothesisIds": record["hypothesisIds"],
            "registrations": [],
        }
    )


def corrections(source, record, hypothesis):
    return [
        c
        for c in source.get("corrections", [])
        if isinstance(c, dict)
        and c.get("hypothesisId") == hypothesis
        and (not c.get("evidenceId") or c["evidenceId"] == record["id"])
    ]


def stable_original(record):
    return bound_hash(
        canonical(
            {
                **{k: v for k, v in record.items() if k not in ("id", "metadata")},
                "metadata": {
                    k: v
                    for k, v in (record.get("metadata") or {}).items()
                    if k != "researchAnalysisV1"
                },
            }
        )
    )


def analysis_completions(previous, following, mapping):
    require(
        previous.get("userId")
        and previous["userId"] == following["userId"]
        and previous.get("runId")
        and previous["runId"] == following["runId"]
        and type(previous["revision"]) is int
        and previous["revision"] >= 1
        and following["revision"] == previous["revision"] + 1,
        "INVALID_ANALYSIS_REVISION_TRANSFER",
    )
    hypotheses = following.get("hypothesisIds", [])
    require(
        all(
            h in {p["id"] for p in previous["plan"]["hypotheses"]}
            and h in {p["id"] for p in following["plan"]["hypotheses"]}
            for h in hypotheses
        ),
        "ANALYSIS_TRANSFER_OUTSIDE_SCOPE",
    )
    require(
        len(set(mapping.values())) == len(mapping),
        "ANALYSIS_TRANSFER_ALIASED_ORIGINALS",
    )
    if not hypotheses:
        return {"keys": [], "evidence": following["evidence"]}
    done, next_records = (
        set(previous["processedKeys"]),
        {e["id"]: e for e in following["evidence"]},
    )
    next_chunks = {c["key"]: c for c in analysis_scope.chunks(following["evidence"])}
    keys: list[str] = []
    registries: dict[str, dict] = {}
    for chunk in analysis_scope.chunks(previous["evidence"]):
        old = chunk["record"]
        record = next_records.get(mapping.get(old["id"]))
        if record is None or stable_original(old) != stable_original(record):
            continue
        after_chunk = next_chunks.get(record["id"] + chunk["key"][len(old["id"]) :])
        if after_chunk is None or after_chunk["text"] != chunk["text"]:
            continue
        for hypothesis in hypotheses:
            before = analysis_scope.work_for(previous, chunk, hypothesis)
            if before is None or before["key"] not in done:
                continue
            registration = next(
                (
                    r
                    for r in registry(old)["registrations"]
                    if all(
                        r[k] == before[k]
                        for k in ("key", "hypothesisId", "sourceDigest", "planDigest")
                    )
                ),
                None,
            )
            if registration is None:
                continue
            after = analysis_scope.work_for(following, after_chunk, hypothesis)
            if after is None or before["planDigest"] != after["planDigest"]:
                continue
            prior_corrections = [
                {
                    **c,
                    **(
                        {"evidenceId": mapping[c["evidenceId"]]}
                        if c["evidenceId"] in mapping
                        else {}
                    ),
                }
                if isinstance(c.get("evidenceId"), str)
                else c
                for c in corrections(previous, old, hypothesis)
            ]
            if bound_hash(canonical(prior_corrections)) != bound_hash(
                canonical(corrections(following, record, hypothesis))
            ):
                continue
            if after["key"] not in keys:
                keys.append(after["key"])
            saved = registries.get(record["id"]) or registry(record)
            transferred = {
                **registration,
                **{k: after[k] for k in ("key", "sourceDigest", "planDigest")},
            }
            existing = next(
                (r for r in saved["registrations"] if r["key"] == after["key"]), None
            )
            require(
                existing is None or bound_hash(existing) == bound_hash(transferred),
                "ANALYSIS_TRANSFER_COMPLETION_CONFLICT",
            )
            if existing is None:
                saved["registrations"].append(transferred)
            registries[record["id"]] = saved
    return {
        "keys": keys,
        "evidence": [
            {
                **e,
                "metadata": {
                    **(e.get("metadata") or {}),
                    "researchAnalysisV1": registries[e["id"]],
                },
            }
            if e["id"] in registries
            else e
            for e in following["evidence"]
        ],
    }
