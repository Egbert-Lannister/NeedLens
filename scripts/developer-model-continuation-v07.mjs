/** Explicit developer-only model continuation. Parents and frozen source stay read-only. */
import { mkdir, readFile, copyFile, statfs, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { root, home, owner, sha, fileHash, inspectDatabase, targetConfig, childEnvironment, safeFailure } from "./continue-benchmark-v07.mjs";
import { readVersionedSource, assertVersionedHistory, verifyVersionedRuntime } from "./versioned-repair-continuation-v07.mjs";
import { dependencyFingerprint } from "./repair-provider-continuation-v07.mjs";
import { batchPath, writeNew } from "./replay-evaluation-v07.mjs";
import { unitKey, SEMANTIC_SHA } from "./versioned-review-audit-v07.mjs";
export { root, home, owner, sha, fileHash, assertVersionedHistory };
export const KIND = "developer_model_changed_versioned_continuation";
export const SOURCE_BATCH = "provider-repair-20260929-r1";
export const SNAPSHOT_BATCH = "provider-versioned-repair-20260929-r1";
export const SOURCE_SHA = "9a3dbe66622d2f7649990a4d8fa81858719318f8afec2e6b53eede68a528e4e6";
export const PARENT_DATABASE_SHA = "3ff6f70a5bd71deb6a78685a4dde1e6c37679eeb0075613c3b56428e58d5723a";
export const SAVED_REVIEWS = 1208;
export const TIMEOUT_MS = 300000;
export const MIN_FREE_BYTES = 1073741824;
const FILES = ["scripts/developer-model-continuation-v07.mjs", "scripts/developer-model-continuation-v07.config.ts", "scripts/developer-model-continuation-v07.worker.test.ts", "scripts/developer-model-continuation-v07.offline.test.mjs", "scripts/versioned-review-audit-v07.mjs", "scripts/versioned-repair-continuation-v07.mjs", "scripts/continue-benchmark-v07.mjs", "scripts/repair-provider-continuation-v07.mjs", "scripts/replay-evaluation-v07.mjs", "scripts/summarize-versioned-repair-v07.mjs", "scripts/summarize-provider-continuation-v07.mjs"];
const parse = async file => JSON.parse(await readFile(file, "utf8"));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ensure = (condition, code) => { if (!condition) throw Object.assign(Error(code), { code }); };
const harnessFingerprint = async () => Object.fromEntries(await Promise.all(FILES.map(async file => [file, await fileHash(path.join(root, file))])));

/** Match controller queries exactly: no invented ID tiebreaker or evidence sort. */
export function readReviewRows(db) {
  const run = db.prepare("SELECT id,researchState FROM ValidationRun").get(), state = JSON.parse(run.researchState);
  const plan = JSON.parse(db.prepare("SELECT data FROM ResearchPlan WHERE runId=? AND revision=? ORDER BY version DESC LIMIT 1").get(run.id, state.revision).data);
  const evidenceRows = db.prepare("SELECT * FROM ResearchEvidence WHERE runId=? AND revision=?").all(run.id, state.revision);
  const claims = db.prepare("SELECT * FROM ResearchClaimV3 WHERE runId=? AND revision=? ORDER BY createdAt ASC").all(run.id, state.revision).map(row => ({ ...JSON.parse(row.data), id: row.id }));
  return { plan, evidenceRows, claims, corrections: state.corrections };
}
export function readReviewInput(database) {
  const db = new DatabaseSync(database, { readOnly: true });
  try { return readReviewRows(db); } finally { db.close(); }
}
export function assertControllerSelection(stored, controller, semantic) {
  ensure(same(stored, controller), "DEVELOPER_CONTROLLER_INPUT_ORDER_MISMATCH");
  const selection = input => semantic.selectSemanticReviewBatch(input).map(u => ({ key: unitKey(u), fingerprint: u.fingerprint, reviewed: Boolean(u.review) }));
  ensure(same(selection(stored), selection(controller)), "DEVELOPER_CONTROLLER_SELECTION_MISMATCH");
}
/** Bounded whitelist only: never copy arbitrary errors, model text or private values. */
export function protocolDiagnostics(message) {
  const marker = "Diagnostics: ";
  if (typeof message !== "string" || message.length > 48000 || !message.includes(marker)) return null;
  try {
    const parsed = JSON.parse(message.slice(message.indexOf(marker) + marker.length));
    return { attempts: (Array.isArray(parsed.attempts) ? parsed.attempts : []).slice(0, 6).map(a => ({
      finishReason: ["stop", "length", "unknown", "tool_calls", "content_filter"].includes(a.finishReason) ? a.finishReason : "unclassified",
      failureKind: ["schema", "truncated", "empty", "json_parse", "provider_finish"].includes(a.failureKind) ? a.failureKind : "unclassified",
      outputTokens: Number.isSafeInteger(a.outputTokens) && a.outputTokens >= 0 ? a.outputTokens : null,
      outputCharacters: Number.isSafeInteger(a.outputCharacters) && a.outputCharacters >= 0 ? a.outputCharacters : null,
      issues: (Array.isArray(a.issues) ? a.issues : []).slice(0, 12).map(i => ({
        code: ["too_big", "too_small", "unrecognized_keys", "invalid_type", "invalid_enum_value", "custom"].includes(i.code) ? i.code : "unclassified",
        path: (Array.isArray(i.path) ? i.path : []).slice(0, 12).map(p => Number.isSafeInteger(p) && p >= 0 ? p : ["claims", "statement", "semanticKey", "limitations", "relation", "reviews", "reason", "groundedStatement"].includes(p) ? p : "unclassified"),
        ...(Number.isFinite(i.constraints?.maximum) ? { maximum: i.constraints.maximum } : {}),
      })),
    })) };
  } catch { return null; }
}

export function developerTarget(endpoint, model) {
  ensure(model === "gpt-5.5", "DEVELOPER_EXPLICIT_MODEL_REQUIRED");
  return targetConfig(endpoint, model);
}
export function assertFreeSpace(freeBytes) {
  ensure(typeof freeBytes === "bigint" && freeBytes >= BigInt(MIN_FREE_BYTES), "DEVELOPER_INSUFFICIENT_DISK_SPACE");
  return { availableBytes: freeBytes.toString(), minimumBytes: MIN_FREE_BYTES, purpose: "storage safety, not research cost/time/round budget" };
}
export async function checkFreeSpace(directory = home) {
  const info = await statfs(directory, { bigint: true });
  return assertFreeSpace(info.bavail * info.bsize);
}
export function assertDeveloperSource(source) {
  const checkpoint = source.checkpoint;
  ensure(source.hashes.database === PARENT_DATABASE_SHA, "DEVELOPER_PARENT_DATABASE_CHANGED");
  ensure(source.target.endpoint === "https://sytokens.cn/v1" && source.target.gatewayDeclaredModel === "deepseek-v4-1-flash", "DEVELOPER_PARENT_TARGET_CHANGED");
  ensure(checkpoint.run.status === "failed" && checkpoint.run.stage === "analyzing" && checkpoint.run.round === 1 && checkpoint.run.revision === 1 && checkpoint.run.engineVersion === 3 && checkpoint.run.serverAdvance === 0 && checkpoint.run.leaseToken === null && checkpoint.run.leaseUntil === null && !checkpoint.run.purged, "DEVELOPER_PARENT_NOT_QUIESCENT");
  ensure(checkpoint.counts.ResearchEvidence === 189 && checkpoint.counts.ResearchClaimV3 === 1168 && checkpoint.counts.ResearchProcessedEvidenceV3 === 524 && checkpoint.counts.ResearchUsage === 596 && checkpoint.counts.ResearchSnapshot === 0 && checkpoint.counts.ResearchEvaluation === 0, "DEVELOPER_PARENT_COUNTS_CHANGED");
  ensure(checkpoint.retainedReviews.length === SAVED_REVIEWS && checkpoint.retainedReviews.every(r => r.model === "openai/deepseek-v4-1-flash"), "DEVELOPER_PARENT_REVIEWS_CHANGED");
  ensure(checkpoint.approvedPlans === 1 && same(checkpoint.taskStatuses, { completed: 98, failed: 1 }), "DEVELOPER_PARENT_TASKS_CHANGED");
}
export function assertPublicFixture(database) {
  // inspectDatabase also requires one fixture owner/project/run and no stored credentials.
  inspectDatabase(database);
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    for (const table of ["Survey", "SurveyResponse", "ImportedResponseFile", "ResearchProjectGroup", "ResearchGroupMembership", "ResearchMemoryGrant", "ResearchCorrectionV3", "ResearchExperimentV3", "ResearchExperimentResultV3"])
      ensure(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n === 0, "DEVELOPER_PRIVATE_FIXTURE_REJECTED");
    for (const row of db.prepare("SELECT data FROM ResearchEvidence").all()) {
      const evidence = JSON.parse(row.data), host = new URL(evidence.url).hostname;
      ensure(host === "github.com" || host === "v2ex.com" || host.endsWith(".v2ex.com"), "DEVELOPER_NONPUBLIC_SOURCE_HOST");
      ensure(["search_snippet", "discussion"].includes(evidence.kind) && ["github_search_api", "site_search:tavily", "public_native_api"].includes(evidence.method) && evidence.metadata?.private !== true && evidence.metadata?.visibility !== "private", "DEVELOPER_PRIVATE_SOURCE_REJECTED");
    }
  } finally { db.close(); }
}
export async function readDeveloperSource(expectedHashes) {
  const source = await readVersionedSource("developer", expectedHashes);
  assertDeveloperSource(source); assertPublicFixture(source.database);
  ensure(await fileHash(source.database) === PARENT_DATABASE_SHA, "DEVELOPER_SOURCE_CHANGED_DURING_READ");
  return source;
}
export function assertParentBinding(manifest, source) {
  ensure(manifest.runId === source.checkpoint.run.id && manifest.directory === "developer-engine3" && same(manifest.parentTarget, source.target) && same(manifest.sourceHashes, source.hashes), "DEVELOPER_MANIFEST_PARENT_BINDING_MISMATCH");
}
export function assertSavedReviews(checkpoint, input, semantic) {
  const saved = checkpoint.retainedReviews, units = semantic.semanticReviewUnits(input), valid = units.filter(u => u.review);
  const current = new Map(valid.map(u => [unitKey(u), sha(JSON.stringify(u.review))]));
  ensure(saved.length === SAVED_REVIEWS && valid.length === SAVED_REVIEWS && current.size === SAVED_REVIEWS, "DEVELOPER_SAVED_REVIEW_COUNT_MISMATCH");
  ensure(saved.every(r => current.get(`${r.claimId}:${r.citationIndex}`) === r.hash), "DEVELOPER_SAVED_REVIEW_HASH_MISMATCH");
  const selected = semantic.selectSemanticReviewBatch(input);
  ensure(selected.length > 0 && selected.every(u => !u.review && !current.has(unitKey(u))), "DEVELOPER_SAVED_REVIEW_RESELECTED");
  return { storedUnits: saved.length, validUnits: valid.length, eligibleUnits: units.length, pendingUnits: units.length - valid.length, nextBatchUnits: selected.length, originalReviewsReusedWithoutRelabeling: true };
}
export async function readSnapshot(expected) {
  const file = path.join(home, SNAPSHOT_BATCH, "manifest.json"), manifest = await parse(file);
  ensure(manifest.batch === SNAPSHOT_BATCH && manifest.sourceSha256 === SOURCE_SHA && manifest.semanticModuleSha256 === SEMANTIC_SHA && manifest.timeoutMs === TIMEOUT_MS, "DEVELOPER_SNAPSHOT_MISMATCH");
  const snapshotRoot = await verifyVersionedRuntime(manifest);
  const reference = { batch: SNAPSHOT_BATCH, manifestSha256: await fileHash(file), snapshotRoot, sourceSha256: SOURCE_SHA, semanticModuleSha256: SEMANTIC_SHA };
  ensure(!expected || same(expected, reference), "DEVELOPER_SNAPSHOT_REFERENCE_CHANGED");
  return reference;
}
export async function verifyDeveloperRuntime(manifest) {
  ensure(manifest.kind === KIND && manifest.sourceBatch === SOURCE_BATCH && manifest.caseId === "developer" && manifest.timeoutMs === TIMEOUT_MS && manifest.retryFailedTasks === false && same(manifest.resumeBody, {}) && manifest.savedReviews === SAVED_REVIEWS, "DEVELOPER_RUNTIME_CONTRACT_MISMATCH");
  ensure(same(manifest.target, developerTarget("https://sytokens.cn/v1", "gpt-5.5")), "DEVELOPER_TARGET_MISMATCH");
  ensure(same(manifest.harnessFiles, await harnessFingerprint()), "DEVELOPER_HARNESS_CHANGED");
  ensure(same(manifest.dependencies, await dependencyFingerprint()), "DEVELOPER_DEPENDENCIES_CHANGED");
  assertParentBinding(manifest, await readDeveloperSource(manifest.sourceHashes));
  return (await readSnapshot(manifest.snapshot)).snapshotRoot;
}
export function assertAdditionalModels(rows) {
  ensure(rows.every(row => row.model === "openai/gpt-5.5" || typeof row.model === "string" && /^source\/[a-z][a-z0-9_-]*$/.test(row.model)), "DEVELOPER_ADDITIONAL_USAGE_MODEL_MISMATCH");
}
export function partitionDeveloperUsage(before, after) {
  const initial = new Map(before.map(row => [row.id, JSON.stringify(row)])), current = new Map(after.map(row => [row.id, JSON.stringify(row)]));
  ensure(initial.size === before.length && current.size === after.length && [...initial].every(([id, data]) => current.get(id) === data), "DEVELOPER_HISTORICAL_USAGE_CHANGED");
  const additional = after.filter(row => !initial.has(row.id)); assertAdditionalModels(additional);
  return { historical: after.filter(row => initial.has(row.id)), additional };
}
export const aggregateUsage = rows => ({ calls: rows.length, modelCalls: rows.filter(r => !r.model.startsWith("source/")).length, toolCalls: rows.filter(r => r.model.startsWith("source/")).length, inputTokens: rows.reduce((s, r) => s + r.inputTokens, 0), outputTokens: rows.reduce((s, r) => s + r.outputTokens, 0), totalTokens: rows.reduce((s, r) => s + r.totalTokens, 0), durationMs: rows.reduce((s, r) => s + r.durationMs, 0), estimatedCostUsd: null, unpricedCalls: rows.filter(r => r.estimatedCostUsd === null).length });

