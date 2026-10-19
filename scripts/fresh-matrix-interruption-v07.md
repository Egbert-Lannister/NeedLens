# Explicit fresh R2 consumer interruption recovery

This helper is restricted to `fresh-comparison-20261004-r2 / consumer / engines 1 and 3`. It is not a generic failure reset, plan-approval bypass or historical-evidence import.

1. `--inspect-interruption` with batch/case/engine/expected-arm-sha256 reads and checks the frozen arm, absent PIDs, original requests, expired lease and read-only DB. Review the returned checkpoint SHA.
2. `--prepare-interruption` additionally requires expected-checkpoint-sha256. It exclusively creates a backup and separate frozen recovery harness/review; no DB mutation or network.
3. Only after review, `--resume-interruption --execute-authorized` additionally requires the returned relative review path and expected-review-sha256. It archives the stale lock's original bytes as abandoned, records the unknown old outcome, then invokes the unchanged native controller in a separately journaled execution.

Each mode requires `--expected-arm-sha256`; the CLI rejects another case/batch/engine and unregistered options. There is no automatic general recovery, overwrite, cleanup, PID kill by name, private-data import or research-code execution.

The original two source trees, prompts, retries, timeouts and budgets are unchanged. The derived worker records twelve initialization/accounting/guard substitutions and uses no direct SQL writes. DB backup and source/harness hashes are rechecked before execution. Original incomplete requests remain unknown and may already have incurred charges.

The read-only terminal summarizer supports `--execution=resume-interruption-...`. It requires a naturally closed *new* execution, rechecks old receipts and archived locks, and never manufactures natural closure of the original process. Backup hash in the terminal report is recorded, not independently rehashed; that reader deliberately never opens a DB.

Tests:

```powershell
node --test --experimental-test-isolation=none scripts/fresh-matrix-interruption-v07.test.mjs scripts/fresh-matrix-terminal-summary-v07.test.mjs
```

2026-10-05: 22/22 offline engineering tests passed (nine recovery, thirteen terminal-summary). Real preparation pins and the precise interruption state are in `docs/research-validation-v07/fresh-comparison-r2-recovery-20261005.md`. Preparation is not model/source or semantic acceptance.
