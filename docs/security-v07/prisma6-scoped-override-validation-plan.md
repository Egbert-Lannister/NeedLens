# Prisma 6 scoped dependency repair: isolated validation plan

Status on 2026-10-04: **minimal isolated dual-arm compatibility and full application compatibility passed; no root patch applied**. No live R5 dependency, lockfile, database or source snapshot is changed by this experiment. These are dependency compatibility results, not full v0.7 product acceptance.

## Executed isolated results

`prisma/backups/verification/prisma-deepmerge-compat-v07/prisma6-20261004-r3/execution/summary.json` and its 27 numbered raw command records preserve the actual results:

- Both arms installed Prisma/client/config 6.19.3 from the official registry with lifecycle scripts disabled. All resolved dependency versions/integrities except `deepmerge-ts` matched. Existing 6.19.3 engine binaries were copied read-only into each arm and their SHA-256 values recorded; this is copy-integrity evidence, not a new independent upstream binary attestation.
- No-config and explicit TS/JS/CJS config loading, CLI schema validation, nested plain merge behavior, generated client, transaction and immutable synthetic snapshot checks passed in both arms.
- The published recursive-object example produced a baseline `RangeError`; 8.0.2 returned normally with the self-reference preserved.
- Fresh databases applied all 13 migrations. Repeated deployment kept schema/history unchanged. A synthetic 10-migration database upgraded to 13 in a new candidate copy without changing its prior rows; repeated deployment and the original synthetic database remained unchanged. No business/research database was used.
- Both online minimal-package audits were valid: baseline had the three-package advisory chain; the candidate reported no findings. **This is not a clean full-project audit.** The separately refreshed full-project audit, [audit-compat-investigation-20261004.json](audit-compat-investigation-20261004.json), is valid and reports four high packages: the original Prisma chain plus newly reported `undici` vulnerabilities. The preceding failed TLS audit is not a clean result.
- Root package, lockfile and installed-lock hashes remained unchanged. `rootOverrideApplied=false` remains the working decision until full application testing and review.

Earlier failed attempts remain: r1 hit the local installation timeout; r2 passed baseline configuration/migrations/generation but its synthetic Project fixture omitted a required field. The fixture was corrected in the new r3 experiment, not hidden by editing r2 results. r3 reused only r2's successfully installed official dependency files/cache, with fresh databases and checks.

## Full application candidate results

`prisma/backups/verification/prisma-deepmerge-compat-v07/appcopy-20261004-r1/summary.json`, `freeze.json`, `source-copy.json` and six raw `logs/*.json` records preserve the full application run. The source was frozen at `3229614c9023a7f4aa47c5281027db1ea1aede303783cd24939893bdf1d7a49b`, which differs from the active R5 research source snapshot. Only allowlisted source, build configuration, schema/migrations and dependency files were copied. No `.env`, business/research databases, browser sessions or keys were included; child environments were sanitized. Testing blocked remote network requests except the Google font hosts used by the unchanged Next build; installation and online audit used the official registry.

