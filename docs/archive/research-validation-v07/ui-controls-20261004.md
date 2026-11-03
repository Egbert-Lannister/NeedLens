# 2026-10-04 UI control continuation

This is browser/engineering acceptance with synthetic data, not market research or human semantic approval.

- Isolated fixture: `prisma/backups/verification-v07-ui-ui-20261004-r2/ui.db`; one synthetic owner, no model credential, zero model usage. The failed r1 initialization (`spawn EPERM`) is retained, not counted as a migration failure or pass.
- Thirteen existing migrations applied to the new r2 database. No business or R5 database was changed.
- Real browser tabs 1 and 2 loaded the same v3 `ui-controls-run`. Tab 2 paused first; the older tab 1 then paused successfully with its stale timestamp in the same revision. Both showed Paused, without a stale-research error. Tab 1 resumed to the original conclusion-approval state, not a new revision. This tests stale timestamp stop controls, not a model call being interrupted mid-response.
- Clicking the original native `window.confirm` cancel control reproduced a browser automation CDP timeout. `getJsDialog` exposed no usable dialog, and screenshot retrieval timed out. Later reload showed that control run cancelled, but the ambiguous old-dialog outcome is **not** counted as a verified confirmation interaction.

## Implemented repair and verified path

The research panel now renders an in-page cancellation confirmation with distinct confirm and keep buttons. Opening it stops scheduling further frontend tasks. The pending confirmation is bound to run ID/revision and cleared when the run changes or reaches a terminal state. The server's owner/revision/lease protections remain unchanged. No default auto-confirm was added.

Source SHA after this UI repair: `047ec952b49d7681c64c4c2a0a5b4b483e74d464525c3971d0a85f09868d5943`. R5 remains frozen at `5d1e942f…`; its result must not be attributed to this source.

- Targeted foreground/API/i18n tests: 8 passed. TypeScript passed. Direct Next production build passed (no Prisma regeneration); existing dynamic-import and seven lint warnings remain.
- Reopened the rebuilt app against the same isolated DB, using untouched `ui-cancel-run`. Clicking Cancel research displayed the in-page confirmation and did not yet cancel the run.
- Clicking Keep this research removed the confirmation and left the run Researching. No model/source request was made.
- Opening confirmation again and clicking Confirm cancellation visibly changed the run to Cancelled and removed Continue/Pause/Cancel controls. The UI did not block on a native dialog.

Remaining during this checkpoint: cancellation retains an outdated generic “Click Continue” notice (a display defect to repair); restart recovery, group revocation/purge, legacy/manual complete flow, and platform login lifecycle are not yet accepted here. No complete v0.7 acceptance claim is made.

## Group authorization, revocation and explicitly confirmed purge

Real browser interactions continued against the same isolated r2 database. Indexing the six synthetic evidence rows produced two private documents, deduplicated across three fixture runs. A manually created synthetic group initially had zero public documents; joining did not automatically authorize the two private documents.

- Explicitly shared only the Chinese fixture. Before joining, the receiver project had no group material. After joining the same group, it could read that one original content version; the unshared English fixture remained unavailable.
- Revoked that Chinese document's grant. A new request from the receiver's already-open tab returned **Stored material is no longer authorized for this project**. Previously fetched text was still present in that tab's local UI state; revocation prevents new authorized reads, not knowledge already obtained.
- Presented the permanent deletion impact: one synthetic document and three linked reports. The human explicitly confirmed this exact local test-only deletion. No business project or real research material was deleted.
- After confirmation, reloaded the browser and inspected each of the three report entries. Each displayed **Source material permanently deleted; prior conclusions invalidated**, with its report replaced by **[Content removed by its owner; this report is invalidated.]**.
- Read-only verifier `scripts/verify-ui-memory-purge-v07.mjs` passed at `2026-10-04T15:20:00.173Z`: document/version/evidence tombstones, revoked grant, removed FTS entry, three invalidated snapshots, body-free deletion audit, other private document preserved and unshared, zero model usage. The original literal was absent from all 311 logical application TEXT columns checked.

