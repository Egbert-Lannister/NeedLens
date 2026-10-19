# Unified recovery envelope — offline engineering candidate

2026-10-15. This is the benchmark recovery layer, not a replacement for the product Controller. No real review has been prepared or consumed with this implementation, no credentials have been read, and no research database or external service has been changed by its development tests. A successful engineering test is not real research acceptance.

## Contract and boundaries

`need2code_recovery_envelope_v1` stores cause and generation as data. One executor accepts all explicitly reviewed natural connection/timeout continuations; there is no error-specific executor or implicit whole-run retry loop. The entry remains scoped to the existing R2 four cases, owner, engine 3, source hash, approved objective/market/source profile, and revision 1 analyzing checkpoint. It is not permission to move an old run to new product code.

The classifier reports `connection`, `timeout`, `no_response`, `schema`, `cancelled`, or `unknown`. Only connection and timeout can be recoverable, and only with three consecutive byte-identical model requests, three terminal no-response receipts, matched native failed-usage rows, a natural failed process closure, and no in-flight or ambiguous request. A timeout additionally retains the frozen native 120-second bound. Unknown cost remains unknown; token zeros in failed native rows are not proof of zero usage. Schema/model-content failures require a repair lane, not transport replay. Cancellation is never a transport retry.

Every continuation requires explicit `inspect → prepare → resume` calls. `prepare` writes a new local byte-checked database backup and pinned review without changing the research DB. `resume` requires an exact review SHA and explicit execution authorization, takes an exclusive claim, then uses the frozen product's native `resume {}` once. It does not retry sources, reset tasks, migrate the DB, alter the plan, or change the native per-call retry policy. A second resume cannot reuse the claimed review. A crash before closure leaves a blocking lock/unknown state for explicit inspection, not an automatic restart.

The executor verifies owner, project/run, revision, state hash, approved plan, source/runtime pins, closed DB hash, absent SQLite sidecars, released/expired lease, dead registered old PIDs, unexpanded native resume state, and unchanged original records. Its worker is a 13-substitution mechanical derivation of the frozen worker; verification recomputes that derivation and config rather than trusting the declared output hash alone. Every relative JavaScript import is included in the pinned dependency closure.

## One reader for old and new records

`research-recovery-terminal-v07.mjs` has a registry for old first, second, followup, timeout, and new envelope protocols. Existing validators and old files remain unchanged. A single caller receives `need2code_sealed_terminal_v1` plus `need2code_public_evidence_manifest_v1`; consumers no longer select a reader by parent depth or failure cause.

The per-inspection DAG loads each unique blob once and rehashes it once at seal, checks directory listings before and after the final pass, checks PIDs/locks again, and rejects ancestry cycles. There is no cross-inspection cache. Logical ancestor inventories and terminal hashes remain byte-compatible; sharing reads does not remove any original manifest, receipt, or helper pin. Filesystem observations are not an atomic OS snapshot; races fail the final checks, and subsequent prepare/resume repeats the pinned inspection.

The public evidence manifest includes material identity/text hashes, URL, source, language/market, current and ancestral public transport provenance, and explicit limits. Receipt success is not source authenticity, semantic correctness, complete comments, or product-quality acceptance. Historical unresolved interrupted requests remain unknown, not successful.

## Entry points

- `research-recovery-contract-v07.mjs`: pure failure classifier, envelope validator, native-resume invariants.
- `research-recovery-dag-v07.mjs`: scoped content DAG and final integrity checks.
- `research-recovery-terminal-v07.mjs`: read-only legacy/new adapter registry and normalized terminal/evidence output.
- `research-recovery-v07.mjs`: only new inspect/prepare/claim/native-resume executor.
- `research-recovery-fixture-v07.mjs`, `research-recovery-v07.test.mjs`: non-executable synthetic histories and read-only temporary SQLite tests.

CLI requires explicit batch/case/engine/execution, original arm SHA and current terminal SHA. Prepare additionally requires the inspected checkpoint SHA; resume requires the relative review path, review SHA and `--execute-authorized`. No command here should be run against real research until independently reviewed. Previously prepared timeout reviews are not compatible substitutes and must remain unconsumed.

## Offline verification

The new suite currently has 10 tests: six-kind classification and refusal paths; DAG duplicate reads/cycles/TOCTOU; exact old followup/timeout terminal inventory/hash compatibility; alternating connection and timeout across generations 5/6 through one protocol; explicit CLI and unchanged native state; mechanical worker/import closure; read-only DB ownership/lease/pin/sidecar fencing; rejection of schema/no-response-only checkpoints; complete trusted helper/import closure verification before any historical module executes; and simultaneous exclusive claims with safe pre-launch lock archival versus blocked unknown post-launch outcomes. All 10 passed. Synthetic fixture helpers are labeled non-executable and are never launched.

Independent review corrections: historical harness modules are now imported only after the trusted loader verifies every declared helper byte and its complete relative import closure. Resume imports transport and credential parsers from the already prepared pinned copy, not the original arm directory. A failed pre-launch inspection/configuration check archives only the current nonce-owned lock when no spawn was entered; any spawn intent or child ambiguity stays blocked. Neither correction changes a frozen historical helper or consumes a prepared review.

The earlier timeout-specific semantic/experiment drafts are retained for audit but superseded as an implementation direction. They are not promoted to accepted runners. New downstream work must consume the normalized terminal/evidence contract or a format-specific read-only input adapter, not create another generation/error-specific executor.

Remaining: independent review; actual fixed-scope inspect/prepare/resume under new explicit authorization; consumer interruption-path integration; real multi-process claim/restart exercise; and normal semantic/experiment acceptance using the common input contract. Current-source same-material reassessment and four fresh current-source cases are separate acceptance lanes, not old frozen-run recovery.
