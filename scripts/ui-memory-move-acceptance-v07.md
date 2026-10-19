# Synthetic group-move UI fixture

Prepared code only; creating/running the fixture is a separate operator action. No production or R5/R6 database is used. This does not perform model calls, source collection, browser actions, membership changes, grant changes or deletion. It is not research-quality acceptance.

`ui-memory-move-acceptance-v07.mjs` supports `prepare`, `serve`, `status` and `verify <phase>`. The path is fixed to `prisma/backups/verification-v07-ui-memory-move-20261004-r2/ui.db`. There is no arbitrary database/path/port override. `prepare` rejects an existing folder. It runs `seed-v07-ui.mjs` with an isolated DB and blank credentials, preserving that script's three unrelated synthetic runs, then constructs four explicitly synthetic memory documents in a transaction. It never changes the earlier `verification-v07-ui-ui-20261004-r2` fixture.

The first `memory-move-20261004-r1` preparation was attempted separately by the root operator and stopped at sandbox `spawn ... schema-engine ... EPERM`. It is preserved unchanged, not silently retried or deleted. Read-only inspection found a 4096-byte `ui.db` created by the seed's initial `PRAGMA user_version = 0`, with **zero sqlite_master entries**, no tables/owner/materials, and SHA-256 `783967898d776e21b3da51dcc54b646cd6d00c912220920ea877fd62429367d0`. This is an initialization/process-permission failure, not a completed migration or an acceptance pass. The r2 name is a new attempt; no result from r1 is reused.

Public P/R use reserved `.invalid` URLs, `method=engineering_fixture`, `neverCollected=true` and explicit synthetic text. “Public” is only a locally seeded authorization label; no platform URL or actual collection is fabricated. Private X/Y use `manual:` URLs and private metadata. The memory rows, links and FTS entries are direct fixture modeling, not a successful invocation of the production archive pipeline. All four documents start with zero grants, zero project memberships and zero groups. No model credentials are stored; all runs are foreground-only and the source fixture run is paused.

## Environment and service

Only OS runtime variables are inherited. Known provider/API keys, cookie aliases, proxies, sidecar URLs/tokens, alternative scraping commands, cron and credential encryption settings are explicitly blank; this also prevents normal Next/Prisma dotenv loading from supplying those existing variables. The dummy unconfigured model endpoint is loopback and has no key. The authentication secret is synthetic. Do not configure a key or click research advancement in this fixture.

`serve` uses the already-built `.next` app, binds only `127.0.0.1:3067`, records BUILD_ID and a new server-start record, and rejects a busy port without stopping its owner. The operator must finish/stop an existing 3067 fixture intentionally before starting this one. This script does not build, install, migrate a business database or start a background scheduler. Browser source-readiness UI is configuration inspection; do not click live source tests.

Synthetic login inherited from `seed-v07-ui.mjs`: `v07-ui@example.invalid` / `Need2Code-Local-QA-Only!`. These are test-only values. Project IDs are `ui-memory-move-A`, `ui-memory-move-B`, `ui-memory-move-C`; open each under `/projects/<id>`. The original `v07-ui-project` is retained but is not part of this chain; do not index or share its materials.

## Operator sequence (real UI, not script mutations)

1. After review, run `node scripts/ui-memory-move-acceptance-v07.mjs prepare`, then `serve`. Before/after stages, `status` is reusable and read-only. `verify initial` records the unshared baseline.
2. In the UI create groups **`[Synthetic memory] G1`** and **`[Synthetic memory] G2`**. Join A and B to G1, C to G2 via preview/confirmation. A's public P/R auto-share into G1. In A explicitly revoke R, and explicitly authorize only private X to G1. Leave Y untouched. New reads in B must allow P/X and deny R/Y; C sees none. Run `verify ready`.
3. Keep a B source page open. Move A to G2 through preview/confirmation. B must fail **new** reads of P/X; C may read P/R, but X/Y remain inaccessible. R's previous G1 revocation does not prohibit a newly authorized group G2: record this distinction. Run `verify source-moved`.
4. Move A back to G1. Existing G1 P/R/X revocations must remain; existing G2 P/R grants are now revoked. Neither B nor C can newly read these materials. A still owns originals. Run `verify source-returned`.
5. Explicitly restore only P and X in G1; B regains P/X, not R/Y. C remains unauthorized. Run `verify restored`.
6. Move receiver B to G2; B loses new access to G1 P/X. A remains G1 and C remains G2. Run `verify receiver-moved`.
7. Open two A tabs at the same membership revision; both preview moving to G2. Confirm first, then attempt the old confirmation in the second. The second must visibly reject with revision conflict; do not refresh/reconfirm. Run `verify stale-revision`: it compares the source membership revision and audit count to the saved `receiver-moved` stage, requiring exactly one successful mutation.

The stage verifier writes one new JSON result per stage, refuses overwrites, and opens SQLite with `readOnly:true` plus a consistent read transaction. It asserts originals unchanged, all credentials absent, no model/tool/memory-reuse usage, no destructive audit, and the expected permission matrix. This is DB postcondition proof, **not** proof that the UI issued a request or received 403/409; capture those actual browser observations separately. Merely retaining previously fetched text in an old tab is not a new authorized read and cannot prove revocation failure.

The script has no delete or purge action. Group preference lifecycle, in-flight model revocation and project deletion are not passed by this sequence. Any new destructive test needs its own exact authorization.

## Offline code checks

`node --check scripts/ui-memory-move-acceptance-v07.mjs`

`node --experimental-test-isolation=none --test scripts/ui-memory-move-acceptance-v07.test.mjs`

Five pure tests cover environment isolation, synthetic source identity, staged permission assertions, private leakage/resurrection/stale confirmation rejection and explicit-private authorization. They do not create the fixture or start any process/network request. Real preparation, migration and UI verification are still unexecuted until separately recorded.
