# Full four-case v3 r4 diagnostics

Batch `repair-v3-20260929-r4`, frozen source `v3-repair-freeze-20260929-r4`, source SHA-256 `52fed00035b4e18849eb96fc1088f7a6583343cb230ed64bd252886578ee718d`. Four original fixtures; original DeepSeek model/configuration and Tavily search; independent SQLite per arm; maximum two simultaneous arms. No overall research budget/round limit was added. The snapshot has separate lockfile-installed dependencies (540 packages). No old batches, source snapshots, business database or credentials were changed.

All four arms terminated; none passed. Two failed model citation protocols, two were blocked by renewed `402 Insufficient Balance`. Completion of an engine run is not semantic or human acceptance. Missing prices remain unknown. No failed arm was automatically rerun.

## Consumer

- Status: `failed_not_accepted`; elapsed: 291,049 ms; stopped at first-round evaluation.
- Collection tasks: 21 completed, 29 failed, zero pending/running at termination. 60 evidence records, including 16 non-snippet originals. Source access/task failures are not evidence that the underlying demand does not exist.
- Claim extraction: all 16 eligible body chunks processed; 51 extracted claims, all 53 candidate citation units reviewed. These are machine extraction/review counts, not independently accepted information gain.
- Two evaluator model calls were followed by a strict narrative-scope rejection: `reason=citation_hypothesis`, path `findings[1].rationale`, reference `q16`, permitted list empty. The referenced quotation cannot be used under that finding's hypothesis. This is not a balance error, and the allowed hypothesis/citation boundary was not relaxed.
- No accepted evaluation or report; zero verdict/report citations is absence, not a passed reference test.
- Usage: 49 model calls + 56 tool calls = 105 recorded calls; 240,404 input /24,120 output /264,524 total tokens. All 105 calls unpriced; total monetary cost unknown.
- Failure packet: `consumer-engine3/blind-e678aa90a6b5.json`, containing collected material but no accepted report/evaluation. It must not be presented as a successful report for semantic review.

## Specific question: Postman / Bruno / Insomnia

- Status: `failed_not_accepted`; elapsed: 276,993 ms; stopped at first-round evaluation.
- All 31 collection tasks completed. 54 evidence records, including 24 non-snippet records. All 22 eligible body chunks processed out of 33 total body chunks; 11 outside verified claim scope were not silently promoted into claims.
- 52 extracted claims; all 63 candidate citation units reviewed before evaluation.
- First evaluator response failed registered schema validation at `gapUpdates[14].refs[1]`; its one structured repair failed at `gapUpdates[10].refs[0,1]` and `gapUpdates[11].refs[0,1]`, all custom reference checks. Both returned `finishReason=stop` (3,687 and 3,978 output tokens). This is a citation-role/scope schema rejection, not a recorded balance or truncation failure. The retained diagnostics identify the fields but do not establish the semantic validity of any rejected reference.
- No accepted evaluation or report; zero final citations does not constitute a reference-check pass.
- Usage: 46 model + 32 tool = 78 calls; 232,232 input /25,628 output /257,860 total tokens. All 78 calls unpriced; monetary cost unknown.
- Failure packet: `specific-engine3/blind-658e97776ca6.json`; no accepted research report. The failure was retained and this arm was not rerun.

## Developer tool

- Status: `failed_not_accepted`; elapsed: 938,547 ms. Stage `analyzing`, revision 1 /round 1, blocked by a new DeepSeek `402 Insufficient Balance` during claim extraction.
- Collection: 98 completed /1 failed tasks, no pending tasks; 189 evidence records, 92 non-snippet originals.
- Retained checkpoints: 270 of 524 eligible body chunks processed (526 total body chunks); 483 claims containing 1,268 candidate quotations. No semantic review had begun. There are 254 eligible body chunks remaining; not every candidate quote has been semantically evaluated.
- Usage: 147 model +105 tool =252 calls; 3,035,634 input /95,068 output /3,130,702 total tokens. All calls unpriced; cost unknown. Counters include the engine's existing structured-repair behavior and the terminal failed request, not a single-success interpretation.
- Failure packet `developer-engine3/blind-70d30a8b27f0.json`; it has no accepted report or evaluation. The original isolated database retains plan, tasks, source access failures, chunk checkpoints, claims and original usage.

## Sparse evidence

- Status: `failed_not_accepted`; elapsed: 368,750 ms. Stage `analyzing`, revision 1 /round 1, blocked by a new DeepSeek `402 Insufficient Balance` during semantic review.
- Collection: 44 completed /34 failed tasks, no pending tasks; 114 evidence records, 39 non-snippet originals.
- Retained checkpoints: 42/42 eligible body chunks processed; 129 claims /299 candidate quotation units; 226 semantic reviews saved and 73 candidate units not yet reviewed. Existing review records preserve their original model attribution and are not promoted to independent facts.
- Usage: 87 model +82 tool =169 calls; 439,811 input /52,635 output /492,446 total tokens. All calls unpriced; cost unknown.
- Failure packet `sparse-engine3/blind-5314a017b9cd.json`; no accepted report/evaluation. Original failed database and partial reviews remain unchanged.

