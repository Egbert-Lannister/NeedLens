import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { safeTarget } from "../public-target.mjs";

const port = 35000 + Math.floor(Math.random() * 10000);
const token = randomBytes(32).toString("hex");
const base = `http://127.0.0.1:${port}`;
let child;
before(async () => {
  child = spawn(process.execPath, [fileURLToPath(new URL("./server.mjs", import.meta.url))], {
    env: { ...process.env, PORT: String(port), XHS_SIDECAR_TOKEN: token, XHS_COOKIE: "", XIAOHONGSHU_COOKIE: "", XHS_EXTRACT_CMD: "", BROWSER_COOKIE_OWNER_ID: "synthetic-owner" },
    stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Sidecar startup timed out")), 10000);
    child.stdout.on("data", (data) => { if (String(data).includes("token required")) { clearTimeout(timeout); resolve(); } });
    child.on("error", (error) => { clearTimeout(timeout); reject(error); });
    child.on("exit", (code) => { if (code) { clearTimeout(timeout); reject(new Error(`Sidecar exited ${code}`)); } });
  });
});
after(() => child?.kill());
const request = (path, init = {}) => fetch(base + path, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers } });

test("XHS service denies unauthenticated and browser-origin calls", async () => {
  assert.equal((await fetch(base + "/health")).status, 401);
  assert.equal((await request("/health", { headers: { Origin: "https://evil.example" } })).status, 401);
});
test("XHS health exposes readiness booleans, never a cookie or bearer token", async () => {
  const response = await request("/health");
  const data = await response.json();
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(data.modes, { extract_cmd: false, playwright_cookie: false });
  assert.equal(JSON.stringify(data).includes(token), false);
});
test("rejects unrelated, private, and feed-only URLs before launching a browser", async () => {
  for (const url of ["http://127.0.0.1:1/", "https://evilxiaohongshu.com/explore/0123456789abcdef01234567", "https://www.xiaohongshu.com/explore"]) {
    const response = await request("/extract", { method: "POST", body: JSON.stringify({ url, userId: "synthetic-owner" }) });
    assert.equal(response.status, 500);
    assert.equal((await response.json()).ok, false);
  }
});
test("a missing login/configuration fails instead of substituting another note", async () => {
  const response = await request("/extract", { method: "POST", body: JSON.stringify({ url: "https://www.xiaohongshu.com/explore/0123456789abcdef01234567", userId: "synthetic-owner" }) });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { ok: false, error: "XHS extraction failed; verify the original note URL, local login and extractor configuration" });
});
test("legacy extractor rejects absent or different owners before collection", async () => {
  for (const userId of [undefined, "other-owner"]) {
    const response = await request("/extract", { method: "POST", body: JSON.stringify({ url: "https://www.xiaohongshu.com/explore/0123456789abcdef01234567", userId }) });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { ok: false, error: "Configured Xiaohongshu credentials are not authorized for this account" });
  }
});
test("shared browser target guard rejects local/metadata/benchmark destinations", async () => {
  for (const url of ["http://localhost/", "http://127.0.0.1/", "http://169.254.169.254/", "http://198.18.0.1/", "file:///secret"]) await assert.rejects(() => safeTarget(url));
});
