/** One explicit local session operation. Records metadata only, never credentials or page bodies. */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
try {
  const args = process.argv.slice(2), action = args[0];
  if (!["health", "status", "reuse_cookie", "login"].includes(action) || args.length !== 1) throw Error("EXACT_OPERATION_REQUIRED");
  const env = parseEnv(await readFile(path.join(root, ".env.local"), "utf8"));
  if (env.BROWSER_SIDECAR_URL !== "http://127.0.0.1:8765" || env.BROWSER_SIDECAR_TOKEN?.length < 24 || !env.BROWSER_COOKIE_OWNER_ID) throw Error("LOCAL_OWNER_CONFIGURATION_REQUIRED");
  const endpoint = new URL(action === "health" ? "/health" : `/session/${action}`, env.BROWSER_SIDECAR_URL);
  const body = { sourceId: "xiaohongshu", userId: env.BROWSER_COOKIE_OWNER_ID, ...(action === "reuse_cookie" ? { confirmed: true } : {}) };
  if (action === "status") for (const [key, value] of Object.entries(body)) endpoint.searchParams.set(key, value);
  const startedAt = new Date().toISOString();
  const response = await fetch(endpoint, {
    method: ["health", "status"].includes(action) ? "GET" : "POST",
    headers: { Authorization: `Bearer ${env.BROWSER_SIDECAR_TOKEN}`, "Content-Type": "application/json" },
    ...(["health", "status"].includes(action) ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(45_000),
  });
  const raw = await response.json();
  const keys = ["ok", "sourceId", "status", "service", "session", "qualification", "target", "checkedAt", "sessionPresent", "loginOpen", "configuredCookieAvailable", "configuredCookieOwnerBound", "configuredCookieReuseAllowed", "configuredCookieImported", "message", "error", "observation"];
  const result = { action, startedAt, finishedAt: new Date().toISOString(), httpStatus: response.status,
    result: Object.fromEntries(keys.filter(key => Object.hasOwn(raw, key)).map(key => [key, raw[key]])),
    scope: "Owner-bound local browser session only; no model call, research DB write or public benchmark update. Login is distinct from target/replies acceptance." };
  const folder = path.join(root, "prisma/backups/verification/source-access-v07", `xhs-owner-${startedAt.replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`);
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, "result.json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ ...result, artifact: path.relative(root, path.join(folder, "result.json")) }));
  if (!response.ok) process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: /^[A-Z_]+$/.test(error.message || "") ? error.message : "OWNER_SESSION_PROBE_FAILED" })); process.exitCode = 1;
}
