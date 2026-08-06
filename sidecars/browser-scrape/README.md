# Browser scrape sidecar (Playwright + proxy)

For Cloudflare-heavy pages (G2 / Capterra / Chrome Web Store).  
Runs **outside** the Next.js process.

## Setup

```bash
cd sidecars/browser-scrape
npm install
# chromium downloads via postinstall

# Clash / local proxy example
set BROWSER_PROXY=http://127.0.0.1:7890
npm start
```

Default port: `8765`

## Need2Code `.env`

```env
BROWSER_SIDECAR_URL=http://127.0.0.1:8765
BROWSER_PROXY=http://127.0.0.1:7890
```

## API

- `GET /health`
- `POST /fetch` `{ "url": "...", "cookie"?: "...", "referer"?: "...", "waitMs"?: 2500, "proxy"?: "..." }`
