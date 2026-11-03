# r6 evaluator-only recovery result

- Recorded: 2026-09-29. Batch: `replay-evaluation-20260929-r6`.
- Scope: evaluator-only replay over the original sparse-case material and the complete, explicitly verified r5→r4 semantic-review cache. No collection, planning, new semantic-review calls, workflow approvals or generated development artifacts were executed.
- Process exit: `0`. Status: `ai_reviewed_and_evaluated_pending_blind_review_not_full_chain`.

## Result and limits

The evaluator completed in one real `deepseek/deepseek-chat` call and the application's pure research-report renderer produced the report. Its result is `sufficiency=insufficient`, `opportunity=uncertain`, `needsUserEvidence=true`, `needsPublicEvidence=true`. This stage success is not full-workflow or semantic-quality acceptance.

The unchanged cache contains 163 completed candidate claim-citation units, zero pending: 62 new semantic batches from r5 plus two inherited successful r4 batches. No semantic unit was called again. Those candidate units cover 60 of 220 original records; the other 160 records have no eligible candidate units. The cache therefore does not establish full semantic coverage of every original. Earlier independent AI review had identified residual interpretation issues; structural success here does not resolve or override that review.

## New usage and preserved history

| Scope | Calls | Input tokens | Output tokens | Total tokens |
| --- | --- | --- | --- | --- |
| r6 new evaluation | 1 | 96,781 | 7,277 | 104,058 |
| r6 new semantic review | 0 | 0 | 0 | 0 |
| Prior r5, retained separately | 64 | 414,980 | 37,002 | 451,982 |
| Prior r4, retained separately | 4 (including 2 failed responses) | 21,050 | 2,996 | 24,046 |

r6 elapsed time: 31,544 ms; its model-call duration: 24,201 ms. Monetary cost is unknown because the single new call is unpriced. Historical usage is recorded in separate provenance sources and is not added to r6's new usage. r5's failed final evaluation and r4's failed third semantic batch remain unchanged; this is explicit recovery, not an unbroken one-pass success.

## Original-reference checks

| Reference class | Count | Missing originals | Non-exact quotes | Meaning |
| --- | --- | --- | --- | --- |
| Supporting/opposing verdict citations | 0 | 0 | 0 | No citations; not a pass |
| Context citations | 93 | 0 | 0 | Exact original matching only |
| Cached AI semantic-audit citations | 163 | 0 | 0 | Exact original matching only |

The quotation checks do not prove correct interpretation, relevant population/market, verified demand or payment. Contextual material is not factual support or opposition. Independent semantic review remains required and is not described as human approval.

## Reviewable artifacts

Directory: `prisma/backups/verification/bench-v07/replay-evaluation-20260929-r6/`.

- `report.md`: rendered research report with replay disclaimer.
- `evaluation.json`: structured evaluation and gaps.
- `blind-ef994b93f798.json`: neutral review packet with report, evaluation, 220 original records and semantic audit; ID `ef994b93f798`.
- `reviewed-claims.json`, `semantic-review.json`, `reused-reviewed-claims.json`: the unchanged full review cache and summary.
- `usage.json`, `metrics.json`, `preparation.json`, execution integrity records and fresh isolated `replay.db`.

## Integrity

- Source database SHA-256: `eb1fe9407c104322e1ab300b2f45e87d8b256d9bc477c5ccc7101e2d3cf5035e`.
- Immutable input SHA-256: `0ceac4860e7a2dd7308551bb445a6b0a0bd7ebc54d7c83d9b0ff0b1e37cee9e5` (220 evidence /129 claims /70 gaps).
- Frozen r6 execution source SHA-256: `52fed00035b4e18849eb96fc1088f7a6583343cb230ed64bd252886578ee718d`.
- Unchanged semantic-review module SHA-256: `4d7f02c84635b73c5aa596b6df39af0824901d39a640f13a55865456634f3325`.
- Unchanged complete reviewed-claims SHA-256: `9d9ae6d43970f9899ecc090e39aa26c4f13da67ce8c1851dd5f0eb215ef9841c`.

A second read-only check confirmed original database, immutable input, frozen source, both copied/re-emitted reviewed-claims files, and the complete original r5→r4 provenance chain unchanged. The child process exited normally. No business data, credentials or complete-engine freezes were changed. No full four-case benchmark was started by this task.
