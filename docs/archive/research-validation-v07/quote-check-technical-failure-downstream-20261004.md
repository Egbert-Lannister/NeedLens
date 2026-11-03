# Technical quote-check failures: downstream acceptance — 2026-10-04

This record covers engineering verification of evaluation, report/UI and explicit retry behavior. It is not a real research-quality pass, a semantic judgment on failed material, or permission to skip unrelated failures. Core classification and exact two-response binding are covered separately by the quote-fidelity failure implementation and its immutable-response replay.

## Connected behavior

- The evaluator receives the owner-controlled run/revision scope. Only a current, fully bound technical failure contributes to `technicalReviewFailures`; historical markers do not become current completion. The model sees counts grouped by registered hypothesis and separate language/region, not failed interpretations, raw responses, response diagnostics or their quotations as background.
- Affected hypotheses must be `insufficient`. Overall opportunity must be `uncertain` and sufficiency cannot be `sufficient`. Gaps in the affected hypothesis/market cannot be answered. The model is told these allowed values before generation, and schema violations are rejected rather than accepted and silently relabeled afterward. A previously answered affected gap is reopened. Independent valid observations may still be described without resolving the missing scope.
- Failure is neither absence nor contrary evidence. Withholding potential opposition cannot strengthen the conclusion. Unrelated extra pages do not resolve this technical gap; failures alone do not force public collection or unlimited loops.
- Evaluation input policy changed to `registered-originals-quote-applicability-v5-technical-failures`; earlier evaluation projections cannot be frozen under the new disclosure policy. Original snapshots remain readable.
- Shared strict audit validation includes the separate optional failure field and count, checks total consistency, and rejects simultaneous semantic verdict/failure on one audit. A failed interpretation cannot supply a factual or background citation. A separately valid interpretation of the same exact quotation may retain its own independently checked permission.
- Reports and the workbench label technical failure separately from `rejected`/`uncertain`, show safe diagnostics and original response hashes, and preserve unknown scope. Reports and handoffs reject inconsistent stored counts or optimistic labels rather than rewriting saved prose. Validated MVP generation remains unavailable with unresolved technical failures; report/experimental workflows remain limited and explicit.

## Explicit new-revision retry

`retryQuoteChecks` is an additional command on the existing owner-checked insights endpoint, not a new API or scheduler. It requires an existing completed conclusion snapshot, approved plan, expected base revision and idempotency key. Eligible hypotheses come from current bound failures, never client-supplied scope.

The transaction creates a new revision under the already approved scope. It retains unchanged original materials, registered analysis completions, existing claims, phase-one reviews and unaffected valid phase-two checks. Failed checks remain historical records with their original run/revision/claim binding; they are not re-signed. New row/revision identities make these failures pending again. The run returns to foreground `analyzing` and needs a new conclusion confirmation. The old snapshot, failure and artifacts are untouched. Revoked material permission blocks copying and rolls back the new revision.

The workbench exposes this explicit action only as enabled after the run reaches a conclusion. The run does not automatically retry its current-version terminal failures. Creating a new version does not perform an experiment, contact a person or execute generated code.

## Verification scope and results

Stopped-edit source digest: `e2b05151ea15729298eb70183de51cd20113237e68e486f03d15ddc739e1029c` (includes the parallel core changes and source tests).

- New evaluator/report contract suite: 13 synthetic tests; includes hypothesis/market projection, missing material isolation, immutable schema rejection, historical revision handling, inconsistent audit counts, failed-background denial and a separately valid sibling interpretation.
- Revision suite: 26 tests in an explicitly isolated synthetic temporary SQLite database. Added retry checks cover ownership, expected revision, operation idempotency, same approved plan, original snapshot/failure preservation, exact failed-unit rescheduling, valid sibling check reuse and completed-analysis key remapping. The existing revoked-sharing test now also exercises retry denial and rollback.
- Existing artifact/evaluator regressions are included with those suites (4 files / 60 tests total).
- Workbench SSR display checks: 2 synthetic tests, using a dedicated JSX-transform test configuration; verifies technical-failure disclosure, safe response hashes and disabled retry during an active run. This is not interactive-browser acceptance.
- TypeScript check passed. Full regression/build and real new-batch continuation remain the parent workflow's responsibility and are not implied by these unit tests.

The first downstream test run exposed the still-strict shared audit schema missing the new failure fields/count; that production integration was corrected without relaxing other audit checks. The first new revision fixture mistakenly included a pre-existing synthetic passed check, so failure registration correctly refused it; the fixture was corrected to represent a genuinely unchecked unit. The initial SSR run used Next's preserved JSX through the default test configuration and failed import analysis; the test was moved to a dedicated local configuration. These attempts were local engineering checks, not additional model calls or live research failures.

Production files: `src/lib/research/v3/evaluation.ts`, `artifacts.ts`, `revisions.ts`; `src/lib/research/evaluator.ts`; `src/components/agent/ResearchWorkbenchV3.tsx`. Tests: `src/lib/research/v3/evaluation-technical-failures.test.ts`, additions to `revisions.test.ts`, and `scripts/research-workbench-failure-v07.config.ts` / `.test.ts`.
