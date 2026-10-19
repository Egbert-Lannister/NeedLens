# R5 consumer failure and specific/consumer duplicate-response audit

Engineering/AI read-only audit, not human acceptance. Audit started at the recorded timestamp `2026-10-04T18:02:24.996Z`; no inferred completion time is asserted. No model/network calls, credentials read, database writes, pause, clone, cache re-signing or frozen-file edits.

## Outcome

No accepted duplicate-key response was found in either case's R5 history. All saved phase-1 semantic usage records are covered: specific 236 JSON responses (234 accepted, 2 rejected); consumer 194 JSON responses (189 accepted, 5 rejected), plus one recorded transport failure. The seven duplicate-key responses all uniquely correlate with `ResearchUsage.status=failed`.

This supports retaining already stored semantic reviews with their original fingerprints rather than invalidating them merely because duplicate-key detection was added. It does **not** certify those reviews' semantic accuracy or rewrite old policy identities. The saved material must still pass the current phase-2 applicability/fidelity requirements during the continuation.

Machine-readable pins and complete history, table, response and usage hashes: [audit JSON](r5-consumer-specific-duplicate-prepause-audit-20261004.json), file SHA-256 `5fae0c08a7e1d757db16107217f3848e065113b4dbf270369ded107dd9c4a98e`.

## Consumer's exact terminal failure

Execution `2026-10-04T16-15-28-406Z-fe0cd076` naturally closed with exit 1 at `2026-10-04T17:51:25.098Z`. Run `cmutnfupz0003hvyclu3ffb82` is failed in `analyzing`, revision 1. The 100 physical model responses were HTTP 200, which is not structured-output or quality acceptance.

Requests 99 and 100 asked for seven semantic-review units. Both returned a syntactically valid object containing seven repeated top-level `reviews` keys instead of one seven-item array. `JSON.parse` retained only the last array; production cardinality validation rejected both the draft and its one repair. The failure was neither balance exhaustion nor truncation. It is not safe to merge duplicate members or relabel either response as successful.

The currently reviewed fix is a v3-only duplicate/nesting rejection with fixed, value-free diagnostic categories and an explicit unique-array instruction in the existing one-repair path. It does not add unlimited retries, weaken cardinality, or change stored semantic fingerprints. Real continuation under the repaired source remains a separate task.

This execution's gateway receipts: 1,042,682 input + 155,261 output = 1,197,943 tokens; 100 receipts; elapsed 5,752,792 ms. Cost remains unknown. Cumulative database usage includes inherited earlier runs and must not be labeled as this execution's cost/use.

## Duplicate-response findings

Paths below are relative to `prisma/backups/verification/bench-v07/current-production-20261004-r5/{case}-engine3/`; full hashes are in the audit JSON.

| Case | Execution | Response numbers | Recorded acceptance |
|---|---|---|---|
| specific | `2026-10-04T13-49-08-908Z-dc6398f4` | 7 | failed |
| specific | `2026-10-04T14-51-52-271Z-e85b54a3` | 61 | failed |
| consumer | `2026-10-04T14-50-42-255Z-d4b53469` | 41 | failed |
| consumer | `2026-10-04T16-15-28-406Z-fe0cd076` | 12, 57, 99, 100 | all failed |

All 325 specific and 261 consumer available model JSON response bodies parsed. The scanner is the frozen R5 `hasDuplicateJsonKeys`, transpiled in memory; file SHA `90b9c5b6a41e97e511ab6bf4bbccc08f4c3c5425548269c6c09e8681617b8a82`, function SHA `42ea1a52ac5dbe4b49b492304d61d469c22525828c0df5c19e241936d85c1b2f`. A second pass with current `jsonKeyFailure` classified all seven as `duplicate_keys`, not nesting-limit errors. Only requests with JSON response format were counted; no Markdown or source-fetch response was substituted.

Acceptance correlation used purpose, all three reported token counts, and a unique database usage timestamp between the response end and the earlier of the next request or end + 1 second. All available JSON responses matched uniquely; duplicate matches were 3–12 ms after response end. ResearchUsage has no raw-response foreign key, so this temporal/token association is explicitly disclosed, not presented as a new immutable linkage.

There are six interrupted requests with neither response nor usage receipt (three per case); their provider outcome and costs remain unknown. Consumer's third execution request 34 has a saved `transport_failed` record after 300,012 ms and a failed usage row with local zero token counters. Zero locally recorded counters do not prove free/no provider usage. No interrupted execution is called naturally completed.

Earlier inherited planning/claim calls (47 specific, 62 consumer) predate the first R5 request and were not rescanned in this audit. This limitation does not hide any stored phase-1 semantic review: every semantic usage row in both databases is covered by R5 records.

