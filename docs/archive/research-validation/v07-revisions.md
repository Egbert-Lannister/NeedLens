# v0.7 correction and experiment revision backend

Endpoint: `/api/projects/{projectId}/agent/runs/{runId}/insights` (engine v3 only). Every operation checks the authenticated owner and project/run relation; mutations recheck owner, expected revision, run status, and lease within the commit transaction.

GET returns conclusion → original quote/context/source metadata, claims, structured gaps, redacted collection checkpoint summaries (no cursor state), correction batches, experiment heads plus immutable versions/results, and revision comparison. Evidence changes compare content identity rather than freshly copied record IDs. A permanently purged research returns `purged: true` with empty derived collections instead of attempting to display deleted content.

All POST commands require `action`, `expectedRevision`, and an `idempotencyKey` (8–200 characters). Reusing a key with changed input is rejected. The request journal stores result IDs/revisions only, not source text.

| Action | Additional input | Effect |
| --- | --- | --- |
| `draftCorrections` | `items[]`: kind, hypothesisId, evidenceId where relevant, reason | Append a draft batch; no evidence or snapshot mutation |
| `applyCorrections` | `draftId` | Create next research revision and reevaluate affected hypotheses |
| `draftExperiments` | none | Design interview/prototype/concierge-trial/behavior-payment cards using configured model |
| `saveExperiment` | card, thresholdsConfirmed, optional experimentId, expectedExperimentVersion | Append immutable version and update current head; stale edits rejected |
| `submitExperimentResult` | experimentId, experimentVersion, optional language/region, directObservationConfirmed (default false), result | Require current confirmed thresholds; persist attributed observations and create next research revision |

Correction types: interpretation, audience, marketing, repost, outdated, irrelevant, restore. Source exclusions/restoration affect every hypothesis linked to that source, so all those hypotheses are marked dirty; interpretation edits can remain hypothesis-specific. Corrections are not inserted as evidence. New revisions copy original evidence, remap citations and memory links, retain unaffected claims/processed chunks/gaps, and reuse the approved same-scope plan. Old evidence records and confirmed snapshots are unchanged by normal correction. Separate permanent deletion is the explicit exception and invalidates/redacts dependent material.

Experiment card history is stored in `ResearchExperimentVersionV3`, added by incremental migration `20260928000600_experiment_history`. Existing heads are backfilled without inferring confirmed thresholds. Every edit creates a new version; results bind to the exact confirmed version. `self_report` and `observed` remain distinct. Only an observed result with a separate explicit first-hand confirmation can satisfy direct-feedback provenance; self-reports cannot opt into that flag. Both are user-submitted rather than independently verified, and payment remains unverified. Results from the same experiment share an upstream identity rather than being counted as independent sources solely because a new result row was created. New materials are private until the user explicitly shares them.

The service does not expand objective/market/source scope, call recipients, publish experiments, purchase services, or execute generated code. A result outside approved language/region is rejected and requests a plan change.

Verification: `npx vitest run src/lib/research/v3/revisions.test.ts`. The suite uses an isolated SQLite database migrated from scratch. Model drafting is a clearly labeled fixture, not a real experimental-design quality benchmark. It covers ownership, idempotency/conflicts, revision guards, original quote linking, selective invalidation, evidence/claim/checkpoint/memory-reference remapping, immutable snapshots, exclusion/restoration, experiment history, threshold approval, self-report limits, all four template shapes, and permanent-deletion read behavior. UI and live-model results are recorded separately.
