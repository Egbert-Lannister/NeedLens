import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, mkdir, writeFile, rm, link, symlink, readdir } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import vm from "node:vm";
import path from "node:path";
import os from "node:os";
import { ROOT } from "./current-agent-acceptance-v07.mjs";
import { TESTED_CANDIDATE } from "./comparison-v3-runtime-v07.mjs";
import { v3InstallArguments, v3InstallEnvironment, verificationCommands, assertOfficialLockHosts, runVerificationProcess, confirmDependencyResolution, inspectBuildTraces, preloadOption, assertCacheSourceSelection, assertCacheRelative, cacheInventory, copyVerifiedNpmCache } from "./comparison-v3-install-v07.mjs";
test("installer requires separate install authorization and runtime/npm pins; no arms, keys or resume", () => {
  const args = ["--install-verify-v3", "--execute-install-authorized", "--batch=fresh-comparison-20261004-r1", "--expected-runtime-sha256=" + "a".repeat(64), "--expected-npm-cli-sha256=" + "b".repeat(64)];
  assert.equal(v3InstallArguments(args).executeInstallAuthorized, true);
  for (const altered of [args.filter(a => a !== "--execute-install-authorized"), args.filter(a => !a.startsWith("--expected-npm-cli-")), [...args, "--api-key=secret"], [...args, "--prepare-arm"], [...args, "--resume"], args.map(a => a.startsWith("--batch=") ? "--batch=current-production-20261004-r5" : a)]) assert.throws(() => v3InstallArguments(altered));
});
test("installer environment strips all inherited secrets, databases, proxies, npm authentication and Node hooks", () => {
  const runtime = path.join(ROOT, "synthetic-not-created"), env = v3InstallEnvironment(runtime, { PATH: "system-path", SYSTEMROOT: "C:\\Windows", OPENAI_API_KEY: "secret", GITHUB_TOKEN: "secret", DATABASE_URL: "file:private.db", NODE_OPTIONS: "--require=malicious.js", NODE_PATH: "other", NPM_TOKEN: "secret", NPM_CONFIG_USERCONFIG: "private.npmrc", HTTP_PROXY: "http://proxy" });
  assert.equal(env.PATH, "system-path");
  for (const key of ["OPENAI_API_KEY", "GITHUB_TOKEN", "DATABASE_URL", "NODE_OPTIONS", "NODE_PATH", "NPM_TOKEN", "HTTP_PROXY"]) assert(!Object.hasOwn(env, key));
  for (const key of ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "NPM_CONFIG_CACHE", "NPM_CONFIG_USERCONFIG", "NPM_CONFIG_GLOBALCONFIG"]) assert(env[key].startsWith(path.join(runtime, "verification-sandbox") + path.sep));
  assert.equal(env.NPM_CONFIG_REGISTRY, "https://registry.npmjs.org"); assert.equal(env.NPM_CONFIG_IGNORE_SCRIPTS, "true");
});
test("candidate retrieval accepts only real locked official hosts and rejects foreign or credential URLs", async () => {
  const lock = JSON.parse(await readFile(path.join(ROOT, TESTED_CANDIDATE, "package-lock.json"), "utf8")); assert.doesNotThrow(() => assertOfficialLockHosts(lock));
  for (const resolved of ["http://registry.npmjs.org/test", "https://evil.invalid/x", "https://secret@registry.npmjs.org/x", "file:../root", "https://registry.npmjs.org:8080/x"]) assert.throws(() => assertOfficialLockHosts({ packages: { x: { resolved, integrity: "sha512-synthetic" } } }));
  assert.throws(() => assertOfficialLockHosts({ packages: { x: { resolved: "https://registry.npmjs.org/x", integrity: "sha1-old" } } }));
});
test("commands use independent ci/client/build and never update the lock or create/migrate a research DB", () => {
  const runtime = path.join(ROOT, "synthetic-not-created"), source = path.join(runtime, "source"), commands = verificationCommands(source, runtime, "npm-cli.js");
  assert.deepEqual(commands.map(c => c.name), ["ownNpmCi", "prismaEngines", "ownPrismaGenerated", "onlineProductionAudit", "nativeGuardSmoke", "typecheck", "regression", "build"]);
  assert.equal(commands[0].args[1], "ci"); assert(commands[0].args.includes("--ignore-scripts"));
  assert(commands.every(c => !c.args.includes("migrate") && !c.args.includes("db") && !c.args.includes("update") && !c.args.includes("--force")));
  for (const c of commands.filter(c => !["ownNpmCi", "onlineProductionAudit"].includes(c.name))) assert(c.args[0].startsWith(source + path.sep));
});
test("frozen network guard denies research/private traffic and limits each install/build phase", async () => {
  const code = await readFile(path.join(ROOT, "scripts/comparison-v3-network-guard-v07.cjs"), "utf8");
  function guard(mode) {
    const rows = [], sent = [];
    class Socket { connect(...args) { sent.push(args); return this; } }
    const sandbox = { require: name => name === "node:net" ? { Socket } : { appendFileSync: (_file, text) => rows.push(JSON.parse(text)) }, process: { env: { N2C_VERIFICATION_NETWORK: mode, N2C_VERIFICATION_NETWORK_LOG: "synthetic-memory-only" } }, URL, fetch: async () => ({ offline: true }), Date, Set, Error };
    vm.runInNewContext(code, sandbox); return { connect: (host, port = 443) => new Socket().connect({ host, port }), rows, sent };
  }
  for (const [mode, host] of [["install", "registry.npmjs.org"], ["install", "cdn.sheetjs.com"], ["audit", "registry.npmjs.org"], ["prisma-engines", "binaries.prisma.sh"], ["build", "fonts.googleapis.com"], ["test", "localhost"]]) assert.doesNotThrow(() => guard(mode).connect(host, host === "localhost" ? 32199 : 443));
  for (const [mode, host] of [["install", "sytokens.cn"], ["install", "api.github.com"], ["install", "169.254.169.254"], ["audit", "cdn.sheetjs.com"], ["offline", "registry.npmjs.org"], ["offline", "localhost"], ["build", "api.deepseek.com"], ["prisma-engines", "registry.npmjs.org"]]) { const g = guard(mode); assert.throws(() => g.connect(host), /V3_VERIFICATION_NETWORK_FORBIDDEN/); assert.equal(g.sent.length, 0); assert.equal(g.rows[0].permitted, false); }
});
test("verification process preserves actual failure output and spawn failure through an offline child seam", async () => {
  const source = ROOT, command = { name: "synthetic", network: "offline", args: ["never-spawned.js"], timeoutMs: 1000 };
  const spawnProcess = () => {
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 123; child.kill = () => {};
    queueMicrotask(() => { child.stdout.emit("data", Buffer.from("synthetic stdout")); child.stderr.emit("data", Buffer.from("synthetic stderr")); child.emit("close", 17, null); }); return child;
  };
  const row = await runVerificationProcess({ source, command, env: {}, logFile: path.join(ROOT, "prisma/backups/verification/nonexistent-synthetic-v3-network-log.jsonl"), spawnProcess });
  assert.equal(row.exitCode, 17); assert.equal(row.stdout, "synthetic stdout"); assert.equal(row.stderr, "synthetic stderr"); assert.equal(row.pid, 123); assert.equal(row.networkEvents.length, 0);
  const failed = await runVerificationProcess({ source, command, env: {}, logFile: path.join(ROOT, "prisma/backups/verification/nonexistent-synthetic-v3-network-log.jsonl"), spawnProcess: () => { throw Error("denied"); } });
  assert.equal(failed.spawnError, "V3_VERIFICATION_SPAWN_FAILED"); assert.equal(failed.exitCode, null);
});
test("actual candidate resolution and existing QA tracing are checked read-only, not claimed as fresh-runtime verification", async () => {
  const candidate = path.join(ROOT, TESTED_CANDIDATE); await confirmDependencyResolution(candidate);
  const traces = await inspectBuildTraces(candidate); assert.equal(traces.passed, true); assert(traces.entries > 100);
});
test("timeout records uncertain descendants rather than claiming all child work stopped", async () => {
  const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 321; child.kill = () => child.emit("close", null, "SIGTERM");
  const row = await runVerificationProcess({ source: ROOT, command: { name: "synthetic-timeout", network: "offline", args: ["never-spawned.js"], timeoutMs: 1 }, env: {}, logFile: path.join(ROOT, "prisma/backups/verification/nonexistent-synthetic-v3-network-log.jsonl"), spawnProcess: () => child });
  assert.equal(row.timedOut, true); assert.equal(row.descendantState, "unknown_after_termination"); assert.equal(row.exitCode, null);
});
test("real local Node preload resolves the forward-slash quoted guard with no network or database work", () => {
  const guard = path.join(ROOT, "scripts/comparison-v3-network-guard-v07.cjs"), option = preloadOption(guard);
  assert(!option.includes("\\"));
  const system = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP)$/i.test(key)));
  const code = "const loaded=Object.keys(require.cache).some(p=>p.endsWith('comparison-v3-network-guard-v07.cjs'));if(!loaded)throw Error('GUARD_NOT_PRELOADED');process.stdout.write(JSON.stringify({guardPreloaded:loaded,networkCalls:0,databaseWrites:0}));";
  const stdout = execFileSync(process.execPath, ["-e", code], { cwd: ROOT, env: { ...system, NODE_OPTIONS: option, N2C_VERIFICATION_NETWORK: "offline", N2C_VERIFICATION_NETWORK_LOG: path.join(ROOT, "prisma/backups/verification/nonexistent-preload-smoke-network-log.jsonl") }, windowsHide: true, encoding: "utf8", timeout: 10_000 });
  assert.deepEqual(JSON.parse(stdout), { guardPreloaded: true, networkCalls: 0, databaseWrites: 0 });
});

