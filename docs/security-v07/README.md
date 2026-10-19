# v0.7 security and reliability verification

2026-10-15 current update: [a new valid online root audit](audit-resume-20261015.md) reports **6 high / 1 moderate package findings**. Next, Sharp and source-map-js add new findings since the October 4 check. Root dependencies are still unchanged while pinned research runs execute; the earlier isolated zero-finding candidate is historical, not current acceptance.

Checked on 2026-09-28 using Windows, Node v24.15.0. These are security-module results, not a claim that the entire release or a public deployment has passed acceptance.

## Online dependency audit

`NPM_CONFIG_OFFLINE=true` and a deliberately unavailable environment proxy initially prevented a real audit. That error was not counted as a clean result. The reproducible `node scripts/audit-production.mjs <label>` command runs the official npm production audit with command-scoped online/proxy settings and records its validity and raw response. No credentials are recorded and no permanent npm/network configuration is changed.

| Audit | Critical | High | Moderate | Valid registry result |
| --- | ---: | ---: | ---: | --- |
| [Before](audit-baseline.json) | 2 | 8 | 1 | Yes |
| [After](audit-patched.json) | 0 | 3 | 0 | Yes |

Applied compatible updates: Next.js and eslint-config-next 15.5.26 (latest stable 15-series found in the registry at verification), next-auth 4.24.15, nanoid 5.1.16 or compatible later patch, PostCSS 8.5.28, form-data 4.0.6, and sharp 0.35.4 (within Next's declared supported range). No forced audit fix or Next 16 / Prisma major migration was performed.

SheetJS is pinned to the [official 0.20.3 tarball](https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz), not the obsolete npm 0.18.5 release. The lockfile records integrity `sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==`. The parser uses CommonJS so legacy codepages are loaded, following [SheetJS's official Node guidance](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/).

Remaining: three high package findings describe one dependency chain, `prisma 6.19.3 → @prisma/config → deepmerge-ts 7.1.5`, [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx). The version is confirmed by the installed package, lockfile and official registry metadata; an earlier draft incorrectly said 7.1.1. It concerns recursive configuration object graphs causing stack exhaustion. The fixed deepmerge-ts 8 is outside Prisma 6's declared dependency major; do not blindly override it or upgrade Prisma. Repository inspection found the dependency in Prisma's local config loader and no application import of `deepmerge-ts`/`@prisma/config`; this lowers exposure for current local workflows but is not a vulnerability fix. Only trusted local Prisma configurations should be executed. A compatible upstream fix or separately approved migration remains required to reach zero findings.

2026-10-04 update: [the refreshed online audit](audit-compat-investigation-20261004.json) is valid and reports **four high packages**, adding newly reported Undici issues to the above historical three-package chain. An isolated candidate with scoped `deepmerge-ts` 8.0.2 under `@prisma/config@6.19.3` and direct `undici` 7.29.1 passed dual-arm CLI/config/migration tests, full application regression (1,169 passed; 54 skipped), TypeScript and Next build, and a real full-application production audit with zero findings. [The validation record](prisma6-scoped-override-validation-plan.md) distinguishes that candidate from the **unchanged root dependencies**, which are not yet marked repaired. No active research dependency was replaced.

## Import protections

- CSV, XLS and XLSX retain the existing upload → preview → confirmation flows. Survey ownership is checked before assigning imports; duplicate survey confirmation is transactionally rejected/idempotent.
- Multipart/JSON import requests are bounded at 11 MiB while reading, files at 10 MiB before parsing. Parsing runs in a disposable, hidden child process (not a persistent worker or scheduler), with a 10-second kill deadline and a 128 MiB V8 heap limit. Parent input/output and ZIP inflation have separate limits; the heap limit is not represented as a total process RSS guarantee.
- XLSX ZIP entries are validated before SheetJS: at most 2,000 entries, 32 MiB per inflated entry, 64 MiB declared total, bounded actual inflation and size equality, and a 1,000:1 expansion ratio. Invalid/disguised XLS/archives fail explicitly.
- At most 10,000 data rows, 200 columns, 64,000 characters per cell and 8 MiB serialized result. Oversize files are rejected instead of silently truncating rows. Only the first worksheet is imported, consistent with the old flow; formulas/macros are not executed.
- UTF-8/UTF-16 and legacy GB18030 CSV decoding, Chinese XLSX/BIFF8 and independently constructed CP936 BIFF5 records are covered by tests.

## Legacy lease fencing

The legacy runner enters an AsyncLocalStorage scope containing its run ID and lease token. All delegated Prisma model mutations and transaction callbacks validate token, expiry and non-paused/non-cancelled state in the same SQLite write transaction. This includes business evidence/artifact writes and failure/finalization writes, not only the final Run update. Outside the legacy scope, manual and v2/v3 Prisma behavior is unchanged. Approval also claims a lease. A stale executor cannot release another owner's lease or overwrite a new owner's business results.

Cron credentials are accepted only in Authorization or x-cron-secret headers using constant-time comparison; the insecure query-string form is no longer accepted. New engines remain excluded from the old cron queue.

## Reproduction and boundaries

Run `npx vitest run src/lib/imports/safe-table.test.ts src/lib/agent/write-fence.test.ts src/lib/agent/queue.test.ts`.

Module verification: 17 tests passed (11 import, 4 real SQLite fence, 2 cron-auth tests). The SQLite tests cover current-owner writes, token takeover, expired leases, blocked transaction/catch writes, pause/cancel, and unaffected manual writes. These are not substituted for the separately required live two-browser-tab, browser login-expiry, full legacy UI, or real research outcome acceptance tests.

Production build and overall release test status belong in the consolidated release acceptance report. No deployment, commit or push was performed.
