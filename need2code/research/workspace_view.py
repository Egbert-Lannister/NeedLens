"""Bounded, read-only research workspace projections.

The execution timeline contains persisted domain steps, not browser animations
or model transcripts. SQL extracts an explicit metadata whitelist before any
frozen request crosses into Python.
"""

import json
from types import SimpleNamespace

from django.db import connection

from .persistence import ResearchError
from .session_store import MESSAGE_TOOL, SESSION_TOOL, TURN_TOOL

PROTOCOL = "research-workspace-v1"
GRAPH_STEPS = 120
PAGE_SIZE = 30


def step_page(run_id, revision, *, before=None, limit=PAGE_SIZE):
    if type(revision) is not int or type(limit) is not int or not 1 <= limit <= 200:
        raise ResearchError("INVALID_INPUT", 400)
    if before is not None and (type(before) is not int or before < 0):
        raise ResearchError("INVALID_INPUT", 400)
    # json_each only returns identifiers; source bodies/prompts/raw responses
    # are never selected. A malformed historical request is simply unattributed.
    sql = """
        WITH valid AS (
          SELECT id, runId, sequence, stage, tool, status, retryCount,
                 createdAt, updatedAt,
                 CASE WHEN json_valid(input) THEN input ELSE '{}' END AS work
          FROM AgentStep WHERE runId = %s AND tool NOT IN (%s,%s,%s,'research_context_projection')
        ), selected AS (
          SELECT * FROM valid WHERE json_type(work, '$.revision') = 'integer'
            AND json_extract(work, '$.revision') = %s
            AND (%s IS NULL OR sequence < %s)
          ORDER BY sequence DESC LIMIT %s
        )
        SELECT id, runId, sequence, stage, tool, status, retryCount, createdAt, updatedAt,
          json_object(
            'revision', json_extract(work, '$.revision'),
            'runId', json_extract(work, '$.runId'),
            'kind', json_extract(work, '$.kind'),
            'taskId', json_extract(work, '$.taskId'),
            'delegation', json_object(
              'protocol', json_extract(work, '$.delegation.protocol'),
              'parentStepId', json_extract(work, '$.delegation.parentStepId'),
              'batchId', json_extract(work, '$.delegation.batchId'),
              'index', json_extract(work, '$.delegation.index')),
            'context', json_object(
              'protocol', json_extract(work, '$.context.protocol'),
              'phase', json_extract(work, '$.context.phase'),
              'round', COALESCE(json_extract(work, '$.context.round'), json_extract(work, '$.identity.round')),
              'parentStepId', json_extract(work, '$.context.parentStepId'),
              'batchId', json_extract(work, '$.context.batchId'),
              'taskId', json_extract(work, '$.context.taskId'),
              'evidenceIds', json((
                SELECT json_group_array(ref) FROM (SELECT ref FROM (
                  SELECT json_extract(work, '$.context.material.id') ref
                  UNION SELECT json_extract(work, '$.context.work.evidenceId')
                  UNION SELECT value FROM json_each(work, '$.context.evidenceIds')
                  UNION SELECT value FROM json_each(work, '$.context.claim.evidenceIds')
                  UNION SELECT json_extract(value, '$.id') FROM json_each(work, '$.context.materials') WHERE type='object'
                  UNION SELECT json_extract(value, '$.id') FROM json_each(work, '$.context.evidence') WHERE type='object'
                  UNION SELECT json_extract(value, '$.id') FROM json_each(work, '$.context.inputs.evidence') WHERE type='object'
                  UNION SELECT json_extract(value, '$.id') FROM json_each(work, '$.source.evidence') WHERE type='object'
                ) WHERE typeof(ref)='text' LIMIT 512)
              ))
            )
          ) AS metadata
        FROM selected ORDER BY sequence DESC
    """
    with connection.cursor() as cursor:
        cursor.execute(
            sql,
            [
                run_id,
                SESSION_TOOL,
                TURN_TOOL,
                MESSAGE_TOOL,
                revision,
                before,
                before,
                limit + 1,
            ],
        )
        records = cursor.fetchall()
    more = len(records) > limit
    records = records[:limit]
    rows = [
        SimpleNamespace(
            pk=r[0],
            runId_id=r[1],
            sequence=r[2],
            stage=r[3],
            tool=r[4],
            status=r[5],
            retryCount=r[6],
            createdAt=str(r[7]),
            updatedAt=str(r[8]),
            input=r[9],
        )
        for r in records
    ]
    return rows, rows[-1].sequence if more and rows else None


def timeline(detail, *, before=None):
    research = detail.get("research", {})
    if research.get("purged") or research.get("contentBlock"):
        return {"events": [], "next": None, "blocked": True}
    rows, cursor = step_page(detail["id"], research.get("revision", 1), before=before)
    return {
        "events": [
            {
                "id": row.pk,
                "sequence": row.sequence,
                "stage": row.stage,
                "status": row.status,
                "phase": json.loads(row.input)["context"].get("phase"),
                "attempt": max(1, row.retryCount + 1),
                "updated_at": row.updatedAt,
            }
            for row in rows
        ],
        "next": cursor,
    }


def build(detail, insights=None):
    """Use already-authorized domain/public projections, never infer a verdict."""
    research = detail.get("research", {})
    if not research or research.get("purged") or research.get("contentBlock"):
        return {"protocol": PROTOCOL, "blocked": True, "questions": []}
    insights = insights or {}
    inquiry = research.get("inquiry") or {}
    conclusions = insights.get("conclusions", [])
    questions = []
    for hypothesis in (research.get("plan") or {}).get("hypotheses", []):
        key = hypothesis.get("id")
        scopes = [item for item in conclusions if item.get("hypothesisId") == key]
        related = [
            q
            for q in inquiry.get("questions", [])
            if key in q.get("hypothesis_ids", [])
        ]
        questions.append(
            {
                "id": key,
                "question": hypothesis.get("question", ""),
                "importance": hypothesis.get("importance"),
                "scopes": scopes,
                "gaps": [
                    g for g in insights.get("gaps", []) if g.get("hypothesisId") == key
                ],
                "inquiries": related,
            }
        )
    return {
        "protocol": PROTOCOL,
        "revision": research.get("revision"),
        "questions": questions,
        "inquiry": inquiry,
        "action": (research.get("agent") or {}).get("current_action"),
        "wait": (research.get("agent") or {}).get("wait"),
        "usage": research.get("usage", {}),
        "evidence_count": sum(
            e.get("kind") != "excluded" for e in research.get("evidence", [])
        ),
        "canvas_window": research.get("canvasWindow", {}),
        "context_records": research.get("contextRecords", []),
    }
