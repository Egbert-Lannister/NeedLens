/** Offline clone of ONE explicitly pinned failed R7 arm after a separate formal pause.
 * Does not inspect, hash, stop or copy other active arms. Never repairs history. */
import { constants } from "node:fs";
import { copyFile, cp, lstat, mkdir, readFile, readdir, realpath, stat } from "node:fs/promises";
import { isDeepStrictEqual as same } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, KIND, TARGET, FIXTURES, OWNER, objectiveFor, sha, fileHash, treeDigest, ensure, writeNew, safeFailure } from "./current-agent-acceptance-v07.mjs";
import { HARNESS, SNAPSHOT_FILES, dependencyFingerprint, migrationContract, inspectCheckpoint, verifyGithubVisibilityAudit } from "./prepare-current-agent-continuation-v07.mjs";
import { PROTECTED_TABLES } from "./inspect-failed-r7-sparse-v07.mjs";

export const PARENT = "current-production-20261004-r7";
export const PARENT_SOURCE = "2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7";
export const EXECUTION = "2026-10-04T17-14-35-267Z-e01a9f8a";
export const PROTOCOL = "explicit_failed_r7_sparse_arm_continuation_v1";
const HOME = "prisma/backups/verification/bench-v07";
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const safeName = value => typeof value === "string" && /^[\w-]+$/.test(value);
const exists = async file => stat(file).then(() => true).catch(error => { if (error.code === "ENOENT") return false; throw error; });
const json = async file => JSON.parse(await readFile(file, "utf8"));
const exact = async file => { ensure((await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase() && !(await lstat(file)).isSymbolicLink(), "FAILED_CONTINUATION_PATH_ALIAS"); return file; };
const processAlive = pid => { ensure(Number.isSafeInteger(pid) && pid > 0, "REGISTERED_PID_REQUIRED"); try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };

export function failureArguments(args) {
  const result = {}, seen = new Set();
  for (const arg of args) {
    const m = /^--([a-z][a-z0-9-]*)(?:=(.*))?$/.exec(arg); ensure(m && !seen.has(m[1]), "UNKNOWN_OR_DUPLICATE_FAILURE_ARGUMENT"); seen.add(m[1]);
    const [, name, value] = m;
    if (["prepare-failed-continuation", "prepare-authorized"].includes(name)) ensure(value === undefined, "FLAG_MUST_NOT_HAVE_VALUE");
    else { ensure(["parent", "batch", "case", "execution", "expected-parent-source-sha256", "expected-parent-manifest-sha256", "expected-source-sha256", "expected-failure-code", "pause-audit", "expected-pause-audit-sha256", "expected-before-pause-db-sha256", "github-visibility-audit", "expected-github-visibility-audit-sha256"].includes(name) && value, "UNKNOWN_FAILURE_ARGUMENT"); result[name] = value; }
  }
  ensure(seen.has("prepare-failed-continuation") && seen.has("prepare-authorized"), "EXPLICIT_OFFLINE_FAILURE_PREPARE_REQUIRED");
  const options = { authorized: true, parent: result.parent, batch: result.batch, caseId: result.case, execution: result.execution, parentSourceSha256: result["expected-parent-source-sha256"], parentManifestSha256: result["expected-parent-manifest-sha256"], sourceSha256: result["expected-source-sha256"], failureCode: result["expected-failure-code"], pauseAudit: result["pause-audit"], pauseAuditSha256: result["expected-pause-audit-sha256"], beforePauseDatabaseSha256: result["expected-before-pause-db-sha256"], githubVisibilityAudit: result["github-visibility-audit"], githubVisibilityAuditSha256: result["expected-github-visibility-audit-sha256"] };
  validateOptions(options); return options;
}
function validateOptions(o) {
  ensure(o.authorized === true && o.parent === PARENT && o.parentSourceSha256 === PARENT_SOURCE, "EXPLICIT_PINNED_R7_REQUIRED");
  ensure(o.batch === "current-production-20261004-r8" && Object.hasOwn(FIXTURES, o.caseId), "ONE_EXPLICIT_CASE_AND_NEW_BATCH_REQUIRED");
  ensure(safeName(o.execution) && o.execution === EXECUTION && o.caseId === "sparse" && o.failureCode === "RESEARCH_STAGE_FAILED", "FAILED_EXECUTION_AND_CODE_REQUIRED");
  ensure([o.parentManifestSha256, o.sourceSha256, o.pauseAuditSha256, o.beforePauseDatabaseSha256].every(hash) && o.sourceSha256 !== PARENT_SOURCE, "EXPLICIT_REVIEWED_HASHES_REQUIRED");
  ensure(typeof o.pauseAudit === "string" && new RegExp(`^operator-controls/pause-[\\w-]+/${o.caseId}/result\\.json$`).test(o.pauseAudit), "EXPLICIT_SCOPED_PAUSE_AUDIT_REQUIRED");
  ensure(o.githubVisibilityAudit === undefined ? o.githubVisibilityAuditSha256 === undefined : typeof o.githubVisibilityAudit === "string" && hash(o.githubVisibilityAuditSha256), "GITHUB_AUDIT_PIN_REQUIRED");
}
export function assertDeadRegistration(owner, child, execution, alive) {
  ensure(owner?.execution === execution && Number.isSafeInteger(owner.pid) && owner.pid > 0 && Number.isSafeInteger(child?.pid) && child.pid > 0, "REGISTERED_EXECUTOR_IDENTITY_MISSING");
  // PID reuse is conservatively rejected: any currently alive PID is ambiguous.
  ensure(!alive(owner.pid) && !alive(child.pid), "EXECUTOR_ALIVE_OR_PID_REUSED");
}
export function classifyExecution({ latest, metrics, run, result, execution, caseId, identity, failureCode }) {
  if (!latest && metrics === undefined && run === undefined && result === undefined) return "unknown_interrupted";
  ensure(metrics && run && result, "PARTIAL_TERMINAL_RECORDS_REQUIRE_SEPARATE_REVIEW");
  ensure(metrics.kind === KIND && metrics.caseId === caseId && metrics.engine === 3 && metrics.sourceSha256 === PARENT_SOURCE && metrics.sourceSnapshotUnchanged === true && metrics.qualityAcceptance === false && metrics.humanReview === "not_performed" && metrics.reportsEditedByHarness === false && same(metrics.gateway, TARGET), "FAILED_TERMINAL_METRICS_IDENTITY_MISMATCH");
  ensure(result.caseId === caseId && result.execution === execution && result.exitCode === 1 && result.signal === null && !result.spawnFailure && Number.isFinite(Date.parse(result.closedAt)), "FAILED_TERMINAL_EXIT_UNPROVEN");
  ensure(run.id === identity.runId && run.project_id === identity.projectId && run.engine_version === 3 && run.server_advance === false && run.objective === objectiveFor(caseId) && metrics.runId === run.id && metrics.projectId === run.project_id, "FAILED_TERMINAL_RUN_IDENTITY_MISMATCH");
  if (latest) {
    ensure(metrics.status === "failed_not_accepted" && metrics.failure?.code === failureCode && run.status === "failed" && typeof run.error === "string" && run.error.length > 0 && metrics.stage === run.current_stage && run.current_stage === "analyzing", "LATEST_MUST_BE_REAL_FAILED_EXECUTION");
    return "failed_not_accepted";
  }
  ensure(metrics.status === "failed_not_accepted" && typeof metrics.failure?.code === "string" && run.status === "failed" || metrics.status === "stopped_by_operator" && !metrics.failure && run.status === "paused", "HISTORICAL_TERMINAL_NOT_RECOGNIZED");
  return metrics.status;
}
export function assertPauseAudit(audit, options, checkpoint, failedRun, failedExecutionClosedAt) {
  ensure(audit?.caseId === options.caseId && audit.runId === checkpoint.runId && audit.action === "pause" && audit.sourceSha256 === PARENT_SOURCE && audit.attemptedNetworkCalls === 0 && audit.failureErrorPreserved === true && audit.alreadyTerminal === false, "PAUSE_AUDIT_IDENTITY_MISMATCH");
  ensure(audit.before?.status === "failed" && audit.after?.status === "paused" && audit.before.runId === checkpoint.runId && audit.before.projectId === checkpoint.projectId && audit.before.owner === OWNER && audit.before.revision === checkpoint.revision && audit.after.revision === checkpoint.revision && audit.before.stage === checkpoint.stage && audit.after.stage === checkpoint.stage, "FAILED_TO_PAUSED_TRANSITION_REQUIRED");
  ensure(audit.before.error === failedRun.error && audit.after.error === failedRun.error && audit.before.leaseHeld === false && !audit.before.leaseUntil && audit.after.leaseHeld === false && !audit.after.leaseUntil && audit.before.databaseSha256 === options.beforePauseDatabaseSha256 && audit.after.databaseSha256 === checkpoint.databaseSha256, "PAUSE_DATABASE_OR_FAILURE_BINDING_MISMATCH");
  ensure(audit.command?.expectedRevision === checkpoint.revision && typeof audit.command.idempotencyKey === "string" && audit.command.idempotencyKey.length > 0 && Number.isFinite(Date.parse(audit.command.expectedUpdatedAt)) && Number.isFinite(Date.parse(audit.pausedAt)) && Number.isSafeInteger(audit.preservedFailedSteps) && audit.preservedFailedSteps >= 1, "FORMAL_PAUSE_COMMAND_REQUIRED");
  const protectedRows = audit.protectedResearchTables;
  ensure(protectedRows?.unchanged === true && same(Object.keys(protectedRows.before || {}).sort(), [...PROTECTED_TABLES].sort()) && same(protectedRows.before, protectedRows.after) && Object.values(protectedRows.before).every(row => Number.isSafeInteger(row.rows) && row.rows >= 0 && hash(row.sha256)), "PAUSE_RESEARCH_TABLES_NOT_PROVEN_UNCHANGED");
  const closedAt = Date.parse(failedExecutionClosedAt), observedAt = Date.parse(audit.before.observedAt), pausedAt = Date.parse(audit.pausedAt);
  ensure(Number.isFinite(closedAt) && Number.isFinite(observedAt) && observedAt >= closedAt && pausedAt >= observedAt, "PAUSE_MUST_FOLLOW_FAILED_EXECUTION_EXIT");
}
export async function assertSnapshotConfigurationUnchanged(root, snapshot, reviewed) {
  ensure(same(Object.keys(reviewed).sort(), [...SNAPSHOT_FILES].sort()), "REVIEWED_CONFIGURATION_INCOMPLETE");
  for (const file of SNAPSHOT_FILES) ensure(await fileHash(await exact(path.join(root, file))) === reviewed[file] && await fileHash(await exact(path.join(snapshot, file))) === reviewed[file], "CONFIGURATION_CHANGED_DURING_FAILURE_FREEZE");
}
async function inspectExecutions(directory, identity, options, manifest, alive) {
  ensure(!await exists(path.join(directory, ".active-execution")), "SELECTED_ARM_STILL_ACTIVE");
  const entries = await readdir(directory, { withFileTypes: true });
  ensure(entries.every(e => !e.isSymbolicLink()), "SELECTED_ARM_LINK_FORBIDDEN");
  const names = [];
  for (const entry of entries) if (entry.isDirectory() && await exists(path.join(directory, entry.name, "execution.json"))) names.push(entry.name);
  names.sort(); ensure(names.at(-1) === options.execution, "EXPLICIT_FAILURE_IS_NOT_LATEST_EXECUTION");
  const registrations = new Map();
  for (const entry of entries.filter(e => e.isDirectory() && /^recovered-lock-[\w-]+$/.test(e.name))) {
    const owner = await json(await exact(path.join(directory, entry.name, "owner.json"))), child = await json(await exact(path.join(directory, entry.name, "child.json")));
    ensure(!registrations.has(owner.execution), "DUPLICATE_EXECUTOR_REGISTRATION"); registrations.set(owner.execution, { owner, child, path: entry.name });
  }
  const observations = [];
  for (const name of names) {
    ensure(safeName(name), "UNSAFE_EXECUTION_PATH");
    const output = path.join(directory, name), launch = await json(await exact(path.join(output, "execution.json")));
    ensure(launch.sourceSha256 === PARENT_SOURCE && same(launch.sourceConfiguration, manifest.sourceConfiguration), "EXECUTION_SOURCE_CHANGED");
    const optional = async file => await exists(path.join(output, file)) ? json(await exact(path.join(output, file))) : undefined;
    const metrics = await optional("metrics.json"), run = await optional("run.json"), result = await optional("process-result.json");
    const classification = classifyExecution({ latest: name === options.execution, metrics, run, result, execution: name, caseId: options.caseId, identity, failureCode: options.failureCode });
    const released = path.join(output, "released-executor-lock");
    let registration;
    if (await exists(released)) registration = { owner: await json(await exact(path.join(released, "owner.json"))), child: await json(await exact(path.join(released, "child.json"))), path: `${name}/released-executor-lock` };
    else { ensure(classification === "unknown_interrupted", "FAILED_EXECUTION_LOCK_MUST_BE_RELEASED"); registration = registrations.get(name); }
    ensure(registration, "INTERRUPTED_EXECUTOR_REGISTRATION_REQUIRED"); assertDeadRegistration(registration.owner, registration.child, name, alive);
    const callDir = path.join(output, "calls"); ensure(await exists(callDir), "RAW_CALL_DIRECTORY_REQUIRED");
    const callNames = await readdir(callDir), started = callNames.filter(n => /^\d+\.started\.json$/.test(n)), finished = new Set(callNames.filter(n => /^\d+\.finished\.json$/.test(n)).map(n => n.replace(".finished.json", "")));
    const history = { execution: name, classification, sourceSha256: PARENT_SOURCE, treeSha256: await treeDigest(directory, name), registeredOwner: registration.owner, registeredChild: registration.child, registrationPath: registration.path, recordedStartedRequests: started.length, startedWithoutFinishedRecord: started.filter(n => !finished.has(n.replace(".started.json", ""))).length, providerCostUsd: null, usageInterpretation: "Actual historical raw records retained; unfinished requests have unknown outcome and cost. No exit/usage data invented.", ...(metrics ? { recordedMetricsStatus: metrics.status, recordedFailure: metrics.failure, recordedPhysicalRequests: metrics.physicalRequestsThisExecution, recordedClosedAt: result.closedAt } : {}) };
    observations.push(history);
    if (name === options.execution) history.failedRun = run;
  }
  return observations;
}

export async function prepareFailedContinuation(options, { workspaceRoot = ROOT, alive = processAlive } = {}) {
  validateOptions(options);
  const home = await exact(path.join(workspaceRoot, HOME)), parent = await exact(path.join(home, PARENT)), destination = path.join(home, options.batch);
  ensure(!await exists(destination), "FAILED_CONTINUATION_DESTINATION_EXISTS");
  const manifestFile = await exact(path.join(parent, "manifest.json")); ensure(await fileHash(manifestFile) === options.parentManifestSha256, "PARENT_MANIFEST_HASH_MISMATCH");
  const manifest = await json(manifestFile), snapshot = await exact(path.join(parent, "current-source"));
  ensure(manifest.kind === KIND && manifest.batch === PARENT && manifest.sourceSha256 === PARENT_SOURCE && same(manifest.target, TARGET) && manifest.qualityAcceptance === false && manifest.humanReview === "not_performed" && await treeDigest(snapshot) === PARENT_SOURCE, "PINNED_PARENT_MANIFEST_INVALID");
  ensure(manifest.researchOrigin === "repaired_failure_continuation" && manifest.freshResearch === false && manifest.continuationProtocol === "explicit_failed_r6_sparse_arm_continuation_v1" && manifest.continuationFrom?.batch === "current-production-20261004-r6" && manifest.continuationFrom?.sourceSha256 === "3229614c9023a7f4aa47c5281027db1ea1aede303783cd24939893bdf1d7a49b", "PINNED_R7_LINEAGE_INVALID");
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
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) prepareFailedContinuation(failureArguments(process.argv.slice(2))).then(result => console.log(JSON.stringify({ ...result, manifest: undefined }))).catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
