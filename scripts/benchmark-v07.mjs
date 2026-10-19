/** Reproducible read-only-code baseline + isolated real research runner. No deployment. */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, access, cp, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
require("@next/env").loadEnvConfig(root);
const reference = "1008d3af2a14a1338d3f3d3520b52d7cf21f951f";
const home = path.join(root, "prisma", "backups", "verification", "bench-v07");
const baseline = path.join(home, "baseline-1008d3a");
const commands = new Set(process.argv.slice(2));
const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const exists = async location => access(location).then(() => true).catch(() => false);
const sha = value => createHash("sha256").update(value).digest("hex");
const npmCli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
function run(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(command)} exited ${result.status}`);
}
async function manifest() {
  const baselineLock = await readFile(path.join(baseline, "package-lock.json"));
  const expectedLock = execFileSync("git", ["show", `${reference}:package-lock.json`], { cwd: root });
  const normalized = value => value.toString("utf8").replaceAll("\r\n", "\n");
  if (sha(normalized(baselineLock)) !== sha(normalized(expectedLock))) throw new Error("Baseline lockfile no longer matches the approved commit");
  const configurationNames = ["AI_PROVIDER", "DEEPSEEK_MODEL", "OPENAI_MODEL", "WEB_SEARCH_PROVIDER", "WEB_SCRAPE_PROVIDER", "REDDIT_API_ACCESS_APPROVED"];
  const credentialNames = ["DEEPSEEK_API_KEY", "OPENAI_API_KEY", "TAVILY_API_KEY", "FIRECRAWL_API_KEY", "GITHUB_TOKEN", "STACKEXCHANGE_KEY", "V2EX_TOKEN", "REDDIT_ACCESS_TOKEN", "BROWSER_SIDECAR_TOKEN"];
  // Secret values, hashes of secrets, endpoint query strings and cookies are omitted.
  return { createdAt: new Date().toISOString(), baselineCommit: reference, workingHead: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(), baselineLockSha256: sha(normalized(baselineLock)), lockHashNormalization: "CRLF normalized to LF for Git archive on Windows; parsed dependency versions are unchanged", currentLockSha256: sha(normalized(await readFile(path.join(root, "package-lock.json")))), baselineDependencies: "npm ci from the baseline lockfile, separate node_modules; no shared application providers", node: process.version, platform: process.platform, architecture: process.arch, configuration: Object.fromEntries(configurationNames.map(name => [name, process.env[name] || "default"])), credentialPresent: Object.fromEntries(credentialNames.map(name => [name, Boolean(process.env[name])])), environmentScope: "Same inherited process environment for all arms. Isolated fixture users have no business-database secrets. Browser profiles are the same fixture owner across databases; a real user session is not silently copied.", approvals: "Fixture test operator approvals permit continuing isolated measurement; not a real product or investment approval.", baselineLimitations: "Legacy fixed workflow preserves its own source/round/score limits. Legacy has no initial-plan approval capability and may not separate markets; those are measured differences, not silently repaired.", noResearchBudgetCap: true, benchmarkSafety: "Per-call engine protections remain; optional interruption leaves partial metrics, never counts as acceptance." };
}
async function sourceDigest(directory) {
  const records = [];
  const walk = async relative => {
    for (const entry of await readdir(path.join(directory, relative), { withFileTypes: true })) {
      const file = path.join(relative, entry.name);
      if (entry.isDirectory()) await walk(file);
      else records.push([file.replaceAll("\\", "/"), sha(await readFile(path.join(directory, file)))]);
    }
  };
  await walk("src");
  return sha(JSON.stringify(records.sort((a, b) => a[0].localeCompare(b[0]))));
}
await mkdir(home, { recursive: true });
if (commands.has("--prepare")) {
  if (!await exists(path.join(baseline, "package.json"))) {
    const archive = path.join(home, "baseline-1008d3a.zip");
    execFileSync("git", ["archive", "--format=zip", `--output=${archive}`, reference], { cwd: root, windowsHide: true });
    await mkdir(baseline, { recursive: true });
    run("tar", ["-xf", archive, "-C", baseline], root);
  }
  // Generated dependencies only; archived source/lock files are not edited.
  run(process.execPath, [npmCli, "ci", "--no-audit", "--no-fund"], baseline, { ...process.env, DATABASE_URL: `file:${path.join(home, "unused-prepare.db").replaceAll("\\", "/")}` });
  await writeFile(path.join(home, "preparation.json"), JSON.stringify(await manifest(), null, 2) + "\n");
  console.log("BENCH_BASELINE_PREPARED", baseline);
}
if (commands.has("--smoke") || commands.has("--run") || commands.has("--freeze")) {
  if (!await exists(path.join(baseline, "node_modules", "vitest", "vitest.mjs"))) throw new Error("Run --prepare first; shared node_modules are not accepted as the baseline runtime");
  const selectedCases = (arg("cases") || (commands.has("--smoke") ? "consumer" : "consumer,developer,specific,sparse")).split(",");
  const engines = (arg("engines") || (commands.has("--smoke") ? "1,2" : "1,2,3")).split(",").map(Number);
  if (selectedCases.some(value => !["consumer", "developer", "specific", "sparse"].includes(value)) || engines.some(value => ![1, 2, 3].includes(value))) throw new Error("Unknown benchmark case/engine");
  if (new Set(selectedCases).size !== selectedCases.length || new Set(engines).size !== engines.length) throw new Error("Duplicate benchmark case/engine would reuse an arm directory");
  const parallelArg = arg("parallel") ?? "1";
  if (!["1", "2"].includes(parallelArg)) throw new Error("--parallel must be 1 or 2");
  const parallel = Number(parallelArg);
  const batchId = arg("batch") || new Date().toISOString().replace(/[:.]/g, "-");
  if (!/^[\w-]+$/.test(batchId)) throw new Error("Invalid batch identifier");
  const batch = path.join(home, batchId);
  const directory = path.join(root, "docs", "benchmark-v07");
  const summaryFile = path.join(directory, `${batchId}.json`);
  if (await exists(path.join(batch, "manifest.json"))) throw new Error("Batch already exists; choose a new --batch to preserve previous results and source snapshots");
  if (await exists(summaryFile)) throw new Error("Batch summary already exists; choose a new --batch to preserve previous results");
  await mkdir(batch, { recursive: true });
  const savedSnapshotBatch = arg("snapshot");
  if (savedSnapshotBatch && !/^[\w-]+$/.test(savedSnapshotBatch)) throw new Error("Invalid snapshot batch identifier");
  const currentSnapshot = path.join(savedSnapshotBatch ? path.join(home, savedSnapshotBatch) : batch, "current-source");
  const freezeCurrent = (commands.has("--run") || commands.has("--freeze")) && engines.includes(3);
  if (savedSnapshotBatch && !await exists(path.join(currentSnapshot, "package.json"))) throw new Error("The specified immutable source snapshot does not exist");
  if (freezeCurrent) {
    if (!await exists(path.join(currentSnapshot, "package.json"))) {
      await mkdir(path.join(currentSnapshot, "prisma"), { recursive: true });
      await cp(path.join(root, "src"), path.join(currentSnapshot, "src"), { recursive: true });
      await cp(path.join(root, "prisma", "migrations"), path.join(currentSnapshot, "prisma", "migrations"), { recursive: true });
      await cp(path.join(root, "prisma", "schema.prisma"), path.join(currentSnapshot, "prisma", "schema.prisma"));
      for (const filename of ["package.json", "package-lock.json", "tsconfig.json"]) await cp(path.join(root, filename), path.join(currentSnapshot, filename));
    }
    if (!await exists(path.join(currentSnapshot, "node_modules", "vitest", "vitest.mjs"))) run(process.execPath, [npmCli, "ci", "--no-audit", "--no-fund"], currentSnapshot, { ...process.env, DATABASE_URL: `file:${path.join(batch, "unused-current-prepare.db").replaceAll("\\", "/")}` });
  }
  const runManifest = { ...await manifest(), kind: commands.has("--freeze") ? "code_freeze_no_research" : "execution", parallelArms: parallel, armIsolation: "One Vitest child process and separate SQLite/result directory per unique case/engine; at most parallelArms active children, all awaited through close", currentSourceSha256: await sourceDigest(freezeCurrent ? currentSnapshot : root), frozenLockSha256: freezeCurrent ? sha((await readFile(path.join(currentSnapshot, "package-lock.json"), "utf8")).replaceAll("\r\n", "\n")) : undefined, sourceSnapshotBatch: freezeCurrent ? savedSnapshotBatch || batchId : null, currentCodeSnapshot: freezeCurrent ? "Immutable batch copy of src, migrations, schema and lockfile, with separate npm ci; no .env/.git/user database/browser profile" : "No v3 execution snapshot needed" };
  await writeFile(path.join(batch, "manifest.json"), JSON.stringify(runManifest, null, 2) + "\n", { flag: "wx" });
  if (commands.has("--freeze")) {
    await mkdir(directory, { recursive: true });
    await writeFile(summaryFile, JSON.stringify({ batchId, status: "frozen_not_executed", reason: "Snapshot only; no model or source requests executed. A later explicit --run may reuse this --snapshot batch.", pendingArms: selectedCases.flatMap(caseId => engines.map(engine => ({ caseId, engine }))), manifest: runManifest }, null, 2) + "\n", { flag: "wx" });
    console.log("BENCH_CODE_FROZEN_NO_RESEARCH", batchId, runManifest.currentSourceSha256);
    process.exit(0);
  }
  const arms = selectedCases.flatMap(caseId => engines.map(engine => ({ caseId, engine })));
  const processResults = new Map();
  async function runArm({ caseId, engine }) {
    const sourceRoot = engine === 3 ? commands.has("--run") ? currentSnapshot : root : baseline;
    const env = { ...process.env, NEED2CODE_BENCHMARK_V07: "1", N2C_BENCH_CASE: caseId, N2C_BENCH_ENGINE: String(engine), N2C_BENCH_ROOT: sourceRoot, N2C_BENCH_OUTPUT: path.join(batch, `${caseId}-engine${engine}`), N2C_BENCH_SMOKE: commands.has("--smoke") ? "1" : "0", N2C_BENCH_MODEL_ROOT: root };
    console.log("BENCH_ARM_START", caseId, engine, commands.has("--smoke") ? "configuration/schema smoke only" : "real model and source requests");
    const outcome = await new Promise(resolve => {
      let child;
      try {
        child = spawn(process.execPath, [path.join(sourceRoot, "node_modules", "vitest", "vitest.mjs"), "run", "--config", path.join(root, "scripts", "benchmark-v07.config.ts")], { cwd: sourceRoot, env, stdio: "inherit", windowsHide: true });
      } catch (error) {
        resolve({ exitCode: null, signal: null, error: error.code || "spawn_failed" });
        return;
      }
      let spawnError;
      child.once("error", error => { spawnError = error.code || "spawn_failed"; });
      // close also follows a failed spawn; do not release a worker on error/exit
      // while the child's stdio handles or its own cleanup are still open.
      child.once("close", (exitCode, signal) => resolve({ exitCode, signal, ...(spawnError ? { error: spawnError } : {}) }));
    });
    processResults.set(`${caseId}-engine${engine}`, outcome);
    // Continue the matrix on a failed arm, preserving its actual failure result.
    if (outcome.error) console.error("BENCH_ARM_PROCESS_FAILURE", caseId, engine, outcome.error);
    if (outcome.exitCode !== 0) console.error("BENCH_ARM_NOT_ACCEPTED", caseId, engine, outcome.exitCode, outcome.signal || "");
  }
  let nextArm = 0;
  await Promise.all(Array.from({ length: Math.min(parallel, arms.length) }, async () => {
    while (nextArm < arms.length) await runArm(arms[nextArm++]);
  }));
  const results = [];
  for (const caseId of selectedCases) for (const engine of engines) {
    const filename = path.join(batch, `${caseId}-engine${engine}`, "metrics.json");
    const metrics = await readFile(filename, "utf8").then(value => JSON.parse(value)).catch(() => ({ caseId, engine, status: "process_failed_or_interrupted", semanticReview: "not_performed" }));
    const processResult = processResults.get(`${caseId}-engine${engine}`);
    const failedAfterResult = processResult.exitCode !== 0 && ["completed_pending_semantic_review", "smoke_passed_no_research_executed"].includes(metrics.status);
    results.push({ ...metrics, ...(failedAfterResult ? { researchStatus: metrics.status, status: "process_failed_or_interrupted" } : {}), process: processResult });
  }
  await mkdir(directory, { recursive: true });
  await writeFile(summaryFile, JSON.stringify({ batchId, checkedAt: new Date().toISOString(), kind: commands.has("--smoke") ? "baseline_runtime_smoke_not_effectiveness" : "real_engine_execution_pending_blind_review", manifest: runManifest, results }, null, 2) + "\n", { flag: "wx" });
  console.log("BENCH_MATRIX_RECORDED", batch);
}
if (!commands.has("--prepare") && !commands.has("--smoke") && !commands.has("--run") && !commands.has("--freeze")) console.log("Usage: node scripts/benchmark-v07.mjs --prepare | --smoke | --freeze | --run [--cases=consumer,developer,specific,sparse] [--engines=1,2,3] [--batch=label] [--snapshot=previous-freeze-batch] [--parallel=1|2]");
