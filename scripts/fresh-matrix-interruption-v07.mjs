/** Explicit recovery; old missing terminal receipts remain unknown. No native research changes. */
import { readFile, readdir, lstat, realpath, mkdir, copyFile, rename, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isPublicIpv4 } from "./baseline-public-transport-v07.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BATCH = "fresh-comparison-20261004-r2", OWNER = "benchmark-v07-isolated-owner";
export const INTERRUPTION_KIND = "fresh_consumer_interruption_recovery_v1";
const WORKER_SHA = "3920f2c1d498a6e70893231c60db29f5225b7339328d088c22e132405ec557f1";
const hash = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const ensure = (x, code) => { if (!x) throw Error(code); };
const sha = x => createHash("sha256").update(x).digest("hex");
const json = async file => JSON.parse(await readFile(file, "utf8"));
const fileHash = async file => sha(await readFile(file));
const exists = async file => lstat(file).then(() => true).catch(e => { if (e.code === "ENOENT") return false; throw e; });
export const isAlive = pid => { ensure(Number.isSafeInteger(pid) && pid > 0, "INTERRUPTION_PID_REQUIRED"); try { process.kill(pid, 0); return true; } catch (e) { return e.code !== "ESRCH"; } };
const writeNew = (file, value) => writeFile(file, typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
async function exact(file, directory = false) {
  const s = await lstat(file);
  ensure(!s.isSymbolicLink() && (await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase() && (directory ? s.isDirectory() : s.isFile() && s.nlink === 1), "INTERRUPTION_PATH_ALIAS_OR_TYPE");
  return s;
}
async function inventory(folder, prefix = "") {
  await exact(folder, true); const result = [];
  for (const name of (await readdir(folder)).sort()) {
    const file = path.join(folder, name), s = await lstat(file), relative = prefix + name;
    if (s.isDirectory()) result.push(...await inventory(file, relative + "/"));
    else { await exact(file); ensure(s.size <= 16 * 1024 * 1024, "INTERRUPTION_RECORD_SIZE_LIMIT"); result.push({ file: relative, bytes: s.size, sha256: await fileHash(file) }); }
  }
  return result;
}
export function interruptionArguments(args) {
  const values = {}, flags = new Set();
  for (const arg of args) {
    const m = /^--([a-z0-9-]+)(?:=(.*))?$/.exec(arg);
    ensure(m && !flags.has(m[1]), "INTERRUPTION_ARGUMENT_INVALID"); flags.add(m[1]);
    if (["inspect-interruption", "prepare-interruption", "resume-interruption", "execute-authorized"].includes(m[1])) ensure(m[2] === undefined, "INTERRUPTION_FLAG_VALUE");
    else { ensure(["batch", "case", "engine", "expected-arm-sha256", "expected-checkpoint-sha256", "review", "expected-review-sha256"].includes(m[1]) && m[2], "INTERRUPTION_ARGUMENT_UNKNOWN"); values[m[1]] = m[2]; }
  }
  const modes = ["inspect-interruption", "prepare-interruption", "resume-interruption"].filter(v => flags.has(v));
  ensure(modes.length === 1 && values.batch === BATCH && values.case === "consumer" && ["1", "3"].includes(values.engine) && hash(values["expected-arm-sha256"]), "INTERRUPTION_EXPLICIT_CONSUMER_SCOPE_REQUIRED");
  const mode = modes[0].split("-")[0];
  ensure(flags.has("execute-authorized") === (mode === "resume"), "INTERRUPTION_EXECUTION_AUTHORIZATION_REQUIRED");
  ensure(mode === "prepare" ? hash(values["expected-checkpoint-sha256"]) : !values["expected-checkpoint-sha256"], "INTERRUPTION_CHECKPOINT_PIN_REQUIRED");
  ensure(mode === "resume" ? /^interruption-reviews\/recovery-[\w-]+\/review\.json$/.test(values.review || "") && hash(values["expected-review-sha256"]) : !values.review && !values["expected-review-sha256"], "INTERRUPTION_REVIEW_PIN_REQUIRED");
  return { mode, batch: values.batch, caseId: values.case, engine: Number(values.engine), armSha256: values["expected-arm-sha256"], checkpointSha256: values["expected-checkpoint-sha256"], review: values.review, reviewSha256: values["expected-review-sha256"] };
}
export function assertRecoverableRun(run, manifest, now = Date.now()) {
  ensure(run && run.userId === OWNER && run.objective === manifest.objective && run.ideaDescription === manifest.objective && run.targetUsers === manifest.audience && run.engineVersion === manifest.engine && run.status === "running" && !run.serverAdvance, "INTERRUPTION_NATIVE_RUN_SCOPE_CHANGED");
  ensure(run.currentStage === (manifest.engine === 1 ? "search_market" : "planning"), "INTERRUPTION_UNREVIEWED_STAGE");
  ensure(Number.isFinite(Number(run.leaseUntil)) && Number(run.leaseUntil) > 0 && Number(run.leaseUntil) < now && run.leaseToken, "INTERRUPTION_EXPIRED_LEASE_REQUIRED");
  if (manifest.engine === 3) ensure(JSON.parse(run.researchState).revision === 1, "INTERRUPTION_UNREVIEWED_REVISION");
}
/** Read-only inspection; no credentials, research calls or data mutation. */
export async function inspectInterruption(options, { root = ROOT, alive = isAlive, verify = true, now = Date.now() } = {}) {
  ensure(options.batch === BATCH && options.caseId === "consumer" && [1, 3].includes(options.engine), "INTERRUPTION_SCOPE_REQUIRED");
  const arm = path.join(root, "prisma/backups/verification/bench-v07", BATCH, "consumer-engine" + options.engine);
  await exact(arm, true); const manifestFile = path.join(arm, "arm-manifest.json"); await exact(manifestFile);
  ensure(await fileHash(manifestFile) === options.armSha256, "INTERRUPTION_ARM_PIN_CHANGED"); const manifest = await json(manifestFile);
  ensure(manifest.owner === OWNER && manifest.batch === BATCH && manifest.caseId === "consumer" && manifest.engine === options.engine && manifest.freshResearch === true && manifest.workspaceRoot === root, "INTERRUPTION_ARM_SCOPE_CHANGED");
  if (verify) await (await import(pathToFileURL(path.join(arm, "harness/baseline-arm-runner-v07.mjs")))).verifyComparisonArm(manifest, arm);
  const execution = path.join(arm, "execution"), lock = path.join(arm, ".active-execution");
  for (const name of ["process-result.json", "metrics.json", "run.json", "released-executor-lock"]) ensure(!await exists(path.join(execution, name)), "INTERRUPTION_NOT_UNCLOSED");
  const owner = await json(path.join(lock, "owner.json")), child = await json(path.join(lock, "child.json"));
  ensure(!alive(owner.pid) && !alive(child.pid), "INTERRUPTION_EXECUTOR_ALIVE_OR_UNKNOWN");
  ensure(owner.execution === "execution" && owner.caseId === "consumer" && owner.engine === options.engine && owner.armManifestSha256 === options.armSha256, "INTERRUPTION_LOCK_CHANGED");
  const launch = await json(path.join(execution, "execution.json"));
  ensure(launch.mode === "fresh" && launch.owner === OWNER && launch.armManifestSha256 === options.armSha256 && launch.sourceSha256 === manifest.sourceSha256 && sha(JSON.stringify(launch.accessProfile)) === manifest.accessProfileSha256 && launch.credentialPresenceNotEligibilityProof === true, "INTERRUPTION_LAUNCH_CHANGED");
  const database = path.join(arm, "research.db"); await exact(database);
  for (const suffix of ["-wal", "-shm", "-journal"]) ensure(!await exists(database + suffix), "INTERRUPTION_DATABASE_SIDECAR");
  const databaseSha256 = await fileHash(database), db = new DatabaseSync(database, { readOnly: true }); let run;
  try {
    ensure(db.prepare("PRAGMA quick_check").get().quick_check === "ok", "INTERRUPTION_DATABASE_INTEGRITY");
    const rows = db.prepare("SELECT r.*,p.userId,p.ideaDescription,p.targetUsers FROM ValidationRun r JOIN Project p ON p.id=r.projectId").all();
    ensure(rows.length === 1 && db.prepare("SELECT COUNT(*) AS n FROM User").get().n === 1 && db.prepare("SELECT COUNT(*) AS n FROM Project").get().n === 1, "INTERRUPTION_ISOLATED_DATABASE_REQUIRED"); run = rows[0]; assertRecoverableRun(run, manifest, now);
    for (const table of ["ResearchPlan", "ResearchSnapshot", "AiOutput"]) ensure(db.prepare("SELECT COUNT(*) AS n FROM " + table).get().n === 0, "INTERRUPTION_UNREVIEWED_ARTIFACTS");
  } finally { db.close(); }
  ensure(await fileHash(database) === databaseSha256, "INTERRUPTION_DB_CHANGED_DURING_READ");
  const originals = { execution: await inventory(execution), executorLock: await inventory(lock) };
  const calls = originals.execution.filter(r => /^calls\/\d{6,}\.(started|finished|failed)\.json$/.test(r.file));
  ensure(originals.execution.filter(r => r.file.startsWith("calls/")).length === calls.length, "INTERRUPTION_UNKNOWN_CALL_FILE");
  const receipts = new Map();
  for (const row of calls) {
    const receipt = await json(path.join(execution, row.file)), parts = path.basename(row.file).split(".");
    ensure(receipt.number === Number(parts[0]) && receipt.type === parts[1] && receipt.caseId === "consumer" && Number.isFinite(Date.parse(receipt.startedAt)), "INTERRUPTION_CALL_IDENTITY_CHANGED");
    const unit = receipts.get(receipt.number) || {}; ensure(!unit[receipt.type], "INTERRUPTION_DUPLICATE_CALL_RECORD"); unit[receipt.type] = receipt; receipts.set(receipt.number, unit);
    if (receipt.type === "started") {
      ensure(receipt.policy === "baseline_guarded_public_fetch_v1" && ["model", "tavily_search"].includes(receipt.service) && receipt.method === "POST", "INTERRUPTION_REQUEST_POLICY_CHANGED");
      const request = receipt.publicRequest, expectedUrl = receipt.service === "model" ? "https://sytokens.cn/v1/chat/completions" : "https://api.tavily.com/search";
      ensure(request?.url === expectedUrl && request.method === receipt.method && request.url === receipt.origin + receipt.path && request.credentialFieldsRemoved === true && request.byteExactAuthenticatedRequest === false && typeof request.body === "string" && request.headers && Object.keys(request.headers).every(k => ["accept", "content-type", "user-agent"].includes(k.toLowerCase())), "INTERRUPTION_PUBLIC_REQUEST_CHANGED");
      ensure(Array.isArray(receipt.checkedAddresses) && receipt.checkedAddresses.length > 0 && receipt.checkedAddresses.every(r => r.family === 4 && isPublicIpv4(r.address)), "INTERRUPTION_PUBLIC_DNS_PROOF_MISSING");
      const body = JSON.parse(request.body);
      if (receipt.service === "model") ensure(receipt.requestBodySha256 === sha(request.body) && body.model === "gpt-6-luna" && JSON.stringify(body) === JSON.stringify(receipt.modelRequest), "INTERRUPTION_MODEL_REQUEST_HASH_CHANGED");
      else ensure(!Object.hasOwn(body, "api_key") && typeof body.query === "string", "INTERRUPTION_SEARCH_REQUEST_CHANGED");
    }
    if (receipt.type === "finished") {
      const bytes = receipt.rawResponseEncoding === "utf8" && typeof receipt.rawResponse === "string" ? Buffer.from(receipt.rawResponse) : receipt.rawResponseEncoding === "base64" && typeof receipt.rawResponseBase64 === "string" ? Buffer.from(receipt.rawResponseBase64, "base64") : null;
      ensure(bytes && bytes.length === receipt.responseBytes && sha(bytes) === receipt.responseSha256, "INTERRUPTION_RAW_RESPONSE_CHANGED");
    }
  }
  let requestNumber = 0;
  for (const [number, unit] of [...receipts].sort((a, b) => a[0] - b[0])) {
    ensure(number === ++requestNumber && unit.started, "INTERRUPTION_MISSING_CALL_START");
    ensure(!(unit.finished && unit.failed), "INTERRUPTION_CONFLICTING_TERMINAL_RECEIPTS");
    for (const end of [unit.finished, unit.failed].filter(Boolean)) ensure(["service", "origin", "path", "method", "startedAt"].every(k => end[k] === unit.started[k]) && Date.parse(end.endedAt) >= Date.parse(end.startedAt), "INTERRUPTION_CALL_PAIR_CHANGED");
  }
  const starts = calls.filter(r => r.file.endsWith(".started.json")), finished = calls.filter(r => r.file.endsWith(".finished.json")), failed = calls.filter(r => r.file.endsWith(".failed.json"));
  const unknown = starts.filter(r => !calls.some(o => o.file.split(".")[0] === r.file.split(".")[0] && o.file !== r.file));
  const checkpoint = { kind: INTERRUPTION_KIND, batch: BATCH, caseId: "consumer", engine: options.engine, armManifestSha256: options.armSha256, sourceSha256: manifest.sourceSha256, sourceExecution: "execution", databaseSha256, runId: run.id, projectId: run.projectId, owner: OWNER, stage: run.currentStage, revision: options.engine === 3 ? JSON.parse(run.researchState).revision : null, updatedAt: new Date(Number(run.updatedAt)).toISOString(), leaseExpiredAt: new Date(Number(run.leaseUntil)).toISOString(), registeredPids: [owner.pid, child.pid], originalTerminalOutcome: "unknown_process_interruption_no_terminal_receipt", originalCost: "unknown", physicalRequestStarts: starts.length, finishedReceipts: finished.length, failedReceipts: failed.length, unknownStartedRequestFiles: unknown.map(r => r.file), originals };
  const checkpointSha256 = sha(JSON.stringify(checkpoint));
  if (options.checkpointSha256) ensure(checkpointSha256 === options.checkpointSha256, "INTERRUPTION_CHECKPOINT_CHANGED");
  ensure(!alive(owner.pid) && !alive(child.pid) && await fileHash(database) === databaseSha256 && JSON.stringify(originals.execution) === JSON.stringify(await inventory(execution)) && JSON.stringify(originals.executorLock) === JSON.stringify(await inventory(lock)), "INTERRUPTION_CHANGED_DURING_INSPECTION");
  return { arm, manifest, checkpoint, checkpointSha256, databaseWrites: 0, networkCalls: 0 };
}

/** Pinned harness-only substitutions; frozen source and old worker are never rewritten. */
export function recoveryWorker(original) {
  ensure(sha(original) === WORKER_SHA, "INTERRUPTION_WORKER_BASE_CHANGED");
  let source = original.toString("utf8"); const substitutions = [];
  const replace = (before, after, label) => { ensure(source.split(before).length === 2, "INTERRUPTION_PATCH_ANCHOR_CHANGED"); source = source.replace(before, after); substitutions.push({ label, beforeSha256: sha(before), afterSha256: sha(after) }); };
  replace('import { assertUnexpandedPlan } from "./baseline-plan-review-v07.mjs";', 'import { assertUnexpandedPlan } from "./baseline-plan-review-v07.mjs";\nimport { validateInterruptedWorker, verifyRecoveryHarness } from "./fresh-matrix-interruption-v07.mjs";', "import_recovery_guards");
  replace('/^resume-plan-[\\w-]+$/.test(path.basename(output))', '/^resume-interruption-[\\w-]+$/.test(path.basename(output))', "separate_execution_namespace");
  replace('  await verifyComparisonArm(manifest, arm);\n  let review;', '  await verifyComparisonArm(manifest, arm);\n  const interruption = await validateInterruptedWorker({ arm, output, manifest });\n  let review;', "bind_backup_checkpoint_harness");
  replace('    if (!review) execFileSync(', '    if (!review && !interruption) execFileSync(', "never_migrate_existing_database");
  replace('    if (review) {\n      ensure(await db.user.count()', '    if (review || interruption) {\n      ensure(await db.user.count()', "restore_existing_project");
  replace('project = await db.project.findUniqueOrThrow({ where: { id: review.projectId } });', 'project = await db.project.findUniqueOrThrow({ where: { id: interruption.projectId } });', "bind_project_identity");
  replace('    run = review ? await controller.getResearchRun(review.runId) :', '    run = interruption ? (manifest.engine === 1 ? await db.validationRun.findUniqueOrThrow({ where: { id: interruption.runId }, include: { steps: true, decisions: true } }) : await controller.getResearchRun(interruption.runId)) : review ? await controller.getResearchRun(review.runId) :', "restore_native_run");
  replace('    if (manifest.engine === 1) await db.validationRun.update({ where: { id: run.id }, data: { serverAdvance: false } });', '    if (manifest.engine === 1) ensure(run.serverAdvance === false, "INTERRUPTION_SERVER_ADVANCE_CHANGED");', "do_not_rewrite_existing_run_on_restore");
  replace('    await persist(review ? "restored_review_checkpoint" : "created");', '    await persist("restored_interruption_checkpoint");', "honest_recovery_label");
  replace('      await verifyComparisonArm(manifest, arm);', '      await verifyComparisonArm(manifest, arm);\n      await verifyRecoveryHarness(interruption.reviewFile, process.env.N2C_INTERRUPTION_REVIEW_SHA256);', "verify_harness_each_advance");
  replace('verify: () => verifyComparisonArm(manifest, arm),', 'verify: async () => { await verifyComparisonArm(manifest, arm); await verifyRecoveryHarness(interruption.reviewFile, process.env.N2C_INTERRUPTION_REVIEW_SHA256); },', "verify_harness_at_terminal");
  replace('continuation: Boolean(review), sourceExecution: review?.sourceExecution, reviewSha256: review ? process.env.N2C_BASELINE_REVIEW_SHA256 : undefined,', 'continuation: true, sourceExecution: interruption.sourceExecution, interruptionProtocol: "fresh_consumer_interruption_recovery_v1", interruptionReviewSha256: process.env.N2C_INTERRUPTION_REVIEW_SHA256, originalTerminalOutcome: interruption.originalTerminalOutcome,', "independent_continuation_accounting");
  return { source, substitutions, originalSha256: sha(original), derivedSha256: sha(source) };
}

export async function verifyRecoveryHarness(reviewFile, expectedSha) {
  await exact(reviewFile); ensure(hash(expectedSha) && await fileHash(reviewFile) === expectedSha, "INTERRUPTION_REVIEW_CHANGED");
  const review = await json(reviewFile), directory = path.dirname(reviewFile);
  ensure(review.kind === INTERRUPTION_KIND && review.caseId === "consumer" && [1, 3].includes(review.engine) && review.sourceExecution === "execution" && review.owner === OWNER, "INTERRUPTION_REVIEW_SCOPE_CHANGED");
  const backup = path.join(directory, "database-before-resume.db"); await exact(backup);
  ensure(await fileHash(backup) === review.databaseSha256, "INTERRUPTION_BACKUP_CHANGED");
  for (const [name, digest] of Object.entries(review.recoveryHarnessHashes)) {
    ensure(/^[\w.-]+$/.test(name) && hash(digest), "INTERRUPTION_HARNESS_NAME_INVALID");
    const file = path.join(directory, "harness", name); await exact(file); ensure(await fileHash(file) === digest, "INTERRUPTION_HARNESS_CHANGED");
  }
  return review;
}

export async function prepareInterruption(options) {
  ensure(options.mode === "prepare", "INTERRUPTION_PREPARE_MODE_REQUIRED");
  const { arm, manifest, checkpoint, checkpointSha256 } = await inspectInterruption(options);
  const directory = path.join(arm, "interruption-reviews", "recovery-" + new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8));
  await mkdir(path.dirname(directory), { recursive: true }); await mkdir(directory); await mkdir(path.join(directory, "harness"));
  await copyFile(path.join(arm, "research.db"), path.join(directory, "database-before-resume.db"), constants.COPYFILE_EXCL);
  ensure(await fileHash(path.join(directory, "database-before-resume.db")) === checkpoint.databaseSha256, "INTERRUPTION_BACKUP_COPY_CHANGED");
  const recoveryHarnessHashes = {};
  for (const [name, expected] of Object.entries(manifest.helperHashes)) {
    const input = path.join(arm, "harness", name), output = path.join(directory, "harness", name);
    ensure(await fileHash(input) === expected, "INTERRUPTION_FROZEN_HELPER_CHANGED"); await copyFile(input, output, constants.COPYFILE_EXCL); recoveryHarnessHashes[name] = await fileHash(output);
  }
  const derived = recoveryWorker(await readFile(path.join(arm, "harness/baseline-arm-runner-v07.worker.test.ts")));
  const derivedName = "interrupted-arm-v07.worker.test.ts";
  await writeNew(path.join(directory, "harness", derivedName), derived.source); recoveryHarnessHashes[derivedName] = derived.derivedSha256;
  const input = await readFile(path.join(arm, "harness/baseline-arm-runner-v07.config.mjs"), "utf8");
  ensure(input.split("baseline-arm-runner-v07.worker.test.ts").length === 2, "INTERRUPTION_CONFIG_ANCHOR_CHANGED");
  const config = input.replace("baseline-arm-runner-v07.worker.test.ts", derivedName);
  await writeNew(path.join(directory, "harness/interrupted-arm-v07.config.mjs"), config); recoveryHarnessHashes["interrupted-arm-v07.config.mjs"] = sha(config);
  const helper = "fresh-matrix-interruption-v07.mjs";
  await copyFile(fileURLToPath(import.meta.url), path.join(directory, "harness", helper), constants.COPYFILE_EXCL); recoveryHarnessHashes[helper] = await fileHash(path.join(directory, "harness", helper));
  await inspectInterruption({ ...options, checkpointSha256 });
  const review = { ...checkpoint, checkpointSha256, preparedAt: new Date().toISOString(), databaseBackup: "database-before-resume.db", recoveryHarnessHashes, workerDelta: { originalSha256: derived.originalSha256, derivedSha256: derived.derivedSha256, substitutions: derived.substitutions, nativeSourceChanged: false, note: "Native loop, model provider, timeout, parser and scope gates retained; added harness integrity check each iteration." }, oldExecutorLockDisposition: "Retain bytes under abandoned-executor-lock at execution; not natural closure", approval: "No new plan/conclusion authority; original fixture gates retained", qualityAcceptance: false, humanAcceptance: false };
  const reviewFile = path.join(directory, "review.json"); await writeNew(reviewFile, review);
  return { review: path.relative(arm, reviewFile).replaceAll("\\", "/"), reviewSha256: await fileHash(reviewFile), checkpointSha256, databaseWrites: 0, databaseBackupWritten: true, networkCalls: 0 };
}

export async function validateInterruptedWorker({ arm, output, manifest }) {
  ensure(!process.env.N2C_BASELINE_REVIEW && !process.env.N2C_BASELINE_REVIEW_SHA256, "INTERRUPTION_NOT_PLAN_APPROVAL");
  const reviewFile = path.resolve(process.env.N2C_INTERRUPTION_REVIEW || "");
  ensure(path.dirname(path.dirname(reviewFile)) === path.join(arm, "interruption-reviews") && /^resume-interruption-[\w-]+$/.test(path.basename(output)), "INTERRUPTION_WORKER_PATH_SCOPE");
  const review = await verifyRecoveryHarness(reviewFile, process.env.N2C_INTERRUPTION_REVIEW_SHA256);
  const registered = await json(path.join(arm, ".active-execution/child.json"));
  ensure(registered.pid === process.pid || registered.pid === process.ppid, "INTERRUPTION_CHILD_NOT_REGISTERED");
  ensure(review.armManifestSha256 === process.env.N2C_BASELINE_MANIFEST_SHA256 && review.engine === manifest.engine && review.sourceSha256 === manifest.sourceSha256 && await fileHash(path.join(arm, "research.db")) === review.databaseSha256, "INTERRUPTION_WORKER_CHECKPOINT_CHANGED");
  for (const pid of review.registeredPids) ensure(!isAlive(pid), "INTERRUPTION_OLD_EXECUTOR_ALIVE");
  ensure(JSON.stringify(await inventory(path.join(path.dirname(reviewFile), "abandoned-executor-lock"))) === JSON.stringify(review.originals.executorLock) && JSON.stringify(await inventory(path.join(arm, "execution"))) === JSON.stringify(review.originals.execution), "INTERRUPTION_OLD_RECORDS_CHANGED");
  return { ...review, reviewFile };
}

/** Registration failure is caught before close; only this spawned child is terminated. */
export function runRecoveryChild({ spawnChild, registerChild, now = () => new Date().toISOString() }) {
  return new Promise(resolve => {
    const child = spawnChild(); let spawnFailure;
    const registered = (child.pid ? Promise.resolve().then(() => registerChild(child.pid)) : Promise.resolve()).catch(() => {
      spawnFailure = "INTERRUPTION_CHILD_REGISTRATION_FAILED";
      try { child.kill(); } catch { /* Closure is still awaited; no success/termination is invented. */ }
    });
    child.on("error", () => { spawnFailure ||= "INTERRUPTION_CHILD_SPAWN_FAILED"; });
    child.on("close", async (exitCode, signal) => {
      await registered;
      resolve({ exitCode, signal, closedAt: now(), ...(spawnFailure ? { spawnFailure } : {}) });
    });
  });
}

export async function resumeInterruption(options) {
  ensure(options.mode === "resume", "INTERRUPTION_RESUME_MODE_REQUIRED");
  const arm = path.join(ROOT, "prisma/backups/verification/bench-v07", BATCH, "consumer-engine" + options.engine);
  const reviewFile = path.join(arm, options.review), review = await verifyRecoveryHarness(reviewFile, options.reviewSha256);
  ensure(review.armManifestSha256 === options.armSha256 && review.engine === options.engine, "INTERRUPTION_REVIEW_SELECTION_CHANGED");
  const inspected = await inspectInterruption({ ...options, checkpointSha256: review.checkpointSha256 }), manifest = inspected.manifest;
  const recoveryLock = path.join(arm, ".interruption-recovery-lock");
  await mkdir(recoveryLock); await writeNew(path.join(recoveryLock, "owner.json"), { pid: process.pid, acquiredAt: new Date().toISOString(), reviewSha256: options.reviewSha256 });
  // Any failure/crash after this point leaves an explicit lock for further review; never silently retry.
  await inspectInterruption({ ...options, checkpointSha256: review.checkpointSha256 });
  const transport = await import(pathToFileURL(path.join(arm, "harness/baseline-public-transport-v07.mjs")));
  const credentialParser = await import(pathToFileURL(path.join(arm, "harness/gateway-report-review-v07.mjs")));
  const credentials = credentialParser.parseCredentials(await readFile(path.join(ROOT, ".env.research-resume.local")));
  const source = parseEnv(await readFile(path.join(ROOT, ".env"), "utf8"));
  const env = transport.buildBaselineEnvironment(process.env, source, { gatewayKey: credentials.apiKey, baseUrl: credentials.baseUrl, model: "gpt-6-luna" }, options);
  const execution = "resume-interruption-" + new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8);
  const output = path.join(arm, execution), lock = path.join(arm, ".active-execution"), directory = path.dirname(reviewFile);
  const originalLaunch = await json(path.join(arm, "execution/execution.json"));
  await mkdir(output); await rename(lock, path.join(directory, "abandoned-executor-lock")); await mkdir(lock);
  await writeNew(path.join(directory, "interruption-observed.json"), { observedAt: new Date().toISOString(), reviewSha256: options.reviewSha256, checkpointSha256: review.checkpointSha256, processExitCode: null, processExitSignal: null, outcome: "Registered PIDs absent; original natural-close receipt absent. No original terminal files synthesized.", priorRequestsMayHaveIncurredUnknownCost: true });
  await writeNew(path.join(lock, "owner.json"), { pid: process.pid, execution, acquiredAt: new Date().toISOString(), caseId: "consumer", engine: options.engine, armManifestSha256: options.armSha256 });
  await writeNew(path.join(output, "execution.json"), { startedAt: new Date().toISOString(), mode: "same_fresh_arm_interruption_continuation", owner: OWNER, armManifestSha256: options.armSha256, sourceSha256: manifest.sourceSha256, sourceExecution: "execution", interruptionProtocol: INTERRUPTION_KIND, interruptionReviewSha256: options.reviewSha256, interruptionReview: options.review, originalTerminalOutcome: review.originalTerminalOutcome, accessProfile: originalLaunch.accessProfile, sourceCredentialPresence: Object.fromEntries(["TAVILY_API_KEY", "FIRECRAWL_API_KEY", "GITHUB_TOKEN", "STACKEXCHANGE_KEY"].map(key => [key, Boolean(env[key])])), credentialPresenceNotEligibilityProof: true, humanReview: "not_performed" });
  const childEnv = { ...env, NODE_ENV: "test", DATABASE_URL: "file:" + path.join(arm, "research.db").replaceAll("\\", "/"), N2C_BASELINE_AUTHORIZED: "1", N2C_BASELINE_ARM: arm, N2C_BASELINE_OUTPUT: output, N2C_BASELINE_MANIFEST_SHA256: options.armSha256, N2C_BASELINE_SOURCE: manifest.baselinePath, N2C_INTERRUPTION_REVIEW: reviewFile, N2C_INTERRUPTION_REVIEW_SHA256: options.reviewSha256 };
  const result = await runRecoveryChild({
    spawnChild: () => spawn(process.execPath, [path.join(manifest.baselinePath, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(directory, "harness/interrupted-arm-v07.config.mjs")], { cwd: arm, env: childEnv, windowsHide: true, stdio: "inherit" }),
    registerChild: pid => writeNew(path.join(lock, "child.json"), { pid }),
  });
  await writeNew(path.join(output, "process-result.json"), result);
  await rename(lock, path.join(output, "released-executor-lock")); await rename(recoveryLock, path.join(output, "released-recovery-lock"));
  await verifyRecoveryHarness(reviewFile, options.reviewSha256);
  ensure(JSON.stringify(await inventory(path.join(arm, "execution"))) === JSON.stringify(review.originals.execution), "INTERRUPTION_OLD_EXECUTION_CHANGED");
  if (result.exitCode !== 0) process.exitCode = 1;
  return { ...result, execution, oldExecutionUnchanged: true, originalUnknownCostsRetained: true, qualityAcceptance: false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = interruptionArguments(process.argv.slice(2));
    const result = await (options.mode === "inspect" ? inspectInterruption(options) : options.mode === "prepare" ? prepareInterruption(options) : resumeInterruption(options));
    console.log(JSON.stringify(options.mode === "inspect" ? { checkpoint: result.checkpoint, checkpointSha256: result.checkpointSha256, databaseWrites: 0, networkCalls: 0 } : result, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ error: /^[A-Z][A-Z0-9_]+$/.test(error?.message) ? error.message : "INTERRUPTION_OPERATION_FAILED" })); process.exitCode = 1;
  }
}
