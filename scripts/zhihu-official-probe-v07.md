# Official Zhihu: new explicit source profile and isolated one-request probe

This is an engineering/source-access probe, not a research, semantic-review or
three-engine comparison pass. Existing current-production batches, the historical
`SOURCE_SETTINGS`, frozen `ACCESS_PROFILE`, and R2 comparison manifests are unchanged.

## Boundaries

- New profile accepts `ZHIHU_ACCESS_SECRET` or compatible `ZHIHU_OPENAPI_SECRET`.
  Conflicting aliases fail closed. Only the canonical variable and exact
  `https://developer.zhihu.com` origin are passed to the source worker. Presence
  is recorded, not the value or hash of any credential. Presence is not API access.
- `sourceAwareExecutionEnvironment` is an opt-in adapter for a future **new**
  research manifest; it does not patch any current runner. Such a manifest must
  separately record the changed access profile and cannot claim unchanged R2
  comparability. The adapter removes cookies and browser sessions.
- The present probe has no model credentials, other source credentials, browser
  session or database URL. Vite `envDir:false` prevents implicit root `.env` load.
  Root `.env` is read only after an explicitly authorized live step verifies pins;
  only the selected official Zhihu credential enters the child environment.
- The live worker invokes the actual `collectDeepPage("zhihu", {kind:"discover",
  query:"Notion", language:"zh"}, owner)` once. Only the exact official content
  search GET is allowed; one physical request, no automatic retries, no browser
  completion, model, other source, fallback extraction or target-page traversal.
  DNS must resolve to public IPv4; the selected address set is pinned at dispatch.
  Redirects are not followed. Response transport is capped at 8 MiB and uses the
  native connector's bounded timeout. Raw response bytes and a hash are recorded
  only after credential-reflection checks.
- This is an application-level boundary over reviewed, hash-pinned source, not an
  OS sandbox or a defense against malicious native code. Database/model entry
  points throw if unexpectedly used; connector/parser behavior is not mocked live.
- Source tree, helper import closure, package/installed dependency fingerprints
  and child identity are checked. A source/helper change requires a new manifest.
  Unknown interrupted calls remain unknown; there is no automated lock takeover.
  Registration failure kills only the newly spawned child. Receipts are append-only.

## What the result establishes

Raw API response, native normalized output and process result remain separate.
Every imported body is matched to a returned raw URL, raw text and original ID;
bodies are partial, replies unknown, and search snippets are not duplicated as
independent bodies. Unidentified comment excerpts are not imported as replies.
No geography is inferred from the Chinese-language query. HTTP 200 alone is not
API/business success. An empty result is not proof of absent demand or comments.

The probe does not establish arbitrary-URL extraction, full-page completeness,
comment collection, pagination, deep-research quality, payment, or fair comparison
quality. The native API `HasMore` flag is retained as a limitation, not a fabricated
cursor. Any later full research must use a new explicitly frozen source profile.

## Commands (operator review required before the live step)

```text
node --test --test-isolation=none scripts/zhihu-source-profile-v07.test.mjs scripts/zhihu-official-probe-v07.test.mjs
node scripts/zhihu-official-probe-v07.mjs --prepare --batch=zhihu-official-YYYYMMDD-r1 --source-sha=<approved source tree hash>
node scripts/zhihu-official-probe-v07.mjs --inspect --batch=zhihu-official-YYYYMMDD-r1 --expected-manifest-sha=<prepared manifest hash>
node scripts/zhihu-official-probe-v07.mjs --step --execute-authorized --batch=zhihu-official-YYYYMMDD-r1 --expected-manifest-sha=<prepared manifest hash>
```

Prepare/inspect perform no credential loading, database access or network calls.
Offline tests use synthetic keys, fake child-process objects, and an authorization-
off real Vitest load. They do not count as real source availability. Live steps
may be run only after the parent review approves the final source/helper pins.
