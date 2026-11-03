# Fresh R2 specific case — execution observations

Engineering execution accounting by Codex scope-memory-review agent. This is not human semantic acceptance. No root source, dependencies, frozen helpers or earlier research were changed. The fixed public Postman / Bruno / Insomnia choice-and-migration case uses the authorized sytokens.cn / gpt-6-luna route and each engine's native behavior. No private imports, interviews or surveys were supplied.

Batch: `fresh-comparison-20261004-r2`. All paths below are relative to `prisma/backups/verification/bench-v07/` unless stated otherwise.

## Launch identity

The runner, worker, transport, public-fetch and plan-review boundary were read before launch. Each prepared arm had no research DB, execution directory or active lock. All three supplied manifest hashes matched. No implicit plan-scope approval or fallback was added.

| Engine | Arm manifest SHA-256 | Session | Registered owner / child | Lock acquired (UTC) |
|---|---|---|---|---|
| 1: fixed legacy | `08f140f5a4c519e248a8fc4ecbc2cff922bb331957718019264ecdc21904e17c` | 47975 | 41048 / 31308 | 2026-10-05T01:51:01.181Z |
| 2: fixed 0.6 | `21cd5e9e8e984d2ca3ad3c21e87545713c64260cc99d7baf659921127d2c54dd` | 62236 | 36484 / 40648 | 2026-10-05T01:51:05.407Z |
| 3: independently installed 0.7 | `e40db50832d2b84fed488595f2c8626facfad3a62a90985dcbc98b3ba3dd56cc` | 20487 | 39252 / 42492 | 2026-10-05T01:51:06.464Z |

Each execution directory is `<batch>/specific-engineN/execution`. Engine 1/2 source digest is `9dde6c65508ee7a9d09189146e2096656a54a5f59be5029f883cc76cf8b64046`, fixed commit `1008d3af2a14a1338d3f3d3520b52d7cf21f951f`. Engine 3 source digest is `cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18`; it uses its own sealed R2 runtime, not root node_modules.

## Naturally closed legacy arm

Engine 1 naturally exited 1 at **2026-10-05T01:53:01.026Z**. Native run `cmuulfosc0003hvychsedo97b` is `failed / search_market`; step 1 `generate_keywords` completed, step 2 `search_market` failed with `PUBLIC_TRANSPORT_FAILED`, native retryCount 0. No synthetic retry, continued run or fresh rerun was introduced.

15 physical starts: one model HTTP 200 with 4,759 input / 1,544 output / 6,303 total tokens; 13 Tavily HTTP 200 responses; final Tavily request 15 has an explicit failed receipt with `receivedResponse:false`. These HTTP counts do not establish source completeness or research correctness.

Cost remains unknown. The native `unknownOutcomeRequests:1` means no **finished** receipt and includes request 15's failed receipt. The read-only accounting tool correctly distinguishes zero unmatched/unknown-after-start requests from one transport failure; the original metric is not edited. No network root cause beyond the safe transport failure is claimed.

| Record | SHA-256 |
|---|---|
| Terminal inventory | `aba4aa59f1fcfdd5e19979f69a99920bf0f213d6af29b22e0a7bb1da4f727a7e` |
| `execution/metrics.json` | `506c39d62b1e8245887c07cfbac682a5a70cda2278bc4825be04ef731a64db1d` |
| `execution/process-result.json` | `edc2d617030b950b6def1e4a8f4f5f8beef7566d6b1eb579335ba96b906bb4b1` |
| `execution/run.json` | `c172997c3a3799013bc972784761a356475799cdaedc38218a8185a3d1c67543` |
| `execution/calls/000015.failed.json` | `d37c4fd9a41eec8956c50b3ce6cfee82ab42511f6d86416c08552828d5caa984` |
| DB hash recorded by terminal metrics | `ff963f8c5d70ec9079d3e0d80c6eb86f5254a5bf3ef356f25ca1e379aa29261a` |

## Naturally closed 0.6 arm

