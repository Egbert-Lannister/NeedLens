/**
 * Live probe for experimental site adapters vs GitHub-scraper options.
 *
 *   LIVE_SCRAPER_MATRIX=1 node scripts/probe-scraper-matrix.mjs
 *   # or
 *   LIVE_SCRAPER_MATRIX=1 npx vitest run src/lib/discovery/site-adapters/scraper-matrix-live.test.ts
 */
import { readFileSync } from "fs";
import path from "path";
import { spawnSync } from "child_process";

try {
  const raw = readFileSync(path.join(process.cwd(), ".env"), "utf8");
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.trim().startsWith("#")) continue;
    const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
} catch {
  // ignore
}

if (!process.env.GOOGLE_PLAY_PROXY && !process.env.HTTPS_PROXY) {
  process.env.GOOGLE_PLAY_PROXY = "http://127.0.0.1:7890";
}

process.env.LIVE_SCRAPER_MATRIX = "1";

const r = spawnSync(
  "npx",
  [
    "vitest",
    "run",
    "src/lib/discovery/site-adapters/scraper-matrix-live.test.ts",
    "--reporter=verbose",
  ],
  { cwd: process.cwd(), stdio: "inherit", shell: true, env: process.env }
);

process.exit(r.status ?? 1);
