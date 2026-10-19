# Source depth acceptance helper

This is an isolated **engineering collection** driver, not a model-planned research run, a source-quality endorsement, or a complete nine-source pass. It never calls a model, sends research material to an AI gateway, starts a browser, or edits a remote source. Only registered public GET targets are allowed. Existing production source adapters and the real v3 controller perform collection and the lease-fenced evidence/content-version/checkpoint transaction.

## Registered candidates, not promises of access

- `appstore-notion`, `appstore-instapaper`, `appstore-cubox`: exact US-store URLs already present in saved public records. The prior Notion feed was empty. These are **unverified review-pagination candidates**, not claims that reviews will now be returned. No automatic language/storefront replacement occurs.
- `hn-body`: HN item 41648918 already had an original text body in the saved specific case. Subsequent access and replies are still observed anew.
- `v2ex-replies`: V2EX topic 1106847 previously returned 137 replies in one anonymous API batch. A larger reply count does not prove multiple pages. With a user-configured V2EX token the same production adapter uses v2 pages; without it, a one-batch result stays a one-batch observation. No token is requested in chat.
- `github-edit-observation`: the already-probed public TypeScript issue 9998. The production adapter verifies repository public visibility. A later explicit reread may see a natural edit, but no edit is promised, forced, or fabricated.

## Commands

Run from the project root. Preparation writes only a new isolated SQLite database under `prisma/backups/verification/source-depth-v07/<batch>` and applies existing migrations; no network/model action occurs. Preparation seeds a clearly labelled fixed engineering plan for each target, not a genuine user research plan or user conclusion approval.

```powershell
node scripts/source-depth-acceptance-v07.mjs --prepare --batch=source-depth-20261004-r1
node scripts/source-depth-acceptance-v07.mjs --inspect --batch=source-depth-20261004-r1
```

Only after explicit authorization for public-source access, each command below performs **one** production `advance` with one registered task. Re-run the step command in a new process to consume the actual stored checkpoint. There is no fabricated cursor, background scheduler, implicit all-source loop, or automatic model analysis. Respect any recorded provider backoff before invoking another step. Empty, failed, blocked and restricted results remain observations, not passes.

```powershell
node scripts/source-depth-acceptance-v07.mjs --step --batch=source-depth-20261004-r1 --target=appstore-instapaper --execute-authorized
node scripts/source-depth-acceptance-v07.mjs --step --batch=source-depth-20261004-r1 --target=appstore-instapaper --execute-authorized
```

`--refresh` is an explicit engineering reread of that same registered root, not an autonomous replanning decision. It does not consume/overwrite a different continuation checkpoint. It requires no pending task; failures must be inspected/retried first.

```powershell
node scripts/source-depth-acceptance-v07.mjs --refresh --batch=source-depth-20261004-r1 --target=github-edit-observation --execute-authorized
```

Code and target hashes must match preparation. Do not modify the active batch or delete stale locks to force a restart. An interrupted `.step-lock` requires inspection of the recorded worker identity and database before a separately documented recovery. This helper does not presently automate crash-lock recovery, so normal separate-process continuation is not claimed as abrupt-process-interruption recovery.

## What must be inspected

Each step preserves raw public HTTP responses (no request headers), response hashes/timestamps, persisted task result, raw evidence/content versions/links, consumed/created server checkpoint identity, coverage status, and a summary in the ignored isolated directory. Secret values loaded in the environment are rejected if found in saved response bytes. Nothing is written to the business database or frozen R5 runs.

- Nonempty original body and real review/reply records are separate gates.
- Multi-page reply success requires distinct newly seen replies in at least two batches and an actually consumed registered checkpoint. A repeated page does not pass.
- Source-provided edit timestamps are a **metadata** observation, not evidence that content changed during the experiment.
- A true observed edit requires different text for the **same original ID** across real fetches, plus distinct retained content versions, old evidence supersession, unchanged independence key and immutable historical snapshot checks. The helper records the real before/after state; its boolean alone is not the complete edit acceptance test. Without a natural edit the result is `not observed`, not failure or pass. Do not mutate an external issue merely to produce one.
- Process restart continuation means a fresh worker consumed a checkpoint made by a previous execution. It does not prove browser-session recovery, crash takeover, or all concurrency races.
- A checkpoint may remain when the sampled boundary is reached. It is not an exhaustive-source claim.
- The helper does not validate source discovery, manual login/expiry/relogin, Reddit qualification, semantic interpretation, or model research quality. Existing nine-source probes and separate lifecycle/manual checks remain necessary.

## Offline checks

```powershell
node --test --test-isolation=none scripts/source-depth-acceptance-v07.test.mjs
npx tsc --noEmit --pretty false
```

The Node tests use synthetic metadata only to check acceptance classification, never to claim source access. A zero-network preparation self-test verifies actual isolated migrations and zero evidence/usage rows. A process exit of zero means only that the helper invariants held; the observation fields and raw sources decide capability status.
