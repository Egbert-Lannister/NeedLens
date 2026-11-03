"""Original memory applicability prompt, payload, schema and result projection."""

import json
import math
from datetime import datetime
from importlib.resources import files

from need2code.compat import utf16_slice
from need2code.research.identity import stringify
from need2code.research.persistence import ResearchError

from . import experiment_model

CONTRACT = json.loads(
    files(__package__).joinpath("memory_model_contract.json").read_text("utf-8")
)


def freshness(original, as_of):
    # Frozen ISO timestamps are used by the original material writers. Ambiguous
    # non-ISO legacy dates must not silently produce a different paid request.
    result = [
        "Reused source material; prior project conclusions are not evidence for this question.",
        "Current availability and publication authorization are not re-proven by the stored copy.",
    ]
    raw = original.get("publishedAt") or original.get("retrievedAt")
    try:
        when = datetime.fromisoformat(raw)
        if when.tzinfo is None:
            raise ResearchError("LEGACY_MEMORY_DATE_NOT_VERIFIED")
        now = datetime.fromisoformat(as_of)
        days = max(0, (now - when).total_seconds() / 86400)
    except (ValueError, TypeError, AttributeError):
        # Explicitly malformed values cannot be dates in the legacy fixture.
        if raw not in (None, "", "invalid"):
            raise ResearchError("LEGACY_MEMORY_DATE_NOT_VERIFIED") from None
        days = None
    if days is None:
        result.append("Source date is unknown.")
    elif days > 180:
        result.append(
            f"Material is approximately {math.floor(days)} days old; current applicability needs confirmation."
        )
    if original.get("completeness") != "full":
        result.append(
            "Original collection was incomplete; missing context remains unknown."
        )
    return result


def payload(query, markets, as_of, candidates):
    items = []
    for version in candidates:
        original = json.loads(version["data"])
        items.append(
            {
                "versionId": version["id"],
                "source": original["url"],
                "kind": original["kind"],
                "text": utf16_slice(original["text"], 0, 5000),
                **{
                    key: original[key]
                    for key in ("language", "market", "publishedAt")
                    if key in original
                },
                **(
                    {"collectedAt": original["retrievedAt"]}
                    if "retrievedAt" in original
                    else {}
                ),
                "limitations": freshness(original, as_of),
            }
        )
    return {"query": query, "markets": markets or [], "now": as_of, "candidates": items}


def request(model, inputs, policy):
    return experiment_model.request(model, inputs, policy, system=CONTRACT["system"])


def identity(owner, project, run, policy, inputs, candidates):
    return {
        "protocol": "memory-applicability-work-v1",
        "userId": owner,
        "projectId": project,
        "runId": run,
        **({"textPolicy": policy} if policy else {}),
        "payload": inputs,
        "candidateVersions": [
            {"id": row["id"], "contentHash": row["contentHash"]} for row in candidates
        ],
    }


def selected(candidates, assessments, markets, policy, as_of, checked_at):
    by_id = {row["id"]: row for row in candidates}
    seen, output = set(), []
    for assessment in assessments:
        key = assessment["versionId"]
        if key in seen:
            continue
        seen.add(key)
        candidate = by_id.get(key)
        if candidate is None or not all(
            assessment[name] for name in ("relevant", "targetMatches", "marketMatches")
        ):
            continue
        original = json.loads(candidate["data"])
        if markets and not any(
            market["language"] == original.get("language")
            and (not market.get("region") or market["region"] == original.get("market"))
            for market in markets
        ):
            continue
        metadata = original.get("metadata") or {}
        output.append(
            {
                **original,
                "metadata": {
                    **metadata,
                    "memory": {
                        "documentId": candidate["documentId"],
                        "versionId": key,
                        "originProjectId": candidate["originProjectId"]
                        or metadata.get("memoryOriginProjectId")
                        or None,
                        **({"textPolicy": policy} if policy else {}),
                        "applicabilityAsOf": as_of,
                        "checkedAt": checked_at,
                        "applicability": assessment["rationale"],
                        "limitations": [
                            *freshness(original, as_of),
                            *assessment["limitations"],
                        ],
                        "staleRisk": assessment["staleRisk"],
                        "inheritedConclusion": False,
                    },
                },
            }
        )
        if len(output) >= 12:
            break
    return output


def sequence(work):
    from need2code.research.legacy_experiment_execution import InvalidResponse

    if not work["candidates"]:
        return {"results": []}
    current = work["request"]
    for attempt in range(2):
        outcome = yield {
            "purpose": "memory_applicability",
            "request": current,
            "validation": {
                "schema": CONTRACT["schemas"][
                    experiment_model.policy_name(work["policy"])
                ]
            },
        }
        if not isinstance(outcome, InvalidResponse):
            return outcome
        if attempt == 1 or outcome.diagnostic["finishReason"] == "content_filter":
            raise ResearchError("INVALID_LEGACY_MEMORY_OUTPUT", 422)
        current = {
            **current,
            "messages": [
                current["messages"][0],
                {
                    "role": "user",
                    "content": stringify(
                        experiment_model.repair_input(
                            work["payload"], outcome.response, outcome.diagnostic
                        )
                    ),
                },
            ],
        }
