import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

// Run the real loader body against an entirely synthetic filesystem/process.
// No test opens root dotenv files or reads any real credential environment value.
const code = readFileSync(new URL("../load-root-env.mjs", import.meta.url), "utf8")
  .replace(/^import .*;\r?\n/gm, "")
  .replace("export function loadRootEnv", "function loadRootEnv")
  .replaceAll("import.meta.url", "syntheticModuleUrl");
function run(includeLocal, initial = {}) {
  const folder = path.resolve("synthetic-fixture-does-not-exist"), reads = [];
  const files = new Map([
    [path.join(folder, ".env"), "BROWSER_COOKIE_OWNER_ID=old-synthetic-owner\nXHS_COOKIE=web_session=synthetic-only\nBROWSER_SIDECAR_TOKEN=old-synthetic-token\n"],
    [path.join(folder, ".env.local"), "BROWSER_COOKIE_OWNER_ID=bound-synthetic-owner\nBROWSER_SIDECAR_TOKEN=new-synthetic-token\n"],
  ]);
  const env = { ...initial };
  vm.runInNewContext(code + "\nloadRootEnv(input);", { input: { includeLocal }, process: { env }, syntheticModuleUrl: pathToFileURL(path.join(folder, "sidecars/load-root-env.mjs")).href, resolve: path.resolve, dirname: path.dirname, fileURLToPath, existsSync: file => files.has(file), readFileSync: file => { reads.push(path.basename(file)); assert(files.has(file)); return files.get(file); } });
  return { env, reads };
}
test("browser opt-in local binding wins without copying Cookie into local config", () => {
  const result = run(true);
  assert.deepEqual(result.reads, [".env.local", ".env"]);
  assert.equal(result.env.BROWSER_COOKIE_OWNER_ID, "bound-synthetic-owner");
  assert.equal(result.env.BROWSER_SIDECAR_TOKEN, "new-synthetic-token");
  assert.equal(result.env.XHS_COOKIE, "web_session=synthetic-only");
});
test("default loader ignores local browser binding; explicit process values retain priority", () => {
  const legacy = run(false);
  assert.deepEqual(legacy.reads, [".env"]); assert.equal(legacy.env.BROWSER_COOKIE_OWNER_ID, "old-synthetic-owner");
  const explicit = run(true, { BROWSER_COOKIE_OWNER_ID: "process-owner", XHS_COOKIE: "" });
  assert.equal(explicit.env.BROWSER_COOKIE_OWNER_ID, "process-owner"); assert.equal(explicit.env.XHS_COOKIE, "");
});
