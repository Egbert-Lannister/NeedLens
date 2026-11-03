"""Opt-in live probes. Default installation, migration and pytest never call these."""

import json

from need2code.core.business_calls import perform
from need2code.core.http import ApiError
from need2code.core.models import ResearchMemoryOperation, User
from need2code.research.identity import bound_hash
from need2code.sources import configuration
from need2code.sources.deep import collect_page


def source_probe(owner, source_id, *, url=None, query=None, language="en", pages=1):
    if not User.objects.filter(pk=owner).exists():
        raise ApiError("Owner not found", 404)
    request = {
        "kind": "extract" if url else "discover",
        "language": language,
        **({"url": url} if url else {"query": query}),
    }
    checkpoint, results = None, []
    for _ in range(pages):
        page = collect_page(
            source_id,
            owner,
            request,
            checkpoint,
            collector=configuration.collector(
                owner, source_id=source_id, kind=request["kind"]
            ),
        )
        checkpoint = page.get("continuation")
        results.append(
            {
                "status": page["status"],
                "error": page.get("error"),
                "evidenceCount": len(page.get("evidence", [])),
                "candidateCount": len(page.get("candidates", [])),
                "contentHashes": [
                    bound_hash(item["text"]) for item in page.get("evidence", [])
                ],
                "coverage": page.get("coverage"),
                "warnings": page.get("warnings", []),
                "hasMore": bool(checkpoint),
            }
        )
        if not checkpoint or page["status"] not in ("available", "partial", "empty"):
            break
    return {
        "protocol": "live-source-probe-v1",
        "sourceId": source_id,
        "pages": results,
        "probeSuccessful": any(
            item["evidenceCount"] or item["candidateCount"] for item in results
        ),
        "notice": "Bounded live access probe only. Source content and author identity are not independently verified; this does not certify complete pagination or every provider path.",
    }


def model_probe(owner, project, key, retry_unknown=False):
    marker = "need2code-live-probe-v1"

    def prepare(project, body):
        return {
            "prompt": 'Return exactly {"marker":"need2code-live-probe-v1","ok":true}. This is a connection probe; no project material is included.',
            "input": {"marker": marker},
        }

    def validate(value, prepared):
        if value != {"marker": marker, "ok": True} or value.get("ok") is not True:
            raise ApiError("Live model returned an unexpected probe response", 422)
        return value

    def commit(project, value, target, prepared, body):
        return {"protocol": marker, "probeSuccessful": True, "model": target.label}

    result = perform(
        owner,
        project,
        "live-connection-probe",
        {"idempotencyKey": key, "retryUnknown": retry_unknown},
        prepare,
        validate,
        commit,
    )
    row = ResearchMemoryOperation.objects.get(
        userId=owner, scope=f"project-model:{project}:live-connection-probe", key=key
    )
    receipt = json.loads(row.result)
    return {
        **result,
        "operationId": row.pk,
        "attempts": [
            {"status": item["status"], "usage": item.get("usage")}
            for item in receipt["attempts"]
        ],
        "notice": "Paid connection/format probe only, not research-quality acceptance. Reusing the same key replays the saved result without another call. Unknown usage remains unknown.",
    }
