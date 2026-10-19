# Fresh R2 interruption audit and recovery preparation

Observed on 2026-10-05, approximately 01:25–01:43 UTC. This is an engineering recovery record, not research or semantic acceptance. No replacement research call was sent during these checks or preparation.

## What actually stopped

| Consumer arm | Preserved observed state | Original request accounting |
| --- | --- | --- |
| Legacy / engine 1 | Interrupted during native `search_market`; no run/metrics/process-result terminal capture. Registered parent 12324 and child 42372 no longer exist. | 117 starts, 116 received responses, no failed receipt. Request 117 (Tavily) started 2026-10-04 18:34:36.890 UTC and has no outcome receipt. One model receipt reports 3616 tokens; all costs remain unknown. |
| 0.6 / engine 2 | Natural exit 1 at 2026-10-04 18:31:36.787 UTC; native failed/reporting. Not an interruption recovery candidate. | 50 starts, three model starts; two known model receipts total 32676 tokens. Model request 50 has a transport-failure receipt after 120375 ms, but no model response/usage. |
| 0.7 / engine 3 | It **did start** at 2026-10-04 18:34:10.321 UTC. Interrupted during planning; no terminal capture. Registered parent 46060 and child 29728 no longer exist. | One model start at 18:34:18.421 UTC, no received or failed receipt. Tokens and cost unknown, not zero. Request body SHA: `413ec89966977ac3226f1553cd23696875aa79fc40058225c66f5aad025b9092`. |

Both interrupted databases pass read-only SQLite `quick_check`; their bytes remain unchanged. Legacy has two AgentStep rows, no report, and an expired lease at 18:36:51.812 UTC. V3 has one running planning step, no plan/evidence/report, and an expired lease at 18:37:18.340 UTC. Old running steps and the V3 accepted-but-incomplete command journal are preserved, not rewritten into fabricated failed/completed steps.

The 0.6 terminal helper was run with its explicit arm pin and then terminal pin. It independently rechecked the captured request/response hashes and natural closure, producing terminal inventory SHA `750f941114a8a39767970bf5a77296e68e95fb3978bc2010123fc699527e93e1`. Its saved 474 materials and one native evaluation are not semantic acceptance; no final report exists. Native unchanged-source/dependency checks remain the executor's record, not a fresh dependency audit by the terminal summarizer.

## Why a new recovery harness is required

The frozen runner supports fresh execution and explicitly reviewed plan-scope continuation only. It does not support process interruption. Deleting its stale lock, pretending the old process closed naturally, using plan approval to bypass interruption checks, or resetting the original database would invalidate the comparison.

`scripts/fresh-matrix-interruption-v07.mjs` therefore adds a separate, narrowly scoped protocol for **these two consumer R2 arms only**:

- Inspect and pin the immutable arm, runtime, original execution files, stale lock, database, exact owner/input/run/stage, absent original PIDs and expired lease.
- Validate original started-request policy/target, public DNS proof, sanitized request fields, model body hash and received raw response hashes. Reject conflicting finished/failed receipts. Missing outcomes remain explicitly unknown.
- Before any research mutation, make an exclusive byte-identical database backup and freeze a separate recovery harness. Original source, original worker and old execution stay unchanged.
- At explicit execution only, archive the stale lock's unchanged bytes as `abandoned-executor-lock`, never as an old natural-close receipt. Acquire separate recovery/active locks and append a new `resume-interruption-...` execution.
- Restore the original native run and call its original controller. No direct lease clearing or SQL state rewrite. Native lease acquisition/fencing, provider, retry, timeout, parser, research loop and fixture plan/conclusion gates remain in effect. Legacy's limitations, including abandoned steps counting toward its original tool budget, remain visible.
- V3 uses a fresh command key and current revision/timestamp rather than replaying an incomplete key. No new scope or approval is inferred from recovery.
- A failed child-registration write is caught, terminates only the spawned child, and waits for its actual close. The worker also requires its own/parent PID to match the registered child before any external call. Failed registration cannot be counted as normal closure.
- The read-only terminal helper recognizes the new protocol, hash-binds the archived old receipts, and reports original unknown requests separately. It does not merge old token counters into the new execution or open/hash the database.

The new worker is mechanically derived from exactly the reviewed frozen worker SHA `3920f2c1d498a6e70893231c60db29f5225b7339328d088c22e132405ec557f1`. Twelve enumerated harness substitutions produce `d759c4597040015e8de8f5e9c346cc57a79815d1ab247429690f2ced7fc2b9ab`. The native while-loop is byte-identical after removing the one added recovery-harness integrity check; no prompt or algorithm transplant occurred.