- Candidate changes were limited to the scoped `deepmerge-ts` 8.0.2 override and direct `undici` 7.29.1, the minimum compatible security patch documented by the [official release](https://github.com/nodejs/undici/releases/tag/v7.29.1). All other resolved dependency versions and integrities remained identical. Prisma/client/config remain 6.19.3; Next remains 15.5.26.
- Prisma generation, TypeScript checks, the full Vitest run (**1,169 passed, 54 skipped**) and Next production build passed. Skipped live-source/UI probes are not counted as passing product acceptance.
- A valid full-application online production audit at `2026-10-04T15:32:27.198Z` reported **zero findings**. The raw registry response is in `logs/006.json`; this is a real candidate audit, not the earlier minimal package result and not an audit of the unchanged root dependency tree.
- Root package, lockfile and installed-lock hashes remained unchanged. No root override or Undici update was applied and active R5 dependencies were not replaced.
- The first build warned that the nested QA directory made Next infer the parent workspace root. Inspection found 64 trace references outside the copy, all to the root `package.json` only, not source, dependencies, private files or databases. That successful build and its raw log remain preserved. A follow-up copy-only `outputFileTracingRoot: process.cwd()` build passed at `2026-10-04T15:36:16.624Z`: all 5,652 entries in 73 NFT manifests stayed within the copy (`outside=[]`). Raw output and the separate boundary result are in `tracing-build.json` and `tracing-summary.json`; root dependency hashes still match the pre-test freeze. The root Next configuration is unchanged.

## Official evidence and compatibility boundary

- The official registry still publishes Prisma / `@prisma/config` 6.19.3 as the highest stable 6.x versions. Both registry metadata and the [6.19.3 source](https://github.com/prisma/orm/blob/6.19.3/packages/config/package.json) pin `deepmerge-ts` 7.1.5, matching this repository's installed package and lockfile.
- [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) affects versions below 8.0.0. Ordinary JSON cannot supply self-referential object graphs. This limits the current application's exposure; it does not fix the installed vulnerable package.
- [Upstream Prisma PR 30189](https://github.com/prisma/orm/pull/30189) merged the exact 8.0.2 bump on its v7 branch and reports passing configuration tests. It is useful compatibility evidence, **not** a published Prisma 6 fix or a guarantee for this project.
- The [8.0.0 release](https://github.com/RebeccaStevens/deepmerge-ts/releases/tag/v8.0.0) changes Map merging, mutation behavior for `deepmergeInto`, and type names. [8.0.2](https://github.com/RebeccaStevens/deepmerge-ts/releases/tag/v8.0.2) preserves CJS/ESM entrypoints and requires Node >=16.9.0. The installed Prisma 6 loader uses only basic `deepmerge` as the `c12` merger; it disables remote extension, RC and package-JSON config discovery. No project `prisma.config.*` or direct application import of these merge APIs was found during this read-only check.

## Preparation, with no install

```powershell
node scripts/prepare-prisma-deepmerge-compat-v07.mjs --label=<new-label>
```

The command creates two fresh arms under `prisma/backups/verification/prisma-deepmerge-compat-v07/<new-label>/`, copies only schema and migrations, and records unchanged hashes of the root package, lock and installed lock. It does not copy `.env`, databases, source material, cookies or keys, does not spawn npm, and refuses to overwrite an old experiment. The baseline and candidate share exact Prisma/client 6.19.3 and TypeScript 5.9.3. Only the candidate adds:

```json
{ "overrides": { "@prisma/config@6.19.3": { "deepmerge-ts": "8.0.2" } } }
```

## Reproduction and check design

Do not run these from the project root or point any command at a business/research database. Keep each process `cwd`, package manager prefix, cache, generated client and database inside its own arm; reject realpath escapes and junctions. Sanitize inherited credentials and `DATABASE_URL`, `NODE_OPTIONS`, `NODE_PATH`, proxy/registry and Prisma engine override variables. Only official npm registry/package tarballs and Prisma's official engine downloads are needed. Installation is a separate explicit step, not part of preparation.

1. Install both arms without arbitrary project lifecycle scripts. If Prisma engine setup is needed, run the reviewed official engine setup only in the arm. Save resolved lockfiles, official integrity values and command outcomes. Assert **every** resolved package version/integrity is identical between arms except `deepmerge-ts`; otherwise resolve the confound before comparing. Assert installed Prisma/client/config stay 6.19.3 and the candidate resolves exactly 8.0.2 from the config package.
2. Run each arm's **own** CLI via an absolute path: `validate --schema <arm>/prisma/schema.prisma`; no root `npx` resolution. Set an absolute `file:` URL below that arm. Test absent config and explicit `.ts`, `.js`/`.cjs` config fixtures, default/explicit schema and migration paths, nested plain values, arrays, `undefined` and precedence. Compare normalized outputs/errors between arms. Record Map behavior as an intentional v8 difference, not general equivalence; the app does not presently use Map-valued Prisma config.
3. Exercise the loader's basic merge behavior and public `deepmerge` recursive-object case in a short-lived child with a timeout. Baseline should reproduce the published stack exhaustion; candidate must handle/reject it without a `RangeError` stack exhaustion. Do not place this fixture in a web handler, active process or production config. Keep input objects unchanged where the API promises it.
4. Apply all copied migrations to a fresh arm-local SQLite DB, then repeat deployment. Compare migration names/checksums, required tables/FTS5 and schema signatures between arms. Create a synthetic old-data fixture under the baseline, copy it into a **new candidate path**, and migrate/redeploy there; compare all synthetic business rows and prior snapshots before/after. Never copy the live R5 or business DB for this experiment.
5. Run arm-local `generate` and a generated-client SQLite read/write/transaction smoke. Generated client must resolve from the arm, not root `node_modules`. Exercise legacy/v2/v3 routing and immutable snapshot expectations in an isolated test fixture.
6. If the minimal dependency experiment passes, prepare a **new full application copy** with only allowlisted source/schema/migrations/config/package assets and separate dependencies. No `.env`, `.git`, databases, credentials or browser sessions. Run type checks, full regression and Next build there with a synthetic local DB and disabled research/network execution. This is the required full-build compatibility check; minimal CLI success alone is insufficient.
7. Run a fresh valid online production audit on the candidate and retain raw results and environment. Verify this advisory chain is gone; do not equate this with zero unrelated advisories. Compare root dependency hashes before/after all checks to prove R5 isolation.

After reviewing these isolated results, consider applying the exact scoped repair to the working tree in a new source/dependency freeze after active runs no longer depend on it. Preserve previous audit evidence and repeat a valid audit and regression after applying. If integration needs a behavior-breaking workaround, request the user's decision rather than forcing a Prisma major migration. Until root integration is explicitly performed and reverified, its four high package findings remain disclosed, not marked repaired. The candidate demonstrates compatibility for the exercised Prisma 6 APIs; it is not a general guarantee that all deepmerge 7 and 8 behavior is equivalent.
