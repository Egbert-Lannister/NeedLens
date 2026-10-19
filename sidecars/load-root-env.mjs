import { readFileSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

/** Load repo .env without overriding the process. Browser opt-in matches Next's local priority. */
export function loadRootEnv({ includeLocal = false } = {}) {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const name of includeLocal ? [".env.local", ".env"] : [".env"]) {
  const envPath = resolve(here, "..", name);
  if (!existsSync(envPath)) continue;
  const text = readFileSync(envPath, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key === "XHS_COOKIE" || key === "XIAOHONGSHU_COOKIE") {
      while (val.startsWith('"') || val.startsWith("'")) val = val.slice(1);
      while (val.endsWith('"') || val.endsWith("'")) val = val.slice(0, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
  }
}
