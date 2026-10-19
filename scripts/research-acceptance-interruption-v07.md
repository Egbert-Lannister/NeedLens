# Versioned runtime interruption / source transition

This adapter preserves the original generation and resumes a clone through the
formal v3 controller. It is not a replacement research executor. Preparation
does not read credentials, contact the provider, synthesize responses or edit
the parent runtime. The old process outcome and any unclosed request remain
unknown; process absence is not a natural-close receipt.

## Entry points

`research-acceptance-interruption-v07.mjs` accepts one mode and an explicit JSON
registration file: `prepare`, `inspect`, `run` or `terminal`. No batch is hardcoded.

Preparation fields:

- `workspaceRoot`, `batch`, `sourceSha256`: reviewed successor source.
- `parentFolder`, `parentManifestSha256`: immutable old runtime registration.
- `executions`: exact `consumer`, `developer`, `specific`, `sparse` execution IDs.

Successful preparation returns `folder`, `manifestSha256` and `readySha256`.
Inspection requires these plus `caseId`; launch additionally requires
`executeAuthorized: true`. Terminal inspection additionally requires the actual
successor `execution` ID. There is no automatic launch after preparation.

## Preparation gate

1. Recheck the old full source/dependency/helper identities and configuration.
2. Prove each registered owner, child and worker is absent or a later PID reuse
   using successful Windows CIM queries. Query errors do not prove absence.
3. Pin all original receipts, locks, database and WAL/SHM bytes. Make a SQLite
   backup from a pinned copy, never open the original for recovery or writes.
4. Require expired native leases, one owner/project/run, approved unchanged
   scope and an exact public evidence → document-version → document chain.
   Private, synthetic, imported/shared-memory and authenticated browser/Cookie
   materials are excluded from this fixed public-case adapter. Public Tavily
   search snippets (including links to Xiaohongshu) require exact matching
   source/URL/title/text/method in a completed discovery task from the same
   run/revision, alongside the original no-browser/no-private registration.
   A platform name is neither proof of private access nor permission to reuse
   an authenticated page; an asserted `public` flag alone is insufficient.
5. Reconstruct the last request with the frozen old payload builder and exact
   old query order. Verify the sealed HTTP-body bytes against their original
   wire hash, then require complete parsed-request deep equality (including
   model, roles, content, array order and all fields). Keep the wire hash separate
   from the formal model's `SHA256(JSON.stringify(request))` logical hash; SDK
   pretty-printing does not create a different logical request. The production
   recovery journal uses the latter algorithm, never the wire-byte hash.
6. Upgrade the isolated clone using native `controlResearch(..., 'resume',
   {upgrade_execution_policy: true})` and assert the entire effective registered
   policy bundle. Register the old request's exact ordered work keys through
   the internal `registerInterruptedWork` controller operation. This persists
   owner/run/revision, source proof and a complete approved context/policy hash.
   The normal production selectors take exactly these pending units before
   ordinary batching. Missing, changed, completed or incompatible units reject;
   extra same-quote/same-purpose units are also forbidden from using old quota.
7. Register an internal, hash-only source-transition mapping and inherited
   quota in the production durable model-call journal; invoke native explicit
   resume again to authorize only the exact imported unknown attempt ID.
   Import plus `ready` registration is one transaction. A `registered` record
   cannot dispatch. Exact repeated registration/import is idempotent; conflicting
   mappings reject. Original unknown records and all consumed slots remain.
8. Run the actual controller's advance/commit in a second disposable clone.
   This offline engineering probe simulates interruption after reservation,
   duplicate dispatch, unknown authorization, stale-lease takeover, a SQLite
   failure after clearing registration, response replay, and the next ordinary
   batch. Work and registration must roll back together; completed business
   commit clears registration once. Synthetic probe responses never enter the
   launchable database or the sealed parent's response log.
9. Recheck parent bytes/processes and successor identities; seal the preparation
   receipt. Any mismatch stops preparation. A folder without a ready receipt is
   not launchable.

The source transition does not reuse an old response, reset physical retry
limits, claim that a changed request is byte-identical, or rerun completed keys.
An inherited prior physical attempt consumes one of the same three total slots.
Closed same-payload HTTP 408/409/429/5xx attempts also consume slots.

The current runtime receipt is `versioned_acceptance_source_transition_v2`,
with `reviewed-source-transition-v2` quota mappings and
`exact-inflight-work-v1` registrations. Prepare and inspect require exact ordered
work identity, ready quota binding and a passing controller probe; old coverage-
only receipts cannot authorize launch. Historical v1 journal rows remain readable
under their original protocol but cannot be newly imported by this adapter.

## Launch / closure

Launch atomically claims the parent execution in a workspace-wide registry, so
two different child batches cannot resume it concurrently. A separate arm lock
records owner/child/worker. Ambiguous or interrupted launch retains both claims;
ordinary completion does not erase the permanent parent claim.

The frozen existing worker runs with `N2C_CURRENT_RESUME=1` and the same explicit
provider/source registration. Credentials are read only at this launch boundary.
Only a real child close can produce a successor process result. Completion must
pass the shared strict report, confirmed snapshot, exact citation, database
export, physical-request and full-integrity gates. The successor terminal uses
its own generation/protocol and retains the parent's unknown request and cost;
it does not alter or close the parent generation.

## Production durability

`src/lib/research/model-recovery.ts` is the production protocol. Stable logical
task identity includes server-selected work or review-unit identities, not step
sequence, process ID, timestamp or lease. It persists reservations before calls,
known results and safe usage atomically, Retry-After deadlines, exact unknown-ID
authorization and a three-physical-attempt cap across process restarts. A known
response revoked in flight is recorded as body-free `response_discarded`, with
safe usage retained, not misclassified as an unknown response or cached.

Parent generation 0 without the durable journal is the supported import format
for this adapter version. Other parent protocols, unresolved content failures,
hot rollback journals, exhausted quota or incompatible batch projections require
an explicitly reviewed adapter extension; none are silently treated as restart
permission. The formal production resume protocol remains independent of this
acceptance importer.
