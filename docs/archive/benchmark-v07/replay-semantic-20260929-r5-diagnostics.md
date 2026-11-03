# r5 partial recovery and evaluator replay diagnostics

- Recorded: 2026-09-29. Batch: `replay-semantic-20260929-r5`.
- Scope: explicit partial recovery of saved-material semantic review, followed by evaluation; not new collection, a full workflow run, a four-case comparison or user acceptance.
- Input remained the same 220 original records, 129 extracted claims and 70 gaps from the isolated sparse case. Model remained `deepseek/deepseek-chat`.

## Recovery and final result

Recovery retained exactly r4's two successful batches / four units. Compatibility was explicitly authorized only for the four literal `groundedStatement` resource-bound changes from 360 to 1200 characters; the `2026-09-29-source-bound-v2` policy, fingerprint, source identity and semantic rules were unchanged. Every inherited review was revalidated under the current pure selector/schema. No earlier failed output was adopted.

All 62 new semantic-review batches succeeded, processing the remaining 159 units. Together with the four inherited units, all 163 eligible candidate claim-citation units have saved reviews and zero pending units. A post-run comparison confirmed none of the inherited units was selected by any new batch and all four inherited review objects remained intact.

The final evaluator made two model calls, then failed with `Narrative citation is not selected in its permitted scope`. Process exit: `1`; status: `failed_not_accepted`; phase: `evaluating`. No final evaluation, research report, or final-report blind packet was produced. The script did not retry or restart after this failure.

Both evaluation usage rows are marked `success` because model response and structured parsing succeeded before application-level narrative-scope validation failed. This is not successful evaluation or semantic acceptance. The throw occurs in the frozen `src/lib/research/v3/evaluation.ts:209`: a narrative `qN` is not in its current permitted reference set. The retained error does not identify which narrative field or alias caused the rejection, so it cannot by itself distinguish model noncompliance from a prompt/selection-contract defect. There is no recorded balance error.

## Separate usage histories

| Scope | Calls | Input tokens | Output tokens | Total tokens |
| --- | --- | --- | --- | --- |
| r5 new semantic review | 62 | 222,269 | 28,621 | 250,890 |
| r5 new evaluation | 2 | 192,711 | 8,381 | 201,092 |
| r5 new total | 64 | 414,980 | 37,002 | 451,982 |
| Prior r4 history, not added to r5 usage | 4 (2 successful, 2 failed) | 21,050 | 2,996 | 24,046 |

r5 recorded elapsed time: 218,430 ms. Its model-call durations sum to 193,450 ms. All 64 new calls are unpriced; monetary cost is unknown, not zero. The previous r4 history is preserved separately, including its failures; this recovery is not represented as a one-pass success.

## Structure versus meaning

- Verdict citations: zero; no references, not a pass.
- Context citations in an accepted evaluation: zero; no references, not a pass.
- Semantic-audit quotations: 163; zero missing original IDs and zero non-exact quotes.
- AI-only classifications: 148 context, 15 irrelevant, zero support/opposition; audience fit: 2 match, 140 uncertain, 21 mismatch. These are saved model interpretations, not independent validation or established facts.
- The candidate units cover 60 of the 220 original records. The other 160 have no eligible candidate units; completing candidate review does not mean every original has been semantically read or establish that the others lack useful information.

The coordinating agent prepared neutral audit packet `prisma/backups/verification/bench-v07/blind-review-20260929/audit-8b7420b3c557.json`, containing the 163 audits and all 220 original materials, explicitly labeled `interpretation_audit_only_no_final_report`. It is suitable for independent interpretation review, not final-report acceptance. An attempted duplicate creation was rejected by exclusive-write protection; the existing packet was not overwritten.

## Integrity and artifacts

- Original source database SHA-256: `eb1fe9407c104322e1ab300b2f45e87d8b256d9bc477c5ccc7101e2d3cf5035e`.
- Immutable input SHA-256: `0ceac4860e7a2dd7308551bb445a6b0a0bd7ebc54d7c83d9b0ff0b1e37cee9e5`.
- Frozen r5 source SHA-256: `06bf58e367435dc31c62cf25107b9c0c3e8165c6c84ee5638b534c926b59dc50`.
- Retained review module: `023b0123be4835f759f7eb3a1a8d6ed0046183912ca78065889ea615e96cb365` → current permitted module `4d7f02c84635b73c5aa596b6df39af0824901d39a640f13a55865456634f3325`.
- Execution completion and a second read-only check both confirmed original database, input and frozen source unchanged. The foreground child exited; no replay process remains running.
- Retained in the r5 directory: all 62 new batch records, `reviewed-claims.json`, `semantic-review.json`, `partial-reviewed-claims.json`, copied r4 partial cache/provenance, isolated `replay.db`, usage, metrics, failure and execution records. Original r3/r4 histories and complete-engine freezes were not altered.

No full four-case run was started by this task. Any next evaluator-only recovery must preserve the complete transparent r4→r5 review chain and must not rerun successful semantic batches.
