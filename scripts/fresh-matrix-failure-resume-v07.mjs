/** Explicit continuation of four audited, naturally failed R2 v3 arms. Never resets research. */
import { readFile, readdir, lstat, realpath, mkdir, copyFile, rename, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readTerminal, summarizeTerminal } from "./fresh-matrix-terminal-summary-v07.mjs";
import { isAlive, runRecoveryChild } from "./fresh-matrix-interruption-v07.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const FAILURE_KIND = "fresh_r2_v3_natural_transport_failure_continuation_v1";
export const BATCH = "fresh-comparison-20261004-r2";
const OWNER = "benchmark-v07-isolated-owner", SOURCE = "cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18";
const WORKER = "3920f2c1d498a6e70893231c60db29f5225b7339328d088c22e132405ec557f1";
export const REVIEWED = Object.freeze({
  consumer: { execution: "resume-interruption-2026-10-05T01-46-39-609Z-763cf559", arm: "1f7fa3369ec20d9dc18c5370df9e89d9fef8b602779d8b3c5bd80507428e5f05", terminal: "f5865b7c14758da4e0915dd2ff5fb8c2f07bdb547e74c60b0bc594dfe86d329f", database: "d1390b49adaf5102e451a3a5f4eef18522cb7464137d64c18e8feb7e24add98d" },
  developer: { execution: "execution", arm: "33f6cc4d5b752b2fd0a3e00ea6a81bbbce16fb5d0bd9a0c8e43919a763284d7e", terminal: "45e52c96bfc3eb3688d310c44d7e108f4dbcc85834ce3df9ebe429e76aa35b58", database: "f83f6e65c9410bcd091d0404ea2270d9e5f1fc2c94d308d774a8353313932080" },
  specific: { execution: "execution", arm: "e40db50832d2b84fed488595f2c8626facfad3a62a90985dcbc98b3ba3dd56cc", terminal: "c5ff4810fba9f0222043b8f3535b8d82f15223390a815663d79b55812b4b3bc6", database: "a5bde8cb7ff489cc75064615f47db3f2e89d1548e063080f67f650e3c8901f3c" },
  sparse: { execution: "execution", arm: "d8eff6b5522e5f7886f1ef7b1346583254f0708de1beee01578cd1efa8cc3709", terminal: "f0593b2e10de054eff5adbe1a4868fdf0ec28f71c5ff64e88631a4ce5e092dd2", database: "5e2c98147f040d94a7d561449a0a8e9c5777d0aeba258eb1836fc8b8fe64ca6a" },
});
const hash = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const ensure = (x, code) => { if (!x) throw Error(code); };
const sha = x => createHash("sha256").update(x).digest("hex");
const json = async file => JSON.parse(await readFile(file, "utf8"));
const fileHash = async file => sha(await readFile(file));
const exists = file => lstat(file).then(() => true).catch(e => { if (e.code === "ENOENT") return false; throw e; });
const writeNew = (file, value) => writeFile(file, typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
async function exact(file, directory = false) {
  const s = await lstat(file);
  ensure(!s.isSymbolicLink() && (await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase() && (directory ? s.isDirectory() : s.isFile() && s.nlink === 1), "FAILURE_PATH_ALIAS_OR_TYPE");
  return s;
}
async function inventory(folder, prefix = "") {
  await exact(folder, true); const rows = [];
  for (const name of (await readdir(folder)).sort()) {
    const file = path.join(folder, name), s = await lstat(file);
    if (s.isDirectory()) rows.push(...await inventory(file, prefix + name + "/"));
    else { await exact(file); ensure(s.size <= 64 * 1024 * 1024, "FAILURE_RECORD_SIZE_LIMIT"); rows.push({ file: prefix + name, bytes: s.size, sha256: await fileHash(file) }); }
  }
  return rows;
}
export function failureArguments(args) {
  const values = {}, flags = new Set();
  for (const arg of args) {
    const m = /^--([a-z0-9-]+)(?:=(.*))?$/.exec(arg);
    ensure(m && !flags.has(m[1]), "FAILURE_ARGUMENT_INVALID"); flags.add(m[1]);
    if (["inspect-failure", "prepare-failure", "resume-failure", "execute-authorized"].includes(m[1])) ensure(m[2] === undefined, "FAILURE_FLAG_VALUE");
    else { ensure(["batch", "case", "engine", "execution", "expected-arm-sha256", "expected-terminal-sha256", "expected-checkpoint-sha256", "review", "expected-review-sha256"].includes(m[1]) && m[2], "FAILURE_ARGUMENT_UNKNOWN"); values[m[1]] = m[2]; }
  }
  const modes = ["inspect-failure", "prepare-failure", "resume-failure"].filter(v => flags.has(v)), pin = REVIEWED[values.case];
  ensure(modes.length === 1 && values.batch === BATCH && values.engine === "3" && pin && values.execution === pin.execution && values["expected-arm-sha256"] === pin.arm && values["expected-terminal-sha256"] === pin.terminal, "FAILURE_EXACT_REVIEWED_SCOPE_REQUIRED");
  const mode = modes[0].split("-")[0];
  ensure(flags.has("execute-authorized") === (mode === "resume"), "FAILURE_EXECUTION_AUTHORIZATION_REQUIRED");
  ensure(mode === "prepare" ? hash(values["expected-checkpoint-sha256"]) : !values["expected-checkpoint-sha256"], "FAILURE_CHECKPOINT_PIN_REQUIRED");
  ensure(mode === "resume" ? /^failure-reviews\/recovery-[\w-]+\/review\.json$/.test(values.review || "") && hash(values["expected-review-sha256"]) : !values.review && !values["expected-review-sha256"], "FAILURE_REVIEW_PIN_REQUIRED");
  return { mode, batch: BATCH, caseId: values.case, engine: 3, execution: values.execution, armSha256: pin.arm, terminalSha256: pin.terminal, checkpointSha256: values["expected-checkpoint-sha256"], review: values.review, reviewSha256: values["expected-review-sha256"] };
}
export function assertFailureRun(run, manifest, now = Date.now()) {
  ensure(run && run.userId === OWNER && run.objective === manifest.objective && run.ideaDescription === manifest.objective && run.targetUsers === manifest.audience && run.engineVersion === 3 && run.status === "failed" && run.currentStage === "analyzing" && run.error === "Connection error." && !run.serverAdvance && run.completedAt == null, "FAILURE_NATIVE_CHECKPOINT_CHANGED");
  ensure(run.leaseToken == null && run.leaseUntil == null || typeof run.leaseToken === "string" && run.leaseToken.length > 0 && Number(run.leaseUntil) > 0 && Number(run.leaseUntil) < now, "FAILURE_RELEASED_OR_EXPIRED_LEASE_REQUIRED");
  const state = JSON.parse(run.researchState);
  ensure(state.revision === 1 && state.round === 1 && !state.snapshotId && (!state.questions || !state.questions.length), "FAILURE_REVISION_OR_STAGE_CHANGED");
}
export function assertNaturalFailure(snapshot) {
  const { saved, result, metrics, calls } = snapshot;
  ensure(result.exitCode === 1 && result.signal === null && !result.spawnFailure && metrics.status === "failed_not_accepted" && metrics.failure === "BASELINE_TERMINAL_OR_OPERATOR_ATTENTION" && saved.run?.status === "failed" && saved.run.current_stage === "analyzing" && saved.run.error === "Connection error.", "FAILURE_NATURAL_TRANSPORT_TERMINAL_REQUIRED");
  ensure(!saved.run.research?.evaluation && !saved.run.research?.snapshotId && !Object.values(saved.run.research?.artifacts || {}).some(Boolean), "FAILURE_UNREVIEWED_ARTIFACTS");
  const starts = calls.filter(c => c.type === "started").sort((a,b) => a.number-b.number), last = starts.slice(-3);
  ensure(last.length === 3 && last.every(s => s.service === "model" && calls.some(c => c.number === s.number && c.type === "failed" && c.failure === "PUBLIC_TRANSPORT_FAILED" && c.receivedResponse === false) && !calls.some(c => c.number === s.number && c.type === "finished")), "FAILURE_LAST_NATIVE_RETRIES_NOT_TRANSPORT");
  ensure(starts.every(s => calls.filter(c => c.number === s.number && c.type !== "started").length === 1), "FAILURE_UNRESOLVED_OR_AMBIGUOUS_REQUEST");
}
export async function inspectFailure(options, { root = ROOT, alive = isAlive, verify = true, now = Date.now(), readTerminalImpl = readTerminal } = {}) {
  const pin = REVIEWED[options.caseId];
  ensure(options.batch === BATCH && options.engine === 3 && pin && options.execution === pin.execution && options.armSha256 === pin.arm && options.terminalSha256 === pin.terminal, "FAILURE_EXACT_REVIEWED_SCOPE_REQUIRED");
  const arm = path.join(root, "prisma/backups/verification/bench-v07", BATCH, options.caseId + "-engine3");
  await exact(arm, true);
  const snapshot = await readTerminalImpl(options, { root, alive }); assertNaturalFailure(snapshot);
  const manifest = snapshot.manifest;
  ensure(manifest.workspaceRoot === root && manifest.sourceSha256 === SOURCE, "FAILURE_RUNTIME_ROOT_OR_SOURCE_CHANGED");
  if (verify) await (await import(pathToFileURL(path.join(arm, "harness/baseline-arm-runner-v07.mjs")))).verifyComparisonArm(manifest, arm);
  const database = path.join(arm, "research.db"); await exact(database);
  for (const suffix of ["-wal", "-shm", "-journal"]) ensure(!await exists(database + suffix), "FAILURE_DATABASE_SIDECAR");
  const databaseSha256 = await fileHash(database);
  ensure(databaseSha256 === snapshot.metrics.databaseSha256 && (!verify || databaseSha256 === pin.database), "FAILURE_DATABASE_NOT_CLOSED_CHECKPOINT");
  const db = new DatabaseSync(database, { readOnly: true }); let run, counts;
  try {
    ensure(db.prepare("PRAGMA quick_check").get().quick_check === "ok", "FAILURE_DATABASE_INTEGRITY");
    const rows = db.prepare("SELECT r.*,p.userId,p.ideaDescription,p.targetUsers FROM ValidationRun r JOIN Project p ON p.id=r.projectId").all();
    ensure(rows.length === 1 && db.prepare("SELECT COUNT(*) AS n FROM User").get().n === 1 && db.prepare("SELECT COUNT(*) AS n FROM Project").get().n === 1, "FAILURE_ISOLATED_DATABASE_REQUIRED");
    run = rows[0]; assertFailureRun(run, manifest, now);
    ensure(run.id === snapshot.saved.run.id && new Date(Number(run.updatedAt)).toISOString() === snapshot.saved.run.updated_at, "FAILURE_DATABASE_RUN_BINDING_CHANGED");
    for (const table of ["ResearchSnapshot", "ResearchEvaluation", "AiOutput"]) ensure(db.prepare("SELECT COUNT(*) AS n FROM " + table).get().n === 0, "FAILURE_UNREVIEWED_ARTIFACTS");
    const plan = db.prepare("SELECT * FROM ResearchPlan WHERE runId=? AND revision=1 ORDER BY version DESC LIMIT 1").get(run.id);
    ensure(plan && plan.approvedAt != null, "FAILURE_APPROVED_PLAN_REQUIRED");
    counts = Object.fromEntries(["ResearchTask", "ResearchEvidence", "ResearchClaimV3"].map(t => [t, db.prepare("SELECT COUNT(*) AS n FROM " + t).get().n]));
  } finally { db.close(); }
  const originals = await inventory(path.join(arm, options.execution));
  const owner = await json(path.join(arm, options.execution, "released-executor-lock/owner.json")), child = await json(path.join(arm, options.execution, "released-executor-lock/child.json"));
  const ancestorOriginals = options.caseId === "consumer" ? await inventory(path.join(arm, "execution")) : null;
  const checkpoint = { kind: FAILURE_KIND, batch: BATCH, caseId: options.caseId, engine: 3, owner: OWNER, armManifestSha256: options.armSha256, sourceSha256: SOURCE, sourceExecution: options.execution, terminalSha256: snapshot.terminalSha256, databaseSha256, runId: run.id, projectId: run.projectId, revision: 1, stage: "analyzing", updatedAt: snapshot.saved.run.updated_at, registeredPids: [owner.pid, child.pid], originalTerminalOutcome: "naturally_failed_model_transport", originalClosedAt: snapshot.result.closedAt, originalFailure: "Connection error.", priorUsage: summarizeTerminal(snapshot).usage, counts, originals, ancestorOriginals, terminalInputs: snapshot.inventory, resumeBody: {}, retryFailedSources: false };
  const checkpointSha256 = sha(JSON.stringify(checkpoint));
  if (options.checkpointSha256) ensure(checkpointSha256 === options.checkpointSha256, "FAILURE_CHECKPOINT_CHANGED");
  ensure(!alive(owner.pid) && !alive(child.pid) && !await exists(path.join(arm, ".active-execution")) && await fileHash(database) === databaseSha256 && JSON.stringify(originals) === JSON.stringify(await inventory(path.join(arm, options.execution))), "FAILURE_CHANGED_DURING_INSPECTION");
  return { arm, manifest, checkpoint, checkpointSha256, databaseWrites: 0, networkCalls: 0 };
}

/** Mechanical harness delta. The native while loop is unchanged except integrity verification. */
export function failureWorker(original) {
  ensure(sha(original) === WORKER, "FAILURE_WORKER_BASE_CHANGED"); let source = original.toString("utf8"); const substitutions = [];
  const replace = (before, after, label) => { ensure(source.split(before).length === 2, "FAILURE_PATCH_ANCHOR_CHANGED"); source = source.replace(before, after); substitutions.push({ label, beforeSha256: sha(before), afterSha256: sha(after) }); };
  replace('import { assertUnexpandedPlan } from "./baseline-plan-review-v07.mjs";', 'import { assertUnexpandedPlan } from "./baseline-plan-review-v07.mjs";\nimport { validateFailureWorker, verifyFailureHarness, assertResumedCheckpoint } from "./fresh-matrix-failure-resume-v07.mjs";', "import_failure_guards");
  replace('/^resume-plan-[\\w-]+$/.test(path.basename(output))', '/^resume-failure-[\\w-]+$/.test(path.basename(output))', "distinct_failure_namespace");
  replace('  await verifyComparisonArm(manifest, arm);\n  let review;', '  await verifyComparisonArm(manifest, arm);\n  const continuation = await validateFailureWorker({ arm, output, manifest });\n  let review;', "bind_closed_checkpoint_and_backup");
  replace('    if (!review) execFileSync(', '    if (!review && !continuation) execFileSync(', "never_migrate_closed_database");
  replace('    if (review) {\n      ensure(await db.user.count()', '    if (review || continuation) {\n      ensure(await db.user.count()', "restore_existing_project");
  replace('project = await db.project.findUniqueOrThrow({ where: { id: review.projectId } });', 'project = await db.project.findUniqueOrThrow({ where: { id: continuation.projectId } });', "bind_existing_project");
  replace('    run = review ? await controller.getResearchRun(review.runId) :', '    run = continuation ? await controller.getResearchRun(continuation.runId) : review ? await controller.getResearchRun(review.runId) :', "restore_failed_native_run");
  replace('    await persist(review ? "restored_review_checkpoint" : "created");', '    await persist("restored_natural_failure_checkpoint");\n    const beforeResume = run;\n    run = await operation("resume", {}, () => controller.controlResearch(run.id, "resume", {}));\n    assertResumedCheckpoint(beforeResume, run);\n    await persist("resumed_by_formal_native_control_without_source_reset");', "formal_versioned_idempotent_resume");
  replace('      await verifyComparisonArm(manifest, arm);', '      await verifyComparisonArm(manifest, arm);\n      await verifyFailureHarness(continuation.reviewFile, process.env.N2C_FAILURE_REVIEW_SHA256);', "integrity_each_advance");
  replace('verify: () => verifyComparisonArm(manifest, arm),', 'verify: async () => { await verifyComparisonArm(manifest, arm); await verifyFailureHarness(continuation.reviewFile, process.env.N2C_FAILURE_REVIEW_SHA256); },', "integrity_at_terminal");
  replace('continuation: Boolean(review), sourceExecution: review?.sourceExecution, reviewSha256: review ? process.env.N2C_BASELINE_REVIEW_SHA256 : undefined,', 'continuation: true, sourceExecution: continuation.sourceExecution, failureProtocol: "fresh_r2_v3_natural_transport_failure_continuation_v1", failureReviewSha256: process.env.N2C_FAILURE_REVIEW_SHA256, originalTerminalOutcome: continuation.originalTerminalOutcome, researchOrigin: "same_fresh_arm_natural_failure_continuation", resumedHistory: true,', "honest_independent_accounting");
  return { source, substitutions, originalSha256: sha(original), derivedSha256: sha(source) };
}
export function assertResumedCheckpoint(before, after) {
  ensure(before.status === "failed" && before.error === "Connection error." && before.current_stage === "analyzing" && after.id === before.id && after.status === "running" && after.current_stage === "analyzing" && after.error == null && after.research.revision === before.research.revision, "FAILURE_FORMAL_RESUME_CHANGED_SCOPE");
  for (const key of ["project_id", "engine_version", "objective"]) ensure(JSON.stringify(before[key]) === JSON.stringify(after[key]), "FAILURE_FORMAL_RESUME_CHANGED_SCOPE");
  for (const key of ["plan", "planVersion", "planApproved", "tasks", "evidence", "evaluation", "snapshotId", "round", "noProgressRounds", "artifacts", "sourceStatuses", "questions", "answers", "messages", "stopReason", "history"])
    ensure(JSON.stringify(before.research[key]) === JSON.stringify(after.research[key]), "FAILURE_FORMAL_RESUME_RESET_RESEARCH");
}
export async function verifyFailureHistory(arm, review) {
  ensure(JSON.stringify(await inventory(path.join(arm, review.sourceExecution))) === JSON.stringify(review.originals), "FAILURE_OLD_EXECUTION_CHANGED");
  if (review.ancestorOriginals) ensure(JSON.stringify(await inventory(path.join(arm, "execution"))) === JSON.stringify(review.ancestorOriginals), "FAILURE_ANCESTOR_EXECUTION_CHANGED");
  for (const item of review.terminalInputs) {
    ensure(item.file === "../comparison-plan.json" || !path.isAbsolute(item.file) && !item.file.split(/[\\/]/).includes(".."), "FAILURE_TERMINAL_INPUT_PATH");
    const file = path.resolve(arm, item.file); await exact(file);
    ensure((await lstat(file)).size === item.bytes && await fileHash(file) === item.sha256, "FAILURE_TERMINAL_ANCESTRY_CHANGED");
  }
}
export async function verifyFailureHarness(reviewFile, expectedSha) {
  await exact(reviewFile); ensure(hash(expectedSha) && await fileHash(reviewFile) === expectedSha, "FAILURE_REVIEW_CHANGED");
  const review = await json(reviewFile), pin = REVIEWED[review.caseId], directory = path.dirname(reviewFile);
  ensure(review.kind === FAILURE_KIND && review.batch === BATCH && review.engine === 3 && review.owner === OWNER && pin && review.sourceExecution === pin.execution && review.armManifestSha256 === pin.arm && review.terminalSha256 === pin.terminal && review.databaseSha256 === pin.database && review.sourceSha256 === SOURCE && review.originalTerminalOutcome === "naturally_failed_model_transport" && review.retryFailedSources === false && JSON.stringify(review.resumeBody) === "{}", "FAILURE_REVIEW_SCOPE_CHANGED");
  const backup = path.join(directory, "database-before-resume.db"); await exact(backup); ensure(await fileHash(backup) === review.databaseSha256, "FAILURE_BACKUP_CHANGED");
  for (const [name, digest] of Object.entries(review.recoveryHarnessHashes)) {
    ensure(/^[\w.-]+$/.test(name) && hash(digest), "FAILURE_HARNESS_NAME_INVALID");
    const file = path.join(directory, "harness", name); await exact(file); ensure(await fileHash(file) === digest, "FAILURE_HARNESS_CHANGED");
  }
  return review;
}
export async function prepareFailure(options) {
  ensure(options.mode === "prepare", "FAILURE_PREPARE_MODE_REQUIRED");
  const { arm, manifest, checkpoint, checkpointSha256 } = await inspectFailure(options);
  const directory = path.join(arm, "failure-reviews", "recovery-" + new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8));
  await mkdir(path.dirname(directory), { recursive: true }); await mkdir(directory); await mkdir(path.join(directory, "harness"));
  await copyFile(path.join(arm, "research.db"), path.join(directory, "database-before-resume.db"), constants.COPYFILE_EXCL);
  ensure(await fileHash(path.join(directory, "database-before-resume.db")) === checkpoint.databaseSha256, "FAILURE_BACKUP_COPY_CHANGED");
  const recoveryHarnessHashes = {};
  for (const [name, expected] of Object.entries(manifest.helperHashes)) {
    const input = path.join(arm, "harness", name), output = path.join(directory, "harness", name);
    ensure(await fileHash(input) === expected, "FAILURE_FROZEN_HELPER_CHANGED"); await copyFile(input, output, constants.COPYFILE_EXCL); recoveryHarnessHashes[name] = await fileHash(output);
  }
  const derived = failureWorker(await readFile(path.join(arm, "harness/baseline-arm-runner-v07.worker.test.ts"))), worker = "failed-arm-v07.worker.test.ts";
  await writeNew(path.join(directory, "harness", worker), derived.source); recoveryHarnessHashes[worker] = derived.derivedSha256;
  const input = await readFile(path.join(arm, "harness/baseline-arm-runner-v07.config.mjs"), "utf8");
  ensure(input.split("baseline-arm-runner-v07.worker.test.ts").length === 2, "FAILURE_CONFIG_ANCHOR_CHANGED");
  const config = input.replace("baseline-arm-runner-v07.worker.test.ts", worker);
  await writeNew(path.join(directory, "harness/failed-arm-v07.config.mjs"), config); recoveryHarnessHashes["failed-arm-v07.config.mjs"] = sha(config);
  for (const name of ["fresh-matrix-failure-resume-v07.mjs", "fresh-matrix-terminal-summary-v07.mjs", "fresh-matrix-interruption-v07.mjs"]) {
    await copyFile(path.join(ROOT, "scripts", name), path.join(directory, "harness", name), constants.COPYFILE_EXCL); recoveryHarnessHashes[name] = await fileHash(path.join(directory, "harness", name));
  }
  await inspectFailure({ ...options, checkpointSha256 });
  const review = { ...checkpoint, checkpointSha256, preparedAt: new Date().toISOString(), databaseBackup: "database-before-resume.db", recoveryHarnessHashes, workerDelta: { originalSha256: derived.originalSha256, derivedSha256: derived.derivedSha256, substitutions: derived.substitutions, nativeSourceChanged: false }, oldExecutionDisposition: "Preserve every original terminal, call, command and step byte; no failure erasure", authorization: "Only resume current analysis. Native future in-plan replanning may collect more public materials; source/model profile unchanged. No new plan/conclusion authority.", freshResearch: false, freshOriginRetained: true, qualityAcceptance: false, humanAcceptance: false };
  const reviewFile = path.join(directory, "review.json"); await writeNew(reviewFile, review);
  return { review: path.relative(arm, reviewFile).replaceAll("\\", "/"), reviewSha256: await fileHash(reviewFile), checkpointSha256, databaseWrites: 0, databaseBackupWritten: true, networkCalls: 0 };
}
export async function validateFailureWorker({ arm, output, manifest }) {
  ensure(!process.env.N2C_BASELINE_REVIEW && !process.env.N2C_BASELINE_REVIEW_SHA256 && !process.env.N2C_INTERRUPTION_REVIEW, "FAILURE_NOT_PLAN_OR_INTERRUPTION_APPROVAL");
  const reviewFile = path.resolve(process.env.N2C_FAILURE_REVIEW || "");
  ensure(path.dirname(path.dirname(reviewFile)) === path.join(arm, "failure-reviews") && /^resume-failure-[\w-]+$/.test(path.basename(output)), "FAILURE_WORKER_PATH_SCOPE");
  const review = await verifyFailureHarness(reviewFile, process.env.N2C_FAILURE_REVIEW_SHA256);
  const owner = await json(path.join(arm, ".active-execution/owner.json")), child = await json(path.join(arm, ".active-execution/child.json"));
  const claim = await json(path.join(path.dirname(reviewFile), "execution-claimed.json"));
  ensure((child.pid === process.pid || child.pid === process.ppid) && owner.execution === path.basename(output) && owner.caseId === manifest.caseId && owner.engine === 3 && owner.armManifestSha256 === review.armManifestSha256 && claim.execution === owner.execution && claim.reviewSha256 === process.env.N2C_FAILURE_REVIEW_SHA256, "FAILURE_CHILD_NOT_REGISTERED");
  ensure(manifest.caseId === review.caseId && manifest.engine === 3 && manifest.owner === OWNER && manifest.sourceSha256 === review.sourceSha256 && review.armManifestSha256 === process.env.N2C_BASELINE_MANIFEST_SHA256 && await fileHash(path.join(arm, "research.db")) === review.databaseSha256, "FAILURE_WORKER_CHECKPOINT_CHANGED");
  for (const pid of review.registeredPids) ensure(!isAlive(pid), "FAILURE_OLD_EXECUTOR_ALIVE");
  await verifyFailureHistory(arm, review);
  return { ...review, reviewFile };
}
export async function resumeFailure(options) {
  ensure(options.mode === "resume", "FAILURE_RESUME_MODE_REQUIRED");
  const arm = path.join(ROOT, "prisma/backups/verification/bench-v07", BATCH, options.caseId + "-engine3"), reviewFile = path.join(arm, options.review);
  const review = await verifyFailureHarness(reviewFile, options.reviewSha256);
  ensure(review.caseId === options.caseId && review.armManifestSha256 === options.armSha256 && review.sourceExecution === options.execution && review.terminalSha256 === options.terminalSha256, "FAILURE_REVIEW_SELECTION_CHANGED");
  const inspected = await inspectFailure({ ...options, checkpointSha256: review.checkpointSha256 }), manifest = inspected.manifest;
  const recoveryLock = path.join(arm, ".failure-resume-lock");
  await mkdir(recoveryLock); await writeNew(path.join(recoveryLock, "owner.json"), { pid: process.pid, acquiredAt: new Date().toISOString(), reviewSha256: options.reviewSha256 });
  // Any failure beyond this point leaves the explicit lock; no automatic takeover/replay.
  await inspectFailure({ ...options, checkpointSha256: review.checkpointSha256 });
  const transport = await import(pathToFileURL(path.join(arm, "harness/baseline-public-transport-v07.mjs")));
  const parser = await import(pathToFileURL(path.join(arm, "harness/gateway-report-review-v07.mjs")));
  const credentials = parser.parseCredentials(await readFile(path.join(ROOT, ".env.research-resume.local")));
  const source = parseEnv(await readFile(path.join(ROOT, ".env"), "utf8"));
  const env = transport.buildBaselineEnvironment(process.env, source, { gatewayKey: credentials.apiKey, baseUrl: credentials.baseUrl, model: "gpt-6-luna" }, options);
  const execution = "resume-failure-" + new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8), output = path.join(arm, execution), lock = path.join(arm, ".active-execution"), directory = path.dirname(reviewFile);
  const originalLaunch = await json(path.join(arm, options.execution, "execution.json"));
  await writeNew(path.join(directory, "execution-claimed.json"), { execution, reviewSha256: options.reviewSha256, originalFailurePreserved: true, at: new Date().toISOString() });
  await mkdir(output); await mkdir(lock);
  await writeNew(path.join(lock, "owner.json"), { pid: process.pid, execution, acquiredAt: new Date().toISOString(), caseId: options.caseId, engine: 3, armManifestSha256: options.armSha256 });
  await writeNew(path.join(output, "execution.json"), { startedAt: new Date().toISOString(), mode: "same_fresh_arm_natural_failure_continuation", owner: OWNER, armManifestSha256: options.armSha256, sourceSha256: manifest.sourceSha256, sourceExecution: options.execution, failureProtocol: FAILURE_KIND, failureReviewSha256: options.reviewSha256, failureReview: options.review, originalTerminalOutcome: review.originalTerminalOutcome, originalTerminalSha256: review.terminalSha256, accessProfile: originalLaunch.accessProfile, sourceCredentialPresence: Object.fromEntries(["TAVILY_API_KEY", "FIRECRAWL_API_KEY", "GITHUB_TOKEN", "STACKEXCHANGE_KEY"].map(key => [key, Boolean(env[key])])), credentialPresenceNotEligibilityProof: true, retryFailedSources: false, humanReview: "not_performed" });
  const childEnv = { ...env, NODE_ENV: "test", DATABASE_URL: "file:" + path.join(arm, "research.db").replaceAll("\\", "/"), N2C_BASELINE_AUTHORIZED: "1", N2C_BASELINE_ARM: arm, N2C_BASELINE_OUTPUT: output, N2C_BASELINE_MANIFEST_SHA256: options.armSha256, N2C_BASELINE_SOURCE: manifest.baselinePath, N2C_FAILURE_REVIEW: reviewFile, N2C_FAILURE_REVIEW_SHA256: options.reviewSha256 };
  const result = await runRecoveryChild({ spawnChild: () => spawn(process.execPath, [path.join(manifest.baselinePath, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(directory, "harness/failed-arm-v07.config.mjs")], { cwd: arm, env: childEnv, windowsHide: true, stdio: "inherit" }), registerChild: pid => writeNew(path.join(lock, "child.json"), { pid }) });
  await writeNew(path.join(output, "process-result.json"), result); await rename(lock, path.join(output, "released-executor-lock")); await rename(recoveryLock, path.join(output, "released-recovery-lock"));
  await verifyFailureHarness(reviewFile, options.reviewSha256);
  await verifyFailureHistory(arm, review);
  if (result.exitCode !== 0) process.exitCode = 1;
  return { ...result, execution, oldExecutionUnchanged: true, priorUsageNotMerged: true, qualityAcceptance: false, terminalAdapter: "Requires explicit failure-continuation reader; old terminal reader does not accept this namespace" };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const options = failureArguments(process.argv.slice(2)); const result = await (options.mode === "inspect" ? inspectFailure(options) : options.mode === "prepare" ? prepareFailure(options) : resumeFailure(options)); console.log(JSON.stringify(options.mode === "inspect" ? { checkpoint: result.checkpoint, checkpointSha256: result.checkpointSha256, databaseWrites: 0, networkCalls: 0 } : result, null, 2)); }
  catch (error) { console.error(JSON.stringify({ error: /^[A-Z][A-Z0-9_]+$/.test(error?.message) ? error.message : "FAILURE_RESUME_OPERATION_FAILED" })); process.exitCode = 1; }
}
