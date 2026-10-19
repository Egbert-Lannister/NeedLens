# Fixed R8 sparse failure: formal pause and R11 preparation

This is a scoped offline control helper, not a research runner. It cannot resume a run, call a model, configure credentials, select another case/batch or silently clone a failed active database. Existing R5/R6/R7 helpers and frozen artifacts are not edited.

The registered source is R8 `d93fd2470d9133b9473763e2136576e46d7ebbfcaf8e6ebcb45900ddf5a498c9`; the only destination is `current-production-20261004-r11`. The reviewed **new** source hash is supplied explicitly at preparation time, after the active production changes are finalized. No prospective successful model result is registered.

## Three separate operations

Read-only inspection (safe before the formal pause):

```powershell
node scripts/continue-failed-r8-sparse-v07.mjs --inspect
```

Explicitly authorized production pause (not run during implementation):

```powershell
node scripts/continue-failed-r8-sparse-v07.mjs --pause --execute-authorized --parent=current-production-20261004-r8 --case=sparse --execution=2026-10-04T17-38-21-321Z-dec20e33
```

After separately reviewing the pause receipt, prepare the byte-exact isolated continuation (placeholders must be replaced by actual verified hashes; not run during implementation):

```powershell
node scripts/continue-failed-r8-sparse-v07.mjs --prepare --prepare-authorized --parent=current-production-20261004-r8 --batch=current-production-20261004-r11 --case=sparse --execution=2026-10-04T17-38-21-321Z-dec20e33 --expected-source-sha256=NEW_REVIEWED_SOURCE_SHA --pause-audit=operator-controls/ACTUAL_PAUSE_DIRECTORY/sparse/result.json --expected-pause-audit-sha256=ACTUAL_PAUSE_RECEIPT_SHA --expected-after-pause-db-sha256=ACTUAL_POST_PAUSE_DB_SHA
```

Preparation does not advance or automatically resume R11. A failed preparation directory is retained; it is not overwritten or automatically deleted.

## Preserved boundaries

- Original R8 manifest, source/config/dependency/harness checks; exact identity/DB/raw execution hashes; the natural failed terminal with 15 complete response receipts; released owner and child both dead; no active registration or SQLite sidecars.
- Fixed owner/project/run/revision, no server advance and no lease; four failed steps (261/262/264/276), no orphan running steps; all **18** protected research/step table digests unchanged through pause. The formal production mutation uses owner, expected revision/update timestamp and idempotency key. No SQL update is substituted.
- Before DB SHA `b26ae6f131c5de81e17d9267c6a26b974b258384c7aaf536f6c945bcb701035b`; protected-table aggregate `914acbcc57fe3f9bce5d61b4785154806f001d89de4296451aeb5f90cde08b68`; failed-step aggregate `5f7d3b4ba4065d8d0a43cf250a8ab1f3be346c9f39a5db969d61cb7db52af8cc`.
- R7→R3 sparse-only ancestor manifest links, identity files, full execution trees and actual released/recovered owner/child registrations are rechecked. Unknown interrupted histories retain that classification. No other case or ancestor database is read or modified. The original parent artifacts remain in place; the continuation records their verified lineage rather than manufacturing new raw history.
- The new snapshot uses the existing byte-preserving source/migration/config and DB-copy protocol; it verifies source/config/dependencies before and after, and refuses existing destinations. It does not copy credentials, execute migrations or claim a fresh fair comparison.
- GitHub inventory must remain zero. No source-visibility network probe is required or performed for this sparse fixture.

## Verification record

Read-only actual inspection completed at the timestamp preserved in [the audit](../docs/benchmark-v07/r8-prepause-audit-20261004.json). R8 and all seven referenced ancestor executions matched their pinned tree hashes and all registered PIDs were dead. No pause or preparation was invoked by this task.

Offline pure guard tests: **9 / 9 passed**, including an AST-level check that the Vitest config explicitly sets `envDir: false` without an overriding property/spread, so it cannot auto-load root `.env` files. Syntax check passed. Worker/config were compiled with authorization explicitly empty: **1 skipped**, not a successful pause test. The tests use synthetic control receipts with the observed public, body-free table hash metadata; they never modify the real research DB or call a provider.

The production parser was independently reviewed separately; successful process/HTTP/guard checks do not establish semantic correctness. Real repaired-source continuation and final content acceptance remain separate operations.
