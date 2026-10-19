import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const port = 20000 + Math.floor(Math.random() * 15000);
const token = randomBytes(32).toString("hex");
const base = `http://127.0.0.1:${port}`;
let child;
before(async () => {
  child = spawn(process.execPath, [fileURLToPath(new URL("./server.mjs", import.meta.url))], {
    env: { ...process.env, BROWSER_SIDECAR_PORT: String(port), BROWSER_SIDECAR_TOKEN: token, XHS_COOKIE: "synthetic-invalid-cookie-header", XIAOHONGSHU_COOKIE: "", BROWSER_COOKIE_OWNER_ID: "sidecar-test-never-import" },
    stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Sidecar startup timed out")), 10000);
    child.stdout.on("data", (data) => { if (String(data).includes("listening on loopback")) { clearTimeout(timeout); resolve(); } });
    child.on("error", (error) => { clearTimeout(timeout); reject(error); });
    child.on("exit", (code) => { if (code) { clearTimeout(timeout); reject(new Error(`Sidecar exited ${code}`)); } });
  });
});
after(() => child?.kill());
const request = (path, init = {}) => fetch(base + path, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers } });

test("rejects unauthenticated health requests", async () => {
  const res = await fetch(base + "/health");
  assert.equal(res.status, 401);
});
test("rejects browser-origin requests even with valid token", async () => {
  const res = await request("/health", { headers: { Origin: "https://evil.example" } });
  assert.equal(res.status, 401);
});
test("health exposes no secrets or profile paths", async () => {
  const res = await request("/health");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, service: "browser-scrape", version: 3 });
});
test("status is scoped and does not claim a valid login", async () => {
  const res = await request("/session/status?sourceId=zhihu&userId=sidecar-test-never-login");
  const data = await res.json();
  assert.equal(data.status, "needs_login");
  assert.equal(data.sessionPresent, false);
  assert.equal(Object.keys(data).some((key) => /cookie|token|path/i.test(key)), false);
});
test("denies a local/private scrape before browser launch", async () => {
  const res = await request("/fetch", { method: "POST", body: JSON.stringify({ sourceId: "zhihu", userId: "fixture", url: "http://127.0.0.1:1/" }) });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /Private/);
});
test("rejects unknown profile sources and traversal names", async () => {
  const res = await request("/session/status?sourceId=..%2F..&userId=fixture");
  assert.equal(res.status, 400);
});
test("Cookie reuse needs local authentication and explicit confirmation before browser launch", async () => {
  const body = JSON.stringify({ sourceId: "xiaohongshu", userId: "sidecar-test-never-import", confirmed: true });
  const unauthorized = await fetch(base + "/session/reuse_cookie", { method: "POST", body });
  assert.equal(unauthorized.status, 401);
  const missing = await request("/session/reuse_cookie", { method: "POST", body: JSON.stringify({ sourceId: "xiaohongshu", userId: "sidecar-test-never-import" }) });
  assert.equal(missing.status, 400);
  const invalid = await request("/session/reuse_cookie", { method: "POST", body });
  assert.equal(invalid.status, 400); assert.equal((await invalid.text()).includes("synthetic-invalid-cookie-header"), false);
});
test("XHS configuration Boolean is not authentication and status never imports it", async () => {
  const res = await request("/session/status?sourceId=xiaohongshu&userId=sidecar-test-never-import");
  const data = await res.json();
  assert.equal(data.configuredCookieAvailable, true); assert.equal(data.session, "needs_login");
  assert.equal(data.configuredCookieOwnerBound, true); assert.equal(data.configuredCookieReuseAllowed, true);
  assert.equal(data.sessionPresent, false); assert.equal(data.configuredCookieImported, undefined);
  assert.equal(JSON.stringify(data).includes("synthetic-invalid-cookie-header"), false);
});
test("global Cookie cannot be imported or claimed by a different authenticated proxy owner", async () => {
  const res = await request("/session/reuse_cookie", { method: "POST", body: JSON.stringify({ sourceId: "xiaohongshu", userId: "other-owner", confirmed: true }) });
  assert.equal(res.status, 400); assert.match((await res.json()).error, /not authorized/);
  const status = await request("/session/status?sourceId=xiaohongshu&userId=other-owner");
  const data = await status.json();
  assert.equal(data.configuredCookieReuseAllowed, false); assert.equal(data.sessionPresent, false);
  assert.equal(JSON.stringify(data).includes("sidecar-test-never-import"), false);
});
