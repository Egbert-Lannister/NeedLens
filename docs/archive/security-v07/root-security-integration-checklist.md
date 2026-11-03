# Root dependency integration checklist — not executed

Checked 2026-10-04. This document is a proposed integration/recovery procedure, not evidence that the root installation is repaired. The authorized experiment changed only independent QA copies. Root dependencies remain frozen for active R5 research.

## Preconditions

1. Wait for all processes that use the root dependency tree (especially active research runners) to reach their intended safe endpoint and release their leases. A report file alone does not prove its owning process exited. Check the relevant `.active-execution/owner.json`, process identity and final run state; do not stop unrelated Node processes or fabricate a completed research state.
2. Coordinate a short dependency freeze. Preserve the exact root `package.json`, `package-lock.json`, installed-lock, source digest, package-manager/Node versions and current audit as a **new** local recovery record. Do not overwrite previous experiment/audit records. This change does not require migrating, replacing or copying a business/research database.
3. Verify the root manifests still match the tested baseline below. If not, review the new dependency delta and rebase these two changes; never copy the whole QA manifest/lock over unrelated edits. The tested full application source digest was `3229614c9023a7f4aa47c5281027db1ea1aede303783cd24939893bdf1d7a49b`; later source changes need their own full regression. `appcopy-20261004-r1/source-copy.json` is authoritative.
4. Use a child-process environment with no model/source API keys, inherited `DATABASE_URL`, proxy settings, arbitrary `NODE_OPTIONS`/`NODE_PATH` or npm authentication. Keep temporary home/cache/config separate; use the official registry explicitly. Do not alter global npm/network settings. Keep lifecycle scripts disabled for installation.

| Root file | Expected pre-integration SHA-256 |
| --- | --- |
| `package.json` | `073573a7ad1763c2af188bdffcc84fc38e90235b1fef3f7865bba0fb6cca8fc4` |
| `package-lock.json` | `199c84ee215f407402faf78a44d825ffc935476de33ae5d970537ce48f8f58bf` |
| `node_modules/.package-lock.json` | `a80c7bab3ddb986922df850726e855658aff21c97d91274f6bd9bc7c6426b796` |

## Expected manifest and lockfile difference

Apply only these manifest changes, preserving all scripts and existing overrides:

```diff
-    "undici": "^7.29.0",
+    "undici": "7.29.1",
 ...
-    "sharp": "0.35.4"
+    "sharp": "0.35.4",
+    "@prisma/config@6.19.3": { "deepmerge-ts": "8.0.2" }
```

The tested candidate's lockfile differs in exactly three `packages` entries:

| Lock entry | Expected difference |
| --- | --- |
| `""` | Direct Undici specification changes from `^7.29.0` to `7.29.1` |
| `node_modules/deepmerge-ts` | `7.1.5` → `8.0.2`, official tarball URL/integrity, package funding metadata, Node floor `>=16.0.0` → `>=16.9.0` |
| `node_modules/undici` | `7.29.0` → `7.29.1`, official tarball URL/integrity; Node floor remains `>=20.18.1` |

Every other resolved package entry remains identical. Prisma/client/config stay 6.19.3 and Next stays 15.5.26. The config package's own declared dependency remains 7.1.5; npm resolves the scoped override from the root manifest. Do not rewrite third-party package metadata manually. `@prisma/config@6.19.3` is deliberately scoped: a later Prisma update requires reviewing this override again.

Official candidate integrity values:

- `deepmerge-ts@8.0.2`: `sha512-uqbvqLUMrc6p0MO+WBRtTxY55hmyh94WRwI5a++PZe54X+bfVh59FSN7uWCBCW1CCVjzjnrwzfI8zidE2obMMw==`
- `undici@7.29.1`: `sha512-RYONW2MeafgYlkVOKYKkA/Ag7BmXqgIWCa8t1m0JcxrQg9pI9lEqRhAOruOBCbAohOa/gkCF+iPi9hrgvTzu6Q==`

The QA-only `outputFileTracingRoot` change is **not** a required root change. Do not copy the QA app's synthetic environment, local database settings, network guard or generated client into root.

## Proposed installation and verification

