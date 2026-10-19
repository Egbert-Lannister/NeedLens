# Fresh comparison R2 — isolated setup, 2026-10-04

This is an engineering execution record, not research-quality acceptance. R1 and all historical R5–R10 continuations remain separate and unchanged. The fresh arms do not inherit their research evidence.

## Frozen identities

Batch: `fresh-comparison-20261004-r2`.

| Item | SHA-256 |
| --- | --- |
| Complete current `src` tree (including tests) | `cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18` |
| Comparison plan | `d39e5e58476925d750589d562b9136b8c06b339d36aecb11d940bab4a3f40629` |
| V3 runtime manifest | `00621886829ea4c2d7cc1e75c0838fc468f8b6fa9fbc8eacc8e9f1f64c72f6e1` |
| V3 verification seal | `df8a43c843e97cbcdc0b883fdd56b9978dd1396f0c768d2a3c30675db0ac339d` |
| Consumer legacy arm manifest | `fc848845eb503bdcf2f3d131d353e3e269c49f4bbc563a744169900bd5c1e5d0` |
| Consumer v2 arm manifest | `20d371332c76e5f672634fd9dcb0e7fbdc211f9ebe19111105b6cbc27f2d4452` |
| Access-profile contract | `041289266ef013f1a526eb4f8ba930ad610675fbe18d75e7dd3c30ccbe8ec347` |
| Root package input | `073573a7ad1763c2af188bdffcc84fc38e90235b1fef3f7865bba0fb6cca8fc4` |
| Root lock input | `199c84ee215f407402faf78a44d825ffc935476de33ae5d970537ce48f8f58bf` |
| Root installed lock (unchanged) | `a80c7bab3ddb986922df850726e855658aff21c97d91274f6bd9bc7c6426b796` |
| Isolated candidate package | `4bce51d59123057c0c533fc9c1ba23e0968320542ff29b40d84ad3b0a667359e` |
| Isolated candidate lock | `b03eac88e9a7e8968ff015e9684b2cacd5477f5ce0363e030a2c321e242fd8c3` |
| npm CLI | `3ce7cba6f5128dd5f54c98b6a5036b0f850496878cc2e21044b675fe3c594e3e` |

The old engines retain commit `1008d3af2a14a1338d3f3d3520b52d7cf21f951f`, independently checked against Git blobs. Their baseline source tree is `9dde6c65508ee7a9d09189146e2096656a54a5f59be5029f883cc76cf8b64046`.

The isolated candidate changes only the reviewed package/lock dependency delta (`undici` 7.29.1 and the scoped Prisma 6.19.3 / `deepmerge-ts` 8.0.2 override), plus the deterministic runtime-root Next tracing setting. No root dependency, root configuration, environment file, or old research database is changed.

## Preparation and authorization

- The first sandboxed plan-preparation attempt failed with `EPERM` before creating its destination. Destination absence was checked, then the identical offline command succeeded with subprocess permission for read-only Git verification. This was not a research call or a failed model run.
- Plan, runtime freeze and both consumer arm preparations completed with zero network calls and zero database writes.
- Only the verified R1 download cache was copied into a new independent R2 `_cacache`. No installed tree, generated client, credential, database, or prior verification result was inherited. Source R1 runtime: `4f206364678cda54e595df5011025896122461a1ece36664ecbe97548348934f`; source R1 seal: `eb21f1992c2f574aaccc1646ed32fd535625936a3697d61aa5258053de3e5d50`.
- Root reported complete source regression (1403 passed / 51 skipped) and production build success on the same `cd84` source before authorizing the two consumer baseline arms.
- The legacy and v2 arms use the fixed public consumer case and approved `sytokens.cn/v1` / `gpt-6-luna` endpoint/model. Their native algorithms, limits, retries and approval limitations are retained. Any engineering fixture approval is explicitly not user quality acceptance or a product investment decision.
- V3 research remains forbidden until its own eight-step verification seal is valid and root releases the corresponding arm.

## Verification status

The offline preparation/installation/arm helper suite passed **32/32** synthetic engineering tests. Command:

```powershell
node --test scripts/prepare-baseline-comparison-v07.test.mjs scripts/comparison-v3-runtime-v07.test.mjs scripts/comparison-v3-install-v07.test.mjs scripts/baseline-arm-runner-v07.test.mjs
```

At `2026-10-04T18:27:04Z`, isolated verification had passed npm CI, official Prisma engine retrieval, independent Prisma client generation, online production audit, native transport smoke, typecheck and complete regression. Build was still running. Its online zero-vulnerability audit applies only to the isolated candidate; it does not resolve the root dependency tree's separately recorded four high findings. The audit receipt records an actual permitted connection to `registry.npmjs.org:443`, at `18:25:47.905Z`. The final verifier summary and seal, when present, are authoritative.

