# Fresh R2 v3 natural transport-failure continuation

This is a distinct protocol for the four exact failed R2 v3 arms pinned in `REVIEWED`. It is not interruption recovery, plan approval, a new empty-database run, or permission to hide a failed baseline. It never alters old frozen helpers or old terminal/call/step bytes.

## Boundaries

- Inspection is read-only: natural exit 1, exact `Connection error.` / `analyzing`, complete closed receipts, no active executor, dead registered PIDs, exact arm/source/terminal/closed-DB hashes, isolated owner/project, released or expired lease, approved plan, revision 1 and no final artifacts.
- Preparation reads no credentials and sends no requests. It creates an exclusive byte-identical DB backup plus a separately frozen harness/review. The original source/runtime/model, parser, retries, timeouts and source profile are unchanged.
- Explicit execution makes a separate `resume-failure-*` journal, uses native `researchMutation` revision/timestamp/idempotency guards and calls `controlResearch(runId, "resume", {})`. It verifies the immediate result preserves tasks, evidence, plan, revision and analyzing phase. It does **not** use `retry_failed:true`, which would reset source failures.
- The unchanged native loop may later collect additional approved public material through ordinary gap/replanning. This is not a guarantee of model-only execution. Old completed tasks are not reset, and no new approval scope is inferred.
- Any subsequent failure stops this execution; there is no runner retry, reset, lock deletion or process-name kill. A crash leaves explicit locks requiring new review. Process registration uses the existing guarded child launcher.
- Earlier failed/unanswered requests and usage remain separate. An eventual completed continuation is not a fresh independent arm and does not erase the original failure or real-time/access limitations.
- Existing terminal/semantic readers do not recognize `resume-failure-*`. Their success on the original failure is not validation of a future continuation. A separately reviewed read-only adapter is required once a new natural terminal exists.

## Commands

Choose the exact case and original execution, arm hash and terminal hash from `REVIEWED` or `docs/research-validation-v07/fresh-r2-resume-inventory-20261015.md`.

```powershell
node scripts/fresh-matrix-failure-resume-v07.mjs --inspect-failure --batch=fresh-comparison-20261004-r2 --case=developer --engine=3 --execution=execution --expected-arm-sha256=33f6cc4d5b752b2fd0a3e00ea6a81bbbce16fb5d0bd9a0c8e43919a763284d7e --expected-terminal-sha256=45e52c96bfc3eb3688d310c44d7e108f4dbcc85834ce3df9ebe429e76aa35b58
```

After reviewing the returned checkpoint, replace `--inspect-failure` with `--prepare-failure` and add `--expected-checkpoint-sha256=<reviewed hash>`. Preparation is not authority to execute. Root must review the new harness and backup.

Only after separate root authorization, use `--resume-failure --execute-authorized` with the same case/execution/arm/terminal arguments, `--review=failure-reviews/recovery-.../review.json` and `--expected-review-sha256=<reviewed hash>`; omit checkpoint argument in this mode because the exact checkpoint is bound inside the review.

```powershell
node --test --test-isolation=none scripts/fresh-matrix-failure-resume-v07.test.mjs scripts/fresh-matrix-interruption-v07.test.mjs
```

Tests use explicit synthetic SQLite seams, process-local fixtures, and a read-only comparison of the actual frozen worker's text. They neither read keys nor execute a model/source. Test passing is not a real continuation or semantic acceptance.
