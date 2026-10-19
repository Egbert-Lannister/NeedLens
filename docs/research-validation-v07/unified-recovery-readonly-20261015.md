# Unified recovery read-only inspection — 2026-10-15

Only the unified reader and read-only checkpoint inspector were called. No credentials were read; no review was prepared or consumed; no model/network request or research-database write occurred. Eligibility is not permission to execute and is not semantic research acceptance.

## Results

| Case | Latest pinned execution | Classification | Eligible |
| --- | --- | --- | --- |
| sparse | `resume-failure-2026-10-15T08-37-12-639Z-f2726163` | Native timeout, three identical no-response attempts | yes |
| consumer | `resume-failure-2026-10-15T08-37-29-083Z-8cc31e20` | Native timeout, three identical no-response attempts | yes |
| specific | `resume-failure-2026-10-15T08-52-40-583Z-7d56337b` | Native timeout, but mixed observed outcomes | **no** |

Sparse closed at `2026-10-15T08:52:57.264Z`; requests 70–72 each ran at least 120 seconds with no response. Native failed-usage rows match `research_v3_quote_fidelity`. There are 61 tasks, 93 evidence records and 287 claims. Terminal SHA-256: `4098cf17a51d4f413cb0663cd7ad6e78934cf5fd5333240b5c5798a878747f43`. Checkpoint SHA-256: `9df84b777a09447f3906c6decfe5e7fbb47045c6a285f101bda8684b88d74634`. Database SHA-256: `1ec5db6e0dea58a4eabd1a1925140b8e0136606a56dd7266c1c85809535d4e90`.

Consumer closed at `2026-10-15T08:53:08.426Z`; requests 78–80 each ran at least 120 seconds with no response. Native failed-usage rows match `research_v3_semantic_review`. There are 53 tasks, 77 evidence records and 425 claims. Terminal SHA-256: `efcb2c0fd3b92f77b24baca9f26e4b4b38025864c5ae64db15dd8200d8b4768f`. Checkpoint SHA-256: `1a869b88b04f035808c4cd00697281902bd509ab2f8d414679a9644968205ace`. Database SHA-256: `7f13a9c0ac6fde215e68e47ed79fc7ccbda4f4266746e956906854398f177911`.

Specific closed at `2026-10-15T10:13:26.013Z`. `run.error` is `Request timed out.` and its stage is `analyzing`, but terminal request 245 returned HTTP 200 after 153354 ms and request 246 returned HTTP 200 after 188572 ms, both with reported usage. Request 247 failed without a response after 120376 ms. The three request bodies match, but this is **not** three no-response terminal receipts. The classifier rejects it with `NO_RESPONSE_TERMINAL_PROOF_REQUIRED`, rather than relabeling or hiding the two completed responses. Terminal SHA-256: `9aa44829df4bb95e31d2c10b26d72391da6f3173599fa26c395e7ff3e1eb6655`. No eligible continuation checkpoint was issued. Actual response content/native acceptance requires separate diagnosis; HTTP 200 alone is not semantic acceptance.

Failed native token zeros do not prove free requests. Unknown usage/cost remains unknown. All prior ancestry and original failure records remain unchanged.

## Reproducible read-only commands

These commands only inspect. They do not prepare, claim, resume, or send model requests.

```powershell
node scripts/research-recovery-v07.mjs --inspect --batch=fresh-comparison-20261004-r2 --case=sparse --engine=3 --execution=resume-failure-2026-10-15T08-37-12-639Z-f2726163 --expected-arm-sha256=d8eff6b5522e5f7886f1ef7b1346583254f0708de1beee01578cd1efa8cc3709 --expected-terminal-sha256=4098cf17a51d4f413cb0663cd7ad6e78934cf5fd5333240b5c5798a878747f43

node scripts/research-recovery-v07.mjs --inspect --batch=fresh-comparison-20261004-r2 --case=consumer --engine=3 --execution=resume-failure-2026-10-15T08-37-29-083Z-8cc31e20 --expected-arm-sha256=1f7fa3369ec20d9dc18c5370df9e89d9fef8b602779d8b3c5bd80507428e5f05 --expected-terminal-sha256=efcb2c0fd3b92f77b24baca9f26e4b4b38025864c5ae64db15dd8200d8b4768f

node scripts/research-recovery-v07.mjs --inspect --batch=fresh-comparison-20261004-r2 --case=specific --engine=3 --execution=resume-failure-2026-10-15T08-52-40-583Z-7d56337b --expected-arm-sha256=e40db50832d2b84fed488595f2c8626facfad3a62a90985dcbc98b3ba3dd56cc --expected-terminal-sha256=9aa44829df4bb95e31d2c10b26d72391da6f3173599fa26c395e7ff3e1eb6655
```

The reader checks each unique blob once and rehashes it once at seal: sparse 1788 unique blobs / 4 ancestry nodes; consumer 1309 unique blobs / 4 ancestry nodes. This result is a point-in-time observation, not permission to skip reinspection before a future explicit prepare.