## Offline validation and frozen preparations

**21/21 engineering tests passed**: nine interruption tests and twelve terminal-summary tests. They cover fixed scope/explicit authority, owner/stage/revision/lease checks, live PIDs, DB sidecars, read-only DB integrity, changed request/response hashes, ambiguous terminal receipts, exact worker derivation, registration failure/spawn failure, unknown-cost preservation, old-history tampering and fabricated old terminal rejection. Temporary synthetic directories are absolute-prefix checked before recursive cleanup.

Both real interruption inspections passed with their full frozen-version checks. Their first sandboxed invocation was blocked from launching Git (`EPERM`); the same read-only verification then passed with subprocess permission. This was not a source/model call.

At 01:42 UTC, the two offline preparations completed naturally with exit 0. Each copied a verified pre-resume database backup and 15 hashed harness files; no original database writes, no lock move and no network. Independent rechecks verified both backups/harnesses, and TypeScript transpilation reported zero syntax diagnostics.

| Identity | Engine 1 | Engine 3 |
| --- | --- | --- |
| Original arm SHA | `fc848845eb503bdcf2f3d131d353e3e269c49f4bbc563a744169900bd5c1e5d0` | `1f7fa3369ec20d9dc18c5370df9e89d9fef8b602779d8b3c5bd80507428e5f05` |
| Original DB / backup SHA | `ca2cc92d529c359399d5e528e4ac582e75f50e30be114368b0f2c83fba26ca87` | `ea7ba19362b0a5d82cdd1a1ee812a0051d0d18d598b8752c80f207e7e44988e7` |
| Interruption checkpoint SHA | `5be4dc025a58b14751b0d8072defe195a0e930129eac157b947b6cb849c34a6a` | `6fa9a8fde295835a2ac4d0599941ff892eece41aec4255460576a552d7389422` |
| Recovery review relative path | `interruption-reviews/recovery-2026-10-05T01-42-08-083Z-34662b41/review.json` | `interruption-reviews/recovery-2026-10-05T01-42-13-941Z-1cb33dea/review.json` |
| Recovery review SHA | `1f4d8dbf7d16c8e64496d62dcce5dd9b371a852d7bf9e07d37404e2f83c4114a` | `e24797d89690fb4647c47143828c2b765f72c979ddb796525dfb30b85ec81c0b` |

These preparation pins alone are **not evidence of resumed execution**. Root separately released the explicit executions recorded below. The V3 source/runtime remains the existing R2 frozen identity `cd84...`; recovery changes the measurement harness, not the research version.

## Actual recovery launch

After root review and a separate independent 9/9 recovery-helper check, both recoveries were explicitly launched using the pins above and the user's existing four-public-case authorization. The gateway/model remains `sytokens.cn/v1 / gpt-6-luna`; source credentials remain the same frozen public-access contract.

| Arm | New append-only execution | Registered parent / child |
| --- | --- | --- |
| Consumer legacy | `resume-interruption-2026-10-05T01-46-27-985Z-0e9459a8` | 6656 / 22180 |
| Consumer V3 | `resume-interruption-2026-10-05T01-46-39-609Z-763cf559` | 11860 / 19836 |

At the first post-launch observation around 01:47 UTC, legacy had six new public request starts and five received responses; V3 had one new model start with no response yet. Both had written their native restored-checkpoint step, proving the registration/backup/runtime guard completed before external calls. These are new physical calls, not receipts for the old unknown requests. No terminal result or semantic acceptance is claimed by this launch observation.

### Legacy recovery: natural source-transport failure

The legacy recovery subsequently closed naturally at **2026-10-05 01:47:39.927 UTC**, exit 1, no signal. Native state is failed/search_market with `PUBLIC_TRANSPORT_FAILED`. New Tavily request 7 ran 01:47:27.740–01:47:34.265 and produced a failed receipt but no HTTP response. It is not evidence of absent demand or denied credentials; the preserved failure record does not establish a narrower transport cause.

This recovery has **7 new starts, 6 received responses, 1 failed receipt and zero model starts**. Its token subtotal is null because it has no model receipts, not an asserted total across the old execution. The prior 117 starts, known 3616 model tokens and unknown request 117 remain separate. Source/dependency verification succeeded, terminal diagnostics are empty, and original execution bytes were checked unchanged. The pre-interruption running step remains visibly abandoned; the new native failed step is additional.

The read-only terminal inspector and pinned summarizer both passed against this actual recovery:

