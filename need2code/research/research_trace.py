"""Quality observations from sealed tool turns, never from displayed animation."""

import json
from collections import Counter

from . import context_projection, session_store
from .identity import bound_hash
from .persistence import ResearchError


def collect(run, revision, steps, inputs):
    traces, projections, used_projections = [], [], set()
    for row in steps:
        header = inputs[row.pk]
        if row.tool != session_store.SESSION_TOOL or header.get("revision") != revision:
            continue
        if (
            header.get("ownerId") != run.projectId.userId_id
            or header.get("runId") != run.pk
        ):
            raise ResearchError("QUALITY_TRACE_SCOPE_CHANGED", 409)
        saved = session_store._snapshot(row)
        for turn in saved["turns"]:
            try:
                prompt = json.loads(turn["request"]["messages"][-1]["content"])
            except (ValueError, KeyError, IndexError, TypeError):
                prompt = {}
            if isinstance(prompt, dict) and prompt.get("projection_ref"):
                used_projections.add(prompt["projection_ref"])
            if turn["result"] is None:
                continue
            choice = turn["result"]["value"]
            selected = (
                [choice["tool"]]
                if isinstance(choice, dict) and "tool" in choice
                else choice.get("tools", [])
                if isinstance(choice, dict)
                else []
            )
            # V2 turns may hold a read-only batch; receipts follow call order.
            requested = [item for item in selected if isinstance(item, dict)]
            if [item["name"] for item in turn["tool_receipts"]] != [
                item.get("name") for item in requested[: len(turn["tool_receipts"])]
            ]:
                raise ResearchError("QUALITY_TRACE_RECEIPT_CHANGED", 409)
            for index, receipt in enumerate(turn["tool_receipts"]):
                arguments = requested[index].get("arguments", {})
                value = receipt["value"]
                if not isinstance(value, dict):
                    continue
                name = receipt["name"]
                if name not in {
                    "research_find_evidence",
                    "research_read_evidence",
                    "research_read_working_memory",
                    "research_read_history",
                }:
                    continue
                refs = []
                if name == "research_find_evidence":
                    refs = [
                        {
                            "evidence_id": item["evidence_id"],
                            "content_hash": item.get("content_hash"),
                            "start": item.get("excerpt", {}).get("start"),
                            "end": item.get("excerpt", {}).get("end"),
                        }
                        for item in value.get("evidence", [])
                    ]
                elif name == "research_read_evidence":
                    refs = [
                        {
                            key: value.get(key)
                            for key in ("evidence_id", "content_hash", "start", "end")
                        }
                    ]
                traces.append(
                    {
                        "session_id": row.pk,
                        "turn_id": turn["stepId"],
                        "turn_input_hash": turn["inputHash"],
                        "receipt_hash": bound_hash(receipt),
                        "tool": name,
                        "arguments": arguments,
                        "evidence_refs": refs,
                        "retrieval_mode": value.get("retrieval_mode"),
                        "index_complete": value.get("index_complete"),
                        "omission_reasons": value.get(
                            "omission_reasons", value.get("truncationReasons", [])
                        ),
                        "memory_hash": value.get("memory_hash"),
                        "next_cursor": value.get("next_cursor"),
                    }
                )
    for row in steps:
        if row.tool != context_projection.TOOL or row.pk not in used_projections:
            continue
        data = inputs[row.pk]
        if data.get("revision") != revision or bound_hash(
            data.get("payload")
        ) != data.get("payloadHash"):
            raise ResearchError("QUALITY_TRACE_PROJECTION_CHANGED", 409)
        summary = json.loads(row.output)
        if (
            summary.get("projection_hash") != data["payloadHash"]
            or summary.get("omitted_exchanges") != data["payload"]["omitted_exchanges"]
        ):
            raise ResearchError("QUALITY_TRACE_PROJECTION_CHANGED", 409)
        projections.append(summary)
    counts = Counter(item["tool"] for item in traces)
    searches = [item for item in traces if item["tool"] == "research_find_evidence"]
    reads = [item for item in traces if item["tool"] == "research_read_evidence"]
    found = {ref["evidence_id"] for item in searches for ref in item["evidence_refs"]}
    read = {ref["evidence_id"] for item in reads for ref in item["evidence_refs"]}
    identities = [
        bound_hash([item["session_id"], item["arguments"]]) for item in searches
    ]
    return {
        "protocol": "research-capability-trace-v1",
        "coverage": "all_sealed_session_turns_in_selected_revision",
        "tools": traces,
        "context_projections": projections,
        "metrics": {
            "tool_calls": dict(counts),
            "searches": len(searches),
            "duplicate_searches": len(identities) - len(set(identities)),
            "retrieved_originals": len(found),
            "read_originals": len(read),
            "retrieved_and_read_originals": len(found & read),
            "lexical_only_searches": sum(
                item["retrieval_mode"] == "lexical_only" for item in searches
            ),
            "hybrid_searches": sum(
                item["retrieval_mode"] == "hybrid" for item in searches
            ),
            "projected_requests": len(projections),
            "requests_with_history_omitted": sum(
                item["omitted_exchanges"] > 0 for item in projections
            ),
        },
        "interpretation": "Search and reading activity is not proof of relevant evidence, citation accuracy or research benefit; score those with registered human labels and verified claims.",
    }
