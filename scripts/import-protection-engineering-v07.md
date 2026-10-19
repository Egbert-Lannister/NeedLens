# Import protection: isolated engineering evidence

This supplements the existing importer unit tests without changing production
source or dependencies. Actor: `source_access_followthrough`, independent
engineering verification, 2026-10-15. No real user files, private data, model,
network, business database, or deliberate out-of-memory workload is involved.

The test pins and imports the actual `safe-table.ts` with Node's native type
stripping, and observes real spawned processes. Seven small ZIP cases run through
the actual `table-worker.cjs`: declared entry above 32 MiB, a finite 2 MiB valid
deflate stream with ratio above 1000, deflate/stored declared-size mismatch,
truncated entry, more than 2000 declared entries, and unsupported compression.
All archive files sent to the worker are below 8 KiB. A small Chinese CSV is a
positive control.

Two additional cases use newly written substitute worker files inside their own
temporary working directories. The production wrapper is unchanged. A worker
that simply waits proves the real 10-second timeout/kill path; another exits 37
to prove the early-exit rejection path. The parent observes `close` and separately
checks that the PID no longer exists. Substitute workers are fault injection,
not malicious Excel or actual OOM tests.

## Reproduce

Run from the repository root, with local subprocess permission. This command
constructs a fresh environment; it does not forward source keys, model keys,
database settings, proxies or other ambient application configuration. The
preload forbids dotenv reads and external networking. All outputs are new,
gitignored `prisma/backups/verification/import-protection-engineering-*` paths.

```powershell
node --require ./scripts/xhs-offline-no-env-v07.cjs --input-type=module -e "import {spawnSync} from 'node:child_process'; import path from 'node:path'; const env={}; for(const key of ['PATH','PATHEXT','SystemRoot','SYSTEMROOT','WINDIR','COMSPEC','TEMP','TMP']) if(process.env[key]) env[key]=process.env[key]; Object.assign(env,{NODE_OPTIONS:'--require='+JSON.stringify(path.resolve('scripts/xhs-offline-no-env-v07.cjs')),NODE_ENV:'test',CI:'1',N2C_IMPORT_TEST_ACTOR:'root'}); const r=spawnSync(process.execPath,['--test','--test-isolation=none','--test-concurrency=1','scripts/import-protection-engineering-v07.test.mjs'],{cwd:process.cwd(),env,encoding:'utf8',timeout:90000,windowsHide:true}); process.stdout.write(r.stdout||''); process.stderr.write(r.stderr||''); if(r.error) process.stderr.write(r.error.code+'\n'); process.exitCode=r.status??1;"
```

Production hashes are fixed in the test. Source changes require a fresh explicit
review, not silently refreshing pins. The test only replaces the in-process
`spawn` reference to observe real children, restoring it afterwards; no source
file is modified. Node 24 may emit a module-type warning while loading the TS
file; this is not a reason to change the root package or dependency graph.

Set `N2C_IMPORT_TEST_ACTOR` to the actual operator: `root`,
`source_access_followthrough`, or `unspecified_engineering_operator` (the
default). The command above explicitly records a root-agent independent rerun;
change the value when another operator executes it. Unknown values are rejected.
Receipts include the actual installed SheetJS/PapaParse versions and entry-file
hashes, plus root package/lock hashes checked unchanged before and after.

## Actual result and limits

The first complete run passed **10/10, zero skips**, Node `v24.15.0`, about
12.9 seconds total. Identity and actual PID/exit/close receipts:

`prisma/backups/verification/import-protection-engineering-pjGrII/receipt.json`

The timeout case took approximately 10.04 seconds; the separate early-exit case
retained exit code 37. Source hashes before and after remained unchanged.

This does **not** prove a 128 MiB total-process memory ceiling. The arguments are
`--max-old-space-size=128` plus `--max-semi-space-size=8`; V8's observed aggregate
heap limit is recorded separately. Native/external buffers and total RSS are not
capped by those flags. No large memory allocation or OOM was intentionally
triggered. The 64 MiB aggregate expansion branch is also not exercised.
Observed V8 heap limit in the first run was 159,383,552 bytes (152 MiB), while the
lightweight worker used approximately 5.36 MB of heap; this is not a RSS limit.

The wrapper Promise resolves/rejects after requesting termination, before `close`;
this test waits independently for the actual process close. A parser success or
timeout alone is therefore not mislabeled as proof of process shutdown.
