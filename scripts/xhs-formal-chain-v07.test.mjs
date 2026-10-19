import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT, ORIGIN, targetIdentity, localConfiguration, workerEnvironment, batchFolder } from "./xhs-formal-chain-v07.mjs";
const require = createRequire(import.meta.url);
const { allowedHttp, allowedFile, allowedSocket } = require("./xhs-formal-chain-v07.preload.cjs");
const target = "https://www.xiaohongshu.com/explore/1234567890abcdef12345678?xsec_token=synthetic-private-query";
const folder = path.join(ROOT, "prisma/backups/verification/xhs-formal-chain-v07/synthetic-contract");

test("target registration accepts one exact note and exposes no share query", () => {
  const identity = targetIdentity(target);
  assert.equal(identity.canonicalUrl, target.split("?")[0]);
  assert.equal(identity.originalUrlSha256.length, 64);
  assert.equal(identity.signedQueryPresent, true);
  assert.equal(JSON.stringify(identity).includes("synthetic-private-query"), false);
  for (const bad of ["https://www.xiaohongshu.com/explore", target.replace("https:", "http:"), target.replace("www.xiaohongshu.com", "evil.invalid"), target.replace("https://", "https://owner:password@"), target.replace(".com/", ".com:8765/")]) assert.throws(() => targetIdentity(bad));
});
test("only explicit owner/token are selected from a synthetic local config", () => {
  const configuration = localConfiguration("BROWSER_COOKIE_OWNER_ID=synthetic-owner\nBROWSER_SIDECAR_TOKEN=synthetic-local-token-at-least-24\nXHS_COOKIE=must-not-inherit\nOPENAI_API_KEY=must-not-inherit\nDATABASE_URL=file:dev.db\n");
  assert.deepEqual(Object.keys(configuration).sort(), ["owner", "token"]);
  assert.equal(JSON.stringify(configuration).includes("must-not-inherit"), false);
  assert.throws(() => localConfiguration("BROWSER_COOKIE_OWNER_ID=x"));
});
test("worker environment never inherits ambient credentials, models, formal database or proxy", () => {
  const env = workerEnvironment({ folder, mode: "live", configuration: { owner: "synthetic-owner", token: "synthetic-local-token-at-least-24" }, target });
  assert.equal(env.BROWSER_SIDECAR_URL, ORIGIN);
  assert.equal(env.DATABASE_URL, `file:${path.join(folder, "engineering.db").replaceAll("\\", "/")}`);
  for (const name of ["OPENAI_API_KEY", "DEEPSEEK_API_KEY", "GITHUB_TOKEN", "TAVILY_API_KEY", "FIRECRAWL_API_KEY", "XHS_COOKIE", "XIAOHONGSHU_COOKIE", "HTTP_PROXY", "HTTPS_PROXY", "NODE_PATH"]) assert.equal(env[name], undefined);
  const prepared = workerEnvironment({ folder, mode: "prepare" });
  assert.equal(prepared.BROWSER_SIDECAR_TOKEN, undefined);
  assert.equal(prepared.BROWSER_COOKIE_OWNER_ID, undefined);
  assert.equal(prepared.N2C_XHS_FORMAL_TARGET, undefined);
  assert.throws(() => workerEnvironment({ folder, mode: "live", batches: 100 }));
});
test("filesystem policy denies all dotenv, browser profiles and any other SQLite", () => {
  assert.equal(allowedFile(path.join(folder, "engineering.db"), folder), true);
  assert.equal(allowedFile(path.join(folder, "engineering.db-wal"), folder), true);
  for (const file of [path.join(ROOT, ".env"), path.join(ROOT, ".env.local"), path.join(ROOT, "prisma/dev.db"), path.join(ROOT, "prisma/dev.db-journal"), path.join(ROOT, "sidecars/browser-scrape/.profiles/example/Preferences"), path.join(folder, "other.db")]) assert.equal(allowedFile(file, folder), false);
});
test("network policy allows only the fixed local POST collect in live mode", () => {
  assert.equal(allowedHttp(`${ORIGIN}/collect`, "POST", "live"), true);
  for (const mode of ["prepare", "synthetic"]) assert.equal(allowedHttp(`${ORIGIN}/collect`, "POST", mode), false);
  for (const url of [`${ORIGIN}/collect?target=x`, `${ORIGIN}/fetch`, `${ORIGIN}/session/reuse_cookie`, "http://127.0.0.1:8766/collect", "http://localhost:8765/collect", "https://sytokens.cn/v1", target]) assert.equal(allowedHttp(url, "POST", "live"), false);
  assert.equal(allowedHttp(`${ORIGIN}/collect`, "GET", "live"), false);
  assert.equal(allowedSocket([{ host: "127.0.0.1", port: 8765 }], "live"), true);
  assert.equal(allowedSocket([{ host: "127.0.0.1", port: 8766 }], "live"), false);
  assert.equal(allowedSocket([{ host: "127.0.0.1", port: 8765 }], "synthetic"), false);
  assert.equal(allowedSocket([{ host: "8.8.8.8", port: 443 }], "live"), false);
});
test("batch paths cannot escape the ignored acceptance directory", () => {
  assert.equal(batchFolder("synthetic-contract"), folder);
  for (const value of ["../dev", "x/y", "x\\y", "", "C:/temp"]) assert.throws(() => batchFolder(value));
});
test("worker retains real production executor and request journal, only DB/model are mocked", () => {
  const worker = readFileSync(new URL("./xhs-formal-chain-v07.worker.test.ts", import.meta.url), "utf8");
  const imports = [...worker.matchAll(/vi\.mock\("([^"]+)"/g)].map(match => match[1]).sort();
  assert.deepEqual(imports, ["@/lib/ai/provider", "@/lib/db"]);
  assert.match(worker, /researchMutation\(beforeRun, owner, "advance"/);
  assert.match(worker, /advanceResearchRun\(runId\)/);
  assert.match(worker, /XHS_DUPLICATE_REQUEST_CHANGED_STATE/);
  assert.match(worker, /XHS_CHECKPOINT_NOT_ATOMICALLY_PERSISTED/);
  assert.match(worker, /ENGINEERING_SEED_NOT_USER_PLAN_APPROVAL/);
  assert.match(worker, /actualBodyAndReplyObserved: mode === "live"/);
  assert.doesNotMatch(worker, /loadEnvConfig|loadRootEnv|dev\.db|\.env\.local/);
});