test("cache CLI is optional and demands a different fixed batch plus both successful-runtime pins", () => {
  const base = ["--install-verify-v3", "--execute-install-authorized", "--batch=fresh-comparison-20261004-r2", "--expected-runtime-sha256=" + "a".repeat(64), "--expected-npm-cli-sha256=" + "b".repeat(64)];
  const cache = ["--cache-from-batch=fresh-comparison-20261004-r1", "--expected-cache-runtime-sha256=" + "c".repeat(64), "--expected-cache-seal-sha256=" + "d".repeat(64)];
  assert(!Object.hasOwn(v3InstallArguments(base), "cacheSource"));
  assert.equal(v3InstallArguments([...base, ...cache]).cacheSource.batch, "fresh-comparison-20261004-r1");
  for (const fragment of [[cache[0]], cache.slice(0, 2), cache.slice(1)]) assert.throws(() => v3InstallArguments([...base, ...fragment]));
  assert.throws(() => v3InstallArguments([...base, ...cache.map(s => s.replace("20261004-r1", "20261004-r2"))]));
  assert.throws(() => assertCacheSourceSelection({ batch: "../user-cache", runtimeManifestSha256: "c".repeat(64), verificationSealSha256: "d".repeat(64) }, "fresh-comparison-20261004-r2"));
});

