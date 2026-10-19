# v3 duplicate JSON-key rejection — 2026-10-04

## Result

All structured calls with a server-owned `research_v3_` purpose now reject duplicate object keys before schema validation or successful usage accounting. This includes semantic review, quote fidelity, planning and evaluation. Duplicate keys are never concatenated, merged or silently replaced. This parsing fix does not itself establish semantic correctness.

The failure diagnostic contains only `failureKind: "json_parse"`, fixed `jsonFailure: "duplicate_keys"` and bounded numeric/hash metadata; it does not copy a private key or value. The existing scanner's depth refusal is separately labeled `nesting_limit`, preserving its prior rejection through the compatibility boolean API.

The already-existing single full-response repair, where permitted, explicitly requests one JSON object with unique properties and one result array for every registered unit. A repeated failure remains terminal. The evaluator's `registeredOnly` path still forbids whole-response regeneration and cannot register an ambiguous duplicate-key draft for local repair. No additional retry, relaxed schema, higher nesting limit or code-based result salvage was introduced.

The semantic reviewer prompt explicitly requests one `reviews` array containing all registered unit references exactly once. Semantic and quote-fidelity policy identifiers were not changed: these are formatting/transport checks, not newly asserted evidence or interpretation rules.

## Compatibility and historical caches

Legacy/v2 and non-v3 purposes retain their prior parsing behavior unless they already opted into strict field repair. Old raw responses, saved reviews and audits are not rewritten or re-signed. Existing caches are **not retrospectively certified by the new JSON gate**. The parent workflow must separately inspect accepted historical raw responses before reusing them in a new acceptance continuation; any accepted duplicate-key response requires explicit quarantine/re-review rather than silent inheritance. The separate read-only raw-history audit is not claimed as complete in this record.

Stopped-edit `src` digest after both the envelope and duplicate-key fixes: `0c9774501f9f32862f742793f7c8d6266d57682e1a7cdb46239839badaa6bb7b`. The intermediate envelope-only digest and every earlier frozen source remain unchanged.

## Fixed real consumer failure

Archive: `prisma/backups/verification/bench-v07/current-production-20261004-r5/consumer-engine3/2026-10-04T16-15-28-406Z-fe0cd076`.

The final two responses (`000099` and existing repair `000100`) both had HTTP 200 / `finish_reason=stop`, but each repeated the root `reviews` property seven times. Ordinary JSON parsing retained only the last property, leaving the original seven-unit batch incomplete. Neither was accepted in the original execution. The new parser identifies this as duplicate-key ambiguity, rather than allowing it to reach the array-length check.

| Artifact | SHA-256 |
| --- | --- |
| `000099.request.json` | `523e305e04c53f7bc3aee14876300e07d55787db61c1f9cb8a568e91fcfe8b72` |
| `000099.response.raw.json` | `315124f5219521a79dec7737e898294b0c505bc6419f9fd32d7c6f7f6cd3c4f4` |
| `000100.request.json` | `ac63298fda00839660a5cbfd0998b52366de1ed8fbd03c1bc5b4174f494f11c0` |
| `000100.response.raw.json` | `48a037efa9f0b16b089ba6decbc16340eb999d2d652142b862acfcb0fb513261` |

The offline replay reconstructs the exact original seven-unit input and production schema from the frozen R5 engine/archive, then supplies both unchanged responses to the new parser. Both are rejected; no third request occurs. Usage remains failed: 10,965 + 1,540 = 12,505 tokens, followed by 12,340 + 1,330 = 13,670 tokens; total 26,175. These are recorded original usage receipts replayed for accounting assertions, not new actual consumption. Cost remains unknown.

A separately created **synthetic** seven-item array is used only to prove valid format can still pass. It is not derived by combining the failed raw responses, is not written back, and is not evidence of real model or research acceptance.

## Verification

- Combined model, envelope, duplicate-key, semantic-review and evaluation regression: **340 / 340**, 10 files.
- Fixed consumer duplicate-response replay: **2 / 2**.
- TypeScript `tsc --noEmit`: passed.
- Coverage includes root/nested/escaped duplicate names, independent object scopes, duplicate-looking string values, depth limit, second repeated failure, failed/success usage sequencing, `registeredOnly` refusal and legacy/non-v3 compatibility.
- All provider calls and DB writes were mocked. No external request, database mutation, runner resume or frozen-file edit was performed by this task.
- Full-suite/build and real continuation acceptance remain separate parent-workflow checks.

Changed production files for this addition: `src/lib/research/model-field-repair.ts`, `src/lib/research/model.ts`, `src/lib/research/v3/semantic-review.ts`. Tests: new `src/lib/research/model-json-keys.test.ts`, one prompt assertion in `src/lib/research/v3/semantic-review.test.ts`, and new `scripts/semantic-duplicate-r5-v07.config.ts` / `.test.ts`.