The isolated runtime regression was **1397 passed / 57 skipped**, versus the root's 1403 / 51. The six-test difference is intentional isolation, not six newly passing tests: `evaluation-market-repair-replay.test.ts` (2 tests) and `evaluation-repair-scope-replay.test.ts` (4 tests) conditionally require archived R5/R6 files available at root but deliberately not copied into the new runtime. Its other skips include explicit live probes; none were enabled during installation. All six historical replays remain covered by the root regression, not by the isolated runtime run.

At `2026-10-04T18:29:55.120Z`, the installer finished naturally with exit 0, all **8/8** verification steps passed and its executor lock released. A separate read-only `verifyV3Runtime` invocation subsequently rechecked the seal, raw-record hashes, configuration/source identity, generated engine files and installed dependency identity. It passed; there are 540 independently installed lock entries. The isolated build ran `18:27:05.775Z`–`18:29:50.113Z`, exit 0, with **zero build-trace targets outside its runtime**. Root source/package/lock/installed-lock hashes still match the table above. This runtime is ready for a separately authorized fresh V3 arm; it has not run research and is not research-quality acceptance.

The consumer legacy and v2 arms were started after the root release. At `2026-10-04T18:26:35Z`, both remained active; no conclusion or semantic acceptance is claimed by this setup record.

### Consumer v2 natural failure

The v2 process closed naturally at `2026-10-04T18:31:36.787Z`, exit 1, no signal. Its native state is `failed / reporting`; the failed reporting step records `Request timed out.` This is not an insufficient-evidence completion and is not classified as a phase-two citation failure.

The third model request (physical request 50, native `research_artifacts`) ran `18:29:34.158Z`–`18:31:34.533Z` for 120375 ms. The transport recorded no received response. Its request-body SHA-256 is `f9446f6991426aa7483f9f19ddf9e4ab242e4199c3ad6c9450e39f859a4ea960`. Earlier planning and evaluation calls returned **32676 known tokens** in total; the timed-out request's token use and all costs are **unknown**, not zero. Native database usage stores 0 for that failed call, but this engineering record does not equate that placeholder with confirmed zero billing.

The native evaluation and 474 source records remain preserved. The old evaluator itself reports a 48-of-474 input window; a count of saved records is not a count of relevant or independently validated evidence. The native evaluation is insufficient/uncertain and no final report was delivered. This setup record does not independently endorse that evaluation's semantics.

Terminal checks report source/dependencies unchanged and no secondary terminal-capture diagnostics. Closed database SHA-256: `ee7a3a5be85ccbfd0fe1c67754511af91eb7f975fdbf543824906cdac0758cf1`. No automatic rerun, native-source modification, or current-engine backport was performed. The consumer legacy arm remains separate and active at this observation.

## Reproducible execution entries

These commands have already been launched. They are recorded for audit, not an instruction to duplicate active executions.

```powershell
node scripts/comparison-v3-install-v07.mjs --install-verify-v3 --execute-install-authorized --batch=fresh-comparison-20261004-r2 --expected-runtime-sha256=00621886829ea4c2d7cc1e75c0838fc468f8b6fa9fbc8eacc8e9f1f64c72f6e1 --expected-npm-cli-sha256=3ce7cba6f5128dd5f54c98b6a5036b0f850496878cc2e21044b675fe3c594e3e --cache-from-batch=fresh-comparison-20261004-r1 --expected-cache-runtime-sha256=4f206364678cda54e595df5011025896122461a1ece36664ecbe97548348934f --expected-cache-seal-sha256=eb21f1992c2f574aaccc1646ed32fd535625936a3697d61aa5258053de3e5d50
node scripts/baseline-arm-runner-v07.mjs --execute-arm --execute-authorized --batch=fresh-comparison-20261004-r2 --case=consumer --engine=1 --expected-arm-sha256=fc848845eb503bdcf2f3d131d353e3e269c49f4bbc563a744169900bd5c1e5d0
node scripts/baseline-arm-runner-v07.mjs --execute-arm --execute-authorized --batch=fresh-comparison-20261004-r2 --case=consumer --engine=2 --expected-arm-sha256=20d371332c76e5f672634fd9dcb0e7fbdc211f9ebe19111105b6cbc27f2d4452
```

Raw installation records are under `prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/v3-runtime/verification`. Each research arm preserves its own `execution/calls`, native steps, terminal run, usage and process outcome. HTTP success, process success, downloaded-material counts and engineering tests are not substitutes for citation/semantic review.
