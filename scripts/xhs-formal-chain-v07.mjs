/** Isolated engineering acceptance only. CLI preparation never reads real credentials. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const BASE = path.join(ROOT, "prisma/backups/verification/xhs-formal-chain-v07");
export const ORIGIN = "http://127.0.0.1:8765";
export const sha = input => createHash("sha256").update(input).digest("hex");
export function targetIdentity(raw) {
  assert(typeof raw === "string" && raw.length < 12000, "XHS_EXACT_NOTE_REQUIRED");
  let url; try { url = new URL(raw); } catch { throw Error("XHS_EXACT_NOTE_REQUIRED"); }
  assert(url.protocol === "https:" && url.hostname === "www.xiaohongshu.com" && !url.port && !url.username && !url.password && /^\/(?:explore|discovery\/item)\/[a-f0-9]{24}$/i.test(url.pathname), "XHS_EXACT_NOTE_REQUIRED");
  const canonical = new URL(url); canonical.search = ""; canonical.hash = "";
  return { canonicalUrl: canonical.href, originalUrlSha256: sha(raw), noteId: url.pathname.split("/").at(-1), signedQueryPresent: Boolean(url.search) };
}
export function localConfiguration(raw) {
  const parsed = parseEnv(raw);
  const owner = parsed.BROWSER_COOKIE_OWNER_ID, token = parsed.BROWSER_SIDECAR_TOKEN;
  assert(typeof owner === "string" && /^[a-zA-Z0-9_-]{1,200}$/.test(owner) && typeof token === "string" && token.length >= 24 && token.length <= 1000 && !/[\r\n]/.test(token), "XHS_LOCAL_OWNER_CONFIGURATION_REQUIRED");
  // No ambient provider/source keys, Cookie or .env fallback is consumed.
  return { owner, token };
}
function exactDirectory(folder) {
  const stat = lstatSync(folder);
  assert(stat.isDirectory() && !stat.isSymbolicLink(), "XHS_DIRECTORY_ALIAS_FORBIDDEN");
  assert.equal(realpathSync(folder).toLowerCase(), path.resolve(folder).toLowerCase(), "XHS_DIRECTORY_ALIAS_FORBIDDEN");
}
export function batchFolder(batch, base = BASE) {
  assert(/^[a-z0-9][a-z0-9-]{0,90}$/.test(batch || ""), "XHS_INVALID_BATCH");
  const folder = path.resolve(base, batch);
  assert(path.dirname(folder) === path.resolve(base), "XHS_BATCH_ESCAPED");
  if (existsSync(folder)) exactDirectory(folder);
  return folder;
}
export function sourceIdentity() {
  const files = [];
  function walk(relative) {
    for (const item of readdirSync(path.join(ROOT, relative), { withFileTypes: true })) {
      assert(!item.isSymbolicLink(), "XHS_SOURCE_ALIAS_FORBIDDEN");
      const name = path.posix.join(relative, item.name);
      if (item.isDirectory()) walk(name); else files.push(name);
    }
  }
  walk("src"); walk("prisma/migrations");
  files.push("prisma/schema.prisma", "package.json", "package-lock.json");
  for (const name of readdirSync(path.join(ROOT, "scripts"))) if (name.startsWith("xhs-formal-chain-v07.")) files.push(`scripts/${name}`);
  return sha(JSON.stringify(files.sort().map(name => [name, sha(readFileSync(path.join(ROOT, name)))])));
}
export function workerEnvironment({ folder, mode, configuration, target, batches = 2 }) {
  assert(["prepare", "live", "synthetic"].includes(mode), "XHS_INVALID_MODE");
  assert(Number.isSafeInteger(batches) && batches >= 1 && batches <= 6, "XHS_BOUNDED_BATCHES_REQUIRED");
  const database = path.join(folder, "engineering.db");
  const env = {
    PATH: [path.dirname(process.execPath), "C:/Windows/System32"].join(path.delimiter), SYSTEMROOT: "C:/Windows", WINDIR: "C:/Windows", COMSPEC: "C:/Windows/System32/cmd.exe", PATHEXT: ".COM;.EXE;.BAT;.CMD",
    HOME: path.join(folder, "home"), USERPROFILE: path.join(folder, "home"), APPDATA: path.join(folder, "appdata"), LOCALAPPDATA: path.join(folder, "localappdata"), TMP: path.join(folder, "tmp"), TEMP: path.join(folder, "tmp"),
    NODE_ENV: "test", CI: "1", NO_COLOR: "1", FORCE_COLOR: "0", CHECKPOINT_DISABLE: "1", PRISMA_HIDE_UPDATE_MESSAGE: "1", NEXT_TELEMETRY_DISABLED: "1",
    DATABASE_URL: `file:${database.replaceAll("\\", "/")}`, NEXTAUTH_SECRET: "synthetic-engineering-no-login", RESEARCH_MODEL_TIMEOUT_MS: "120000", RESEARCH_MODEL_PRICES_JSON: "{}",
    N2C_XHS_FORMAL_FOLDER: folder, N2C_XHS_FORMAL_MODE: mode, N2C_XHS_FORMAL_BATCHES: String(batches),
    NODE_OPTIONS: `--require=${JSON.stringify(path.join(ROOT, "scripts/xhs-formal-chain-v07.preload.cjs").replaceAll("\\", "/"))}`,
  };
  if (mode !== "prepare") {
    assert(configuration?.owner && configuration?.token && target, "XHS_EXPLICIT_INPUT_REQUIRED");
    const identity = targetIdentity(target);
    Object.assign(env, { BROWSER_COOKIE_OWNER_ID: configuration.owner, BROWSER_SIDECAR_TOKEN: configuration.token, BROWSER_SIDECAR_URL: ORIGIN, N2C_XHS_FORMAL_TARGET: target, N2C_XHS_FORMAL_TARGET_SHA256: identity.originalUrlSha256 });
  }
  return env;
}
export function verifyManifest(folder) {
  exactDirectory(folder);
  const manifest = JSON.parse(readFileSync(path.join(folder, "manifest.json"), "utf8"));
  assert.equal(manifest.kind, "xhs-formal-chain-v07", "XHS_MANIFEST_KIND");
  assert.equal(manifest.sourceSha256, sourceIdentity(), "XHS_SOURCE_CHANGED_PREPARE_NEW_BATCH");
  const database = path.join(folder, "engineering.db");
  const stat = lstatSync(database);
  assert(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, "XHS_DATABASE_ALIAS_FORBIDDEN");
  assert.equal(realpathSync(database).toLowerCase(), database.toLowerCase(), "XHS_DATABASE_ALIAS_FORBIDDEN");
  return manifest;
}
function launch(args, env, folder, label) {
  const result = spawnSync(process.execPath, args, { cwd: ROOT, env, windowsHide: true, encoding: "utf8", timeout: 600000, maxBuffer: 10_000_000 });
  // Raw stdout may contain assertion values or URLs. Never print or save it.
  const outcome = { label, exitCode: result.status, signal: result.signal, spawnError: Boolean(result.error), stdoutBytes: Buffer.byteLength(result.stdout || ""), stderrBytes: Buffer.byteLength(result.stderr || ""), stdoutSha256: sha(result.stdout || ""), stderrSha256: sha(result.stderr || ""), rawOutputSaved: false };
  writeFileSync(path.join(folder, `${label}-process.json`), JSON.stringify(outcome, null, 2) + "\n", { flag: "wx" });
  assert(result.status === 0 && !result.error, "XHS_CHILD_FAILED_INSPECT_REDACTED_REPORT");
}
async function main() {
  const args = process.argv.slice(2), value = key => args.find(item => item.startsWith(`--${key}=`))?.slice(key.length + 3);
  assert(args.every(item => ["--prepare", "--run", "--synthetic", "--execute-authorized"].includes(item) || /^--(?:batch|batches)=[a-z0-9-]+$/.test(item)), "XHS_UNKNOWN_ARGUMENT");
  const modes = args.filter(item => ["--prepare", "--run", "--synthetic"].includes(item));
  assert.equal(modes.length, 1, "XHS_ONE_MODE_REQUIRED");
  const folder = batchFolder(value("batch")), mode = modes[0];
  const batches = value("batches") ? Number(value("batches")) : 2;
  if (mode === "--prepare") {
    assert(!existsSync(folder), "XHS_BATCH_EXISTS");
    mkdirSync(folder, { recursive: true }); exactDirectory(folder);
    for (const name of ["home", "appdata", "localappdata", "tmp"]) mkdirSync(path.join(folder, name));
    writeFileSync(path.join(folder, "engineering.db"), "", { flag: "wx" });
    const manifest = { kind: "xhs-formal-chain-v07", createdAt: new Date().toISOString(), sourceSha256: sourceIdentity(), authority: "Engineering seed only; not real user research-plan approval or product evidence. Preparation has no credentials/network. Live execution requires a separate explicit invocation.", privateByDefault: true, formalDatabaseAccess: false, sourceBodiesInGit: false, originalShareUrlInPrivateDatabaseOnLiveRun: true, reportContainsShareQuery: false };
    writeFileSync(path.join(folder, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
    launch([path.join(ROOT, "node_modules/prisma/build/index.js"), "migrate", "deploy", "--schema", path.join(ROOT, "prisma/schema.prisma")], workerEnvironment({ folder, mode: "prepare" }), folder, "prepare");
    console.log(JSON.stringify({ prepared: true, artifact: path.relative(ROOT, folder), networkCalls: 0, credentialsRead: false }));
    return;
  }
  verifyManifest(folder);
  assert(!existsSync(path.join(folder, "execution-started.json")), "XHS_EXECUTION_ALREADY_STARTED_USE_NEW_BATCH");
  let target, configuration;
  if (mode === "--run") {
    assert(args.includes("--execute-authorized"), "XHS_EXPLICIT_LIVE_AUTHORIZATION_REQUIRED");
    let raw = "";
    for await (const chunk of process.stdin) { raw += chunk; assert(raw.length < 16000, "XHS_INPUT_TOO_LARGE"); }
    let input; try { input = JSON.parse(raw); } catch { throw Error("XHS_STDIN_JSON_REQUIRED"); }
    assert(input && Object.keys(input).length === 1 && Object.hasOwn(input, "url"), "XHS_ONLY_TARGET_URL_INPUT_ALLOWED");
    target = input.url; targetIdentity(target);
    const localFile = path.join(ROOT, ".env.local"), stat = lstatSync(localFile);
    assert(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size < 100000, "XHS_LOCAL_CONFIG_ALIAS_OR_SIZE");
    configuration = localConfiguration(readFileSync(localFile, "utf8"));
  } else {
    target = "https://www.xiaohongshu.com/explore/1234567890abcdef12345678?xsec_token=synthetic-offline-only";
    configuration = { owner: "synthetic-engineering-owner", token: "synthetic-offline-local-token-12345" };
  }
  const identity = targetIdentity(target);
  writeFileSync(path.join(folder, "execution-started.json"), JSON.stringify({ startedAt: new Date().toISOString(), mode: mode === "--run" ? "live" : "synthetic", target: { canonicalUrl: identity.canonicalUrl, originalUrlSha256: identity.originalUrlSha256 }, boundedBatches: batches, engineeringSeedNotUserApproval: true, privateDatabaseContainsOriginalTaskUrl: true }, null, 2) + "\n", { flag: "wx" });
  launch([path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--config", "scripts/xhs-formal-chain-v07.config.ts"], workerEnvironment({ folder, mode: mode === "--run" ? "live" : "synthetic", configuration, target, batches }), folder, "execution");
  console.log(JSON.stringify({ executionFinished: true, realCollection: mode === "--run", artifact: path.relative(ROOT, folder), report: "report.json", fullV07Acceptance: false }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(() => { console.error("XHS_FORMAL_CHAIN_FAILED_READ_REDACTED_ARTIFACTS"); process.exitCode = 1; });