These are command arguments to run only after the above preconditions, in a sanitized child process. On Windows use an absolute Node path plus the reviewed npm CLI path (no shell string composition), as the isolated verification driver does. Do not run `npm audit fix --force`, `npm update`, `prisma db push` or a business database migration for this dependency repair.

```text
npm install --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org --offline=false --prefer-offline --fetch-retries=1 --fetch-timeout=30000 --maxsockets=4
```

Immediately compare the resolved lock against the expected three entries. Unexpected changes are a failed integration check, not incidental cleanup. Confirm actual resolution from the config package reaches deepmerge 8.0.2 and root Undici is 7.29.1. Preserve hashes for existing Prisma engine binaries; if no longer present, use only the official engine source and separately record that retrieval.

Use explicit local paths, with no ambient live database URL:

```text
node node_modules/prisma/build/index.js validate --schema prisma/schema.prisma
node node_modules/prisma/build/index.js generate --schema prisma/schema.prisma
node node_modules/typescript/bin/tsc --noEmit --pretty false
node node_modules/vitest/vitest.mjs run
node node_modules/next/dist/bin/next build
```

Schema validation may require a synthetic SQLite URL solely for schema parsing. Generation is explicit because install scripts are disabled; do not run migration commands against an inherited `.env` database. New/old-database migration compatibility has already been tested in isolated synthetic copies and should be rerun there if Prisma engine/configuration changes beyond the exact tested delta.

Run a new official online audit with a fresh label and raw stdout/stderr capture:

```text
npm audit --omit=dev --json --offline=false --registry=https://registry.npmjs.org --proxy=null --https-proxy=null
```

The audit is valid only if JSON has `auditReportVersion: 2`, `metadata.vulnerabilities` and no `error`. Exit 1 can mean real findings; network/TLS failure is **not** zero findings. The reviewed `scripts/audit-production.mjs` now passes `--registry=https://registry.npmjs.org` explicitly, captures raw stdout and stderr alongside parsed JSON, and refuses an existing result label (including an exclusive-create write). Use a new label and the sanitized child environment above; the helper itself does not sanitize every inherited npm/Node setting. This helper change is not evidence of a new root audit or repaired root dependencies. The isolated candidate audits already enforced the official registry.

Record test skips, warnings, exact current source/dependency digests and any new advisories honestly. A clean root dependency audit does not satisfy source-login, semantic-citation, correction/experiment, memory privacy or user citation-review acceptance gates by itself.

## Recovery

1. Keep the application stopped if dependency installation or verification fails. Preserve the failing lock, stdout/stderr and exact error in a new record before modifying anything else.
2. Restore only the two manifest changes and their expected lock entries from the reviewed pre-integration record. If anyone changed dependencies meanwhile, rebase carefully; do not overwrite their edits or reset the worktree.
3. With the restored lock/manifest and no root Node process using the tree, use `npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org --offline=false` in the same sanitized environment to restore the recorded graph. This replaces only installed dependencies and must not be used while research/server processes are active. A successful official network/cache resolution is required; never treat an incomplete install as restored.
4. Re-run explicit Prisma generation, TypeScript/regression/build checks and a new online audit. Confirm the restored lock matches the preserved pre-integration digest. The original advisory findings return with rollback and must remain disclosed.
5. No business/research database restoration is needed because this procedure does not mutate one. Existing evidence/snapshots remain intact. Resume the original engine only after the dependency/client checks pass; do not replay an already completed task to test rollback.

## Existing evidence

- Minimal dual-arm: `prisma/backups/verification/prisma-deepmerge-compat-v07/prisma6-20261004-r3/execution/summary.json` (27 raw command records).
- Full application: `prisma/backups/verification/prisma-deepmerge-compat-v07/appcopy-20261004-r1/summary.json` and `logs/001.json`–`006.json` (1,169 tests passed, 54 skipped; TypeScript/build and valid zero-finding production audit).
- Trace isolation: same experiment's `tracing-summary.json` and `tracing-build.json` (73 manifests, 5,652 entries, no outside path).
- Known limitations and official sources: [isolated validation record](prisma6-scoped-override-validation-plan.md).
