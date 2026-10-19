/** Full application compatibility in a new allowlisted copy. Never changes root dependencies. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { cp, lstat, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT } from "./prepare-prisma-deepmerge-compat-v07.mjs";
import { isolatedEnvironment, comparablePackages } from "./verify-prisma-deepmerge-compat-v07.mjs";

const hash = data => createHash("sha256").update(data).digest("hex");
const json = async file => JSON.parse(await readFile(file, "utf8"));
const writeNew = (file, value) => writeFile(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
export const APP_FILES = ["package.json", "package-lock.json", "next.config.ts", "next-env.d.ts", "tsconfig.json", "vitest.config.ts", "eslint.config.mjs", "postcss.config.mjs"];
export function patchedPackage(source) {
  return { ...source, dependencies: { ...source.dependencies, undici: "7.29.1" }, overrides: { ...source.overrides, "@prisma/config@6.19.3": { "deepmerge-ts": "8.0.2" } } };
}
export function unrelatedPackages(lock) {
  return comparablePackages(lock).filter(([name]) => name !== "node_modules/undici");
}
async function treeHash(root) {
  const files = [];
  const walk = async (folder, prefix = "") => {
    for (const item of await readdir(folder, { withFileTypes: true })) {
      assert(!item.isSymbolicLink(), "Source link forbidden");
      const relative = `${prefix}${item.name}`, file = path.join(folder, item.name);
      if (item.isDirectory()) await walk(file, `${relative}/`);
      else files.push([relative, hash(await readFile(file))]);
    }
  };
  await walk(root, "src/"); return hash(JSON.stringify(files.sort((a, b) => a[0].localeCompare(b[0]))));
}
export const networkGuard = `
const net=require('node:net');
const allowed=new Set(['localhost','127.0.0.1','::1','fonts.googleapis.com','fonts.gstatic.com']);
const check=host=>{if(!allowed.has(String(host||'localhost').replace(/^\\[|\\]$/g,'')))throw Error('QA_REMOTE_NETWORK_FORBIDDEN:'+String(host));};
const connect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args){const a=Array.isArray(args[0])?args[0][0]:args[0];if(a&&typeof a==='object'){if(!a.path)check(a.host||a.hostname);}else if(typeof a==='number')check(args[1]);else if(typeof a==='string'&&!a.startsWith('\\\\\\\\.\\\\pipe\\\\'))throw Error('QA_UNEXPECTED_SOCKET_PATH');return connect.apply(this,args);};
const fetch=globalThis.fetch;if(fetch)globalThis.fetch=function(input,init){check(new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url).hostname);return fetch(input,init);};
`;
export async function verifyAppCopy({ label, sourceSha256, executeAuthorized = false }) {
  assert(executeAuthorized, "Explicit execution authorization required");
  assert(/^[a-z0-9][a-z0-9-]{0,63}$/.test(label || ""), "Invalid label");
  assert(/^[a-f0-9]{64}$/.test(sourceSha256 || ""), "Expected immutable source hash required");
  const experiment = path.join(ROOT, "prisma/backups/verification/prisma-deepmerge-compat-v07/prisma6-20261004-r3");
  assert((await json(path.join(experiment, "execution/summary.json"))).passed, "Minimal experiment must pass first");
  const home = path.dirname(experiment), folder = path.join(home, label), app = path.join(folder, "app");
  assert.equal((await realpath(home)).toLowerCase(), home.toLowerCase());
  assert.equal(await treeHash(path.join(ROOT, "src")), sourceSha256, "Source no longer matches requested freeze");
  await mkdir(folder); await mkdir(app);
  const protectedFiles = ["package.json", "package-lock.json", "node_modules/.package-lock.json"];
  const protectedHashes = Object.fromEntries(await Promise.all(protectedFiles.map(async file => [file, hash(await readFile(path.join(ROOT, file)))])));
  const checkProtected = async () => { for (const [file, expected] of Object.entries(protectedHashes)) assert.equal(hash(await readFile(path.join(ROOT, file))), expected, `Protected root file changed: ${file}`); };
  await mkdir(path.join(folder, "logs"));
  let step = 0; const records = [];
  const npmCli = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
  const baseEnv = { ...isolatedEnvironment(app), NEXT_TELEMETRY_DISABLED: "1", DEBUG: "false", NEXTAUTH_SECRET: "isolated-synthetic-build-only-not-a-real-secret", NEXTAUTH_URL: "http://localhost:32199" };
  const engineEnv = { PRISMA_SCHEMA_ENGINE_BINARY: path.join(app, "node_modules/@prisma/engines/schema-engine-windows.exe"), PRISMA_QUERY_ENGINE_LIBRARY: path.join(app, "node_modules/@prisma/engines/query_engine-windows.dll.node") };
  const run = async (args, { allowFailure = false, guarded = true, timeoutMs = 600_000 } = {}) => {
    const number = ++step, startedAt = new Date().toISOString();
    const result = await new Promise(resolve => {
      const env = { ...baseEnv, ...engineEnv, ...(guarded ? { NODE_OPTIONS: `--require=${JSON.stringify(path.join(app, "qa-network-guard.cjs"))}` } : {}) };
      const child = spawn(process.execPath, args, { cwd: app, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "", timedOut = false, spawnError;
      const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
      child.stdout.on("data", data => { stdout += data; }); child.stderr.on("data", data => { stderr += data; });
      child.on("error", error => { spawnError = error.message; });
      child.on("close", (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout, stderr, timedOut, spawnError }); });
    });
    const row = { number, args, guarded, startedAt, finishedAt: new Date().toISOString(), ...result }; records.push(row);
    await writeNew(path.join(folder, "logs", `${String(number).padStart(3, "0")}.json`), row);
    console.log(JSON.stringify({ step: number, command: args.slice(0, 2), exitCode: result.code, timedOut: result.timedOut }));
    assert(!result.timedOut && !result.spawnError, `Step ${number} process failed`);
    if (!allowFailure) assert.equal(result.code, 0, `Step ${number} failed; raw output retained`);
    return result;
  };
  let failure, finalAudit;
  try {
    for (const file of APP_FILES) await cp(path.join(ROOT, file), path.join(app, file), { errorOnExist: true, force: false });
    for (const directory of ["src", "public"]) await cp(path.join(ROOT, directory), path.join(app, directory), { recursive: true, errorOnExist: true, force: false });
    await mkdir(path.join(app, "prisma"));
    await cp(path.join(ROOT, "prisma/schema.prisma"), path.join(app, "prisma/schema.prisma"));
    await cp(path.join(ROOT, "prisma/migrations"), path.join(app, "prisma/migrations"), { recursive: true });
    assert.equal(await treeHash(path.join(app, "src")), sourceSha256, "Copied source mismatch");
    assert.equal(await treeHash(path.join(ROOT, "src")), sourceSha256, "Source changed while copying");
    await writeNew(path.join(folder, "source-copy.json"), { copiedAt: new Date().toISOString(), sourceSha256, noFurtherRootSourceReads: true });
    console.log(JSON.stringify({ stage: "source_copy_frozen", sourceSha256, rootSourceMayNowChange: true }));
    const originalPackage = await json(path.join(app, "package.json")), originalLock = await json(path.join(app, "package-lock.json"));
    await writeFile(path.join(app, "package.json"), JSON.stringify(patchedPackage(originalPackage), null, 2) + "\n");
    const modules = path.join(ROOT, "node_modules");
    await cp(modules, path.join(app, "node_modules"), { recursive: true, dereference: true, filter: async source => {
      const relative = path.relative(modules, source);
      if (relative.split(path.sep).some(part => [".cache", ".vite", ".vite-temp"].includes(part)) || /\.tmp\d+$/.test(relative)) return false;
      const st = await lstat(source);
      if (st.isSymbolicLink()) assert((await realpath(source)).toLowerCase().startsWith(`${modules.toLowerCase()}${path.sep}`), "Dependency link escapes copied tree");
      return true;
    } });
    for (const dir of ["tmp", "home", "npm-cache"]) await mkdir(path.join(app, dir));
    await cp(path.join(experiment, "patched/npm-cache"), path.join(app, "npm-cache"), { recursive: true });
    await writeFile(path.join(app, "empty.npmrc"), "", { flag: "wx" }); await writeFile(path.join(app, "empty-global.npmrc"), "", { flag: "wx" });
    await writeFile(path.join(app, "qa-network-guard.cjs"), networkGuard, { flag: "wx" });
    await writeNew(path.join(folder, "freeze.json"), { sourceSha256, protectedHashes, copied: [...APP_FILES, "src", "public", "prisma/schema.prisma", "prisma/migrations", "node_modules (independent files, not linked)"], excluded: [".env*", ".git", "business and research databases", "browser profiles", "prior artifacts"], changes: { deepmerge: "8.0.2 scoped only under @prisma/config@6.19.3", undici: "7.29.1 exact compatible security patch" } });
    await run([npmCli, "install", "--ignore-scripts", "--no-audit", "--no-fund", "--registry=https://registry.npmjs.org", "--offline=false", "--prefer-offline", "--fetch-retries=1", "--fetch-timeout=30000", "--maxsockets=4"], { guarded: false });
    const patchedLock = await json(path.join(app, "package-lock.json"));
    assert.deepEqual(unrelatedPackages(patchedLock), unrelatedPackages(originalLock), "Unexpected dependency change beyond scoped deepmerge and direct undici");
    assert.equal(patchedLock.packages["node_modules/deepmerge-ts"].version, "8.0.2");
    assert.equal(patchedLock.packages["node_modules/undici"].version, "7.29.1");
    await run([path.join(app, "node_modules/prisma/build/index.js"), "generate", "--schema", path.join(app, "prisma/schema.prisma")]);
    await run([path.join(app, "node_modules/typescript/bin/tsc"), "--noEmit", "--pretty", "false"]);
    await run([path.join(app, "node_modules/vitest/vitest.mjs"), "run"]);
    await run([path.join(app, "node_modules/next/dist/bin/next"), "build"]);
    const audit = await run([npmCli, "audit", "--omit=dev", "--json", "--offline=false", "--registry=https://registry.npmjs.org"], { allowFailure: true, guarded: false, timeoutMs: 120_000 });
    try { finalAudit = JSON.parse(audit.stdout); } catch { finalAudit = null; }
    assert(finalAudit?.auditReportVersion === 2 && !finalAudit.error && finalAudit.metadata?.vulnerabilities, "Online application audit invalid");
    for (const name of ["deepmerge-ts", "@prisma/config", "prisma", "undici"]) assert(!finalAudit.vulnerabilities?.[name], `Advisory chain remains: ${name}`);
    assert.equal(await treeHash(path.join(app, "src")), sourceSha256, "Tests/build changed frozen source");
  } catch (error) { failure = { name: error.name, message: error.message }; }
  finally {
    await checkProtected();
    await writeNew(path.join(folder, "summary.json"), { checkedAt: new Date().toISOString(), sourceSha256, passed: !failure, failure, rootDependenciesUnchanged: true, rootOverrideApplied: false, networkScope: "No credential env; testing permits loopback plus Google font hosts needed by unchanged Next build; install/audit use official registry", finalAudit, steps: records.length });
    console.log(JSON.stringify({ passed: !failure, failure, steps: records.length, rootDependenciesUnchanged: true }));
  }
  assert(!failure, "Isolated full application verification not passed");
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  assert(args.length === 3 && args[0].startsWith("--label=") && args[1].startsWith("--source-sha256=") && args[2] === "--execute-authorized", "Use --label=<new-label> --source-sha256=<frozen-src-hash> --execute-authorized");
  await verifyAppCopy({ label: args[0].slice(8), sourceSha256: args[1].slice(16), executeAuthorized: true });
}
