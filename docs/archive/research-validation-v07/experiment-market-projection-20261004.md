# Experiment market attribution: routing is not independent verification

Engineering review, 2026-10-04. This record concerns software behavior with synthetic fixtures, not real interviews, observed behavior or validated payment.

## Reviewed persistence boundary

The experiment-result mutation checks the project owner, active revision, experiment version, confirmed thresholds, user attestation and approved language/region before committing. A supplied region must exactly match an approved market. A user-submitted result remains private; self-report does not become first-hand observation, and both `independentlyVerified` and `paymentVerified` remain false. A result creates a new research revision; the old snapshot and versioned experiment remain unchanged.

The regional routing fix sets the legacy `marketVerified` flag only when the user explicitly supplies an in-scope region. Separate metadata records `marketAttribution: user_attested`, `marketIndependentlyVerified: false`, and a local attestation audit. No region is inferred from language, the approved plan or the observation text. The flag enables analysis in the stated market; it is not independent geographic verification.

## Downstream issue and correction

Read-only review found that only retaining the new metadata was insufficient: the report called all true routing flags “source marked verified,” and model projections retained the routing boolean but discarded its user-attested limitation.

The bounded `marketAttributionContext` projection now admits only `user_attested` or `unknown` plus `marketIndependentlyVerified: false`. It is used by claim extraction, citation semantic review, evaluation source context and bounded development-handoff evidence context. Arbitrary metadata and the attestor's user ID/time are not included. The report labels an explicit user region “用户声明，未独立验证.” Existing routing, sharing, direct-observation and payment gates are unchanged.

The semantic fingerprint adds `bounded-user-market-v1` only for materials carrying one of these two attribution values. This invalidates an old semantic review that did not receive the disclosure even if its stored metadata already contained it. Ordinary public materials retain the original fingerprint format; no blanket public-source cache invalidation was introduced. Historical audits are not relabeled or overwritten.

## Verification

- Six targeted test files: 127 passed.
- TypeScript `tsc --noEmit`: passed.
- ESLint for the affected production and test files: passed.
- Tests cover bounded projection, no private-attestor leakage, ordinary public projection preservation, conditional old-cache invalidation, claim/semantic/evaluation inputs, report wording and handoff context.
- Separate SQLite experiment-result tests cover self-report/observed kinds, exact approved region, no inferred region, rejection without revision writes, private storage, idempotency and old snapshot retention. Their execution is recorded by the persistence reviewer, not represented here as real user experimentation.

No real model, external service or production database was used for this projection regression. No source acceptance or experimental outcome is claimed by passing these checks.
