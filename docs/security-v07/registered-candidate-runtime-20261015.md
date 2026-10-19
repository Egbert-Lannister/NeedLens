# Registered isolated security compatibility runner

This is preparation for a new compatibility check of source `c340e03c52cd597be0b75558aac77b3b0f70e656a2504152f8402e8b42d1d107`, not a completed dependency upgrade, online audit or research-quality acceptance.

## Scope

The R3 runner and its sealed results are unchanged. The new `security-candidate-v07.mjs` CLI uses a registered candidate and shared `security-candidate-runtime-v07.mjs` lifecycle. It reuses the existing R3 command definitions, exact R2 package/lock pins, environment guard, process recorder, native/dependency checks, build-trace inspection and online-audit classification. It cannot select an arbitrary executable, source path, dependency solver or research model.

The initial registration is `security-candidate-20261015-r4`. It accepts only the source hash above and the unchanged R2 package `32b5ed128eaaf414133ad868d81382563f6d8db80bf58a44d144cfafb133b2e7`, lock `16900c4b4ee4bef735892e0ce19ef681c721549b52c4887b2db9411878d484e7` and parent seal `0d09be003c8ddec1ce568462dfcf4d43aa5463fae7a578a39fb53062bf1f1a1a`. Root dependencies, root source, prior candidates and ongoing research remain untouched.

The new source has mandatory historical regression tests that do not skip when inputs are absent. Their **19 exact public JSON files** are individually registered with SHA-256 (23,159,815 bytes total), copied independently and checked before/after stages. They include public model requests/responses and JSON research-state exports, not live SQLite databases. No credential file, private interview, browser profile, whole backup directory or installed dependency tree is copied. The fixture registration explicitly forbids uploads. Optional older archive tests keep their existing availability behavior; skips must remain separately counted.

## Read-only preflight

```powershell
node --require ./scripts/xhs-offline-no-env-v07.cjs scripts/security-candidate-v07.mjs preflight --candidate=security-candidate-20261015-r4
```

This verifies the registered source, R2 seal and files, 14-module helper closure and all 19 public JSON pins without creating the candidate, reading credentials, executing a model or making network requests. The first actual preflight passed with the R4 directory absent.

## Later execution, only after independent review

Preparation and execution are separate; this document does not say they have happened.

```powershell
node scripts/security-candidate-v07.mjs prepare --candidate=security-candidate-20261015-r4 --source-sha256=c340e03c52cd597be0b75558aac77b3b0f70e656a2504152f8402e8b42d1d107
node scripts/security-candidate-v07.mjs <stage> --candidate=security-candidate-20261015-r4 --execute-authorized=true
```

Stages run explicitly, in order: `policy-test`, `install`, `engines`, `validate`, `generate`, `smoke`, `collect`, `typecheck`, `bound`, `regression`, `build`, `audit-installed`, `audit-all`, then `seal`. A known failed attempt is retained; a later explicit attempt uses a new `--attempt=r2` (or later) identifier. There is no automatic retry or recovery command. Unknown, killed, timed-out or incomplete child execution retains the active lock and cannot be replayed automatically.

The runtime binds starts, child PIDs, exact commands, source identity and terminal raw records bidirectionally. Orphan results, missing starts and changed report hashes are rejected. Preparation, stage execution and sealing recheck the source/helper/package/fixture identity; stage/selection checks repeat inside the exclusive lock. Sealing is also exclusive.

The generated test config is explicitly `.mts`, disables dotenv, retains original test selection, uses two workers and a 60-second **local test** timeout (not a changed model timeout). `collect` uses the candidate's own installed Vitest. Install remains `npm ci --ignore-scripts`, not `npm update` or `audit fix`; each allowed network phase retains the old restricted hosts. Full audit findings remain findings, not a zero-alert or overall-security claim.

## Engineering checks completed so far

- 12/12 offline contract tests passed, 0 skips when the actual collection canary is enabled.
- The actual installed Vite/Vitest loaded the generated ESM config and collected 11 unchanged `text-contract.test.ts` cases without executing them. This uses the current installed root tool only as a configuration canary, not as evidence of candidate dependency compatibility.
- The old R3 helper remains SHA `b61ce650228447ee9b67c48a48f709581eb118fca6742b8e1d4bbb8b87476bd3`.
- No candidate preparation, install, model call, online audit or root dependency modification has been performed by this implementation task.

Test command (local child-process permission may be required):

```powershell
node --require ./scripts/xhs-offline-no-env-v07.cjs --input-type=module -e "process.env.N2C_SECURITY_CONFIG_CANARY='1'; await import('./scripts/security-candidate-runtime-v07.test.mjs');"
```

## R4 execution and independent read-only verification — 2026-10-15

The sections above preserve the preparation-stage history. R4 subsequently ran
and was sealed at **16:22:14.548 UTC**. This addition was independently checked by
`source_access_followthrough`: saved files and hashes only; no install, test rerun,
network/model call, credential read, database access or research execution.

- Seal: `prisma/backups/verification/security-candidate-20261015-r4/candidate-result.json`,
  SHA `3d549c4cf7ecd1bb686b4ad681065a53312396953fe2014ca966eecaefb079ed`.
- Root and candidate source trees both independently recompute to
  `c340e03c52cd597be0b75558aac77b3b0f70e656a2504152f8402e8b42d1d107`.
- Actual candidate package/lock bytes still match the exact R2 pins above.
  The independently checked lock includes Next/eslint-config-next `15.5.28`,
  next-auth `4.24.15`, Sharp `0.35.5`, source-map-js `1.2.2`, Undici `7.29.1`,
  Prisma/client `6.19.3`, Vitest `4.1.11`, and SheetJS `0.20.3`.
