"""Bounded, read-only research workspace projections.

The execution timeline contains persisted domain steps, not browser animations
or model transcripts. SQL extracts an explicit metadata whitelist before any
frozen request crosses into Python.
"""

import json
from types import SimpleNamespace

from django.db import connection

from . import session_store
from .canvas import TOOL_LABELS
from .persistence import ResearchError
from .session_store import MESSAGE_TOOL, SESSION_TOOL, TURN_TOOL

PROTOCOL = "research-workspace-v1"
GRAPH_STEPS = 120
GRAPH_TURNS = 32
PAGE_SIZE = 30


def _attach_sessions(run_id, revision, parents):
    """One bounded projection, keyed by frozen work and persisted turn references.

    Counters survive folding. The SQL never returns prompts, checkpoints, tool
    arguments, arbitrary tool names, or the internal session and turn records.
    """
    if not parents:
        return
    sql = """
        WITH sessions AS (
          SELECT s.id, json_extract(output, '$.modelTurns') turns,
                 json_extract(output, '$.toolCalls') calls,
                 json_extract(output, '$.turns') refs
          FROM json_each(%s) wanted CROSS JOIN AgentStep s ON s.id = wanted.value
          WHERE runId = %s AND tool = %s
            AND json_valid(input) AND json_valid(output)
            AND json_extract(input, '$.protocol') = %s
            AND json_extract(input, '$.runId') = runId
            AND json_type(input, '$.revision') = 'integer'
            AND json_extract(input, '$.revision') = %s
            AND json_type(output, '$.turns') = 'array'
            AND json_array_length(output, '$.turns') = json_extract(output, '$.modelTurns')
        ), recent AS (
          SELECT s.id, ref.key + 1 number, t.sequence, t.status,
                 json_array_length(t.output, '$.tool_receipts') tool_count,
                 (SELECT json_group_array(name) FROM (
                    SELECT json_extract(value, '$.name') name
                    FROM json_each(t.output, '$.tool_receipts') WHERE type = 'object'
                      AND json_extract(value, '$.name') IN (SELECT value FROM json_each(%s))
                    LIMIT 4
                 )) tools
          FROM sessions s, json_each(s.refs) ref
          CROSS JOIN AgentStep t ON t.id = CASE WHEN ref.type = 'object'
                                               THEN json_extract(ref.value, '$.stepId') END
          WHERE t.runId = %s AND t.sequence > %s AND t.tool = %s AND json_valid(t.input)
            AND json_extract(t.input, '$.protocol') = %s
            AND json_extract(t.input, '$.sessionId') = s.id
            AND json_extract(t.input, '$.runId') = t.runId
            AND json_type(t.input, '$.revision') = 'integer'
            AND json_extract(t.input, '$.revision') = %s
            AND json_extract(t.input, '$.index') = ref.key
            AND ((t.status = 'pending' AND t.output IS NULL) OR
                 (t.status = 'completed' AND json_valid(t.output)
                  AND json_type(t.output, '$.tool_receipts') = 'array'))
          ORDER BY t.sequence DESC LIMIT %s
        )
        SELECT s.id, s.turns, s.calls, r.number, r.status, r.tool_count, r.tools
        FROM sessions s LEFT JOIN recent r ON r.id = s.id ORDER BY r.sequence
    """
    with connection.cursor() as cursor:
        cursor.execute(
            sql,
            [
                json.dumps(list(parents)),
                run_id,
                SESSION_TOOL,
                session_store.PROTOCOL,
                revision,
                json.dumps(list(TOOL_LABELS)),
                run_id,
                min(row.sequence for row in parents.values()),
                TURN_TOOL,
                session_store.TURN_PROTOCOL,
                revision,
                GRAPH_TURNS,
            ],
        )
        for key, turns, calls, number, status, count, tools in cursor.fetchall():
            if not all(type(n) is int and n >= 0 for n in (turns, calls)):
                continue
            session = parents[key].__dict__.setdefault(
                "session", {"turn_count": turns, "tool_count": calls, "turns": []}
            )
            if number is not None:
                session["turns"].append(
                    {
                        "number": number,
                        "status": status,
                        "tool_count": count,
                        "tools": json.loads(tools),
                    }
                )


def step_page(run_id, revision, *, before=None, limit=PAGE_SIZE, sessions=True):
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
            'hasAction', json_type(work, '$.agentAction') = 'object',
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
              'hypothesisId', COALESCE(
                  json_extract(work, '$.context.work.hypothesis.id'),
                  json_extract(work, '$.context.claim.hypothesisId'),
                  json_extract(work, '$.context.scope.hypothesis.id')),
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
          ) AS metadata,
          CASE WHEN json_type(work, '$.agentRuntime') = 'object'
                 AND json_extract(work, '$.runId') = runId
                 AND json_type(work, '$.logicalTaskKey') = 'text'
                 AND length(json_extract(work, '$.logicalTaskKey')) = 64
                 AND json_extract(work, '$.logicalTaskKey') NOT GLOB '*[^0-9a-f]*'
               THEN json_extract(work, '$.logicalTaskKey') END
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
    if sessions:
        parents: dict[str, SimpleNamespace] = {}
        for row, record in zip(rows, records):
            if record[10]:
                key = session_store.session_id(
                    {"runId": run_id, "logicalTaskKey": record[10]}
                )
                # Retries may reuse the same frozen work. Show each session once.
                parents.setdefault(key, row)
        _attach_sessions(run_id, revision, parents)
    return rows, rows[-1].sequence if more and rows else None


def timeline(detail, *, before=None):
    research = detail.get("research", {})
    if research.get("purged") or research.get("contentBlock"):
        return {"events": [], "next": None, "blocked": True}
    rows, cursor = step_page(
        detail["id"], research.get("revision", 1), before=before, sessions=False
    )
    return {
        "events": [
            {
                "id": row.pk,
                "sequence": row.sequence,
                "stage": row.stage,
                "status": row.status,
                "phase": (phase := json.loads(row.input)["context"].get("phase")),
                "group": (row.stage, phase, row.status),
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
