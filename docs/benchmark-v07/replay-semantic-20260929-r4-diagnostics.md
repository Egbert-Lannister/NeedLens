# r4 saved-material semantic/evaluation replay diagnostics

- Recorded: 2026-09-29. Batch: `replay-semantic-20260929-r4`.
- Scope: a newly versioned semantic-review policy followed by evaluation over previously collected, immutable sparse-case material; not a four-case/full-workflow benchmark, source recollection or user acceptance.
- Source: `repair-v3-20260929-r1/sparse-engine3`; 220 evidence records, 129 original claims, 70 gaps. Original model: `deepseek/deepseek-chat`. No cache reuse or model change.
- Policy: `2026-09-29-source-bound-v2`. Old r3 reviews remain unchanged and are incompatible with this policy.

## Observed result

The process exited `1`, status `failed_not_accepted`, phase `semantic_review`. Two batches successfully persisted four of 163 eligible claim-citation units. The third batch failed its initial response and one structured repair; 159 units remain pending. The failed batch was not committed to the isolated database. Evaluation was not called. No evaluation, report or blinded report packet was produced.

Both failed responses had `finishReason=stop`, with 1,154 and 1,130 output tokens respectively. The retained schema diagnostics report `too_big` at `reviews[1].groundedStatement`, `reviews[2].groundedStatement` and `reviews[4].groundedStatement` (each path is repeated by nested validation). This is a structured-output length failure, not a recorded balance, truncation or provider availability failure. Receiving an API response does not establish successful structured parsing or semantic quality. No failed output has been relabeled as accepted and no successful batch was rerun.

The current candidate claims cover only 60 of the 220 authorized original records; 160 records have no eligible candidate claim-citation units. Even eventual completion of all 163 units would not establish that every original was semantically reviewed, nor that originals without candidate claims contain no useful evidence.

## Usage and reference checks

| Metric | Recorded value |
| --- | --- |
| New model calls | 4 (2 success, 2 failed structured responses) |
| Semantic-review calls / evaluation calls | 4 / 0 |
| Input / output / total tokens | 21,050 / 2,996 / 24,046 |
| Isolated replay elapsed time | 82,346 ms (includes initialization) |
| Recorded model-call durations, summed | 13,329 ms |
| Price coverage | All 4 calls unpriced; monetary cost unknown, not zero |
| Verdict citations | 0 — no citations, not a pass |
| Context citations | 0 — no citations, not a pass |
| Persisted semantic-audit citations | 4; 0 missing original IDs; 0 non-exact quotes |

Exact quote checks establish only original-reference integrity for those four units, not correct interpretation or human acceptance. The two accepted batches are preserved, but their meaning has not been independently approved here. No conclusion about overall research quality follows from this partial run.

## Integrity and retained artifacts

- Original source database SHA-256: `eb1fe9407c104322e1ab300b2f45e87d8b256d9bc477c5ccc7101e2d3cf5035e`.
- Immutable input SHA-256: `0ceac4860e7a2dd7308551bb445a6b0a0bd7ebc54d7c83d9b0ff0b1e37cee9e5` (identical to r3).
- Frozen execution source SHA-256: `67a81bccd0a1b482276614b3d2c7ecaaeb9129ec5a13cd06fbcb1e3c2a81487f`.
- Execution finished confirms original database unchanged and frozen source unchanged. The foreground child exited; no replay service remains running.
- Retained below `prisma/backups/verification/bench-v07/replay-semantic-20260929-r4/`: `semantic-batches/0001.json`, `0002.json`, `0003-failed.json`, `partial-reviewed-claims.json`, `usage.json`, `metrics.json`, `failure.json`, `replay.db`, immutable preparation/input and execution integrity records.
- Old batches, old snapshots, business data and credentials were not modified. No automatic retry, source edit or new replay was initiated after the failure; further action requires the coordinating agent's explicit decision.

## Known versus unknown

Known: the generated field exceeded the registered schema bound twice; the saved repair did not resolve that error. Unknown: whether another generation would comply, whether all later batches would parse, and whether their judgments would pass independent semantic review. This run does not justify relaxing semantic, provenance, audience or market checks.
