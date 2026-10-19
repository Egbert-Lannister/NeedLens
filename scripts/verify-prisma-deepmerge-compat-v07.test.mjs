import assert from "node:assert/strict";
import test from "node:test";
import { isolatedEnvironment, comparablePackages } from "./verify-prisma-deepmerge-compat-v07.mjs";
test("isolated subprocess environment drops credentials and ambient execution overrides", () => {
  const env = isolatedEnvironment("X:/qa", { PATH: "system-path", DATABASE_URL: "private-db", SECRET: "hidden", NODE_OPTIONS: "--require malicious", NODE_PATH: "private", HTTPS_PROXY: "secret-proxy", NPM_TOKEN: "secret", PRISMA_SCHEMA_ENGINE_BINARY: "root-engine", SYSTEMROOT: "C:/Windows" });
  assert.equal(env.PATH, "system-path"); assert.equal(env.SECRET, undefined); assert.equal(env.NODE_OPTIONS, undefined);
  assert.equal(env.NODE_PATH, undefined); assert.equal(env.HTTPS_PROXY, undefined); assert.equal(env.NPM_TOKEN, undefined); assert.equal(env.PRISMA_SCHEMA_ENGINE_BINARY, undefined);
  assert(env.DATABASE_URL.includes("qa")); assert(!env.DATABASE_URL.includes("private"));
  assert.equal(env.NPM_CONFIG_IGNORE_SCRIPTS, "true");
});
test("comparison ignores only deepmerge and root metadata, not unrelated resolution changes", () => {
  const mk = version => ({ packages: { "": { name: "arm" }, "node_modules/deepmerge-ts": { version }, "node_modules/prisma": { version: "6.19.3", integrity: "known", resolved: "official" } } });
  assert.deepEqual(comparablePackages(mk("7.1.5")), comparablePackages(mk("8.0.2")));
  const drift = mk("8.0.2"); drift.packages["node_modules/prisma"].integrity = "other";
  assert.notDeepEqual(comparablePackages(mk("7.1.5")), comparablePackages(drift));
});
