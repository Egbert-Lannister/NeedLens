/** Explicit isolated candidate install/verification. Does not create or run any research arm. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createReadStream, constants } from "node:fs";
import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROOT, ensure, fileHash, sha, writeNew, safeFailure } from "./current-agent-acceptance-v07.mjs";
import { inspectBaselineDependencies, assertInstalledLock } from "./prepare-baseline-comparison-v07.mjs";
import { SECURITY_DELTA, verifyV3FrozenSource, assertV3VerificationRecord, assertV3VerificationSeal, verifyV3Runtime } from "./comparison-v3-runtime-v07.mjs";
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const json = async file => JSON.parse(await readFile(file, "utf8"));
const exists = async file => stat(file).then(() => true).catch(e => { if (e.code === "ENOENT") return false; throw e; });
const exact = async file => { ensure((await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase(), "V3_INSTALL_PATH_ALIAS"); return file; };
const PROTECTED = ["package.json", "package-lock.json", "node_modules/.package-lock.json", "next.config.ts"];
export function v3InstallArguments(args) {
  const values = {}, flags = new Set();
  for (const arg of args) {
    const m = /^--([a-z0-9-]+)(?:=(.*))?$/.exec(arg); ensure(m && !flags.has(m[1]), "V3_INSTALL_ARGUMENT_INVALID"); flags.add(m[1]);
    if (["install-verify-v3", "execute-install-authorized"].includes(m[1])) ensure(m[2] === undefined, "V3_INSTALL_FLAG_VALUE");
    else { ensure(["batch", "expected-runtime-sha256", "expected-npm-cli-sha256", "cache-from-batch", "expected-cache-runtime-sha256", "expected-cache-seal-sha256"].includes(m[1]) && m[2], "V3_INSTALL_ARGUMENT_NOT_ALLOWED"); values[m[1]] = m[2]; }
  }
  ensure(flags.has("install-verify-v3") && flags.has("execute-install-authorized") && /^fresh-comparison-\d{8}-r[1-9]\d*$/.test(values.batch || "") && hash(values["expected-runtime-sha256"]) && hash(values["expected-npm-cli-sha256"]), "V3_EXPLICIT_INSTALL_AUTHORIZATION_AND_PINS_REQUIRED");
  const cacheKeys = ["cache-from-batch", "expected-cache-runtime-sha256", "expected-cache-seal-sha256"];
  const cacheSource = cacheKeys.some(key => flags.has(key)) ? { batch: values[cacheKeys[0]], runtimeManifestSha256: values[cacheKeys[1]], verificationSealSha256: values[cacheKeys[2]] } : undefined;
  if (cacheSource) assertCacheSourceSelection(cacheSource, values.batch);
  return { batch: values.batch, runtimeManifestSha256: values["expected-runtime-sha256"], npmCliSha256: values["expected-npm-cli-sha256"], executeInstallAuthorized: true, ...(cacheSource ? { cacheSource } : {}) };
}

export function assertCacheSourceSelection(cacheSource, targetBatch) {
  ensure(/^fresh-comparison-\d{8}-r[1-9]\d*$/.test(cacheSource?.batch || "") && cacheSource.batch !== targetBatch && hash(cacheSource.runtimeManifestSha256) && hash(cacheSource.verificationSealSha256), "V3_CACHE_EXPLICIT_OTHER_RUNTIME_PINS_REQUIRED");
}
const cacheAlive = pid => { ensure(Number.isSafeInteger(pid) && pid > 0, "V3_CACHE_REGISTERED_PID_REQUIRED"); try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };
const present = async file => lstat(file).then(() => true).catch(error => { if (error.code === "ENOENT") return false; throw error; });
const cacheExact = async file => { const entry = await lstat(file); ensure(!entry.isSymbolicLink() && (await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase(), "V3_CACHE_LINK_OR_PATH_ESCAPE"); return entry; };
export function assertCacheRelative(relative) {
  ensure(typeof relative === "string" && relative.length > 0 && !relative.includes("\\") && relative.split("/").every(part => /^[A-Za-z0-9_.-]+$/.test(part) && ![".", ".."].includes(part) && !/^\.env(?:\.|$)|^\.?npmrc$|\.db(?:-(?:wal|shm|journal))?$/i.test(part)), "V3_CACHE_RELATIVE_PATH_FORBIDDEN");
}
async function cacheFileHash(file) { const digest = createHash("sha256"); for await (const bytes of createReadStream(file)) digest.update(bytes); return digest.digest("hex"); }
/** The returned manifest contains relative paths, sizes and hashes only, never cache bodies. */
export async function cacheInventory(directory) {
  ensure((await cacheExact(directory)).isDirectory(), "V3_CACHE_DIRECTORY_REQUIRED");
  const files = []; let totalBytes = 0;
  async function walk(relative) {
    const folder = relative ? path.join(directory, relative) : directory; await cacheExact(folder);
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const name = relative ? relative + "/" + entry.name : entry.name; assertCacheRelative(name);
      const absolute = path.join(directory, name), before = await cacheExact(absolute);
      if (before.isDirectory()) await walk(name);
      else {
        ensure(before.isFile() && before.nlink === 1 && before.size <= 1024 ** 3, "V3_CACHE_REGULAR_SINGLE_LINK_FILE_REQUIRED");
        totalBytes += before.size; ensure(files.length < 100_000 && totalBytes <= 5 * 1024 ** 3, "V3_CACHE_COPY_SIZE_LIMIT");
        const sha256 = await cacheFileHash(absolute), after = await cacheExact(absolute);
        ensure(after.isFile() && after.nlink === 1 && before.size === after.size && before.mtimeMs === after.mtimeMs && before.ino === after.ino, "V3_CACHE_CHANGED_DURING_HASH");
        files.push({ path: name, bytes: before.size, sha256 });
      }
    }
  }
  await walk(""); files.sort((a, b) => a.path.localeCompare(b.path));
  ensure(files.length > 0, "V3_CACHE_EMPTY_COPY_NOT_USEFUL");
  return { files, fileCount: files.length, totalBytes, inventorySha256: sha(JSON.stringify(files)) };
}
/** Production uses the real verifier/liveness check; seams exist only for offline fixture tests. */
export async function copyVerifiedNpmCache({ workspaceRoot, targetRuntime, targetBatch, cacheSource }, { verify = verifyV3Runtime, alive = cacheAlive } = {}) {
  assertCacheSourceSelection(cacheSource, targetBatch);
  const home = path.join(workspaceRoot, "prisma/backups/verification/bench-v07"), prior = path.join(home, cacheSource.batch, "v3-runtime");
  ensure(path.resolve(targetRuntime) === path.join(home, targetBatch, "v3-runtime"), "V3_CACHE_TARGET_RUNTIME_SCOPE_REQUIRED");
  await cacheExact(prior); await cacheExact(targetRuntime);
  async function verifyClosed() {
    const verified = await verify(prior, cacheSource.runtimeManifestSha256, cacheSource.verificationSealSha256);
    ensure(verified.manifest.workspaceRoot === workspaceRoot && verified.manifest.batch === cacheSource.batch && verified.source === path.join(prior, "source"), "V3_CACHE_SOURCE_RUNTIME_IDENTITY_CHANGED");
    const owner = await json(path.join(prior, "verification/released-verification-lock/owner.json"));
    ensure(owner.runtimeManifestSha256 === cacheSource.runtimeManifestSha256 && !alive(owner.pid), "V3_CACHE_PREVIOUS_EXECUTOR_ALIVE_OR_UNKNOWN");
    const seal = await json(path.join(prior, "verification/seal.json"));
    for (const item of Object.values(seal.checks)) { ensure(/^[\w-]+\.json$/.test(item.record), "V3_CACHE_CHECK_PATH_INVALID"); const row = await json(path.join(prior, "verification", item.record)); ensure(!alive(row.pid), "V3_CACHE_PREVIOUS_CHILD_ALIVE_OR_UNKNOWN"); }
  }
  await verifyClosed();
  const from = path.join(prior, "verification-sandbox/npm-cache/_cacache"), parent = path.join(targetRuntime, "verification-sandbox/npm-cache"), to = path.join(parent, "_cacache");
  await cacheExact(parent); ensure((await readdir(parent)).length === 0 && !await present(to), "V3_CACHE_TARGET_MUST_BE_EMPTY");
  const before = await cacheInventory(from);
  await mkdir(to); // Exclusive independent destination, never a shared writable cache.
  for (const item of before.files) {
    assertCacheRelative(item.path); const source = path.join(from, item.path), destination = path.join(to, item.path);
    const sourceEntry = await cacheExact(source); ensure(sourceEntry.isFile() && sourceEntry.nlink === 1 && await cacheFileHash(source) === item.sha256, "V3_CACHE_SOURCE_CHANGED_BEFORE_COPY");
    await mkdir(path.dirname(destination), { recursive: true }); await cacheExact(path.dirname(destination));
    await copyFile(source, destination, constants.COPYFILE_EXCL);
    ensure((await cacheExact(destination)).nlink === 1 && await cacheFileHash(destination) === item.sha256, "V3_CACHE_DESTINATION_COPY_CHANGED");
  }
  const after = await cacheInventory(from), copied = await cacheInventory(to);
  ensure(before.inventorySha256 === after.inventorySha256 && before.inventorySha256 === copied.inventorySha256, "V3_CACHE_SOURCE_OR_COPY_CHANGED");
  await verifyClosed();
  ensure((await cacheInventory(from)).inventorySha256 === before.inventorySha256, "V3_CACHE_SOURCE_CHANGED_AFTER_VERIFICATION");
  return { kind: "isolated_npm_cacache_copy_v1", copiedAt: new Date().toISOString(), sourceBatch: cacheSource.batch, sourceRuntime: prior, sourceRuntimeManifestSha256: cacheSource.runtimeManifestSha256, sourceVerificationSealSha256: cacheSource.verificationSealSha256, sourceRelative: "verification-sandbox/npm-cache/_cacache", destinationRelative: "verification-sandbox/npm-cache/_cacache", ...copied, sourceUnchanged: true, sharedWritableCache: false, installedTreeCopied: false, inheritedVerification: false, note: "Download cache only. New own npm ci validates new lock integrities; all eight new verification steps still required." };
}
export function v3InstallEnvironment(runtime, inherited = process.env) {
  const sandbox = path.join(runtime, "verification-sandbox"), source = path.join(runtime, "source");
  const system = Object.fromEntries(Object.entries(inherited).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(key)));
  return { ...system, CI: "1", NO_COLOR: "1", FORCE_COLOR: "0", HOME: path.join(sandbox, "home"), USERPROFILE: path.join(sandbox, "home"), APPDATA: path.join(sandbox, "appdata"), LOCALAPPDATA: path.join(sandbox, "localappdata"), TEMP: path.join(sandbox, "tmp"), TMP: path.join(sandbox, "tmp"), NPM_CONFIG_USERCONFIG: path.join(sandbox, "empty.npmrc"), NPM_CONFIG_GLOBALCONFIG: path.join(sandbox, "empty-global.npmrc"), NPM_CONFIG_CACHE: path.join(sandbox, "npm-cache"), NPM_CONFIG_REGISTRY: "https://registry.npmjs.org", NPM_CONFIG_OFFLINE: "false", NPM_CONFIG_AUDIT: "false", NPM_CONFIG_FUND: "false", NPM_CONFIG_IGNORE_SCRIPTS: "true", CHECKPOINT_DISABLE: "1", PRISMA_HIDE_UPDATE_MESSAGE: "1", PRISMA_SKIP_POSTINSTALL_GENERATE: "true", NEXT_TELEMETRY_DISABLED: "1", DEBUG: "false", N2C_V3_NATIVE_SOURCE: source };
}
export const preloadOption = file => "--require=" + JSON.stringify(path.resolve(file).replaceAll("\\", "/"));
export function assertOfficialLockHosts(lock) {
  for (const entry of Object.values(lock.packages || {})) {
    if (!entry.resolved) continue;
    const url = new URL(entry.resolved);
    ensure(url.protocol === "https:" && !url.username && !url.password && !url.port && ["registry.npmjs.org", "cdn.sheetjs.com"].includes(url.hostname) && typeof entry.integrity === "string" && /^sha512-/.test(entry.integrity) && !entry.link, "V3_UNREVIEWED_DEPENDENCY_RETRIEVAL");
  }
}
export function verificationCommands(source, runtime, npmCli) {
  const nativeReport = path.join(runtime, "verification/native-tests.json"), regressionReport = path.join(runtime, "verification/regression-tests.json");
  return [
    { name: "ownNpmCi", network: "install", timeoutMs: 900_000, args: [npmCli, "ci", "--ignore-scripts", "--no-audit", "--no-fund", "--registry=https://registry.npmjs.org", "--offline=false", "--prefer-offline", "--fetch-retries=1", "--fetch-timeout=30000", "--maxsockets=4", "--proxy=null", "--https-proxy=null"] },
    { name: "prismaEngines", network: "prisma-engines", timeoutMs: 180_000, args: [path.join(source, "node_modules/@prisma/engines/scripts/postinstall.js")] },
    { name: "ownPrismaGenerated", network: "offline", timeoutMs: 180_000, schemaOnly: true, args: [path.join(source, "node_modules/prisma/build/index.js"), "generate", "--schema", path.join(source, "prisma/schema.prisma")] },
    { name: "onlineProductionAudit", network: "audit", timeoutMs: 120_000, args: [npmCli, "audit", "--omit=dev", "--json", "--offline=false", "--registry=https://registry.npmjs.org", "--proxy=null", "--https-proxy=null"] },
    { name: "nativeGuardSmoke", network: "offline", timeoutMs: 120_000, report: nativeReport, args: [path.join(source, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(runtime, "verification-harness/comparison-v3-native-paths-v07.config.mjs"), "--reporter=json", "--outputFile=" + nativeReport] },
    { name: "typecheck", network: "offline", timeoutMs: 300_000, args: [path.join(source, "node_modules/typescript/bin/tsc"), "--noEmit", "--pretty", "false"] },
    { name: "regression", network: "test", timeoutMs: 600_000, report: regressionReport, args: [path.join(source, "node_modules/vitest/vitest.mjs"), "run", "--reporter=json", "--outputFile=" + regressionReport] },
    { name: "build", network: "build", timeoutMs: 600_000, schemaOnly: true, args: [path.join(source, "node_modules/next/dist/bin/next"), "build"] },
  ];
}
export async function inspectBuildTraces(source) {
  const root = (await realpath(source)).toLowerCase() + path.sep, outside = [], forbidden = [], missing = [];
  let traceFiles = 0, entries = 0;
  async function walk(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      ensure(!entry.isSymbolicLink(), "V3_BUILD_TRACE_LINK");
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.name.endsWith(".nft.json")) {
        traceFiles++; const record = await json(file); ensure(Array.isArray(record.files), "V3_BUILD_TRACE_FILES_REQUIRED");
        for (const ref of record.files) {
          ensure(typeof ref === "string", "V3_BUILD_TRACE_REF_INVALID"); entries++;
          const target = path.resolve(path.dirname(file), ref), item = { trace: path.relative(source, file), ref, target };
          const resolved = await realpath(target).catch(e => { if (e.code === "ENOENT") { missing.push(item); return null; } throw e; });
          if (!resolved || !resolved.toLowerCase().startsWith(root)) outside.push(item);
          const relative = path.relative(source, target);
          if (relative.split(path.sep).some(part => /^\.env(?:\.|$)/.test(part) || /\.db(?:-(?:wal|shm|journal))?$/i.test(part)) || relative.toLowerCase().startsWith("prisma" + path.sep + "backups" + path.sep)) forbidden.push(item);
        }
      }
    }
  }
  await walk(path.join(source, ".next"));
  return { traceFiles, entries, outside, forbidden, missing, passed: traceFiles > 0 && entries > 0 && outside.length === 0 && forbidden.length === 0 && missing.length === 0 };
}
export async function runVerificationProcess({ source, command, env, logFile, spawnProcess = spawn }) {
  const startedAt = new Date().toISOString();
  const result = await new Promise(resolve => {
    let child, stdout = "", stderr = "", spawnError = null, timedOut = false, outputLimitExceeded = false, length = 0, timer;
    const finish = (exitCode, signal) => { clearTimeout(timer); resolve({ pid: child?.pid || null, exitCode, signal, stdout, stderr, timedOut, spawnError, outputLimitExceeded, descendantState: timedOut || signal ? "unknown_after_termination" : "not_independently_enumerated" }); };
    try { child = spawnProcess(process.execPath, command.args, { cwd: source, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }); }
    catch { spawnError = "V3_VERIFICATION_SPAWN_FAILED"; finish(null, null); return; }
    const append = (data, channel) => { length += data.length; if (length > 32 * 1024 * 1024) { outputLimitExceeded = true; child.kill(); return; } if (channel === "stdout") stdout += data; else stderr += data; };
    child.stdout.on("data", data => append(data, "stdout")); child.stderr.on("data", data => append(data, "stderr"));
    child.on("error", () => { spawnError = "V3_VERIFICATION_SPAWN_FAILED"; });
    child.on("close", finish);
    timer = setTimeout(() => { timedOut = true; child.kill(); }, command.timeoutMs);
  });
  let network = [], networkLogReadError = null;
  try { if (await exists(logFile)) network = (await readFile(logFile, "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line)); }
  catch { networkLogReadError = "V3_VERIFICATION_NETWORK_LOG_UNREADABLE"; }
  return { check: command.name, cwd: source, executable: process.execPath, args: command.args, startedAt, finishedAt: new Date().toISOString(), ...result, networkPolicy: command.network, networkEvents: network, networkLogReadError, sanitizedEnvironment: true, inheritedResearchCredentials: false };
}
async function protectedHashes(root) { return Object.fromEntries(await Promise.all(PROTECTED.map(async file => [file, await fileHash(path.join(root, file))]))); }
async function assertProtected(root, before) { for (const file of PROTECTED) ensure(await fileHash(path.join(root, file)) === before[file], "V3_INSTALL_PROTECTED_ROOT_CHANGED"); }
export async function confirmDependencyResolution(source) {
  const require = createRequire(path.join(source, "package.json"));
  const configRequire = createRequire(require.resolve("@prisma/config"));
  const deepPath = path.resolve(path.dirname(configRequire.resolve("deepmerge-ts")), "../package.json"), undiciPath = require.resolve("undici/package.json");
  ensure(deepPath.toLowerCase().startsWith(source.toLowerCase() + path.sep) && undiciPath.toLowerCase().startsWith(source.toLowerCase() + path.sep), "V3_DEPENDENCY_RESOLVED_OUTSIDE_RUNTIME");
  ensure((await json(deepPath)).version === "8.0.2" && (await json(undiciPath)).version === "7.29.1" && (await json(require.resolve("@prisma/config/package.json"))).version === "6.19.3", "V3_SECURITY_RESOLUTION_NOT_APPLIED");
}
export async function executeFrozenV3Install(options) {
  ensure(options.executeInstallAuthorized === true && hash(options.runtimeManifestSha256) && hash(options.npmCliSha256) && process.platform === "win32", "V3_INSTALL_AUTHORIZED_WINDOWS_RUNTIME_REQUIRED");
  const runtime = await exact(options.runtime), manifestFile = path.join(runtime, "runtime-manifest.json");
  ensure(await fileHash(manifestFile) === options.runtimeManifestSha256, "V3_INSTALL_RUNTIME_PIN_CHANGED");
  const manifest = await json(manifestFile), source = await verifyV3FrozenSource(manifest, runtime);
  ensure(manifest.configuration.mode === SECURITY_DELTA && manifest.buildTracing.mode === "runtime-root", "V3_INSTALL_REVIEWED_ISOLATED_CANDIDATE_REQUIRED");
  ensure(path.dirname(fileURLToPath(import.meta.url)) === path.join(runtime, "verification-harness"), "V3_INSTALL_MUST_RUN_FROZEN_HELPER");
  const npmCli = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
  ensure(await fileHash(await exact(npmCli)) === options.npmCliSha256, "V3_INSTALL_NPM_CLI_PIN_CHANGED");
  assertOfficialLockHosts(await json(path.join(source, "package-lock.json")));
  ensure(!await exists(path.join(source, "node_modules")) && !await exists(path.join(runtime, "verification")), "V3_INSTALL_FRESH_ONLY_PRESERVE_PRIOR_RESULTS");
  const rootBefore = await protectedHashes(manifest.workspaceRoot), output = path.join(runtime, "verification"), sandbox = path.join(runtime, "verification-sandbox"), lock = path.join(runtime, ".active-verification");
  await mkdir(lock); await writeNew(path.join(lock, "owner.json"), { pid: process.pid, runtimeManifestSha256: options.runtimeManifestSha256, acquiredAt: new Date().toISOString() });
  await mkdir(output); await mkdir(sandbox);
  for (const directory of ["home", "appdata", "localappdata", "tmp", "npm-cache"]) await mkdir(path.join(sandbox, directory));
  await writeFile(path.join(sandbox, "empty.npmrc"), "", { flag: "wx" }); await writeFile(path.join(sandbox, "empty-global.npmrc"), "", { flag: "wx" });
  const base = v3InstallEnvironment(runtime), checks = {}; let failure = null, finalVerification, seal, terminalFailure = null, executionStateKnown = true, cacheCopy = null;
  const artifactFiles = ["node_modules/@prisma/engines/schema-engine-windows.exe", "node_modules/@prisma/engines/query_engine-windows.dll.node", "node_modules/.prisma/client/query_engine-windows.dll.node"];
  try {
    if (options.cacheSource) {
      const record = await copyVerifiedNpmCache({ workspaceRoot: manifest.workspaceRoot, targetRuntime: runtime, targetBatch: manifest.batch, cacheSource: options.cacheSource });
      await writeNew(path.join(output, "cache-copy.json"), record);
      cacheCopy = { record: "cache-copy.json", recordSha256: await fileHash(path.join(output, "cache-copy.json")), sourceBatch: record.sourceBatch, inventorySha256: record.inventorySha256 };
    }
    for (const command of verificationCommands(source, runtime, npmCli)) {
      await verifyV3FrozenSource(manifest, runtime); await assertProtected(manifest.workspaceRoot, rootBefore);
      ensure(await fileHash(npmCli) === options.npmCliSha256, "V3_INSTALL_NPM_CLI_CHANGED");
      const networkLog = path.join(output, command.name + ".network.jsonl");
      const env = { ...base, N2C_VERIFICATION_NETWORK: command.network, N2C_VERIFICATION_NETWORK_LOG: networkLog, NODE_OPTIONS: preloadOption(path.join(runtime, "verification-harness/comparison-v3-network-guard-v07.cjs")), ...(command.schemaOnly ? { DATABASE_URL: "file:" + path.join(sandbox, "schema-only-do-not-create.db").replaceAll("\\", "/") } : {}), ...(!["ownNpmCi", "prismaEngines"].includes(command.name) ? { PRISMA_SCHEMA_ENGINE_BINARY: path.join(source, artifactFiles[0]), PRISMA_QUERY_ENGINE_LIBRARY: path.join(source, artifactFiles[1]) } : {}), ...(command.name === "build" ? { NEXTAUTH_SECRET: "synthetic-build-only-not-a-real-secret", NEXTAUTH_URL: "http://localhost:32199" } : {}) };
      const row = await runVerificationProcess({ source, command, env, logFile: networkLog });
      if (row.timedOut || row.signal || row.outputLimitExceeded) executionStateKnown = false;
      // The raw record is immutable even when parsing or post-checks fail.
      const rawName = command.name + ".raw.json"; await writeNew(path.join(output, rawName), row);
      ensure(row.exitCode === 0 && row.signal === null && !row.timedOut && !row.spawnError && !row.outputLimitExceeded, "V3_VERIFICATION_COMMAND_FAILED_" + command.name.toUpperCase());
      ensure(!row.networkLogReadError, "V3_VERIFICATION_NETWORK_LOG_UNREADABLE");
      if (command.name === "ownNpmCi") {
        assertInstalledLock(await json(path.join(source, "package-lock.json")), await json(path.join(source, "node_modules/.package-lock.json")));
        await confirmDependencyResolution(source);
      }
      if (command.report) {
        const report = await json(command.report); ensure(report.success === true && report.numFailedTests === 0 && report.numPassedTests >= (command.name === "nativeGuardSmoke" ? 3 : 100), "V3_TEST_REPORT_NOT_PASSED");
        Object.assign(row, { testsPassed: report.numPassedTests, testsPending: report.numPendingTests, testReport: path.basename(command.report), testReportSha256: await fileHash(command.report) });
      }
      if (command.name === "nativeGuardSmoke") {
        ensure(row.networkEvents.length === 0, "V3_NATIVE_SMOKE_UNEXPECTED_NETWORK");
        Object.assign(row, { realNetworkCalls: 0, realDatabaseWrites: 0, mockedSourceCode: false });
      }
      if (command.name === "build") {
        const tracing = await inspectBuildTraces(source); await writeNew(path.join(output, "build-traces.json"), tracing);
        ensure(tracing.passed, "V3_BUILD_TRACE_ISOLATION_FAILED");
        Object.assign(row, { syntheticBuildEnvironment: true, buildTraceOutsideRuntime: tracing.outside.length, traceRecord: "build-traces.json", traceRecordSha256: await fileHash(path.join(output, "build-traces.json")) });
      }
      ensure(!await exists(path.join(sandbox, "schema-only-do-not-create.db")), "V3_SCHEMA_COMMAND_CREATED_UNEXPECTED_DATABASE");
      await verifyV3FrozenSource(manifest, runtime); await assertProtected(manifest.workspaceRoot, rootBefore);
      assertV3VerificationRecord(command.name, row, source);
      const name = command.name + ".json"; await writeNew(path.join(output, name), { ...row, rawRecord: rawName, rawRecordSha256: await fileHash(path.join(output, rawName)) });
      checks[command.name] = { passed: true, record: name, recordSha256: await fileHash(path.join(output, name)) };
      console.log(JSON.stringify({ phase: command.name, passed: true, sourceSha256: manifest.sourceSha256, researchCalls: 0 }));
    }
    const dependencies = await inspectBaselineDependencies(source, manifest.workspaceRoot);
    if (cacheCopy) ensure(await fileHash(path.join(output, cacheCopy.record)) === cacheCopy.recordSha256, "V3_CACHE_COPY_RECORD_CHANGED");
    seal = { kind: "independent_v3_runtime_verified_v1", verifiedAt: new Date().toISOString(), runtimeManifestSha256: options.runtimeManifestSha256, sourceSha256: manifest.sourceSha256, packageSha256: manifest.sourceFiles["package.json"], lockSha256: manifest.sourceFiles["package-lock.json"], rootDependenciesUsed: false, databaseMaterialCopied: false, checks, dependenciesIdentitySha256: sha(JSON.stringify(dependencies)), runtimeArtifacts: Object.fromEntries(await Promise.all(artifactFiles.map(async file => [file, await fileHash(path.join(source, file))]))), npmCliSha256: options.npmCliSha256, networkResearchCalls: 0, qualityAcceptance: false, originalRootHashes: rootBefore, syntheticTestDatabasesOnly: true };
    if (cacheCopy) seal.cacheCopy = cacheCopy;
    assertV3VerificationSeal(seal, seal);
    await assertProtected(manifest.workspaceRoot, rootBefore); await verifyV3FrozenSource(manifest, runtime);
    await writeNew(path.join(output, "seal.json"), seal);
    finalVerification = await verifyV3Runtime(runtime, options.runtimeManifestSha256, await fileHash(path.join(output, "seal.json")), { allowUnfinalized: true });
  } catch (error) { failure = safeFailure(error); }
  finally {
    try { await assertProtected(manifest.workspaceRoot, rootBefore); await verifyV3FrozenSource(manifest, runtime); }
    catch (error) { terminalFailure = safeFailure(error); failure ||= terminalFailure; }
    const result = { finishedAt: new Date().toISOString(), passed: !failure && Boolean(finalVerification), failure, terminalFailure, checksCompleted: Object.keys(checks), rootDependenciesChangedByThisTool: false, rootIntegrityVerified: !terminalFailure, researchArmsCreated: 0, researchModelCalls: 0, sealSha256: finalVerification ? await fileHash(path.join(output, "seal.json")) : null, ...(cacheCopy ? { cacheCopy } : {}) };
    await writeNew(path.join(output, "summary.json"), result);
    const owner = await json(path.join(lock, "owner.json")); ensure(owner.pid === process.pid && owner.runtimeManifestSha256 === options.runtimeManifestSha256, "V3_VERIFICATION_LOCK_OWNER_CHANGED");
    if (executionStateKnown) await rename(lock, path.join(output, "released-verification-lock"));
    else console.error("V3_VERIFICATION_TERMINATED_CHILD_STATE_UNKNOWN_LOCK_RETAINED");
  }
  ensure(!failure && finalVerification, "V3_INSTALL_VERIFICATION_FAILED_PRESERVED_RESULTS");
  return { status: "independent_candidate_verified_not_research_accepted", runtimeManifestSha256: options.runtimeManifestSha256, verificationSealSha256: await fileHash(path.join(output, "seal.json")), sourceSha256: manifest.sourceSha256, researchArmsCreated: 0 };
}
export async function launchV3Install(options) {
  ensure(options.executeInstallAuthorized === true, "V3_INSTALL_EXPLICIT_AUTHORIZATION_REQUIRED");
  const runtime = await exact(path.join(ROOT, "prisma/backups/verification/bench-v07", options.batch, "v3-runtime"));
  const manifestFile = path.join(runtime, "runtime-manifest.json"); ensure(await fileHash(manifestFile) === options.runtimeManifestSha256, "V3_INSTALL_RUNTIME_PIN_CHANGED");
  const manifest = await json(manifestFile); await verifyV3FrozenSource(manifest, runtime);
  const worker = await import(pathToFileURL(path.join(runtime, "verification-harness/comparison-v3-install-v07.mjs")).href);
  return worker.executeFrozenV3Install({ ...options, runtime });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) launchV3Install(v3InstallArguments(process.argv.slice(2))).then(result => console.log(JSON.stringify(result))).catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
