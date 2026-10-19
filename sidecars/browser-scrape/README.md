# Local browser session sidecar

Runs outside Next.js, binds only `127.0.0.1`, and requires a bearer token on every endpoint. It uses its own Chromium profiles; it never attaches to the user's everyday browser. Each `(userId, sourceId)` gets a separate persistent profile under `.profiles/` (gitignored).

## Setup

```bash
cd sidecars/browser-scrape
npm install
# chromium downloads via postinstall

# First set BROWSER_SIDECAR_TOKEN to a random secret of at least 24 characters.
# Optional: BROWSER_PROXY=http://127.0.0.1:7890
npm start
```

Default port: `8765`

## Need2Code `.env`

```env
BROWSER_SIDECAR_URL=http://127.0.0.1:8765
BROWSER_SIDECAR_TOKEN=<same-random-token-in-app-and-sidecar>
# Only for explicit reuse of the machine-wide XHS_COOKIE:
BROWSER_COOKIE_OWNER_ID=<the-authorized-Need2Code-account-id>
```

## API

All requests require `Authorization: Bearer <BROWSER_SIDECAR_TOKEN>`. Browser-origin requests are denied; use the authenticated Next.js proxy, which supplies the current user ID.

- `GET /health`
- `POST /session/login` `{ "sourceId": "zhihu", "userId": "..." }`: opens a visible isolated browser for the user to log in manually. No automated challenge solving.
- `GET /session/status?sourceId=zhihu&userId=...`: performs a bounded live check of visible account/sign-in/verification controls (Zhihu, Xiaohongshu, X and LinkedIn). Returns independent `service`, `session`, `qualification`, `target` and `checkedAt` facets. A profile directory alone never means authenticated; unsupported/changed selectors remain `unverified`. Browser login does not prove API permission or access to a particular target.
- `POST /session/logout` `{ "sourceId": "zhihu", "userId": "..." }`: closes and deletes only that isolated profile.
- `POST /session/reuse_cookie` `{ "sourceId": "xiaohongshu", "userId": "...", "confirmed": true }`: explicit compatibility migration from the **sidecar's** `XHS_COOKIE` (fallback `XIAOHONGSHU_COOKIE`) into that user's Xiaohongshu profile. The authenticated app proxy supplies the owner, requires same-origin JSON and explicit confirmation, and rejects caller-supplied credentials/identity. No startup, status check or collection request imports cookies. Cookies are fixed to secure `.xiaohongshu.com` only, never `xhslink.com` or a global request header. Import and the following visible-DOM login probe hold the same profile lock. `configuredCookieImported` only records addition; `session` records the actual probe, possibly `needs_login`, `unverified` or blocked. No private/signed XHS API is introduced.
- `POST /fetch` `{ "url": "...", "sourceId": "zhihu", "userId": "...", "waitMs": 1500 }`: bounded public-page extraction with the profile. Legacy requests without user ID use a fresh cookie-free browser.
- `POST /collect` `{ "url": "...", "sourceId": "zhihu", "userId": "...", "kind": "extract" }`: one visible DOM batch for an exact Zhihu/Xiaohongshu content URL. Optional server-managed `cursor` resumes a visible scroll position. Only read, known expand controls and scroll are used. Stable platform comment IDs are required; unavailable IDs are explicitly omitted. No embedded private API data, signed request generation, CAPTCHA bypass, posting, likes or follows. End of visible scroll does not claim complete comment coverage.

Session-backed content has unverified public visibility and is private by default in project-group memory until the user explicitly grants sharing. A public-looking URL alone does not establish permission to reuse authenticated content.

Cookies/tokens are never returned by session endpoints. Caller-provided cookies/proxies are not accepted. Source domains and private-network targets are checked; downloads and service workers are disabled. The process has no scheduler, no arbitrary shell endpoint, and no guarantee that a platform permits access.

The global Cookie must first be authorized locally with `BROWSER_COOKIE_OWNER_ID` set to the intended Need2Code account's ID, not a Xiaohongshu ID. The signed-in account can inspect its own ID via the existing `/api/auth/session`; do not post the response or credentials publicly. Set the binding in the sidecar environment/root `.env` and restart the sidecar. There is no browser-side claim/owner override endpoint. Missing binding or a different authenticated owner fails before browser launch/import; that account can still use manual login. The Next session → server-held local bearer → exact bound owner → hashed owner/source profile chain is the authorization boundary; profile separation alone is not authorization to copy a global credential. The local bearer and local environment are trusted server credentials, never given to frontend callers.

Xiaohongshu status returns only Boolean `configuredCookieAvailable`, `configuredCookieOwnerBound` and `configuredCookieReuseAllowed` configuration facets; it never returns the bound owner's ID. Presence is not validity. A request Cookie header does not preserve original expiry, HttpOnly or SameSite metadata; migration uses secure, same-site-lax scoped cookies without inventing expiry. Survival after a browser restart is not guaranteed. Existing matching cookies in this isolated profile may be replaced. Logout deletes this profile but leaves the configured environment value untouched; there is no automatic reimport. The user can explicitly reuse again or log in manually. Other users/sources and everyday browser profiles remain untouched. Session-backed content retains the existing private-by-default policy and is never silently injected into frozen public-only benchmarks.

Tests: `node --test sidecars/browser-scrape/security.test.mjs sidecars/browser-scrape/dom-policy.test.mjs sidecars/browser-scrape/configured-cookie.test.mjs` from the repository root; proxy tests: `node node_modules/vitest/vitest.mjs run 'src/app/api/research/sources/[sourceId]/session/route.test.ts'`. These use synthetic cookies and mock browser additions/probes, plus a loopback-only sidecar for rejection paths; they do not open a real browser or import real credentials. **Real Cookie reuse, manual login, expiry, re-login and restart recovery remain unverified until separately exercised by the user.**
