/** Read-only proof of the exact R6 sparse failure before formal pause. No credentials/network. */
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, OWNER, ensure, fileHash, verifyPrepared } from "./current-agent-acceptance-v07.mjs";

export const PIN = Object.freeze({
  batch: "current-production-20261004-r6", caseId: "sparse",
  sourceSha256: "3229614c9023a7f4aa47c5281027db1ea1aede303783cd24939893bdf1d7a49b",
  manifestSha256: "1a7e8e39dc32dc1c222cf183360e6eec88c6625e6f5053b4b43ce1eb32025781",
  execution: "2026-10-04T15-27-36-725Z-7da77901",
  beforeDatabaseSha256: "87472366b5843819c13ea8a8909151fc88165ab74435e85ae090cc1e05a24797",
  metricsSha256: "af1bd4a628d3f2e10850edf19b0d4f8fd637b7a13571585a5909d5627a40f940",
  runSha256: "e3686ac9fae6684d7f3596103e8d79de76e4c153d385eaaaa8d2430824f654c3",
  processResultSha256: "89c42f96fcd15ec887246aa5a4c56a3f2e6c12fc0e301a6a357e9928153f8d8e",
  finishedCallSha256: "7d938182b935606a1450469aff62876fe9146e2c6957ef0c0b374448a11bcfab",
  requestSha256: "35a4ab5261b7a7a9a828baddb7d5f920a862af4cb91acf36aec310dac0343dc9",
  rawResponseSha256: "f28c0f6e9332393c84ccf2785063d7b6c439ce5519a99bbc7dd432585f9f772c",
});
const exists = async file => stat(file).then(() => true).catch(error => { if (error.code === "ENOENT") return false; throw error; });
const json = async file => JSON.parse(await readFile(file, "utf8"));
const alive = pid => { ensure(Number.isSafeInteger(pid) && pid > 0, "R6_EXECUTOR_PID_REQUIRED"); try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };

export function assertR6FailureEvidence({ metrics, run, result, finished, candidate, owner, child, ownerAlive, childAlive, activeLock }) {
  ensure(!activeLock && owner?.execution === PIN.execution && Number.isSafeInteger(owner.pid) && Number.isSafeInteger(child?.pid) && owner.pid > 0 && child.pid > 0 && !ownerAlive && !childAlive, "R6_EXECUTOR_NOT_PROVEN_CLOSED");
  ensure(result.caseId === "sparse" && result.execution === PIN.execution && result.exitCode === 1 && result.signal === null && !result.spawnFailure && Number.isFinite(Date.parse(result.closedAt)), "R6_NATURAL_FAILURE_EXIT_REQUIRED");
  ensure(metrics.caseId === "sparse" && metrics.sourceSha256 === PIN.sourceSha256 && metrics.sourceSnapshotUnchanged === true && metrics.status === "failed_not_accepted" && metrics.failure?.code === "RESEARCH_STAGE_FAILED" && metrics.qualityAcceptance === false && metrics.humanReview === "not_performed" && metrics.physicalRequestsThisExecution === 1 && metrics.unknownUsageRequests === 0, "R6_FAILED_METRICS_REQUIRED");
  ensure(run.status === "failed" && run.current_stage === "evaluating" && run.id === metrics.runId && run.project_id === metrics.projectId && typeof run.error === "string" && run.error.startsWith("Candidate cannot be repaired within registered fields"), "R6_FAILED_RUN_REQUIRED");
  ensure(finished.number === 1 && finished.purpose === "research_v3_evaluation" && finished.httpStatus === 200 && finished.usageKnown === true && finished.reportedModel === "gpt-6-luna" && finished.requestSha256 === PIN.requestSha256 && finished.responseSha256 === PIN.rawResponseSha256, "R6_REAL_MODEL_RESPONSE_REQUIRED");
  ensure(candidate.markets?.[1]?.marketRef === "m1" && candidate.markets[1].refs[1] === "q7" && candidate.markets[1].refs[6] === "q33", "R6_MARKET_FAILURE_CANDIDATE_CHANGED");
  const diagnostic = JSON.parse(run.error.slice(run.error.indexOf("Diagnostics: ") + 13));
  const issues = diagnostic.attempts?.[0]?.issues;
  ensure(issues?.length === 2 && issues.every((issue, i) => JSON.stringify(issue.path) === JSON.stringify(["markets", 1, "refs", i === 0 ? 1 : 6]) && issue.binding?.rule === "MARKET_SELECTED" && issue.binding.scope?.marketRef === "m1" && issue.binding.reference === (i === 0 ? "q7" : "q33") && !issue.binding.allowedRefs.includes(issue.binding.reference)), "R6_EXACT_MARKET_FAILURE_REQUIRED");
}

