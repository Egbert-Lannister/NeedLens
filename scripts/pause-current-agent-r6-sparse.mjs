/** Formal failed-to-paused control for the one pinned R6 sparse failure. Never loads credentials. */
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, OWNER, FIXTURES, safeFolder, verifyPrepared, writeNew, fileHash, ensure, safeFailure } from "./current-agent-acceptance-v07.mjs";
import { inspectPinnedR6Failure } from "./inspect-failed-r6-sparse-v07.mjs";
export const BATCH = "current-production-20261004-r6";
export const SOURCE_SHA256 = "3229614c9023a7f4aa47c5281027db1ea1aede303783cd24939893bdf1d7a49b";
export const REASON = "Controlled pause for reviewed production fixes after a real evaluation failure. Preserve failure status in historical execution records, all raw responses, completed checkpoints and original evidence; formal pause revokes the lease and must not rewrite the failure into success. No next model/source task may be scheduled by the paused run.";

export function assertPauseManifest(manifest) {
  ensure(manifest?.batch === BATCH && manifest.sourceSha256 === SOURCE_SHA256, "WRONG_R6_SPARSE_SOURCE_OR_BATCH");
  ensure(manifest.researchOrigin === "repaired_failure_continuation" && manifest.freshResearch === false && manifest.continuationProtocol === "explicit_failed_r5_arm_continuation_v1" && manifest.continuationFrom?.batch === "current-production-20261004-r5" && manifest.continuationFrom?.sourceSha256 === "5d1e942f667aad0a2821fe365dc4cdd66669adf7aaf737c25d3abbbe0ea0c903", "WRONG_R6_SPARSE_CONTINUATION_LINEAGE");
}
export function pauseArguments(args) {
  ensure(Array.isArray(args) && new Set(args).size === args.length, "DUPLICATE_ARGUMENT");
  ensure(args.every(a => ["--pause", "--execute-authorized", `--batch=${BATCH}`].includes(a) || /^--cases=[a-z,]+$/.test(a)), "UNKNOWN_PAUSE_ARGUMENT");
  ensure(args.includes("--pause") && args.includes("--execute-authorized") && args.includes(`--batch=${BATCH}`), "EXPLICIT_R6_SPARSE_PAUSE_AUTHORIZATION_REQUIRED");
  const values = args.filter(a => a.startsWith("--cases=")); ensure(values.length === 1, "EXPLICIT_CASES_REQUIRED");
  const cases = values[0].slice(8).split(",");
  ensure(cases.length === 1 && cases[0] === "sparse" && Object.hasOwn(FIXTURES, cases[0]), "INVALID_PAUSE_CASE");
  return cases;
}
export function pauseEnvironment(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|CI)$/i.test(key)));
}
export async function main(args = process.argv.slice(2)) {
  const cases = pauseArguments(args), folder = await safeFolder(BATCH);
  await inspectPinnedR6Failure();
  const manifest = JSON.parse(await readFile(path.join(folder, "manifest.json"), "utf8"));
  assertPauseManifest(manifest);
  const { snapshot } = await verifyPrepared(manifest);
  const base = path.join(folder, "operator-controls"); await mkdir(base, { recursive: true });
  const id = `pause-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
  const control = path.join(base, id); await mkdir(control);
  await writeNew(path.join(control, "request.json"), { batch: BATCH, cases, operator: "isolated_test_operator", owner: OWNER, action: "pause", reason: REASON, sourceSha256: SOURCE_SHA256, authorization: "Explicit --execute-authorized; parent operator confirmed pause", requestedAt: new Date().toISOString(), helperFiles: Object.fromEntries(await Promise.all(["inspect-failed-r6-sparse-v07.mjs", "pause-current-agent-r6-sparse.mjs", "pause-current-agent-r6-sparse.config.ts", "pause-current-agent-r6-sparse.worker.test.ts"].map(async name => [name, await fileHash(path.join(ROOT, "scripts", name))]))) });
  const results = [];
  for (const caseId of cases) {
    const caseOutput = path.join(control, caseId); await mkdir(caseOutput);
    const env = { ...pauseEnvironment(process.env), N2C_PAUSE_R6_SPARSE_AUTHORIZED: "1", N2C_PAUSE_R6_SPARSE_CASE: caseId, N2C_PAUSE_R6_SPARSE_OUTPUT: caseOutput, N2C_PAUSE_R6_SPARSE_SNAPSHOT: snapshot };
    const result = await new Promise(resolve => {
      const child = spawn(process.execPath, [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(ROOT, "scripts/pause-current-agent-r6-sparse.config.ts")], { cwd: ROOT, env, windowsHide: true, stdio: "inherit" });
      let failure;
      child.on("error", error => { failure = safeFailure(error); });
      child.on("close", (exitCode, signal) => resolve({ caseId, exitCode, signal, ...(failure ? { failure } : {}) }));
    });
    results.push(result); await verifyPrepared(manifest);
  }
  await writeNew(path.join(control, "process-results.json"), { results, sourceSha256: SOURCE_SHA256, completedAt: new Date().toISOString(), note: "Pause prevents new work and fences in-flight commits; an already dispatched HTTP call may still return and incur provider usage." });
  console.log(JSON.stringify({ batch: BATCH, controlId: id, results }));
  if (results.some(r => r.exitCode !== 0)) process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