- All **69 sealed verification records**, **425 untransformed copied inputs**,
  **19 registered public JSON fixtures**, and **10 recorded dependency
  fingerprints** match their saved hashes. `next.config.ts` is the separately
  registered candidate-only transform, not one of those 425 inputs. Root protected
  package/lock/installed-lock/config/schema hashes remain unchanged.
- `source-copy.json` SHA:
  `e3ef1d75bcf57c57dcf3bd8c256a07d98f01a7f6bd2c3e4da7479fdee203f024`.

### Actual stages and online audit

All paths below are relative to the R4 `verification/` directory. Independent
verification reread the original raw process results, not only `passed` flags.

| Stage | Saved actual result |
|---|---|
| `install-r1.raw.json` | Independent `npm ci --ignore-scripts`, exit 0; 15:52:25.197–15:55:19.561 UTC |
| Engines / Prisma validate / generate | Each exit 0 |
| `smoke-r1.raw.json` | Exit 0; actual Sharp 7×9 image, Prisma client constructed/disconnected, `databaseConnected:false` |
| TypeScript | Exit 0 |
| `bound-r1.tests.json` | 227 passed / 7 skipped / 0 failed; 234 tests |
| `regression-r1.tests.json` | **1760 passed / 75 skipped / 0 failed**; 1835 tests; 16:07:33.467–16:10:15.004 UTC |
| `build-r1.raw.json`, `build-r1.traces.json` | Next build exit 0; 16:11:34.002–16:14:17.980 UTC; 73 NFT files, 6729 references, 0 outside/forbidden/missing |
| `audit-installed-r1.raw.json` | Production online audit, npm version-2 response, exit 0; 16:15:07.025–16:15:47.880 UTC; **0 vulnerabilities** |
| `audit-all-r1.raw.json` | Full online audit, npm version-2 response, **exit 1**; 16:16:41.365–16:17:04.735 UTC; **5 high dependency nodes**, not security acceptance |

The full audit is the previously recorded
[braces GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm),
reported for `<=3.0.3`, on the dev chain
`eslint-config-next → @next/eslint-plugin-next → fast-glob → micromatch → braces`.
These are five affected dependency nodes for one advisory, not five independent
vulnerabilities. The actual installed braces is `3.0.3`. No forced Next-major
change, downgrade, dependency fork or unreviewed solver fix was applied. See the
[reachability and remaining risk investigation](braces-reachability-20261015.md).
The `audit-all` stage's `passed:true` means the online audit completed with the
registered residual finding; its raw exit 1 and warning remain intact.

### Exact test difference from the same-source root run

Root reference:
`prisma/backups/verification/remediation-candidate-20261015-r1/verification/full-final-1792077464352/tests.json`,
SHA `d42dde1c117cec56ec8e380ff4d198f08e8e24be4ba2e66f0172b2c66dc99172`:
**1784 passed / 51 skipped / 0 failed**.

R4 reference: `verification/regression-r1.tests.json`,
SHA `b7304a6cebe352a44d0a0a42e69e5f0c41ea6325aedcc35cd0f8927f3b9f5437`.
Comparison used source-relative file, full test title, and occurrence number for
repeated parameterized titles: **all 1835 test identities match**. Exactly 24
changed from root `passed` to candidate `skipped`; no other status changed.

All six files below retain their original `describe.skipIf(!available)` gates.
Their historical fixture directories exist in the root and are absent from R4;
the files were not removed, assertions were not weakened, and no synthetic
replacement was inserted. Paths in the final column are below
`prisma/backups/verification/bench-v07/`.

| Test file under `src/lib/research/v3/` | Extra skips | Missing historical inputs / checked purpose |
|---|---:|---|
| `bound-evaluation-history.test.ts` | 4 | `current-production-20261004-r11`, `current-production-20261015-r12`, `current-production-20261015-r13`: original action-length responses, q41 dependency/claims, and R13 unbound-fact report/response records |
| `bound-evaluation-locators-history.test.ts` | 3 | `same-material-bound-20261015-r1-sparse`: input, original checkpoint and calls 1–3; exact lowercase/uppercase and incomplete-review replay |
| `evaluation-length-repair-replay.test.ts` | 3 | R11 sparse execution `2026-10-15T07-12-51-936Z-436c1176`: request/response 186, response 187, Run and claim export |
| `evaluation-market-dependency-replay.test.ts` | 8 | R12 sparse execution `2026-10-15T08-52-09-880Z-6ec7f0ef`: request/response 1, response 2, Run and claim export |
| `evaluation-market-repair-replay.test.ts` | 2 | `current-production-20261004-r6/sparse-engine3/2026-10-04T15-27-36-725Z-7da77901/calls/000001.response.raw.json` and its saved narrow-repair inputs |
| `evaluation-repair-scope-replay.test.ts` | 4 | R5 sparse `2026-10-04T14-50-43-361Z-93fb150e` response 20 plus R6 `current-source/src/lib/research/v3/evaluation.ts` and related frozen scope implementation |

The 19 explicitly copied public JSON fixtures are **not** these optional archives.
They enable the newer mandatory R14/R3 malformed-output and same-material R2
finalization regressions. Passing the 24 older cases in the root does not prove
they reran against R4's dependency tree; they remain an explicit candidate test
coverage limitation.

**Conclusion:** independent engineering compatibility is supported within the
recorded test coverage. R4 does not upgrade root dependencies and does not satisfy
overall security or research-quality acceptance. The seal explicitly retains
`rootDependenciesUpgraded:false`, `overallSecurityAccepted:false`,
`qualityAcceptance:false`, `humanAcceptance:false`, and `researchCalls:0`.