- Terminal inventory SHA: `1f82ea9b93fa821401d4fa37fa8d6dd1951fb6fd39192426ba1d8ed9ed7a78d2`.
- Closed DB SHA from metrics: `2a93f5d63f91eb986c5ac184e2c9c161ea69f22f4a25128cb18efb06e1d528ac`.
- New failed-request record SHA: `183378eec71b04e970856a2d1450e95d5113a03bc475ca754a6033c067904527`.

No further recovery, native-algorithm repair or automatic reset was performed after this natural failure. It remains a failed baseline arm, not a completed report or semantic pass.

The unfrozen, read-only terminal helper was subsequently tightened to reject **additional unlisted historical files**, not only changes to already-listed files. One added synthetic test brings the combined result to **22/22** (nine recovery, thirteen terminal); the real legacy terminal re-read still passes the same inventory SHA. No frozen recovery harness or running worker changed.

### Consumer V3 recovery: natural model-transport failure

The V3 recovery also reached a genuine terminal state: **2026-10-05 03:30:11.539 UTC**, exit 1, no signal. Its final native state is `failed` / `analyzing`, revision 1, round 1, with `Connection error.` The frozen worker reports `failed_not_accepted` / `BASELINE_TERMINAL_OR_OPERATOR_ATTENTION`. This is neither a completed report nor a semantic-quality pass.

The native run approved its original plan, collected 77 normalized materials through 53 tasks (32 completed, 21 failed), extracted claims, then entered native semantic review at request 153 (03:12:29.066 UTC). It has no final evaluation or artifacts. The Chinese-market/body-type gaps described in `fresh-r2-interim-coverage-20261005.md` remain limitations, not filled by this failed analysis phase.

The new execution records **187 physical starts: 182 received responses and five failed receipts**. It contains 155 model starts and 150 model usage receipts. The recorded token subtotal is **1,433,790** (1,309,325 prompt + 124,465 completion), not a complete total across interrupted and response-less requests; every monetary cost remains unknown. No new started request lacks an outcome receipt, but failed requests have no model response/usage and cannot be treated as zero billing.

| Failed new model request | Start → end UTC | Elapsed | Observed boundary |
| --- | --- | --- | --- |
| 116 | 02:42:39.961 → 02:44:40.338 | 120,377 ms | `PUBLIC_TRANSPORT_FAILED`, no response; native retry later progressed |
| 183 | 03:26:21.432 → 03:28:21.826 | 120,394 ms | Same generic transport boundary; subsequent request 184 received a response |
| 185 | 03:29:31.252 → 03:29:41.861 | 10,609 ms | No response; native retry followed |
| 186 | 03:29:42.929 → 03:29:53.544 | 10,615 ms | No response; native retry followed |
| 187 | 03:29:55.605 → 03:30:06.239 | 10,634 ms | No response; native run then failed |

These receipts do not establish a narrower network cause, exhausted balance, denied platform access, or absent product demand. The parent process observed actual child closure through session 72389; it did not terminate the process or rewrite native state. No further recovery protocol, database retry/reset, changed timeout or new model call was added after closure.

The read-only inspector and pinned summarizer both passed after natural closure (390 bound inventory inputs, no database read, network request or file write):

- Terminal inventory SHA: `f5865b7c14758da4e0915dd2ff5fb8c2f07bdb547e74c60b0bc594dfe86d329f`.
- Closed database SHA **as recorded in native metrics**, not independently rehashed by the terminal helper: `d1390b49adaf5102e451a3a5f4eef18522cb7464137d64c18e8feb7e24add98d`.
- Native executor's `sourceAndDependenciesUnchanged` is true; terminal diagnostics are empty. The terminal helper checks the captured lineage/receipts, not a new dependency audit.
- Prior interrupted execution's one model start still has no result receipt and unknown cost; it remains separate and is not merged into this execution's token subtotal. Original source execution bytes remain unchanged.

Both consumer interruption recoveries are now naturally closed failures. Consumer engine 2 already had a separate natural terminal failure. The consumer comparison therefore cannot claim a completed three-engine effectiveness comparison; it can report these recorded failure/coverage/usage limits faithfully.

## Matrix inventory

The initial inspection found only consumer 1/2/3, developer 1/2 and specific 1 prepared. During this recovery work, root separately completed the remaining six offline arm preparations; all twelve arms now exist. No new arm was started by this recovery task. Natural baseline failures and interruption overhead must remain visible in the eventual fair comparison, including live-web timing differences and unknown costs.
