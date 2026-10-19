# XHS configured-Cookie compatibility: offline engineering verification

Recorded 2026-10-05 UTC. This is an implementation/security check, not live Xiaohongshu access acceptance, browser UI acceptance or market-research evidence.

## Explicit migration and authority

The previous manual adapter could read a locally configured `XHS_COOKIE` / `XIAOHONGSHU_COOKIE`, but the V3 visible-DOM connector only used an isolated browser profile. This compatibility bridge does not restore the old private/signed API path or replace a requested note with feed content.

Only an explicit user action requests migration. The Next route requires authentication, a same-origin JSON POST and `confirmed: true`, rejects credential/identity overrides, and sends the signed-in owner using the server-held local bearer. The sidecar separately requires a local `BROWSER_COOKIE_OWNER_ID` match before browser launch. Missing binding and another logged-in account both fail closed; there is no first-click claim or frontend owner-setting route. The global configuration's credential ownership is distinct from profile directory isolation.

The sidecar alone reads the configured header. A strict, bounded parser rejects malformed/duplicate cookies and Set-Cookie attributes. Every cookie is restricted to secure `.xiaohongshu.com`, not a global header or short-link host. No expiry is invented. Import and the immediate visible-account-controls probe use one owner/source lock. Configuration presence, permitted reuse, successful cookie addition, actual login, API qualification and target access remain separate. Challenge/login gates override positive account markers. Cookies, bound owner ID and profile paths are not returned by the app proxy.

Status, startup and collection never import the header. Clearing the profile does not delete the environment configuration, but does not automatically reimport it. Other profiles are not changed. Session-backed material retains the existing private-by-default policy; no frozen public benchmark was modified or given the new configured Cookie.

Scope limit / remaining legacy gap: these owner checks protect the **new Cookie-to-profile migration endpoint**, not every existing Cookie consumer in the application. The older manual `src/lib/discovery/site-adapters/xiaohongshu.ts` fallback and `sidecars/xhs` configuration paths still historically consume global Cookie configuration without this owner binding; their call chain does not carry an owner consistently. That pre-existing path was reported separately to the parent for a scoped compatibility/security decision. It was not connected to V3 or modified as part of this migration. Do not claim project-wide Cookie owner isolation from this endpoint's passing tests.

## Tests actually run

At approximately 03:05 UTC:

| Check | Result | Scope |
|---|---|---|
| `node --test sidecars/browser-scrape/configured-cookie.test.mjs sidecars/browser-scrape/dom-policy.test.mjs sidecars/browser-scrape/security.test.mjs` | 23/23 passed, exit 0 | Synthetic cookies, mocked browser additions/probes, loopback service rejection/status requests |
| `node node_modules/vitest/vitest.mjs run 'src/app/api/research/sources/[sourceId]/session/route.test.ts'` | 12/12 passed, exit 0 | Mocked authentication/network; same-origin, owner binding, output allowlist and GET cannot import |
| `node node_modules/typescript/bin/tsc --noEmit --incremental false` | Exit 0 | Type check of current working tree |
| Targeted ESLint of session route/tests, source-connections UI and zh/en messages | Exit 0, no diagnostics | Read-only lint, no automatic formatting/fixes |

Initial sandbox runs could not spawn test subprocesses (`EPERM`); the scoped local test reruns above succeeded. No real browser was started. The loopback child explicitly overrides both Cookie variables and owner binding with synthetic values. No real Cookie was imported, no platform API called, no dependency installed, and no research database or frozen source package edited by this change.

Environment boundary: the sidecar child still executes `loadRootEnv()`, which reads root `.env` text; its loader does not overwrite the already supplied synthetic Cookie/owner/bearer variables. This test therefore does **not** prove that the child read zero `.env` bytes. No real Cookie value was inspected, displayed, used for a request or imported into a profile. The independent proxy-test configuration below disables dotenv loading; that is a separate test boundary.

Reviewed implementation hashes before independent review:

- `sidecars/browser-scrape/configured-cookie.mjs`: `849c77ac88d9f0d2793a8c4b350a81b2d1763677c3cd4c648a66e0a8de2d52a2`
- `sidecars/browser-scrape/server.mjs`: `1a8bb1c8ada1692dfd2179e236845c26c1498d92e48d26d30ce45a610ddfd8b3`
- `src/app/api/research/sources/[sourceId]/session/route.ts`: `148eb99c5e5bb817e74fcb1381f6af9998155d65b0c96987b707d9f95b306593`
- `src/components/agent/ResearchSourceConnections.tsx`: `275f90af7ef86794faba5143c2583fb2a560127d70fe8ee7db4fa943e5f3b2f6`

## Independent engineering review

The separate Codex engineering reviewer `/root/scope_memory_review` read the helper, server, proxy, UI, environment loader and DOM policy, verified all four hashes above, and found no new blocking authorization/isolation defect. The reviewer independently reran Node 23/23 and proxy 12/12, both natural exit 0 after scoped test-subprocess permission. Its proxy test configuration is `scripts/xhs-cookie-independent-v07.config.ts` (explicit exact test selection, no dotenv loading). The reviewer did not modify source, environment, Cookie values or profiles. This is a second engineering AI review, not a human/user acceptance or a real-account source probe.

## Explicitly not yet verified

Real Cookie validity/expiry is unknown. Actual migration, actual DOM login recognition, invalid-session detection, manual re-login, resumed exact-note collection, browser restart retention and interactive UI confirmation have not been exercised against a real account in this change. A Cookie request header does not establish the original expiry/HttpOnly/SameSite attributes; secure/Lax/session-cookie migration is documented, and restart survival is not promised. Successful synthetic tests do not count as source collection success or final V0.7 acceptance.