export async function inspectPinnedR6Failure() {
  const folder = path.join(ROOT, "prisma/backups/verification/bench-v07", PIN.batch), arm = path.join(folder, "sparse-engine3"), output = path.join(arm, PIN.execution), database = path.join(arm, "research.db");
  for (const file of [folder, arm, output, database]) ensure((await realpath(file)).toLowerCase() === file.toLowerCase(), "R6_PATH_ALIAS_FORBIDDEN");
  ensure((await stat(database)).nlink === 1, "R6_DATABASE_HARDLINK_FORBIDDEN");
  for (const suffix of ["-wal", "-shm", "-journal"]) ensure(!await exists(database + suffix), "R6_DATABASE_SIDECAR_PRESENT");
  const hashes = [[path.join(folder, "manifest.json"), PIN.manifestSha256], [database, PIN.beforeDatabaseSha256], [path.join(output, "metrics.json"), PIN.metricsSha256], [path.join(output, "run.json"), PIN.runSha256], [path.join(output, "process-result.json"), PIN.processResultSha256], [path.join(output, "calls/000001.finished.json"), PIN.finishedCallSha256]];
  for (const [file, expected] of hashes) ensure(await fileHash(file) === expected, "R6_IMMUTABLE_FAILURE_HASH_CHANGED");
  const manifest = await json(path.join(folder, "manifest.json")); await verifyPrepared(manifest);
  ensure(manifest.batch === PIN.batch && manifest.sourceSha256 === PIN.sourceSha256 && manifest.arms.length === 1 && manifest.arms[0].caseId === "sparse", "R6_PINNED_MANIFEST_REQUIRED");
  const metrics = await json(path.join(output, "metrics.json")), run = await json(path.join(output, "run.json")), result = await json(path.join(output, "process-result.json"));
  const owner = await json(path.join(output, "released-executor-lock/owner.json")), child = await json(path.join(output, "released-executor-lock/child.json"));
  const calls = path.join(output, "calls"), finished = await json(path.join(calls, "000001.finished.json"));
  ensure((await readdir(calls)).sort().join("|") === ["000001.finished.json", "000001.request.json", "000001.response.raw.json", "000001.started.json"].join("|"), "R6_SINGLE_COMPLETE_REQUEST_REQUIRED");
  ensure(await fileHash(path.join(calls, "000001.request.json")) === finished.requestSha256 && await fileHash(path.join(calls, "000001.response.raw.json")) === finished.responseSha256, "R6_RAW_RESPONSE_HASH_MISMATCH");
  const response = await json(path.join(calls, "000001.response.raw.json")), candidate = JSON.parse(response.choices[0].message.content);
  assertR6FailureEvidence({ metrics, run, result, finished, candidate, owner, child, ownerAlive: alive(owner.pid), childAlive: alive(child.pid), activeLock: await exists(path.join(arm, ".active-execution")) });
  const db = new DatabaseSync(database, { readOnly: true });
  let record, failedSteps, counts;
  try {
    ensure(db.prepare("PRAGMA quick_check").get().quick_check === "ok", "R6_DATABASE_INTEGRITY_FAILURE");
    record = db.prepare("SELECT r.*,p.userId FROM ValidationRun r JOIN Project p ON p.id=r.projectId").get();
    ensure(record && record.userId === OWNER && record.id === run.id && record.projectId === run.project_id && record.status === "failed" && record.currentStage === "evaluating" && record.error === run.error && record.leaseToken === null && record.leaseUntil === null && record.engineVersion === 3 && record.serverAdvance === 0, "R6_DATABASE_FAILED_STATE_MISMATCH");
    ensure(JSON.parse(record.researchState).revision === 1, "R6_REVISION_CHANGED");
    failedSteps = db.prepare("SELECT sequence,error FROM AgentStep WHERE status='failed' ORDER BY sequence").all();
    ensure(failedSteps.at(-1)?.sequence === 262 && failedSteps.at(-1).error === run.error, "R6_FAILED_STEP_NOT_PRESERVED");
    counts = { evidence: db.prepare("SELECT count(*) n FROM ResearchEvidence").get().n, evaluations: db.prepare("SELECT count(*) n FROM ResearchEvaluation").get().n, snapshots: db.prepare("SELECT count(*) n FROM ResearchSnapshot").get().n };
    ensure(counts.evidence === 78 && counts.evaluations === 0 && counts.snapshots === 0, "R6_UNEXPECTED_RESEARCH_OUTPUT");
  } finally { db.close(); }
  for (const [file, expected] of hashes) ensure(await fileHash(file) === expected, "R6_CHANGED_DURING_READ_ONLY_INSPECTION");
  return { status: "verified_real_failed_not_paused", inspectedAt: new Date().toISOString(), ...PIN, registeredOwner: owner, registeredChild: child, activeLock: false, naturalExitCode: 1, closedAt: result.closedAt, failedSteps: failedSteps.length, counts, physicalRequestsThisExecution: 1, requestSha256: finished.requestSha256, rawResponseSha256: finished.responseSha256, reportedUsage: finished.reportedUsage, costUsd: null, writeOperations: 0, networkCalls: 0 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensure(process.argv.length === 2, "READ_ONLY_INSPECTION_ACCEPTS_NO_ARGUMENTS");
  console.log(JSON.stringify(await inspectPinnedR6Failure(), null, 2));
}