## Final execution and total usage

The parent process exited `0` after awaiting all four children and writing the matrix. Each child exited `1`; every arm is `failed_not_accepted`. The parent success means result collection finished, not that any research passed. No background run, service, retry or new model call was started after the two renewed 402 failures.

| Case | Model calls | Tool calls | Tokens | Preserved progress /terminal cause |
| --- | ---: | ---: | ---: | --- |
| Consumer | 49 | 56 | 264,524 | 53/53 candidate reviews; narrative hypothesis mismatch |
| Developer | 147 | 105 | 3,130,702 | 270/524 body chunks; 402 during extraction |
| Specific question | 46 | 32 | 257,860 | 63/63 candidate reviews; gap-reference schema rejection |
| Sparse evidence | 87 | 82 | 492,446 | 226/299 candidate reviews; 402 during review |
| Total | 329 | 275 | 4,145,532 | 604 recorded calls, no accepted final reports |

All 604 calls lack complete price information; total monetary cost is unknown, not zero. Parent manifest-to-summary elapsed time is 945,834 ms, approximately 15m46s with two concurrent arms. Summed arm durations are 1,875,339 ms and must not be presented as wall-clock elapsed time. Zero accepted final citations is not a passed quotation test.

## Configuration, input and integrity

The unchanged fixtures investigate Chinese- and English-language markets separately with equal priority and no inferred geographic region. The approved nine-source set is preserved; platform readiness does not imply access success. All runs are engine 3 with `serverAdvance=false`. The actual model is `deepseek/deepseek-chat`; search is Tavily. Original platform/API qualifications are unchanged, with no imported user browser session. No credential values are included here.

- Frozen and current workspace source hashes both remain `52fed00035b4e18849eb96fc1088f7a6583343cb230ed64bd252886578ee718d` on the final read-only audit.
- Matrix JSON SHA-256: `09fbe640feb50a735a799de7fbd85d5279f860aa38c2d6378d43ad3978fad7c0`.
- Benchmark worker SHA-256: `2d3e61265473d3f169d57e7aa8da474fe88958b91ee79024a0616910deac662c`.
- Final per-arm SQLite and original objective hashes:

| Case | research.db SHA-256 | Objective SHA-256 |
| --- | --- | --- |
| Consumer | `9139b3c36a699af0a0c94daed61a53c40af685e3313e9aef28daa8bd1612c3b9` | `d924655bf022cace31d14b195acd1fe8a3708bdf7cbd1230e625c134d62f8fc7` |
| Developer | `8d6a0f3986ac1c0f56611fd17031f49a4f7f95653cd97c1a1dfbb47ce75620f8` | `9a9335d6de15b963847f1201f16f705cc349a886df9e8fa9c76b830f982d7db4` |
| Specific | `6a655242caef0ea4f94f0b210e272ed8ded5bca0d8534d7f3efa3987955ce870` | `fc60be567d2b201984d41413f454da1e2089d74e8c851498478f3ff67f2edf83` |
| Sparse | `d4be7e5132ddc5cadc1a635a5b1cfad1534a32a59a223e1732b260b55aa91315` | `296bb5bf1cde54a5a9a27785bfaf0873cc5bb962be4ad94c5e0dc6214757db2c` |

The raw matrix is `docs/benchmark-v07/repair-v3-20260929-r4.json`; every original DB, `progress.json`, `metrics.json`, failure stack and failure packet remains under the ignored batch directory. The offline three-engine comparison is `repair-final-20260929-summary.json` /`.md`: it uses the fixed original baseline batches, reports three completed-but-unaccepted and nine failed arms, and retains the earlier sparse legacy retry as a separate batch rather than silently substituting it. Saved model/access configuration equality is true, but different run dates, stochastic outputs, concurrency and unknown legacy costs remain comparison limitations.

## Future continuation handoff — not executed

The user has supplied a new OpenAI-compatible interface. No new credentials were read or new/old endpoint called by this handoff. All old DeepSeek work remains stopped.

Any continuation must first create a new isolated copy of each selected failed database, verify source DB/input/code/model/checkpoint hashes, and keep the original r4 databases immutable. In the copy, `controlResearch(runId, "resume", {})` can retain the failed stage and processed claims/reviews. Do **not** set `retry_failed:true`: that would requeue failed source tasks and can change the current stage. Do not mutate the original failed rows or fabricate new evidence to clear a failure.

A changed endpoint and/or model must be labeled `provider_changed_continuation`, with old versus new calls and reviewer attributions retained separately. It is not a same-configuration fair comparison. Previously extracted claims and cached reviews keep their original provenance; new models must not be retroactively credited for them. A future runnable helper must guard the new endpoint explicitly, prohibit fallback to the old DeepSeek configuration, and remain disabled until the coordinating agent explicitly authorizes execution.
