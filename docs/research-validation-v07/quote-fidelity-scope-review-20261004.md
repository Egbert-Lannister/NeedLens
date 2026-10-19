# Quote-only fidelity and applicability: bounded verification

Date: 2026-10-04 (timestamps in stored artifacts are UTC).

This is an engineering/model review, not user sampling or human product-research acceptance. It does not establish that v0.7 has passed its complete acceptance matrix.

## Frozen six-unit probe

- Production source: `c57439079532abae62db9b060234549c4bbab66fbb0f752b7481396c8291c46d`.
- Policy: `2026-10-04-quote-only-field-assertions-v1`.
- Provider/model requested: `https://sytokens.cn/v1` / `gpt-6-luna`; underlying identity is not independently verified.
- Sources: the previously authorized public consumer, sparse-evidence and tool-migration research. Original claim, original phase-one review and exact quote are preserved. No private interview, questionnaire, credential body or new source collection is sent.
- Fixed units: Kepori, MarkMark, Nest Egg Lite, Partender, Bruno #8593 introductory quote, and Bruno #8593 substantive problem quote. The last quote is not assumed to pass: all retained reasons and limitations are tested too.
- Isolation: a new local SQLite database stores only this probe's usage. Original R5/R6 research is read-only. Only the production `quoteFidelityPayload` goes to the gateway; source-opening/context/neighboring quotes are not included.
- Each unit receives one normal production call, with production-bounded transport retries and at most one schema repair. There are no preferred-answer/semantic retries. Every physical request, raw response, failure and usage row is retained. Prices remain unknown.

The first preparation (`quote-fidelity-probe-20261004-r1`) failed offline because SQLite's null-prototype rows were compared with parsed JSON's ordinary objects. No field values differed; no network request occurred. The directory was preserved. The r2 harness normalizes the local source contract to JSON without changing values, signatures, claims or labels.

The r2 initial prepare reached final verification but returned `ERR_SQLITE_ERROR`. The safe error did not preserve a more precise cause, so this record does not assert that a lock conflict was proven. Subsequent read-only extraction and `--check` passed with all source rows, archives, runtime and dependency fingerprints matching. The observation is preserved separately from real execution.

## Offline verification before execution

