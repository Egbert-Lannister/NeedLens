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
```

## API

All requests require `Authorization: Bearer <BROWSER_SIDECAR_TOKEN>`. Browser-origin requests are denied; use the authenticated Next.js proxy, which supplies the current user ID.

- `GET /health`
- `POST /session/login` `{ "sourceId": "zhihu", "userId": "..." }`: opens a visible isolated browser for the user to log in manually. No automated challenge solving.
- `GET /session/status?sourceId=zhihu&userId=...`: reports `profilePresent`, `sessionPresent`, `loginOpen`, and `status`. Profile presence means `unverified`, not a verified login.
- `POST /session/logout` `{ "sourceId": "zhihu", "userId": "..." }`: closes and deletes only that isolated profile.
- `POST /fetch` `{ "url": "...", "sourceId": "zhihu", "userId": "...", "waitMs": 1500 }`: bounded public-page extraction with the profile. Legacy requests without user ID use a fresh cookie-free browser.

Cookies/tokens are never returned by session endpoints. Caller-provided cookies/proxies are not accepted. Source domains and private-network targets are checked; downloads and service workers are disabled. The process has no scheduler, no arbitrary shell endpoint, and no guarantee that a platform permits access.

Tests: `node --test sidecars/browser-scrape/security.test.mjs` from the repository root. These test local authentication and boundaries without opening a login window.
