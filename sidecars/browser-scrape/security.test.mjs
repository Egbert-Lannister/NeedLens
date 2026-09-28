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
    env: { ...process.env, BROWSER_SIDECAR_PORT: String(port), BROWSER_SIDECAR_TOKEN: token },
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
  assert.deepEqual(await res.json(), { ok: true, service: "browser-scrape", version: 2 });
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
