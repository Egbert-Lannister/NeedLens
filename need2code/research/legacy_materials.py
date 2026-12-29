"""Collection association and source-retirement rules from the v3 controller."""

import json
import re
from urllib.parse import parse_qs, urlsplit

from django.utils import timezone

from need2code.compat import iso_milliseconds
from need2code.core.models import (
    ResearchClaimV3,
    ResearchEvidence,
    ResearchGapV3,
    ResearchProcessedEvidenceV3,
    ResearchTask,
)

from . import evidence, memory
from .identity import stringify
from .legacy_bound.common import array, digest, integer, object_fields, require, string
from .plans import parse_plan, task_key


def read_rows(rows):
    from need2code.sources.language import detect

    records = []
    for row in sorted(
        rows,
        key=lambda row: (
            int(row.createdAt.timestamp() * 1000),
            row.pk.encode("utf-16-be", "surrogatepass"),
        ),
    ):
        item = json.loads(row.data)
        meta = item.get("metadata") or {}
        if (
            meta.get("languageDetection") == "content_word_heuristic"
            and meta.get("languageVerified") is True
        ):
            actual = detect(item["text"], item["language"])
            if not actual["verified"] or actual["language"] != item["language"]:
                item = {
                    **item,
                    "metadata": {
                        **meta,
                        "languageVerified": False,
                        "languageDetection": "legacy_word_heuristic_unverified_v2",
                    },
                }
        independent = row.independentKey
        if item["kind"] == "product_description":
            try:
                url = urlsplit(item.get("canonicalUrl") or item["url"])
                apple = re.search(r"/id(\d+)(?:/|$)", url.path)
                app = parse_qs(url.query).get("id", [""])[0]
                if (
                    item["sourceId"] == "appstore"
                    and url.hostname == "apps.apple.com"
                    and apple
                ):
                    independent = "appstore:product:" + apple[1]
                elif (
                    item["sourceId"] == "googleplay"
                    and url.hostname == "play.google.com"
                    and url.path == "/store/apps/details"
                    and re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_.]*", app)
                ):
                    independent = "googleplay:product:" + app
            except ValueError:
                pass
        records.append(
            {
                **item,
                "id": row.pk,
                "contentHash": row.contentHash,
                "independentKey": independent,
                "hypothesisIds": json.loads(row.hypothesisIds),
            }
        )
    return records


def extend_collection(item, hypothesis_ids):
    metadata = item.get("metadata") or {}
    if "researchAnalysisV1" not in metadata:
        return item
    code = "INVALID_STORED_ANALYSIS_PROVENANCE"
    registry = metadata["researchAnalysisV1"]
    object_fields(
        registry, ("protocol", "collectionHypothesisIds", "registrations"), code=code
    )
    require(registry["protocol"] == "saved-original-hypothesis-analysis-v1", code)
    ids, entries = registry["collectionHypothesisIds"], registry["registrations"]
    require(
        array(ids)
        and all(string(key, maximum=1_000_000) for key in ids)
        and len(set(ids)) == len(ids),
        code,
    )
    require(array(entries), code)
    keys = set()
    for entry in entries:
        object_fields(
            entry,
            (
                "key",
                "hypothesisId",
                "language",
                "sourceDigest",
                "planDigest",
                "outcome",
                "claimCount",
            ),
            ("region",),
            code,
        )
        require(
            isinstance(entry["key"], str)
            and re.fullmatch(r"analysis-v1:[a-f0-9]{64}", entry["key"])
            and entry["key"] not in keys
            and string(entry["hypothesisId"], maximum=1_000_000)
            and entry["language"] in ("en", "zh")
            and ("region" not in entry or string(entry["region"], maximum=1_000_000))
            and digest(entry["sourceDigest"])
            and digest(entry["planDigest"])
            and entry["outcome"] in ("candidate_claims", "no_candidate_claims")
            and integer(entry["claimCount"])
            and (entry["outcome"] == "no_candidate_claims")
            == (entry["claimCount"] == 0),
            code,
        )
        keys.add(entry["key"])
    return {
        **item,
        "metadata": {
            **metadata,
            "researchAnalysisV1": {
                **registry,
                "collectionHypothesisIds": list(dict.fromkeys([*ids, *hypothesis_ids])),
            },
        },
    }