Engine 2 naturally exited 1 at **2026-10-05T01:54:08.902Z**. Native run `cmuulfts20003hvewutugyvlj` is `failed / planning` with `Request timed out.` No plan-scope review gate was reached. No native failure was recast as scope review, and no automatic fresh rerun was started.

Two model starts: request 1 returned HTTP 200 with 9,117 input / 1,480 output / 10,597 total tokens; request 2 failed after 120,447 ms with `PUBLIC_TRANSPORT_FAILED`, `receivedResponse:false`. The second request has no usage receipt, and its usage and fee must remain unknown. Recorded token subtotals do not include that missing receipt. The same native metric distinction applies: one no-finished-receipt request, zero requests without either finished or failed receipt.

Reading the sealed request/response clarifies the chain: request 1 had `finish_reason:stop` (not truncation), but native schema validation rejected `plan.tasks[0..3].region` because each was null instead of a string. Request 2 was the native schema-repair request and then timed out. Thus the limitation is **old schema rejected null region → native repair timed out**, not proof that the initial planning call itself timed out. Neither old schema nor its original model output was edited. The native repair-request record is `execution/calls/000002.started.json`, SHA-256 `356daee4559773c5c96b64cf88cbf86bda0f9d7befd487750e63eeb7cb438b6f`.

| Record | SHA-256 |
|---|---|
| Terminal inventory | `e2d948921aefeba0eeae3d429bdbe2f91e2536997f5d81443952416b8e723ba0` |
| `execution/metrics.json` | `fc4e023d3c6bbe7aa957031a8a985188339687f856926ab10175729da451e82f` |
| `execution/process-result.json` | `00b505d7e0f2060df18cf617703b12f653b7a878d3c39f1e610b963afc1ac569` |
| `execution/run.json` | `464965ac7ad19e21c7fc5627f84a5b65abbd0cfbbbf130eecd8f4a0c25c6c07a` |
| `execution/calls/000002.failed.json` | `02bee8d234626b44fdf858923232d3af9c91016e1684905df9fcaaf8d7bbe2a6` |
| DB hash recorded by terminal metrics | `facedc07f82e9bfd355c766e58c1537b15faf53c305d62f7d91d39291ac91edd` |

For both closed arms, `readTerminal` / `summarizeTerminal` independently verified natural closure, released ownership, dead registered PIDs, manifest-to-plan-to-execution binding, raw-response hashes, unchanged terminal inventories and native accounting. It read no DB or credential file and made no network call. The DB values above are explicitly the native terminal receipts, not fresh DB reads.

## 0.7 historical in-progress observations

At **2026-10-05T01:55:24.791Z**, the saved `step-000015.json` was `running / executing` with 11 completed and 35 pending tasks. The journal had 53 starts, 50 finished and 2 failed receipts; one request was still in flight. The exact objective/audience gate had passed natively. This timestamped observation must not be treated as the eventual outcome. Session 20487 remained owned by the launching agent.

At **2026-10-05T02:21:07.212Z**, a read-only count observed 79 original evidence records, 150 claim rows, 84 analysis-completion markers, zero evaluations and zero snapshots. **Completion markers are keyed by hypothesis/chunk analysis work (`analysis-v1:...`), not distinct source materials.** Earlier conversational progress updates that described 36 or 52 such markers as that many of 79 materials were imprecise and are corrected here; no percentage or unique-material completion is inferred. Original materials, claims, citation-review units and processing markers must remain separate counts. No raw event or database record was changed by this correction.

## Naturally closed 0.7 arm

Engine 3 naturally exited 1 at **2026-10-05T03:29:52.779Z**; session 20487 is closed. Native run `cmuulfwpb0003hv68hf6j82j8` is `failed / analyzing`, with `Connection error.` and both lease fields null. The failed native step is sequence 210 (`cmuuoxrtp01svhv68uss7huoo`, `research_analyzing`); the final saved runner observation is `step-000212.json`. These sequence domains are not the same counter.