export async function main(args = process.argv.slice(2)) {
  const value = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  ensure(args.every(a => ["--prepare", "--run"].includes(a) || /^--(source|batch|endpoint|model|timeout-ms)=/.test(a)), "DEVELOPER_UNKNOWN_ARGUMENT");
  ensure(args.includes("--prepare") !== args.includes("--run") && value("source") === SOURCE_BATCH && value("timeout-ms") === String(TIMEOUT_MS), "DEVELOPER_EXPLICIT_SOURCE_MODE_TIMEOUT_REQUIRED");
  const target = developerTarget(value("endpoint"), value("model")), batch = value("batch"), folder = batchPath(batch);
  if (args.includes("--prepare")) {
    const disk = await checkFreeSpace(), source = await readDeveloperSource(), snapshot = await readSnapshot(), dependencies = await dependencyFingerprint(), harnessFiles = await harnessFingerprint();
    await mkdir(folder); const output = path.join(folder, "developer-engine3"); await mkdir(output);
    await copyFile(source.database, path.join(output, "research.db"), constants.COPYFILE_EXCL);
    ensure(await fileHash(path.join(output, "research.db")) === PARENT_DATABASE_SHA, "DEVELOPER_CLONE_MISMATCH");
    await readDeveloperSource(source.hashes); await writeNew(path.join(output, "original-checkpoint.json"), source.checkpoint);
    const manifest = { batch, kind: KIND, caseId: "developer", sourceBatch: SOURCE_BATCH, preparedAt: new Date().toISOString(), directory: "developer-engine3", runId: source.checkpoint.run.id, sourceHashes: source.hashes, parentTarget: source.target, target, previousFailure: source.previousFailure, snapshot, dependencies, harnessFiles, timeoutMs: TIMEOUT_MS, savedReviews: SAVED_REVIEWS, diskAtPrepare: disk, resumeBody: {}, retryFailedTasks: false, historyPolicy: "All 1208 valid flash reviews reused with original model/time and write-once canonical proofs. Append-only changes may require audited real re-review. No relabeling or manual fingerprint migration.", fairSameConfigurationComparison: false, independentDependencies: false, costs: "Gateway price unknown; 596 copied historical calls are separate from newly created usage IDs", scope: "Repaired snapshot reference and explicit model change, not a same-configuration benchmark or semantic acceptance" };
    await writeNew(path.join(folder, "manifest.json"), manifest); await verifyDeveloperRuntime(manifest);
    console.log(JSON.stringify({ status: "prepared_no_api_calls", batch, caseId: "developer", retainedReviews: SAVED_REVIEWS, sourceSha256: SOURCE_SHA, targetModel: target.gatewayDeclaredModel, disk })); return;
  }
  const manifest = await parse(path.join(folder, "manifest.json"));
  ensure(manifest.batch === batch && same(manifest.target, target), "DEVELOPER_MANIFEST_TARGET_MISMATCH");
  const snapshot = await verifyDeveloperRuntime(manifest), source = await readDeveloperSource(manifest.sourceHashes), disk = await checkFreeSpace();
  const output = path.join(folder, "developer-engine3"), database = path.join(output, "research.db");
  ensure(await fileHash(database) === source.hashes.database, "DEVELOPER_PREPARED_COPY_CHANGED");
  const env = { ...childEnvironment(process.env, target), RESEARCH_MODEL_TIMEOUT_MS: String(TIMEOUT_MS), NEED2CODE_DEVELOPER_CONTINUATION: "1", N2C_DEVELOPER_ROOT: snapshot, N2C_DEVELOPER_OUTPUT: output };
  await writeNew(path.join(folder, "execution-exclusive.json"), { startedAt: new Date().toISOString(), pid: process.pid, disk });
  let exitCode = null, launchFailure = null;
  try {
    exitCode = await new Promise((resolve, reject) => { const child = spawn(process.execPath, [path.join(root, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(root, "scripts/developer-model-continuation-v07.config.ts")], { cwd: root, env, windowsHide: true, stdio: "inherit" }); child.on("error", reject); child.on("close", resolve); });
  } catch (error) { launchFailure = safeFailure(error); }
  finally {
    await writeNew(path.join(folder, "child-results.json"), { kind: KIND, results: [{ caseId: "developer", exitCode, ...(launchFailure ? { launchFailure } : {}) }], parentExitZeroIsNotAcceptance: true });
    await readDeveloperSource(manifest.sourceHashes); await verifyDeveloperRuntime(manifest);
  }
  ensure(!launchFailure, "DEVELOPER_CHILD_LAUNCH_FAILED");
  ensure(await stat(path.join(output, "metrics.json")).then(s => s.isFile()).catch(() => false), "DEVELOPER_CHILD_MISSING_TERMINAL_METRICS");
  console.log(JSON.stringify({ status: "developer_child_closed_not_acceptance", exitCode }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
