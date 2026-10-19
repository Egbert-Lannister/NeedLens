/** Fixed R8 sparse failure -> R11. Offline inspection/pause/preparation only; never starts research. */
import { constants } from "node:fs";
import { copyFile, cp, lstat, mkdir, readFile, readdir, realpath, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { isDeepStrictEqual as same } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, KIND, TARGET, OWNER, objectiveFor, ensure, sha, fileHash, treeDigest, verifyPrepared, writeNew, safeFailure } from "./current-agent-acceptance-v07.mjs";
import { HARNESS, SNAPSHOT_FILES, dependencyFingerprint, migrationContract, inspectCheckpoint, verifyGithubVisibilityAudit } from "./prepare-current-agent-continuation-v07.mjs";
import { assertDeadRegistration, assertSnapshotConfigurationUnchanged } from "./prepare-failed-r7-sparse-continuation-v07.mjs";
import { PROTECTED_TABLES } from "./inspect-failed-r7-sparse-v07.mjs";
export { PROTECTED_TABLES };
export const PIN = Object.freeze({
  batch: "current-production-20261004-r8", destination: "current-production-20261004-r11", caseId: "sparse",
  sourceSha256: "d93fd2470d9133b9473763e2136576e46d7ebbfcaf8e6ebcb45900ddf5a498c9",
  manifestSha256: "020dca7603001c18fccc1c96afd8c52b02e8d88b4d7f9688d53dedc87d0056dd",
  identitySha256: "fb555e11fb7afbce5f07ac29fcea5ca975fdf6160cdbd780f418fb50a5dfa5c9",
  beforeDatabaseSha256: "b26ae6f131c5de81e17d9267c6a26b974b258384c7aaf536f6c945bcb701035b",
  execution: "2026-10-04T17-38-21-321Z-dec20e33",
  executionTreeSha256: "de8515d50acbd46c4684d7eb50d11d6c22e1f1b7b621a310bde45039271f6771",
  runId: "cmutnfvxv0003hv6w9vm1e9k4", projectId: "cmutnfug60001hv6wym87n2pr",
  closedAt: "2026-10-04T17:54:52.905Z", ownerPid: 46028, childPid: 44644,
  protectedTablesSha256: "914acbcc57fe3f9bce5d61b4785154806f001d89de4296451aeb5f90cde08b68",
  failedStepsSha256: "5f7d3b4ba4065d8d0a43cf250a8ab1f3be346c9f39a5db969d61cb7db52af8cc",
});
const PARENT = PIN.batch, PARENT_SOURCE = PIN.sourceSha256, HOME = "prisma/backups/verification/bench-v07";
export const BATCH = PARENT, SOURCE_SHA256 = PARENT_SOURCE;
export const PROTOCOL = "explicit_failed_r8_sparse_arm_continuation_v1";
export const REASON = "Formal pause after the pinned R8 quote-fidelity analysis failure. Preserve raw responses, all prior failures and research tables; no new source/model task is authorized by this control.";
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const exists = async file => stat(file).then(() => true).catch(error => { if (error.code === "ENOENT") return false; throw error; });
const json = async file => JSON.parse(await readFile(file, "utf8"));
const exact = async file => { ensure((await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase() && !(await lstat(file)).isSymbolicLink(), "R8_PATH_ALIAS"); return file; };
const processAlive = pid => { ensure(Number.isSafeInteger(pid) && pid > 0, "R8_PID_REQUIRED"); try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };
export function controlArguments(args) {
  const flags = new Set(), values = {};
  for (const arg of args) {
    const match = /^--([a-z][a-z0-9-]*)(?:=(.*))?$/.exec(arg); ensure(match && !flags.has(match[1]), "R8_UNKNOWN_OR_DUPLICATE_ARGUMENT"); flags.add(match[1]);
    if (["inspect", "pause", "prepare", "execute-authorized", "prepare-authorized"].includes(match[1])) ensure(match[2] === undefined, "R8_FLAG_VALUE_FORBIDDEN");
    else { ensure(["parent", "batch", "case", "execution", "expected-source-sha256", "pause-audit", "expected-pause-audit-sha256", "expected-after-pause-db-sha256"].includes(match[1]) && match[2], "R8_UNKNOWN_ARGUMENT"); values[match[1]] = match[2]; }
  }
  const modes = ["inspect", "pause", "prepare"].filter(m => flags.has(m)); ensure(modes.length === 1, "R8_ONE_MODE_REQUIRED"); const mode = modes[0];
  if (mode === "inspect") { ensure(args.length === 1, "R8_INSPECT_READONLY_NO_OVERRIDES"); return { mode }; }
  ensure(values.parent === PARENT && values.case === "sparse" && values.execution === PIN.execution, "R8_EXACT_SCOPE_REQUIRED");
  if (mode === "pause") { ensure(flags.has("execute-authorized") && args.length === 5, "R8_EXPLICIT_PAUSE_REQUIRED"); return { mode }; }
  ensure(flags.has("prepare-authorized") && !flags.has("execute-authorized") && args.length === 10, "R8_EXPLICIT_OFFLINE_PREPARE_REQUIRED");
  const result = { mode, authorized: true, parent: PARENT, batch: values.batch, caseId: "sparse", execution: PIN.execution, parentSourceSha256: PARENT_SOURCE, parentManifestSha256: PIN.manifestSha256, sourceSha256: values["expected-source-sha256"], failureCode: "RESEARCH_STAGE_FAILED", beforePauseDatabaseSha256: PIN.beforeDatabaseSha256, pauseAudit: values["pause-audit"], pauseAuditSha256: values["expected-pause-audit-sha256"], afterPauseDatabaseSha256: values["expected-after-pause-db-sha256"] };
  validateOptions(result); return result;
}
function validateOptions(o) {
  ensure(o.authorized === true && o.parent === PARENT && o.batch === PIN.destination && o.caseId === "sparse" && o.execution === PIN.execution && o.parentSourceSha256 === PARENT_SOURCE && o.parentManifestSha256 === PIN.manifestSha256 && o.beforePauseDatabaseSha256 === PIN.beforeDatabaseSha256 && o.failureCode === "RESEARCH_STAGE_FAILED", "R8_FIXED_CONTINUATION_REQUIRED");
  ensure(hash(o.sourceSha256) && o.sourceSha256 !== PARENT_SOURCE && hash(o.pauseAuditSha256) && hash(o.afterPauseDatabaseSha256) && /^operator-controls\/pause-[\w-]+\/sparse\/result\.json$/.test(o.pauseAudit || ""), "R8_NEW_SOURCE_AND_PAUSE_PINS_REQUIRED");
}
export function assertManifest(m) {
  ensure(m.batch === PARENT && m.sourceSha256 === PARENT_SOURCE && m.kind === KIND && same(m.target, TARGET) && m.qualityAcceptance === false && m.humanReview === "not_performed" && m.arms.length === 1 && m.arms[0].caseId === "sparse", "R8_MANIFEST_SCOPE");
  ensure(m.researchOrigin === "repaired_failure_continuation" && m.freshResearch === false && m.continuationProtocol === "explicit_failed_r7_sparse_arm_continuation_v1" && m.continuationFrom?.batch === "current-production-20261004-r7" && m.continuationFrom?.sourceSha256 === "2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7", "R8_LINEAGE_CHANGED");
}
export const assertPauseManifest = assertManifest;
export function assertTerminal({ metrics, run, result, owner, child, ownerAlive, childAlive, activeLock }) {
  ensure(!activeLock && owner?.execution === PIN.execution && owner.pid === PIN.ownerPid && child?.pid === PIN.childPid && !ownerAlive && !childAlive, "R8_EXECUTOR_NOT_CLOSED");
  ensure(result.execution === PIN.execution && result.caseId === "sparse" && result.exitCode === 1 && result.signal === null && !result.spawnFailure && result.closedAt === PIN.closedAt, "R8_REAL_FAILURE_REQUIRED");
  ensure(metrics.kind === KIND && metrics.caseId === "sparse" && metrics.engine === 3 && metrics.sourceSha256 === PARENT_SOURCE && metrics.sourceSnapshotUnchanged === true && metrics.status === "failed_not_accepted" && metrics.failure?.code === "RESEARCH_STAGE_FAILED" && metrics.qualityAcceptance === false && metrics.humanReview === "not_performed" && metrics.physicalRequestsThisExecution === 15 && metrics.unknownUsageRequests === 0 && same(metrics.gateway, TARGET), "R8_METRICS_CHANGED");
  ensure(run.id === PIN.runId && run.project_id === PIN.projectId && metrics.runId === run.id && metrics.projectId === run.project_id && run.status === "failed" && run.current_stage === "analyzing" && run.engine_version === 3 && !run.server_advance && run.objective === objectiveFor("sparse") && typeof run.error === "string" && run.error.includes("Diagnostics:"), "R8_RUN_CHANGED");
}
export async function readDatabaseProof(database, status, expectedSha) {
  await exact(database); ensure(["failed", "paused"].includes(status) && hash(expectedSha) && await fileHash(database) === expectedSha && (await stat(database)).nlink === 1, "R8_DATABASE_PIN");
  for (const suffix of ["-wal", "-shm", "-journal"]) ensure(!await exists(database + suffix), "R8_DATABASE_SIDECAR");
  const db = new DatabaseSync(database, { readOnly: true }); let result;
  try {
    ensure(db.prepare("PRAGMA quick_check").get().quick_check === "ok" && db.prepare("PRAGMA foreign_key_check").all().length === 0, "R8_DATABASE_INTEGRITY");
    ensure(["User", "Project", "ValidationRun"].every(t => db.prepare(`SELECT count(*) n FROM ${t}`).get().n === 1), "R8_ISOLATION");
    const row = db.prepare("SELECT r.*,p.userId FROM ValidationRun r JOIN Project p ON p.id=r.projectId").get();
    ensure(row.id === PIN.runId && row.projectId === PIN.projectId && row.userId === OWNER && row.status === status && row.currentStage === "analyzing" && row.engineVersion === 3 && row.serverAdvance === 0 && row.leaseToken === null && row.leaseUntil === null && row.objective === objectiveFor("sparse") && JSON.parse(row.researchState).revision === 1, "R8_DATABASE_STATE");
    ensure(db.prepare("SELECT count(*) n FROM AgentStep WHERE status='running'").get().n === 0, "R8_UNREVIEWED_RUNNING_STEP");
    const protectedTables = Object.fromEntries(PROTECTED_TABLES.map(t => { const rows = db.prepare(`SELECT * FROM ${t} ORDER BY id`).all(); return [t, { rows: rows.length, sha256: sha(JSON.stringify(rows)) }]; }));
    ensure(sha(JSON.stringify(protectedTables)) === PIN.protectedTablesSha256, "R8_PROTECTED_RESEARCH_CHANGED");
    const failed = db.prepare("SELECT * FROM AgentStep WHERE status='failed' ORDER BY sequence").all();
    ensure(sha(JSON.stringify(failed)) === PIN.failedStepsSha256 && same(failed.map(r => r.sequence), [261, 262, 264, 276]) && failed.at(-1).error === row.error, "R8_FAILED_HISTORY_CHANGED");
    ensure(db.prepare("SELECT count(*) n FROM ResearchEvidence WHERE sourceId='github'").get().n === 0, "R8_UNEXPECTED_GITHUB_INVENTORY");
    result = { runId: row.id, projectId: row.projectId, owner: row.userId, status: row.status, stage: row.currentStage, revision: 1, updatedAt: row.updatedAt, error: row.error, protectedTables, failedStepCount: failed.length, databaseSha256: expectedSha };
  } finally { db.close(); }
  ensure(await fileHash(database) === expectedSha, "R8_DATABASE_CHANGED_DURING_READ"); return result;
}
/** Only sparse ancestor execution files are read, never another arm or parent DB. */
export async function inspectAncestors(home, manifest, alive = processAlive) {
  const proofs = []; let current = manifest;
  for (const expectedBatch of ["current-production-20261004-r7", "current-production-20261004-r6", "current-production-20261004-r5", "current-production-20261004-r4", "current-production-20261004-r3"]) {
    const link = current.continuationFrom; ensure(link?.batch === expectedBatch && hash(link.manifestSha256), "R8_ANCESTOR_LINK_CHANGED");
    const folder = await exact(path.join(home, expectedBatch)), file = await exact(path.join(folder, "manifest.json")); ensure(await fileHash(file) === link.manifestSha256, "R8_ANCESTOR_MANIFEST_CHANGED");
    const parent = await json(file), selected = link.directory ? link : link.arms?.find(a => a.caseId === "sparse");
    ensure(parent.sourceSha256 === link.sourceSha256 && selected?.directory === "sparse-engine3", "R8_ANCESTOR_SCOPE_CHANGED");
    const arm = await exact(path.join(folder, "sparse-engine3")); ensure(!await exists(path.join(arm, ".active-execution")), "R8_ANCESTOR_ACTIVE");
    ensure(await fileHash(await exact(path.join(arm, "identity.json"))) === selected.identitySha256, "R8_ANCESTOR_IDENTITY_CHANGED");
    const histories = selected.histories || selected.executions; ensure(Array.isArray(histories) && histories.length > 0, "R8_ANCESTOR_HISTORY_MISSING");
    const actualNames = []; for (const e of await readdir(arm, { withFileTypes: true })) { ensure(!e.isSymbolicLink(), "R8_ANCESTOR_LINK"); if (e.isDirectory() && await exists(path.join(arm, e.name, "execution.json"))) actualNames.push(e.name); }
    ensure(same(actualNames.sort(), histories.map(h => h.execution).sort()), "R8_ANCESTOR_EXECUTION_SET_CHANGED");
    for (const h of histories) {
      ensure(/^[\w-]+$/.test(h.execution) && hash(h.treeSha256) && await treeDigest(arm, h.execution) === h.treeSha256, "R8_ANCESTOR_TRANSCRIPT_CHANGED");
      let owner, child; const released = path.join(arm, h.execution, "released-executor-lock");
      if (await exists(released)) { owner = await json(await exact(path.join(released, "owner.json"))); child = await json(await exact(path.join(released, "child.json"))); }
      else { ensure(/^recovered-lock-[\w-]+$/.test(h.registrationPath || ""), "R8_ANCESTOR_REGISTRATION_MISSING"); owner = await json(await exact(path.join(arm, h.registrationPath, "owner.json"))); child = await json(await exact(path.join(arm, h.registrationPath, "child.json"))); }
      assertDeadRegistration(owner, child, h.execution, alive);
      if (h.registeredOwner) ensure(same(owner, h.registeredOwner) && same(child, h.registeredChild), "R8_ANCESTOR_REGISTRATION_CHANGED");
      proofs.push({ batch: expectedBatch, manifestSha256: link.manifestSha256, execution: h.execution, treeSha256: h.treeSha256, ownerPid: owner.pid, childPid: child.pid, classification: h.classification || h.status, pidsDead: true });
    }
    current = parent;
  }
  ensure(!current.continuationFrom, "R8_UNREGISTERED_EARLIER_LINEAGE"); return proofs;
}
async function inspectExecutions(directory, identity, options, manifest, alive) {
  ensure(identity.runId === PIN.runId && identity.projectId === PIN.projectId && await fileHash(path.join(directory, "identity.json")) === PIN.identitySha256, "R8_IDENTITY_CHANGED");
  const entries = await readdir(directory, { withFileTypes: true }), names = [];
  for (const e of entries) { ensure(!e.isSymbolicLink(), "R8_LINK_FORBIDDEN"); if (e.isDirectory() && await exists(path.join(directory, e.name, "execution.json"))) names.push(e.name); }
  ensure(same(names, [PIN.execution]) && !await exists(path.join(directory, ".active-execution")), "R8_EXECUTION_SET_CHANGED");
  const output = await exact(path.join(directory, PIN.execution)); ensure(await treeDigest(directory, PIN.execution) === PIN.executionTreeSha256, "R8_TRANSCRIPT_CHANGED");
  const metrics = await json(path.join(output, "metrics.json")), run = await json(path.join(output, "run.json")), result = await json(path.join(output, "process-result.json")), owner = await json(path.join(output, "released-executor-lock/owner.json")), child = await json(path.join(output, "released-executor-lock/child.json"));
  assertTerminal({ metrics, run, result, owner, child, ownerAlive: alive(owner.pid), childAlive: alive(child.pid), activeLock: false });
  const calls = path.join(output, "calls"), expected = [];
  for (let n = 1; n <= 15; n++) for (const suffix of ["started.json", "finished.json", "request.json", "response.raw.json"]) expected.push(`${String(n).padStart(6, "0")}.${suffix}`);
  ensure(same((await readdir(calls)).sort(), expected.sort()), "R8_COMPLETE_CALL_SET_REQUIRED");
  for (let n = 1; n <= 15; n++) { const p = path.join(calls, String(n).padStart(6, "0")), start = await json(`${p}.started.json`), done = await json(`${p}.finished.json`); ensure(start.number === n && done.number === n && done.purpose === "research_v3_quote_fidelity" && done.httpStatus === 200 && done.usageKnown === true && done.requestSha256 === await fileHash(`${p}.request.json`) && done.requestSha256 === start.requestSha256 && done.responseSha256 === await fileHash(`${p}.response.raw.json`), "R8_CALL_RECEIPT_CHANGED"); }
  const ancestors = await inspectAncestors(path.dirname(path.dirname(directory)), manifest, alive);
  ensure(await treeDigest(directory, PIN.execution) === PIN.executionTreeSha256, "R8_TRANSCRIPT_CHANGED_DURING_READ");
  return [{ execution: PIN.execution, classification: "failed_not_accepted", sourceSha256: PARENT_SOURCE, treeSha256: PIN.executionTreeSha256, registeredOwner: owner, registeredChild: child, registrationPath: `${PIN.execution}/released-executor-lock`, recordedStartedRequests: 15, startedWithoutFinishedRecord: 0, providerCostUsd: null, recordedMetricsStatus: metrics.status, recordedFailure: metrics.failure, recordedPhysicalRequests: 15, recordedClosedAt: result.closedAt, inheritedSparseHistoryProof: ancestors, failedRun: run }];
}
export async function inspectFailure() {
  const folder = await exact(path.join(ROOT, HOME, PARENT)), arm = await exact(path.join(folder, "sparse-engine3")), manifestFile = path.join(folder, "manifest.json");
  ensure(await fileHash(manifestFile) === PIN.manifestSha256, "R8_MANIFEST_CHANGED"); const manifest = await json(manifestFile); assertManifest(manifest); await verifyPrepared(manifest);
  const histories = await inspectExecutions(arm, await json(path.join(arm, "identity.json")), {}, manifest, processAlive), proof = await readDatabaseProof(path.join(arm, "research.db"), "failed", PIN.beforeDatabaseSha256);
  ensure(proof.error === histories[0].failedRun.error, "R8_ERROR_CHANGED"); delete histories[0].failedRun;
  return { ...proof, runStatus: proof.status, status: "verified_failed_not_paused", inspectedAt: new Date().toISOString(), pins: PIN, histories, networkCalls: 0, databaseWrites: 0 };
}
export async function inspectPreservedTranscripts() {
  const folder = await exact(path.join(ROOT, HOME, PARENT)), arm = await exact(path.join(folder, "sparse-engine3")), file = path.join(folder, "manifest.json");
  ensure(await fileHash(file) === PIN.manifestSha256, "R8_MANIFEST_CHANGED"); const manifest = await json(file); assertManifest(manifest); await verifyPrepared(manifest);
  const histories = await inspectExecutions(arm, await json(path.join(arm, "identity.json")), {}, manifest, processAlive); delete histories[0].failedRun; return histories;
}
export function assertPauseAudit(audit, options, checkpoint, failedRun, closedAt) {
  ensure(audit?.caseId === "sparse" && audit.runId === PIN.runId && audit.action === "pause" && audit.sourceSha256 === PARENT_SOURCE && audit.attemptedNetworkCalls === 0 && audit.failureErrorPreserved === true && audit.alreadyTerminal === false && audit.preservedFailedSteps === 4, "R8_PAUSE_IDENTITY");
  const b = audit.before, a = audit.after;
  ensure(b?.runId === PIN.runId && b.projectId === PIN.projectId && b.owner === OWNER && b.status === "failed" && a?.status === "paused" && b.stage === "analyzing" && a.stage === b.stage && b.revision === 1 && a.revision === 1 && checkpoint.revision === 1 && checkpoint.runId === PIN.runId && checkpoint.projectId === PIN.projectId && checkpoint.stage === "analyzing", "R8_PAUSE_TRANSITION");
  ensure(b.error === failedRun.error && a.error === failedRun.error && !b.leaseHeld && !b.leaseUntil && !a.leaseHeld && !a.leaseUntil && b.databaseSha256 === PIN.beforeDatabaseSha256 && a.databaseSha256 === options.afterPauseDatabaseSha256 && a.databaseSha256 === checkpoint.databaseSha256, "R8_PAUSE_DATABASE_BINDING");
  const p = audit.protectedResearchTables; ensure(p?.unchanged === true && same(Object.keys(p.before || {}), [...PROTECTED_TABLES]) && same(p.before, p.after) && sha(JSON.stringify(p.before)) === PIN.protectedTablesSha256, "R8_PAUSE_PROTECTED_TABLES");
  ensure(audit.command?.expectedRevision === 1 && typeof audit.command.idempotencyKey === "string" && audit.command.idempotencyKey.length > 0 && Number.isFinite(Date.parse(audit.command.expectedUpdatedAt)) && Date.parse(b.observedAt) >= Date.parse(closedAt) && Date.parse(audit.pausedAt) >= Date.parse(b.observedAt), "R8_PAUSE_ORDER_AND_COMMAND");
}
export function pauseEnvironment(env) { return Object.fromEntries(Object.entries(env).filter(([k]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|CI)$/i.test(k))); }
async function pause() {
  await inspectFailure(); const folder = path.join(ROOT, HOME, PARENT), base = path.join(folder, "operator-controls"); await mkdir(base, { recursive: true });
  const controlId = `pause-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`, control = path.join(base, controlId); await mkdir(control); const output = path.join(control, "sparse"); await mkdir(output);
  const files = ["continue-failed-r8-sparse-v07.mjs", "continue-failed-r8-sparse-v07.worker.test.ts", "continue-failed-r8-sparse-v07.config.ts"];
  await writeNew(path.join(control, "request.json"), { batch: PARENT, cases: ["sparse"], action: "pause", reason: REASON, sourceSha256: PARENT_SOURCE, pins: PIN, helperFiles: Object.fromEntries(await Promise.all(files.map(async f => [f, await fileHash(path.join(ROOT, "scripts", f))]))), requestedAt: new Date().toISOString() });
  const env = { ...pauseEnvironment(process.env), N2C_PAUSE_R8_SPARSE_AUTHORIZED: "1", N2C_PAUSE_R8_SPARSE_OUTPUT: output };
  const result = await new Promise(resolve => { const child = spawn(process.execPath, [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(ROOT, "scripts/continue-failed-r8-sparse-v07.config.ts")], { cwd: ROOT, env, windowsHide: true, stdio: "inherit" }); let failure; child.on("error", e => { failure = safeFailure(e); }); child.on("close", (exitCode, signal) => resolve({ caseId: "sparse", exitCode, signal, ...(failure ? { failure } : {}) })); });
  await writeNew(path.join(control, "process-results.json"), { result, sourceSha256: PARENT_SOURCE, completedAt: new Date().toISOString() });
  return { status: result.exitCode === 0 ? "formal_pause_worker_closed" : "formal_pause_worker_failed", controlId, result };
}
export async function prepareFailedContinuation(options, { workspaceRoot = ROOT, alive = processAlive } = {}) {
  validateOptions(options);
  const home = await exact(path.join(workspaceRoot, HOME)), parent = await exact(path.join(home, PARENT)), destination = path.join(home, options.batch);
  ensure(!await exists(destination), "FAILED_CONTINUATION_DESTINATION_EXISTS");
  const manifestFile = await exact(path.join(parent, "manifest.json")); ensure(await fileHash(manifestFile) === options.parentManifestSha256, "PARENT_MANIFEST_HASH_MISMATCH");
  const manifest = await json(manifestFile), snapshot = await exact(path.join(parent, "current-source"));
  ensure(manifest.kind === KIND && manifest.batch === PARENT && manifest.sourceSha256 === PARENT_SOURCE && same(manifest.target, TARGET) && manifest.qualityAcceptance === false && manifest.humanReview === "not_performed" && await treeDigest(snapshot) === PARENT_SOURCE, "PINNED_PARENT_MANIFEST_INVALID");
  ensure(manifest.researchOrigin === "repaired_failure_continuation" && manifest.freshResearch === false && manifest.continuationProtocol === "explicit_failed_r7_sparse_arm_continuation_v1" && manifest.continuationFrom?.batch === "current-production-20261004-r7" && manifest.continuationFrom?.sourceSha256 === "2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7", "PINNED_R8_LINEAGE_INVALID");
  ensure(same(Object.keys(manifest.harness).sort(), [...HARNESS].sort()) && same(Object.keys(manifest.snapshotFiles).sort(), [...SNAPSHOT_FILES].sort()) && ["tavily", "auto"].includes(manifest.sourceConfiguration?.searchProvider), "FROZEN_PARENT_CONTRACT_INCOMPLETE");
  const arm = manifest.arms?.find(a => a.caseId === options.caseId);
  ensure(arm && arm.directory === `${options.caseId}-engine3` && arm.objectiveSha256 === sha(objectiveFor(options.caseId)), "SELECTED_ARM_SCOPE_MISMATCH");
  for (const file of HARNESS) ensure(await fileHash(await exact(path.join(workspaceRoot, "scripts", file))) === manifest.harness[file], "STABLE_HARNESS_CHANGED");
  for (const file of SNAPSHOT_FILES) ensure(await fileHash(await exact(path.join(snapshot, file))) === manifest.snapshotFiles[file], "PARENT_CONFIGURATION_CHANGED");
  const dependencies = await dependencyFingerprint(workspaceRoot); ensure(same(dependencies, manifest.dependencies), "DEPENDENCIES_CHANGED");
  ensure(await fileHash(path.join(workspaceRoot, "prisma/schema.prisma")) === manifest.snapshotFiles["prisma/schema.prisma"] && await treeDigest(snapshot, "prisma/migrations") === manifest.migrationsSha256 && await treeDigest(workspaceRoot, "prisma/migrations") === manifest.migrationsSha256, "SCHEMA_OR_MIGRATION_CHANGE_UNSUPPORTED");
  ensure(await treeDigest(workspaceRoot) === options.sourceSha256, "REVIEWED_NEW_SOURCE_CHANGED");
  const reviewedConfiguration = Object.fromEntries(await Promise.all(SNAPSHOT_FILES.map(async file => [file, await fileHash(await exact(path.join(workspaceRoot, file)))])));
  const directory = await exact(path.join(parent, arm.directory)), identityFile = await exact(path.join(directory, "identity.json")), identity = await json(identityFile);
  ensure(identity.caseId === options.caseId && identity.sourceSha256 === PARENT_SOURCE && identity.objectiveSha256 === arm.objectiveSha256, "SELECTED_ARM_IDENTITY_MISMATCH");
  const histories = await inspectExecutions(directory, identity, options, manifest, alive), latest = histories.at(-1), failedRun = latest.failedRun; delete latest.failedRun;
  const checkpoint = await inspectCheckpoint(path.join(directory, "research.db"), options.caseId, identity, await migrationContract(snapshot));
  const auditFile = await exact(path.join(parent, options.pauseAudit)); ensure(await fileHash(auditFile) === options.pauseAuditSha256, "PAUSE_AUDIT_HASH_MISMATCH");
  const audit = await json(auditFile); assertPauseAudit(audit, options, checkpoint, failedRun, latest.recordedClosedAt);
  await readDatabaseProof(path.join(directory, "research.db"), "paused", options.afterPauseDatabaseSha256);
  const globalContract = { manifest: options.parentManifestSha256, source: PARENT_SOURCE, migrations: manifest.migrationsSha256, configurations: manifest.snapshotFiles, dependencies };
  const selectedArmSha256 = await treeDigest(parent, arm.directory);
  const githubVisibilityAudit = await verifyGithubVisibilityAudit({ ...options, cases: [options.caseId] }, home, checkpoint.githubInventory);
  await mkdir(destination); const childSnapshot = path.join(destination, "current-source"); await mkdir(path.join(childSnapshot, "prisma"), { recursive: true });
  await cp(path.join(workspaceRoot, "src"), path.join(childSnapshot, "src"), { recursive: true, force: false, errorOnExist: true });
  await cp(path.join(workspaceRoot, "prisma/migrations"), path.join(childSnapshot, "prisma/migrations"), { recursive: true, force: false, errorOnExist: true });
  const snapshotFiles = {};
  for (const file of SNAPSHOT_FILES) { await copyFile(await exact(path.join(workspaceRoot, file)), path.join(childSnapshot, file), constants.COPYFILE_EXCL); snapshotFiles[file] = await fileHash(path.join(childSnapshot, file)); }
  await assertSnapshotConfigurationUnchanged(workspaceRoot, childSnapshot, reviewedConfiguration);
  ensure(await treeDigest(workspaceRoot) === options.sourceSha256 && await treeDigest(childSnapshot) === options.sourceSha256 && await treeDigest(childSnapshot, "prisma/migrations") === manifest.migrationsSha256 && same(await dependencyFingerprint(workspaceRoot), dependencies), "SOURCE_CHANGED_DURING_FAILURE_FREEZE");
  const target = path.join(destination, arm.directory); await mkdir(target);
  await copyFile(path.join(directory, "research.db"), path.join(target, "research.db"), constants.COPYFILE_EXCL);
  ensure(await fileHash(path.join(target, "research.db")) === checkpoint.databaseSha256 && await fileHash(path.join(directory, "research.db")) === checkpoint.databaseSha256, "FAILED_DATABASE_CHANGED_DURING_COPY");
  const lineage = { batch: PARENT, directory: arm.directory, sourceSha256: PARENT_SOURCE, manifestSha256: options.parentManifestSha256, identitySha256: await fileHash(identityFile), selectedArmSha256, databaseSha256: checkpoint.databaseSha256, pauseAudit: { path: options.pauseAudit, sha256: options.pauseAuditSha256, beforeDatabaseSha256: options.beforePauseDatabaseSha256, afterDatabaseSha256: checkpoint.databaseSha256, failurePreserved: true }, failedExecution: options.execution, failureCode: options.failureCode, histories, checkpoint, githubVisibilityAudit, globalContract, otherArms: "Not read, hashed, copied, stopped or blocked by this preparation" };
  await writeNew(path.join(target, "identity.json"), { ...identity, sourceSha256: options.sourceSha256, researchOrigin: "repaired_failure_continuation", continuationFrom: lineage });
  await writeNew(path.join(target, "continuation-checkpoint.json"), { protocol: PROTOCOL, originalIdentity: identity, continuationFrom: lineage, bytesCopiedWithoutRowEdits: true, inheritedClaimsValid: "not_assumed_new_controller_revalidates_reuse", interruptedHistory: "Unknown outcomes remain unknown; no old terminal or metric record was manufactured" });
  ensure(await treeDigest(parent, arm.directory) === selectedArmSha256 && !await exists(path.join(directory, ".active-execution")) && await fileHash(manifestFile) === options.parentManifestSha256 && await treeDigest(snapshot) === PARENT_SOURCE && await fileHash(auditFile) === options.pauseAuditSha256, "SELECTED_PARENT_OR_GLOBAL_CONTRACT_CHANGED");
  await inspectExecutions(directory, identity, options, manifest, alive); // Recheck actual registered PIDs, conservatively rejecting reuse.
  for (const file of HARNESS) ensure(await fileHash(path.join(workspaceRoot, "scripts", file)) === manifest.harness[file], "STABLE_HARNESS_CHANGED_DURING_PREPARE");
  await assertSnapshotConfigurationUnchanged(workspaceRoot, childSnapshot, reviewedConfiguration);
  ensure(await treeDigest(workspaceRoot) === options.sourceSha256 && same(await dependencyFingerprint(workspaceRoot), dependencies), "REVIEWED_GLOBAL_CONTRACT_CHANGED_BEFORE_MANIFEST");
  const child = { ...manifest, batch: options.batch, preparedAt: new Date().toISOString(), sourceSha256: options.sourceSha256, snapshotFiles, dependencies, arms: [arm], researchOrigin: "repaired_failure_continuation", freshResearch: false, continuationProtocol: PROTOCOL, continuationFrom: lineage, preparationHelper: { file: path.basename(fileURLToPath(import.meta.url)), sha256: await fileHash(fileURLToPath(import.meta.url)) }, compatibilityKind: "KIND is the unchanged runner wire format, not a fresh-research claim", scope: "Byte-exact isolated failed-arm continuation after separate formal failed→paused control, under reviewed new source. Mixed interrupted/failed history retained; NOT fresh research, fair comparison, semantic acceptance or failure erasure.", externalScope: "Preparation is offline, reads no credentials, changes no parent rows and schedules no research. Later gateway/source execution requires separate explicit authorization.", prepareAuthorization: "Explicit one-case/execution/failure/source/manifest/pause-DB hash pins", automaticResume: false, preparationNetworkCalls: 0, databaseMigrationsApplied: 0, qualityAcceptance: false, humanReview: "not_performed", fairThreeEngineComparison: false };
  await writeNew(path.join(destination, "manifest.json"), child);
  return { status: "failed_arm_continuation_prepared_no_network_no_resume", batch: options.batch, caseId: options.caseId, execution: options.execution, sourceSha256: options.sourceSha256, manifest: child };
}
export async function main(args = process.argv.slice(2)) {
  const options = controlArguments(args);
  if (options.mode === "inspect") return inspectFailure();
  if (options.mode === "pause") return pause();
  return prepareFailedContinuation(options);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then(result => {
  console.log(JSON.stringify({ ...result, manifest: undefined }, null, 2));
  if (result.result && result.result.exitCode !== 0) process.exitCode = 1;
}).catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