The direct cause is three consecutive transport failures during **phase-one semantic citation review**, not a failed quote-fidelity judgment or an evaluator conclusion. Physical requests **280, 281 and 282** have the same model request body SHA-256 `5debea486189f6b3568063816d2179af171c1f8eef3447e75659b8f59d252fb4`. Their failed receipts explicitly record `PUBLIC_TRANSPORT_FAILED`, `receivedResponse:false`, respectively 10,643 / 10,562 / 10,597 ms. Their request payload is the native semantic-review contract with one `units` item; there is no returned JSON to classify as schema-invalid or semantically wrong. The observed three attempts exhaust the existing bounded retry behavior. The safe journal does not establish whether the underlying cause was DNS, TLS, gateway availability or another network problem; no more specific cause is invented.

Terminal accounting independently checked all **282 physical starts: 168 model and 114 source/service requests; 276 finished and six failed receipts; zero unmatched starts**. Failures 3 and 19 were GitHub search/metadata; 233 was an earlier model transport timeout, after which native execution continued; 280–282 are the terminal model failures. `unknownOutcomeRequests:6` in the untouched native metrics counts missing finished receipts and includes these explicit failures; it does not mean six missing terminal journal events.

The **164 model usage receipts** total **1,519,086 input + 120,599 output = 1,639,685 tokens**. The other four model attempts have no usage receipt. All fees remain unknown, including failed attempts; no missing receipt or native `knownCostUsd:0` is treated as a zero-cost request.

A read-only SQLite inspection found 79 evidence rows, 344 claims, 192 analysis-completion markers, zero evaluations and zero snapshots. No completed report exists for semantic comparison; citation accuracy and final-answer quality are **not measurable / N/A**, not 0%. The existing partial evidence and review records are preserved, but are not promoted to independent semantic acceptance.

`readTerminal` / `summarizeTerminal` independently checked natural closure, released owner/child records, dead registered PIDs, unchanged arm/plan/source identities, all paired request and raw-response hashes, and terminal inventory stability. The DB was separately opened read-only for counts and its SHA-256 was recomputed to match the native receipt. No actual network call, recovery, fresh rerun, source change or database write was performed by this audit.

| Record | SHA-256 |
|---|---|
| Terminal inventory | `c5ff4810fba9f0222043b8f3535b8d82f15223390a815663d79b55812b4b3bc6` |
| `execution/metrics.json` | `e2cb4b0c1163f24eb1ee069de961facb9ae0564c1a61d0da92992f95efd52365` |
| `execution/process-result.json` | `4af8cbc3663a654300eeb302bb5d2f6d5a5030910ee78abb711c2a92d22458bf` |
| `execution/run.json` | `df010d4f1d202aee9b34a4cfe9668d55d83b70acad0404b1bf2bb94e74153668` |
| `execution/calls/000280.failed.json` | `e63da7586a4d71bd40af5268a868685d84598365376e0d4d00cdd5c153a6ab95` |
| `execution/calls/000281.failed.json` | `5f23abe200e7b26386b11aa4adcfde7356a68354f57b0f4ba12c474c3965c5ec` |
| `execution/calls/000282.failed.json` | `7bbfa852f65ff7fde7be6b5b3e075925938bd75fb507651be9df94d5afa3b302` |
| Actual DB and native terminal receipt | `a5bde8cb7ff489cc75064615f47db3f2e89d1548e063080f67f650e3c8901f3c` |

The original R2 arm remains closed and unchanged. A future separately authorized continuation must explicitly preserve this failed attempt, its unknown usage and its frozen-source boundary; it cannot silently replace this three-engine outcome. No production code change is justified solely by the available transport-failure classification.

## Comparison limitations

- All three arms failed before producing a completed study. The third arm gathered and analyzed more materials but did not deliver an independently reviewable final conclusion. This does not measure semantic superiority; network timing and native timeout/recovery behavior are confounds to record explicitly.
- Request success is neither platform qualification nor content acceptance. Missing/denied/unattempted sources cannot be counted as passing.
- Fixed old workflow capabilities, timeout and retry behavior remain unchanged. No current-engine capability was inserted into old engines.
- No conclusion has been reviewed as human acceptance here. No publication, outreach, external development task, purchase or generated-code execution occurred.