- 143 production integration tests passed, including quote fidelity, semantic review, evaluation input/permissions, artifact context, information progress and isolated SQLite request tests.
- Five saved-original scope tests passed (including both Bruno quotes' separation).
- Six additional production-input contracts passed: reduced local provenance still validates the original phase-one signature; no phase-two result is inherited or signed.
- Eight harness contract tests passed: fixed scope, explicit launch, environment allowlist, exact payload/system, repair scope, source selection and transitive harness hashes.
- TypeScript and targeted ESLint passed. The opt-in real worker loads but skips when its execution gate is absent.

These tests prove protocol and isolation properties, not semantic judgement quality.

## Newly identified gap: correct paraphrase is not hypothesis support

The frozen v1 phase-two policy independently checks each interpretation field against the exact quote, including reasons and limitations. It does **not** independently return an audience/hypothesis/evidence-role decision. A passed text check can therefore leave an old phase-one `support` classification in place. This historical gap motivated the subsequent v2 changes recorded below; it is not a claim that the current source still lacks that check.

Two saved cases demonstrate the distinction:

1. Consumer claim `cmuto91u5019shvycmbg8iqbf` / h2 cites Cubox's product description. The paraphrase accurately describes the supplier's framing of an unread saved-content backlog. The hypothesis concerns concrete recurring use cases such as learning, work research and task follow-through. Supplier framing does not establish those cases, observed recurrence, or the specified population. Yet phase one recorded `support` / `match`, even while its own limitations say this is not observed behavior and does not establish users' age.
2. Tool-migration claim `cmutr07j600achv647y2unljx` / h4 cites Apicat's promotional HN text. The paraphrase can correctly describe advertised local files, offline testing and Postman compatibility. The hypothesis asks about successful alternatives/workarounds/non-switching cases among independent developers. The description does not establish successful use, independence of users, or a non-switching outcome. Phase one nevertheless recorded `support` / `match`, while acknowledging those missing observations.

This is not a reason to discard all marketing or supplier statements. Such material can describe claimed capabilities or identify candidate alternatives. Its permissible use depends on the exact question.

## Follow-up design agreed after freezing the six-unit probe

Introduce a new phase-two policy revision with independent, quote-local applicability assessment alongside text fidelity:

- Audience fit: match, mismatch or uncertain; distinguish intended audience from observed users.
- Hypothesis fit: directly addresses the registered proposition, contextual/partial, or irrelevant/uncertain.
- Effective evidence role: support, oppose, context or irrelevant. A direct factual role requires independently justified audience and hypothesis fit, not just a faithful paraphrase.
- Keep original phase-one classification and text unchanged. Do not silently flip support into opposition or upgrade context into factual support. Store the independent decision separately, with exact quote-local reasoning and registered evidence anchors.
- Permit a text-fidelity pass with an effective context role. Use that role consistently in evaluation permissions and information gain. Rejected/uncertain contrary evidence must not strengthen a positive outcome.
- Bump the policy and bind all new decisions to the exact quote, phase-one output, hypothesis/market/source fingerprint. Old phase-two records remain auditable but do not count as new-policy checks.

Required offline tests: accurate supplier framing cannot prove actual recurring use; intended developers cannot prove successful independent-developer adoption; valid advertised capabilities remain available as background (and may address an explicitly capability-only question); no automatic role flip/upgrade; rejection of potential counterevidence cannot improve sufficiency; old cache invalidation and snapshot retention.

Required next real probe: retain this six-unit run unchanged, then register Cubox and Apicat as fixed added units under a new frozen policy/batch. Do not rewrite their hypotheses or original classifications into an easier question. A synthetic capability-only control is an engineering check, not a new real case or evidence-quality pass.

## Six-unit execution completed

The r2 probe completed with six physical requests and no transport retry or schema repair: 36,230 input tokens, 29,392 output tokens, 65,622 total tokens; the gateway's price remains unknown. All six original compound interpretations were rejected by the model. This is **not** six semantic acceptance passes. In particular, Bruno's substantive quote contains real support for folder/file search and possible future migration, but the original interpretation also added `v4 tooling` outside that quote; it is not a clean positive control. See [the separate independent review](quote-fidelity-r2-independent-review-20261004.md) for the qualified engineering assessment.

The read-only terminal verifier checked closed execution, immutable source/runtime hashes, original phase-one preservation, request scopes, raw-response-to-saved-field identity, exact quote spans, and one-to-one physical-call usage. It explicitly reports `semanticAcceptance: false` and `fullAgentAcceptance: false`.

## Implemented applicability v2 policy and its verification

Frozen v2 source SHA-256: `31a1524d39bb9a8cc03ca202030c17934ada655a5247ef94136050ae772c33c1`.

Policy: `2026-10-04-quote-only-applicability-v2`. The preceding `48d4...` intermediate source was used only in synthetic tests; it was never prepared, sent externally, or written to a real research record. The first real v2 batch uses the stable source above. Original v1 checks remain unchanged.

Implementation now stores a separate quote-local applicability decision (audience fit, hypothesis fit, role proposal, reason and literal spans), alongside the text-fidelity check. The server-derived effective role cannot upgrade context or flip support/opposition. The registered plan's `requiresDirectFeedback: true` deterministically prevents a model's `not_required` audience classification from preserving factual support/opposition; this is enforced in both execution and cached-check validation, not only in the prompt. A supplier capability-only hypothesis may still accept `not_required` when the plan does not require direct feedback.

Evaluation permissions, factual-claim projection, information gain and frozen revalidation all consume the effective role. Original phase-one text and classification remain in the audit. Withheld or downgraded opposition cannot improve a positive outcome. Text rejection/uncertainty still withholds the unit regardless of its applicability proposal. UI and artifact disclosure distinguish a text pass from hypothesis support.

Offline results for this stable source:

- v3 suite: 675 passed, 3 skipped, across 36 passing files and 3 skipped files.
- Default full `src` suite with live/probe flags and credentials removed from the child environment: 1,233 passed, 51 skipped, across 88 passing files and 12 skipped files. Skipped live tests do not count as source-access verification.
- TypeScript (`tsc --noEmit`) and targeted ESLint passed.
- Independent applicability review: 8 synthetic checks passed; fixed-original scope replay: 4 passed; frozen production-input contracts: 4 passed. Synthetic phase-two output does not substitute for a real semantic result.
- New read-only four-unit terminal verifier: 8 synthetic checks passed, including direct-feedback guard, no role promotion/flip, raw/stored mismatch detection, quote-local spans and unknown usage disclosure. Its first sandbox launch was blocked by Windows `spawn EPERM`; the permission-reviewed rerun passed.

The new frozen real batch `quote-applicability-probe-20261004-r1` registers Cubox, Apicat, a Bookmarks scheduled-reminder context candidate and a V2EX Bruno-discovery self-report candidate. All retain their original phase-one classifications and exact quotation. The latter two are positive candidates, not expected-answer tests: they need not become factual support or necessarily pass. Root owns real execution and an independent reviewer evaluates returned content; this document does not predeclare their outcome.

## Audience rule follow-up: published v2 remains immutable

The root review of the real v2 Bookmarks result identified a distinction missing from the phase-two prompt: lack of an identified population or observed use does not establish that the population is affirmatively incompatible. A `mismatch` needs positive quote-local incompatibility; missing age, occupation, target-user identity or direct feedback normally leaves population fit `uncertain`. Hypothesis applicability and audience incompatibility are different decisions.

The minimal follow-up changes only that production instruction and moves the quote policy to `2026-10-04-quote-only-applicability-v3`; evaluation input policy is correspondingly `registered-originals-quote-applicability-v4`. The server does not silently relabel old or new AI output. Old v2 decisions remain auditable and cannot satisfy the new policy cache. Both retention and invalidation are covered by offline tests.

New batch registration: `quote-audience-probe-20261004-r1`, one original Bookmarks unit, retaining its original hypothesis, claim, phase-one review and exact quotation. The v2 response is not substituted into the source input. Normal bounded production retries/one structural repair are permitted; preferred-answer retries and repeat-until-pass are not. The new harness and verifier have separate filenames; v2 frozen artifacts and harness are unchanged.

Pre-freeze checks: 52 targeted production tests passed; TypeScript and targeted ESLint passed; one read-only original-input contract and seven synthetic harness checks passed; eight synthetic terminal-verifier checks passed. These establish engineering boundaries only. Full-source freeze must wait for the parallel module-E edits to stabilize; at this record's update the new batch has not been prepared or sent externally.