async function cacheFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "n2c-v3-cache-copy-"));
  t.after(async () => { const target = path.resolve(root); assert(target.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(target).startsWith("n2c-v3-cache-copy-")); await rm(target, { recursive: true, force: true }); });
  const home = path.join(root, "prisma/backups/verification/bench-v07"), prior = path.join(home, "fresh-comparison-20261004-r1/v3-runtime"), target = path.join(home, "fresh-comparison-20261004-r2/v3-runtime");
  const from = path.join(prior, "verification-sandbox/npm-cache/_cacache"), toParent = path.join(target, "verification-sandbox/npm-cache");
  await mkdir(path.join(from, "content-v2/sha512/aa"), { recursive: true }); await mkdir(toParent, { recursive: true });
  await writeFile(path.join(from, "content-v2/sha512/aa/synthetic"), "Synthetic download bytes only; not an installed package");
  await mkdir(path.join(from, "index-v5")); await writeFile(path.join(from, "index-v5/synthetic"), "Synthetic index fixture");
  await mkdir(path.join(prior, "verification/released-verification-lock"), { recursive: true });
  const cacheSource = { batch: "fresh-comparison-20261004-r1", runtimeManifestSha256: "c".repeat(64), verificationSealSha256: "d".repeat(64) };
  await writeFile(path.join(prior, "verification/released-verification-lock/owner.json"), JSON.stringify({ pid: 12345, runtimeManifestSha256: cacheSource.runtimeManifestSha256 }));
  await writeFile(path.join(prior, "verification/seal.json"), JSON.stringify({ checks: { synthetic: { record: "synthetic.json" } } }));
  await writeFile(path.join(prior, "verification/synthetic.json"), JSON.stringify({ pid: 12346 }));
  // Deliberately outside _cacache: neither these bytes nor filenames may enter the record/copy.
  await mkdir(path.join(prior, "verification-sandbox/npm-cache/_logs")); await writeFile(path.join(prior, "verification-sandbox/npm-cache/_logs/private-log"), "DO_NOT_COPY_LOG");
  await writeFile(path.join(prior, "verification-sandbox/empty.npmrc"), "DO_NOT_COPY_CONFIG");
  let verified = 0;
  const verify = async (runtime, manifestHash, sealHash) => { verified++; assert.equal(runtime, prior); assert.equal(manifestHash, cacheSource.runtimeManifestSha256); assert.equal(sealHash, cacheSource.verificationSealSha256); return { manifest: { workspaceRoot: root, batch: cacheSource.batch }, source: path.join(prior, "source") }; };
  return { root, prior, target, from, toParent, cacheSource, verify, verified: () => verified, options: { workspaceRoot: root, targetRuntime: target, targetBatch: "fresh-comparison-20261004-r2", cacheSource } };
}
test("copies only cacache into an independent directory and records path/hash/size, never bodies or old success", async t => {
  const f = await cacheFixture(t), before = await cacheInventory(f.from);
  const record = await copyVerifiedNpmCache(f.options, { verify: f.verify, alive: () => false });
  assert.equal(f.verified(), 2); assert.equal(record.inventorySha256, before.inventorySha256);
  assert.equal((await cacheInventory(f.from)).inventorySha256, before.inventorySha256);
  assert.equal((await cacheInventory(path.join(f.toParent, "_cacache"))).inventorySha256, before.inventorySha256);
  assert.deepEqual(await readdir(f.toParent), ["_cacache"]);
  assert.equal(record.inheritedVerification, false); assert.equal(record.installedTreeCopied, false); assert.equal(record.sharedWritableCache, false);
  assert(!JSON.stringify(record).includes("Synthetic download bytes")); assert(!JSON.stringify(record).includes("DO_NOT_COPY"));
  await writeFile(path.join(f.toParent, "_cacache/index-v5/synthetic"), "new independent npm write");
  assert.equal((await cacheInventory(f.from)).inventorySha256, before.inventorySha256);
});
test("incomplete predecessor and live previous processes refuse before destination creation", async t => {
  const f = await cacheFixture(t);
  await assert.rejects(() => copyVerifiedNpmCache(f.options, { verify: async () => { throw Error("V3_FINAL_VERIFICATION_NOT_RELEASED_OR_FAILED"); }, alive: () => false }), /NOT_RELEASED/);
  assert.deepEqual(await readdir(f.toParent), []);
  await assert.rejects(() => copyVerifiedNpmCache(f.options, { verify: f.verify, alive: () => true }), /EXECUTOR_ALIVE/);
  assert.deepEqual(await readdir(f.toParent), []);
  // Default production verifier also rejects this synthetic record; the injected verifier is only a copy-unit seam.
  await assert.rejects(() => copyVerifiedNpmCache(f.options));
});
test("existing target, unsafe relative paths and sensitive filenames are rejected", async t => {
  for (const name of ["../escape", "C:/global-cache", "content\\escape", "/absolute", "a//b", "a/.env.local", "x/research.db", "x/.npmrc"]) assert.throws(() => assertCacheRelative(name));
  const f = await cacheFixture(t); await mkdir(path.join(f.toParent, "_cacache"));
  await assert.rejects(() => copyVerifiedNpmCache(f.options, { verify: f.verify, alive: () => false }), /TARGET_MUST_BE_EMPTY/);
});
test("hard-linked cache content is never copied", async t => {
  const f = await cacheFixture(t); await link(path.join(f.from, "index-v5/synthetic"), path.join(f.from, "index-v5/second-hardlink"));
  await assert.rejects(() => copyVerifiedNpmCache(f.options, { verify: f.verify, alive: () => false }), /SINGLE_LINK/);
  assert.deepEqual(await readdir(f.toParent), []);
});
test("cache directory junction/symlink is refused before reading its outside content", async t => {
  const f = await cacheFixture(t), outside = path.join(f.root, "outside-cache"); await mkdir(outside);
  try { await symlink(outside, path.join(f.from, "linked"), process.platform === "win32" ? "junction" : "dir"); }
  catch (error) { if (["EPERM", "EACCES"].includes(error.code)) { t.skip("OS denied creating a synthetic link; not a link-rejection pass"); return; } throw error; }
  await assert.rejects(() => copyVerifiedNpmCache(f.options, { verify: f.verify, alive: () => false }), /LINK_OR_PATH_ESCAPE/);
  assert.deepEqual(await readdir(f.toParent), []);
});
test("changed source after copy/final closure verification is detected and partial copy retained", async t => {
  const f = await cacheFixture(t); let count = 0;
  const verify = async (...args) => { const result = await f.verify(...args); if (++count === 2) await writeFile(path.join(f.from, "index-v5/synthetic"), "Concurrent source mutation"); return result; };
  await assert.rejects(() => copyVerifiedNpmCache(f.options, { verify, alive: () => false }), /SOURCE_CHANGED_AFTER_VERIFICATION/);
  assert.deepEqual(await readdir(f.toParent), ["_cacache"]);
});