Machine-readable evidence: `ui-memory-purge-20261004.json`. Browser proof: `ui-purge-report-20261004.jpg`. This does not claim forensic SQLite free-page erasure or removal from independent backups, prior exports or third-party copies. Project deletion/moving and active-model interruption are distinct gates, not passed by this test.

## Synchronous cancellation guard and actual restart

Independent code review found a narrow stale-render race: a displayed cancellation could previously borrow the latest ref's revision. The final handler now consumes the exact displayed intent against synchronous run/revision refs, then pins both the request URL and mutation guard to that confirmed snapshot. Reopened/dismissed/consumed intent and changed run/revision are rejected. Continue/Pause/Resume/Retry are disabled during confirmation. Four focused guard regressions passed (10 total utility tests).

Source `3229614c9023a7f4aa47c5281027db1ea1aede303783cd24939893bdf1d7a49b`: full engineering suite **1172 passed / 51 skipped**, direct Next build passed with the existing warnings. The rebuilt local server was restarted using the same synthetic database (old process exited, new process started). `ui-recovery-run`, paused through the browser before shutdown, remained Paused after reopening; no new task or model call started automatically. The user-facing Resume button then returned it to its original conclusion-approval state, revision 1. This is idle-checkpoint/server restart recovery, not a crash during an external call.

The rebuilt UI visibly disabled Resume while the cancellation confirmation was open; Keep restored it without cancelling. A remaining generic Continue notice on a paused/approval state was observed. A follow-up display-only fix clears scheduling notices on non-running transitions and does not show a running-loop notice when opening confirmation on an already paused run. That final display tweak is pending a later rebuild/UI observation; it is not retroactively part of the `3229614c…` proof.

## Two actual tabs, in-flight cancellation and a late response

At 15:34–15:35 UTC, used a separate database `prisma/backups/verification-v07-ui-inflight-20261004-r1/ui.db`, the same already-built application, localhost:3068, and a deliberately synthetic local model endpoint at 127.0.0.1:3069. Script: `scripts/ui-inflight-acceptance-v07.mjs`. Synthetic transport output is exclusively reliability-test data, never a real research result or content-quality pass. No third-party model was called. Normal Next/Prisma startup reads the project's configuration, but the runtime explicitly overrides the model destination/key with the loopback fixture and contains no user-model credential in its database.

1. Browser tabs 4 and 5 loaded the same owned v3 run. Tab 4 clicked Continue; the real OpenAI-compatible HTTP request reached the local barrier server and was held.
2. Read-only DB observation at 15:34:36 showed running/analyzing, active lease, one unchanged evidence row, zero model usage or derived writes before the response.
3. Tab 5 clicked Continue. The UI showed **The source or run is busy. Retrying in 2 seconds.** The local endpoint recorded only one request, not a duplicate execution.
4. Tab 5 opened the in-page confirmation and confirmed cancellation. The UI became Cancelled, controls disappeared, and DB inspection verified the lease was revoked before the local server was allowed to return its valid synthetic claim.
5. After releasing the held response, tab 4 also displayed Cancelled with one recorded call (synthetic 2 tokens, 24 seconds; the unknown-cost display was not replaced with a claimed provider charge).
6. Read-only verifier at `2026-10-04T15:35:02.181Z` passed: cancelled, no lease, exactly one usage row, original evidence preserved, **zero claims, processed markers, evaluations and snapshots**. Late output was not committed as research.

Raw local request/release/return/verification timestamps and build ID are saved in the fixture folder; no request Authorization header was logged. Screenshot: `ui-inflight-cancel-20261004.jpg`. This proves actual authenticated browser + HTTP + SQLite cancellation fencing and concurrent-page lease behavior for this fixture. It does not claim real-model semantic accuracy, platform login, or process-crash takeover.

## Actual process crash, natural lease expiry and manual recovery

Current source `c57439079532abae62db9b060234549c4bbab66fbb0f752b7481396c8291c46d`: production build passed; full default suite **1221 passed / 51 skipped**. This is engineering coverage, not an assertion that skipped integrations or semantic acceptance passed.