def result_materials(result, now=None):
    now = now or iso_milliseconds(timezone.now())
    return [
        *result.get("evidence", []),
        *[
            {
                "sourceId": candidate["sourceId"],
                "url": candidate["url"],
                **({"title": candidate["title"]} if "title" in candidate else {}),
                "text": candidate["snippet"],
                "kind": "search_snippet",
                "retrievedAt": now,
                "language": candidate["language"],
                **({"market": candidate["region"]} if "region" in candidate else {}),
                "method": candidate["discoveryMethod"],
                "completeness": "snippet",
                "metadata": {"languageVerified": False, "marketVerified": False},
            }
            for candidate in result.get("candidates", [])
            if candidate.get("snippet")
        ],
    ]


def enqueue(run, state, plan, tasks):
    parsed = parse_plan({**plan, "tasks": tasks})
    for spec in parsed["tasks"]:
        row, created = ResearchTask.objects.get_or_create(
            runId=run,
            revision=state["revision"],
            taskKey=task_key(spec),
            defaults={"spec": stringify(spec), "round": state["round"]},
        )
        if not created:
            old = json.loads(row.spec)
            linked = list(
                dict.fromkeys([*old["hypothesisIds"], *spec["hypothesisIds"]])
            )
            row.spec = stringify({**old, "hypothesisIds": linked})
            row.save(update_fields=["spec"])
            if row.result:
                evidence.store(
                    run,
                    state["revision"],
                    result_materials(json.loads(row.result)),
                    linked,
                )


def retire_changed(
    run, revision, source_id, materials, changes, *, preserve_processed_keys=()
):
    retired, affected = [], set()
    for row in ResearchEvidence.objects.filter(
        runId=run, revision=revision, sourceId=source_id
    ):
        previous = json.loads(row.data)
        metadata = previous.get("metadata") or {}
        if (
            not previous.get("externalId")
            or metadata.get("deleted") is True
            or metadata.get("superseded") is True
        ):
            continue
        change = next(
            (
                change
                for change in changes
                if change.get("externalId") == previous["externalId"]
                and change.get("deleted") is True
            ),
            None,
        )
        replacement = next(
            (
                item
                for item in materials
                if item["sourceId"] == previous["sourceId"]
                and item.get("externalId") == previous["externalId"]
                and memory.content_hash(item) != memory.content_hash(previous)
            ),
            None,
        )
        if change is None and replacement is None:
            continue
        updated = {
            **previous,
            "metadata": {
                **metadata,
                **(
                    {"deleted": True, "deletedObservedAt": change["observedAt"]}
                    if change
                    else {"superseded": True}
                ),
            },
        }
        row.data = stringify(updated)
        row.save(update_fields=["data"])
        retired.append(row.pk)
        affected.update(json.loads(row.hypothesisIds))
        if change:
            memory.save_version(
                run.projectId.userId_id,
                run.projectId_id,
                {
                    **updated,
                    "text": "[Source deleted; historical version retained for audit only]",
                    "retrievedAt": change["observedAt"],
                },
                None,
            )
    if not retired:
        return
    for gap in ResearchGapV3.objects.filter(
        runId=run.pk, revision=revision, hypothesisId__in=affected
    ):
        data = json.loads(gap.data)
        data["status"] = "open"
        data.pop("limitation", None)
        gap.status, gap.data = "open", stringify(data)
        gap.save(update_fields=["status", "data"])
    # Only a verified pre-collection review can supply stable work keys.
    # Historical callers continue to invalidate every processed marker.
    preserved = {
        key
        for key in preserve_processed_keys
        if re.fullmatch(r"python-analysis:[0-9a-f]{64}", key)
    }
    for claim in ResearchClaimV3.objects.filter(runId=run.pk, revision=revision):
        data = json.loads(claim.data)
        if set(data["evidenceIds"]) & set(retired):
            preserved.discard(data.get("analysisWorkKey"))
            claim.delete()
    processed = ResearchProcessedEvidenceV3.objects.filter(
        runId=run.pk, revision=revision
    )
    if preserved:
        processed = processed.exclude(evidenceId__in=preserved)
    processed.delete()
