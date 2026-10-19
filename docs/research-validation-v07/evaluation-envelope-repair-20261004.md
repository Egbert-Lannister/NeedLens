# Evaluation findings-envelope repair — 2026-10-04

## Outcome and limits

A new, opt-in `registered-findings-envelope-v1` repair can handle one narrowly defined JSON layout error: all approved root fields were placed inside `findings`, alongside the exact registered `hN` entries. It does not silently accept a relocated result. The model must explicitly accept the server-registered moves in the existing one-repair budget. All judgments, references, narrative strings, arrays and other semantic values remain unchanged.

This is an offline implementation/contract verification, not a real-model recovery success. The actual R5 specific-case response remains **failed**: moving its fields to the proper level leaves a `MARKET_SELECTED` violation at `markets/1/refs/0`. That market reference was not selected in a finding. The original candidate validator consequently cannot complete its narrative permission scan. Neither the research conclusion nor its prose has been accepted.

The previous frozen source `d93fd2470d9133b9473763e2136576e46d7ebbfcaf8e6ebcb45900ddf5a498c9` and all earlier raw responses are preserved. The new stopped-edit source digest is `36dd5992512ebb1604cfb0aca0b2d92e4c5ca9b2bea1666290310e1969486f09`. These digests cover the `src` tree, including tests, not all repository/configuration files.

## Production boundary

- Only the v3 evaluation call opts in, using server-registered active hypothesis aliases.
- The initial response must have exactly one root `findings` object, exactly the registered hypotheses, and only the fixed known root fields misplaced inside it. Duplicate JSON keys, prototype keys, nonplain objects, conflicts, unknown fields, missing required fields, truncation and oversized/deep trees are rejected.
- An in-memory candidate is checked against the **unchanged full production schema and candidate validator before** a repair request is permitted. Any remaining schema, reference or narrative failure prevents this repair. Parsing may not trim, default or otherwise transform retained values.
- The repair response contains only a fixed `relocate` action, exact draft hash and every registered move alias in order; alternatively the model can decline. Arbitrary paths, replacement values, omitted/duplicate/reordered moves or a full regenerated result are refused.
- Closure hashes and full validation are checked again at acceptance. No network retry budget, timeout, schema permission or evidence guard was loosened.
- The initial usage entry remains failed. A second request can be successful only after its explicit action passes validation. Trace policy and audit mode are distinct from registered string/leaf repair and preserve draft/proposed/patch hashes.
- The evaluator prompt now explicitly states that `findings` contains only registered `hN` entries and that the other 12 fields are its root-level siblings.

## Immutable real R5 negative fixture

Archive: `prisma/backups/verification/bench-v07/current-production-20261004-r5/specific-engine3/2026-10-04T16-15-27-394Z-bd12b562`.

The process closed naturally with exit 1 at `2026-10-04T17:38:26.902Z`. Its final evaluation request received HTTP 200 / `finish_reason=stop`; transport success did not make the result valid. The response had all six hypothesis entries plus all 12 root fields nested in `findings`.

| Immutable artifact | SHA-256 |
| --- | --- |
| `calls/000110.request.json` | `aa55556788e8b4ff7194653b601f9c10b7b5336985b7d01b9fa620bca3e5a21f` |
| `calls/000110.response.raw.json` | `e21e8e16416b2c8df0351653f18b9554228cea58ae2eb14eb3b7f57825b3e3b3` |

The offline replay captures the original frozen evaluator schema and permissions before provider execution, reconstructs the omitted gap-row order from the original request by unique matching to unchanged plan-derived gaps, and requires the reconstructed entire input to equal the original request. It does not re-sign old semantic reviews or replace the original response. The replay asserts rejection before a second request, unchanged raw hashes and the original failed usage: 44,436 input + 2,676 output = 47,112 tokens. Known cost is unavailable; no cost estimate is invented.

The first fixture reconstruction attempt failed because plan-derived gap order differed from the original saved request; the fixture was corrected to reproduce the original registered order and then passed exact input equality. That was a test fixture failure, not a model recovery or a new production run.

## Verification performed

All checks below were local, with providers/database writes mocked. No model request, database write, runner resume, deployment, commit or push was performed by this repair task.

- Final targeted regression: **266 / 266**, 8 files: new envelope protocol tests; existing model/field repair/market/context tests; evaluator boundary, candidate and selection tests.
- Original R5 read-only replay: **2 / 2**, including exact remaining `MARKET_SELECTED` rejection and incomplete narrative scan.
- TypeScript `tsc --noEmit`: passed.
- Successful synthetic relocation tests are engineering fixtures, not real model or research acceptance.
- Full-suite regression/build and any newly frozen real execution are owned by the parent acceptance workflow and are not claimed by this record.

## Changed files in this task

Production: `src/lib/research/model-envelope-repair.ts` (new), `model-field-repair.ts`, `model.ts`, `v3/evaluation.ts`.

Tests: `src/lib/research/model-envelope-repair.test.ts` (new), `src/lib/research/v3/evaluation-model-boundary.test.ts`; `scripts/evaluation-envelope-r5-v07.config.ts` and `.test.ts` (new).

This does not add a generic response regeneration path or repair repeated `reviews` keys from a separate semantic-review failure. Combining duplicate keys would change the existing strict boundary and is outside this change.