## Consumer pre-pause pins

- Batch manifest SHA: `e67d7d1808f56a1dbbf97f6bbbc8f106df4d5a34c94dd1f700e16ddc9ce65efe`.
- Frozen source SHA: `5d1e942f667aad0a2821fe365dc4cdd66669adf7aaf737c25d3abbbe0ea0c903`; read-only `verifyPrepared` passed against current dependency/harness fingerprints.
- Database: `prisma/backups/verification/bench-v07/current-production-20261004-r5/consumer-engine3/research.db`; SHA `5e497303f84778b1325943d6f038614f95a710a45b83fae6505e694cfe19ff8a` unchanged before/after.
- Identity SHA: `0ee59b947a0a9939bd477aba89ebbd2ea58d87acc294427a282a6a423c680f8a`.
- Project `cmutnft2k0001hvyc0amrkluq`, run `cmutnfupz0003hvyclu3ffb82`, owner `benchmark-v07-isolated-owner`; engine 3, revision 1, server advance false, no lease.
- Latest execution tree SHA `c439cd3d1a97e4ebd5f99c735c30cada2b7ebda003c5d97f3c22c6ee39681b64`.
- Failed step sequence 387; row SHA `ee9a36afb9108b4c460445c38d8ae02212f7979ddbb03ec8f894d84039c529a4`.
- Orphan running step sequences 224 / 248 / 290. Their original row hashes, IDs and timestamps are preserved in JSON. Already interrupted 123 / 127 remain historical.
- Four owner/child PID pairs were dead: 39136/39120, 21428/38592, 26412/42768, 7368/34404. No active-execution registration or SQLite WAL/SHM/journal sidecars; exact realpaths and single-link DB checked. Recheck immediately before a separately authorized mutation.
- SQLite quick check passed; no foreign-key violations. Evidence 100 (App Store 60, Google Play 20, Reddit 10, Zhihu 10), **GitHub evidence 0**. Claims 738; 914 stored citation-review entries (raw stored count, not present-policy coverage). Tasks 44 completed / 20 failed, no pending/running collection tasks. Evaluation and snapshot rows both zero.

`pause-current-agent-r5.mjs` already accepts exactly `--cases=consumer`; its worker uses the frozen production owner/revision/update/idempotency checks and strips credentials. Read-only argument parsing confirmed this, but the mutation was **not executed**. The helper does not accept a caller-supplied expected DB hash or perform the dead-PID audit itself, so the pinned preconditions above must be rechecked by the operator. Its generic reason mentions the broader evaluation-failure repair effort; consumer's actual failure remains analyzing and is preserved in before/result records.

After that separate formal pause, require failed step 387 unchanged, only the orphan running records interrupted, unchanged evidence/claim/plan tables, and a new pause audit hash before cloning to a newly frozen corrected source. Do not reuse this pre-pause DB hash for the post-pause database.

## Post-pause verification

The parent operator subsequently performed the formal consumer-only pause. Independent read-only verification at `2026-10-04T18:09:14.400Z` passed: [post-pause audit](r5-consumer-postpause-audit-20261004.json). Post-pause DB SHA is `be419f040c6e6ad896561ef06690f002acdff616e0a19ed24976352e599dbf38`; formal result SHA is `f6a0131be4e6f4d8bad11572fc8d0e0ef54f93846a09e14bff625ddc212ad7cd`. Eight research table digests and all four historical execution trees are unchanged; failed step 387 is unchanged. Only the three previously running orphan steps changed their status/error/completion/update timestamps through the production pause path. Reconstructing those four fields in memory reproduces all three original row hashes and the entire pre-pause AgentStep table digest; no reconstruction was written to the DB.

## Independent review of the parser change

Read-only inspection found no new blocking issue in `jsonKeyFailure` / `researchJson`: decoded escaped property names are compared within each object only; values and sibling scopes do not collide; the scanner is iterative and retains the fixed 128-level refusal. It runs only after syntactically successful JSON parsing and before schema acceptance/usage success. Every v3 structured attempt uses the same check; explicitly strict older callers keep their refusal behavior. `registeredOnly` does not admit duplicate drafts into local repair or whole-response regeneration. Diagnostics return fixed categories and hash/count metadata, not property names or source values. The ordinary bounded existing repair input may contain the previous raw output; that is not added to persisted diagnostic text by this change.

Independently reran `model-json-keys.test.ts` and `model.test.ts`: **101 / 101 passed**. The first sandbox attempt failed before tests with Vite child-process `EPERM`; the permitted local offline rerun passed. This is mocked protocol regression, not another model call or research-quality acceptance. The pre-existing JSON parse/body allocation occurs before the new key scanner; no new whole-response resource cap is claimed.