At 16:23–16:28 UTC a separate `verification-v07-ui-crash-20261004-r1/ui.db` and `scripts/ui-crash-recovery-v07.mjs` exercised the rebuilt app on localhost:3068 with synthetic local transport only. A supervisor terminated only its own Next child during a held request. The original evidence, zero derived writes and original lease survived. The first restart attempt was correctly refused before expiry; the lease expired naturally at **16:26:03.043Z**, without editing timestamps. Restart was then requested at **16:26:08.068Z**.

The real browser reloaded the run and showed Researching, Continue, and zero calls; reopening alone made no request. Clicking Continue at 16:27 acquired a different lease and reissued the same input hash from the same checkpoint. Clicking Pause revoked the new lease before releasing the held local response. Read-only verification at **16:27:50.074Z** passed: Paused, no lease, one unchanged evidence row, one recorded synthetic response, zero claims/processed markers/evaluations/snapshots, two requests and no third request. The interrupted first request has no claimed provider charge. The final paused UI no longer retained the outdated scheduling notice.

This proves actual process-crash takeover and pause fencing for this synthetic fixture, not successful resumed-result commitment, real model quality, platform login or a paid provider's interrupted-call accounting. Prior R5 external interruptions are recorded separately and their unknown usage is not converted to zero.

After reload, the visible paused page showed one synthetic call / two tokens / unknown total cost. Screenshot: `ui-crash-recovery-20261004.png`. The owned supervisor and second Next child were stopped after verification; no service was installed.

## Source/receiver group moves and stale confirmations

At 16:28–16:34 UTC, `scripts/ui-memory-move-acceptance-v07.mjs` prepared a separate `verification-v07-ui-memory-move-20261004-r2/ui.db` with thirteen migrations, no model/source credentials, three synthetic projects and four explicitly synthetic materials. The r1 initialization failed on sandbox `spawn EPERM`; its untouched 4096-byte SQLite file contains no tables and is preserved, not counted as a migration pass. The r2 runtime used the same built c574 source, on localhost:3067. Public labels here are fixture authorization labels, not claims of actual source collection.

Actual browser actions created G1/G2, joined source A and receiver B to G1 and C to G2, revoked R, and explicitly authorized X only. B listed and opened P/X; C listed no material. Moving A to G2 showed a preview of two public/two unshared private materials. New P and X reads from B's already-open tab returned **Stored material is no longer authorized for this project**. C listed P/R, could open R, and did not receive X/Y. R's prior G1 revocation was not a global permanent ban: the explicitly confirmed new G2 membership authorized its public material there.

Moving A back to G1 previewed zero public materials to share and two prior revocations not restored. B/C had no new access; a fresh R read from C's old tab was denied. Explicit per-item restoration of P/X re-enabled B only, leaving R/Y unshared. Moving B to G2 removed its available materials. Two A tabs then separately previewed the same revision-3 move; the first confirmation succeeded and the second visibly returned **This record changed. Refresh before applying the change.**

Read-only stage records `verified-ready.json`, `verified-source-moved.json`, `verified-source-returned.json`, `verified-restored.json`, `verified-receiver-moved.json` and `verified-stale-revision.json` passed. Final check at **16:34:00.340Z** requires exactly one successful last membership mutation/audit, intact original hashes/FTS entries, no Y grant ever, zero model/reuse calls and no purge/deletion audit. This proves browser authorization controls and database postconditions; it does not claim human semantic acceptance, removal of already-fetched copies, project deletion or active-model memory revocation. Screenshot: `ui-memory-stale-confirmation-20261004.png`.

At 16:35 UTC the same UI explicitly saved one synthetic research preference, edited and saved it, revoked it, restored it, and revoked it again. The stored preference is revision 5, revoked, with separate confirmation/revocation audits; no model or retrieval request occurred. The UI switched between Revoke and Restore as expected, preserving the edited text. Screenshot: `ui-memory-preference-revoked-final-20261004.png`. This is user-control lifecycle coverage, not proof of real model preference application. The owned test server was stopped after these observations.

The server recorded an initial NextAuth JWT decryption failure when an older localhost test cookie met the new fixture's distinct synthetic secret; the browser was redirected to login and authenticated with the new fixture account. This did not grant unauthorized access and is retained as an initialization observation, not hidden as a clean-log run.
