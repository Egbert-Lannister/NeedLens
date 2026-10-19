# Technical quote-check failure: synthetic UI fixture

This is engineering state-transition coverage, not a real failed model response, semantic review or source acceptance. Every original and claim is visibly Synthetic. The two response digests are hashes of fixed synthetic labels; no model request or usage is fabricated.

Fixed target: `prisma/backups/verification-v07-ui-quote-failure-20261004-r1/ui.db`, owner `v07-ui-owner`, project `ui-quote-failure-project`, run `ui-quote-failure-run`, localhost port **3069**. Existing UI databases and research batches are untouched. Any existing/failed target folder is rejected and preserved.

## Operator sequence (execute only after code review)

1. `node scripts/ui-quote-failure-acceptance-v07.mjs prepare`
2. `node scripts/ui-quote-failure-acceptance-v07.mjs verify initial`
3. `node scripts/ui-quote-failure-acceptance-v07.mjs serve`
4. In the browser sign in using the existing synthetic `seed-v07-ui.mjs` credentials. Open `/projects/ui-quote-failure-project` and its completed engine-3 run. Observe the actual workbench: technical failures **1**, pending **0**; it must explicitly say that this is not a semantic verdict and does not imply demand is absent.
5. Click **创建新版本重试技术失败项** once. Observe revision **2**, technical failures **0**, pending **1**, running/analyzing, and a same-scope retry revision entry. Do **not** click Continue: this test does not execute a model or investigate sources. Inspect the original snapshot/history remains readable.
6. `node scripts/ui-quote-failure-acceptance-v07.mjs verify retried`

`status` reads the isolated DB without writing. `verify` also only reads the DB and saves a separate immutable audit JSON; it never executes the retry. The prepare-only TS worker records the synthetic failure with the actual production `recordQuoteFidelityBatchFailure` and validates the initial `getResearchInsights` response. The browser exercises the actual POST retry endpoint and GET live insights. The read-only verifier checks the resulting database, unchanged revision-1 snapshot/claim/evidence/evaluation/plan, new claim/evidence IDs, old-scope failure retention, no invented phase-2 pass, and exact approved plan reuse. The UI/live-insights count must be recorded separately; DB postconditions alone are not called browser acceptance.

All providers, source tokens and endpoints are explicitly empty/invalid loopback values. The allowlisted OS environment, `envDir:false`, and the loopback network preloader block accidental `.env` or remote transport use. No server auto-advance, background service or model/source tasks are seeded. `prepare`, `serve` and `verify` pin/check BUILD_ID, src digest and two static Next build manifests; source/build changes require a new named fixture rather than mixing versions. Dynamic Next caches are intentionally not hashed.

Offline constructor/guard tests: `node --test scripts/ui-quote-failure-acceptance-v07.test.mjs`. These do not prepare the fixture or start a server.
