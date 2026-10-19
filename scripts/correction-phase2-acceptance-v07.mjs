/** Isolated real-correction validation. Preparation is offline; execution requires separate authorization. */
import { constants } from "node:fs";
import { copyFile, cp, mkdir, readFile, realpath, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, OWNER, FIXTURES, SOURCES, objectiveFor, safeFolder, verifyPrepared, sha, fileHash, treeDigest, ensure, writeNew, safeFailure, assertNoSecrets, assertPlanScope, credentialPreflight, claimArm } from "./current-agent-acceptance-v07.mjs";
import { inspectReview } from "./current-agent-semantic-review-v07.mjs";
import { assertClientTarget } from "./continue-benchmark-v07.mjs";
import { validateParentContract, assertParentContractMatches } from "./correction-phase2-contract-v07.mjs";
export { auditPhaseTwo, assertPhaseTwoComplete, modelRequestHypotheses } from "./correction-phase2-contract-v07.mjs";
export const PROTOCOL = "production_correction_revision_validation_v2";
export const HELPERS = ["correction-phase2-contract-v07.mjs", "correction-phase2-acceptance-v07.mjs", "correction-phase2-acceptance-v07.config.ts", "correction-phase2-acceptance-v07.worker.test.ts", "current-agent-semantic-review-v07.mjs", "current-agent-semantic-review-contract-v07.mjs", "gateway-chunked-review-v07.mjs", "gateway-chunked-contract-v07.mjs", "gateway-retry-transport-v07.mjs"];
export const HISTORY_TABLES = ["ResearchPlan", "ResearchTask", "ResearchEvidence", "ResearchEvaluation", "ResearchSnapshot", "ResearchUsage", "ResearchClaimV3", "ResearchGapV3", "ResearchProcessedEvidenceV3", "CollectionCheckpointV3", "ResearchRevisionV3", "ResearchCorrectionV3"];
const json = async file => JSON.parse(await readFile(file, "utf8"));
const exists = file => stat(file).then(() => true).catch(e => { if (e.code === "ENOENT") return false; throw e; });
const exact = async file => { ensure((await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase(), "CORRECTION_PATH_ALIAS_FORBIDDEN"); return file; };
const isHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const alive = pid => { ensure(Number.isSafeInteger(pid) && pid > 0, "CORRECTION_EXECUTOR_IDENTITY_MISSING"); try { process.kill(pid, 0); return true; } catch (e) { return e.code !== "ESRCH"; } };
const same = isDeepStrictEqual;

// Vitest's fixed forks pool runs this worker below the registered CLI child,
// not in that CLI process itself. Retain the executor lock and direct ancestry check.
export function assertCorrectionWorker(lock, child, execution, { pid = process.pid, ppid = process.ppid, isAlive = alive } = {}) {
  ensure(lock.execution === execution && Number.isSafeInteger(pid) && pid > 0 && child.pid === ppid && child.pid !== pid && lock.pid !== pid && lock.pid !== child.pid && isAlive(lock.pid) && isAlive(child.pid), "CORRECTION_WORKER_NOT_REGISTERED");
  return { executorPid: lock.pid, vitestCliPid: child.pid, workerPid: pid, workerParentPid: ppid, relationship: "registered_cli_direct_fork" };
}

// Observe the actual production retry inputs without replacing HTTP failures,
// provider error codes, retry headers, AbortError or other transport errors.
export function bindCorrectionTransport(config, target, send, secrets = []) {
  assertClientTarget(config, target);
  config.client.fetch = async (input, init) => {
    assertClientTarget(config, target);
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    ensure(url.href === `${target.endpoint}/chat/completions`, "GATEWAY_URL_MISMATCH");
    const payload = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    ensure(payload?.model === target.gatewayDeclaredModel, "GATEWAY_MODEL_MISMATCH");
    assertNoSecrets(Buffer.from(init.body), secrets);
    const headers = new Headers(init.headers); headers.delete("content-length");
    return send(input, { ...init, headers, redirect: "error" });
  };
  return config;
}

export function argumentsForCorrection(args) {
  const keys = new Set(), values = {};
  const inputs = ["case", "parent-contract", "expected-parent-contract-sha256", "correction-file", "expected-correction-sha256", "source-sha256"];
  for (const value of args) {
    const m = /^--([a-z][a-z0-9-]*)(?:=(.*))?$/.exec(value); ensure(m && !keys.has(m[1]), "CORRECTION_UNKNOWN_OR_DUPLICATE_ARGUMENT"); keys.add(m[1]);
    if (["prepare-correction", "prepare-authorized", "run", "resume", "execute-authorized"].includes(m[1])) ensure(m[2] === undefined, "CORRECTION_UNKNOWN_ARGUMENT");
    else { ensure(["batch", ...inputs].includes(m[1]) && m[2], "CORRECTION_UNKNOWN_ARGUMENT"); values[m[1]] = m[2]; }
  }
  const modes = ["prepare-correction", "run", "resume"].filter(k => keys.has(k));
  ensure(modes.length === 1 && /^current-production-[0-9]{8}-r[1-9][0-9]*$/.test(values.batch || ""), "CORRECTION_EXPLICIT_MODE_AND_BATCH_REQUIRED");
  const prepare = modes[0] === "prepare-correction";
  ensure(prepare ? keys.has("prepare-authorized") && !keys.has("execute-authorized") : keys.has("execute-authorized") && !keys.has("prepare-authorized"), "CORRECTION_EXPLICIT_AUTHORIZATION_REQUIRED");
  if (prepare) ensure(Object.hasOwn(FIXTURES, values.case) && inputs.every(k => values[k]) && ["expected-parent-contract-sha256", "expected-correction-sha256", "source-sha256"].every(k => isHash(values[k])), "CORRECTION_V2_EXPLICIT_INPUT_AND_SOURCE_PINS_REQUIRED");
  else ensure(!inputs.some(k => keys.has(k)), "CORRECTION_INPUT_MUST_BE_FROZEN_AT_PREPARE");
  return { mode: modes[0], batch: values.batch, caseId: values.case, parentContractFile: values["parent-contract"], parentContractSha256: values["expected-parent-contract-sha256"], correctionFile: values["correction-file"], correctionSha256: values["expected-correction-sha256"], sourceSha256: values["source-sha256"] };
}

export async function phaseTwoSourceContract(sourceRoot) {
  const files = ["src/lib/research/v3/quote-fidelity-policy.ts", "src/lib/research/v3/quote-fidelity.ts", "src/lib/research/v3/semantic-review.ts", "src/lib/research/v3/controller.ts", "src/lib/research/v3/evaluation.ts", "src/lib/research/v3/quote-fidelity-failure.ts"];
  const policyText = await readFile(path.join(sourceRoot, files[0]), "utf8");
  const match = /export const QUOTE_FIDELITY_POLICY\s*=\s*["']([^"']+)["']/.exec(policyText);
  ensure(match && /export function currentQuoteFidelity\s*\(/.test(policyText) && /export function fidelityBinding\s*\(/.test(policyText) && /export function effectiveQuoteReview\s*\(/.test(policyText), "CORRECTION_V2_PHASE2_SOURCE_REQUIRED");
  const bindings = Object.fromEntries(await Promise.all(files.map(async file => [file, await fileHash(path.join(sourceRoot, file))])));
  return { policy: match[1], failureAudit: "scoped_technical_failure_not_citation_permission_v1", files: bindings, semantics: "Frozen production validators and exact content-bound current checks. Scoped technical failures are withheld, never semantic passes; passing is not human semantic acceptance." };
}

/** An explicit source-only upgrade never edits the completed parent or its database. */
export async function freezeCorrectionSource({ parentFolder, destination, parentManifest, sourceSha256, workspaceRoot = ROOT }) {
  ensure(isHash(parentManifest.sourceSha256) && isHash(sourceSha256), "CORRECTION_SOURCE_PIN_REQUIRED");
  const upgraded = true, expected = sourceSha256;
  const sourceRoot = upgraded ? workspaceRoot : path.join(parentFolder, "current-source");
  ensure(await treeDigest(sourceRoot) === expected, "CORRECTION_REVIEWED_SOURCE_CHANGED");
  // This continuation supports source-only fixes, not implicit schema/dependency migrations.
  ensure(await treeDigest(sourceRoot, "prisma/migrations") === parentManifest.migrationsSha256, "CORRECTION_SCHEMA_UPGRADE_NOT_AUTHORIZED");
  for (const [file, hash] of Object.entries(parentManifest.snapshotFiles)) ensure(await fileHash(path.join(sourceRoot, file)) === hash, "CORRECTION_CONFIG_UPGRADE_NOT_AUTHORIZED");
  await mkdir(path.join(destination, "prisma"), { recursive: true });
  await cp(path.join(sourceRoot, "src"), path.join(destination, "src"), { recursive: true, force: false, errorOnExist: true });
  await cp(path.join(sourceRoot, "prisma/migrations"), path.join(destination, "prisma/migrations"), { recursive: true, force: false, errorOnExist: true });
  for (const file of Object.keys(parentManifest.snapshotFiles)) await copyFile(path.join(sourceRoot, file), path.join(destination, file), constants.COPYFILE_EXCL);
  ensure(await treeDigest(sourceRoot) === expected && await treeDigest(destination) === expected, "CORRECTION_SOURCE_CHANGED_DURING_FREEZE");
  ensure(await treeDigest(destination, "prisma/migrations") === parentManifest.migrationsSha256, "CORRECTION_FROZEN_MIGRATIONS_CHANGED");
  for (const [file, hash] of Object.entries(parentManifest.snapshotFiles)) ensure(await fileHash(path.join(destination, file)) === hash, "CORRECTION_FROZEN_CONFIG_CHANGED");
  return { mode: upgraded ? "explicit_current_workspace_source_freeze" : "parent_source_reuse", parentSourceSha256: parentManifest.sourceSha256, sourceSha256: expected, databaseMigrationsApplied: 0 };
}
export function validateCorrectionInput(value, source) {
  ensure(value && same(Object.keys(value).sort(), ["schemaVersion", "caseId", "runId", "projectId", "expectedRevision", "sourceSnapshotId", "provenance", "items"].sort()), "CORRECTION_INPUT_SCHEMA_INVALID");
  ensure(value.schemaVersion === 1 && value.caseId === source.caseId && value.runId === source.runId && value.projectId === source.projectId && value.expectedRevision === source.revision && value.sourceSnapshotId === source.snapshotId, "CORRECTION_BASE_IDENTITY_MISMATCH");
  const p = value.provenance;
  ensure(p && p.kind === "engineering_ai_review_not_user_testimony" && p.originalContextReviewed === true && p.containsPrivateMaterial === false && typeof p.reviewer === "string" && p.reviewer.trim() && typeof p.basis === "string" && p.basis.trim() && Number.isFinite(Date.parse(p.observedAt)), "CORRECTION_REAL_REVIEW_PROVENANCE_REQUIRED");
  ensure(Array.isArray(value.items) && value.items.length > 0 && value.items.length <= 100, "CORRECTION_REAL_ITEMS_REQUIRED");
  for (const item of value.items) {
    ensure(same(Object.keys(item).sort(), ["kind", "hypothesisId", "evidenceId", "reason"].sort()) && ["interpretation", "audience", "marketing", "repost", "outdated", "irrelevant", "restore"].includes(item.kind) && typeof item.reason === "string" && item.reason.trim().length > 0 && item.reason.length <= 4000, "CORRECTION_ITEM_INVALID");
    const evidence = source.evidence.find(e => e.id === item.evidenceId);
    ensure(source.plan.hypotheses.some(h => h.id === item.hypothesisId) && evidence?.hypothesisIds.includes(item.hypothesisId), "CORRECTION_REAL_EVIDENCE_REFERENCE_REQUIRED");
  }
  return value;
}
export function assertCorrectionScope(run, source) {
  ensure(run.id === source.runId && run.project_id === source.projectId && run.engine_version === 3 && run.server_advance === false && run.objective === objectiveFor(source.caseId), "CORRECTION_RUN_SCOPE_CHANGED");
  const plan = run.research.plan; assertPlanScope(plan);
  ensure(plan.objective === source.plan.objective && plan.targetUsers === source.plan.targetUsers && same(plan.markets, source.plan.markets) && same([...plan.sourceIds].sort(), [...source.plan.sourceIds].sort()) && same(plan.hypotheses, source.plan.hypotheses), "CORRECTION_NEW_SCOPE_REQUIRES_CONFIRMATION");
  ensure([source.revision, source.revision + 1].includes(run.research.revision), "CORRECTION_UNEXPECTED_REVISION");
  const market = item => plan.markets.some(m => m.language === item.language && (m.region || "") === (item.region || ""));
  ensure(run.research.tasks.every(t => plan.sourceIds.includes(t.sourceId) && market(t)), "CORRECTION_TASK_SCOPE_CHANGED");
}
export function isPublicCorrectionEvidence(evidence) {
  if (![...SOURCES, "web"].includes(evidence.sourceId) || ["manual", "survey"].includes(evidence.kind)) return false;
  const walk = (value, depth = 0) => depth <= 20 && (!value || typeof value !== "object" || Object.entries(value).every(([key, child]) => {
    if (/private|memory|shared|import|survey|interview/i.test(key) && child !== false && child !== null && child !== undefined && child !== "" && !(Array.isArray(child) && child.length === 0)) return false;
    if (/scope|access|visibility/i.test(key) && typeof child === "string" && /private|restricted|owner.only|internal.only/i.test(child)) return false;
    return walk(child, depth + 1);
  }));
  return !evidence.metadata?.userAttested && walk(evidence.metadata);
}
export function preservedHistory(rowsByTable) {
  const normalize = value => value instanceof Date ? value.getTime() : typeof value === "bigint" ? Number(value) : Array.isArray(value) ? value.map(normalize) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, normalize(v)])) : value;
  return Object.fromEntries(Object.entries(rowsByTable).map(([table, rows]) => [table, rows.map(row => ({ id: row.id, sha256: sha(JSON.stringify(normalize(row))) })).sort((a, b) => a.id.localeCompare(b.id))]));
}
export function assertHistoryPreserved(before, after) {
  for (const table of Object.keys(before)) { const map = new Map((after[table] || []).map(row => [row.id, row.sha256])); ensure(before[table].every(row => map.get(row.id) === row.sha256), `CORRECTION_HISTORY_CHANGED_${table.toUpperCase()}`); }
}
export function evidenceMapping(before, after) {
  const used = new Set(); return before.map(old => { const next = after.filter(e => e.dedupeKey === old.dedupeKey && e.contentHash === old.contentHash && e.sourceId === old.sourceId && e.url === old.url); ensure(next.length === 1 && next[0].id !== old.id && !used.has(next[0].id), "CORRECTION_EVIDENCE_REMAP_INVALID"); used.add(next[0].id); const original = JSON.parse(old.data), copied = JSON.parse(next[0].data); const fields = ["text", "translation", "title", "author", "publishedAt", "retrievedAt", "language", "market", "method", "completeness", "parentId", "externalId", "canonicalUrl", "rating", "votes"]; ensure(fields.every(f => same(original[f], copied[f])), "CORRECTION_ORIGINAL_CONTENT_CHANGED"); return { fromEvidenceId: old.id, toEvidenceId: next[0].id, contentHash: old.contentHash, sourceId: old.sourceId, url: old.url }; });
}
export function inspectCompletedDatabase(database, caseId) {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const users = db.prepare("SELECT * FROM User").all(), projects = db.prepare("SELECT * FROM Project").all(), runs = db.prepare("SELECT * FROM ValidationRun").all();
    ensure(users.length === 1 && projects.length === 1 && runs.length === 1 && users[0].id === OWNER && projects[0].userId === OWNER && runs[0].projectId === projects[0].id, "CORRECTION_ISOLATED_OWNER_REQUIRED");
    const run = runs[0], revision = JSON.parse(run.researchState).revision;
    ensure(run.status === "completed" && run.engineVersion === 3 && !run.serverAdvance && !run.leaseToken && !run.leaseUntil && run.objective === objectiveFor(caseId) && projects[0].ideaDescription === run.objective && projects[0].targetUsers === FIXTURES[caseId].audience, "CORRECTION_NATURALLY_COMPLETED_FIXTURE_REQUIRED");
    ensure(!users[0].llmApiKey && !users[0].tavilyApiKey && !users[0].firecrawlApiKey && !users[0].githubToken, "CORRECTION_STORED_CREDENTIALS_FORBIDDEN");
    const snapshot = db.prepare("SELECT * FROM ResearchSnapshot WHERE runId=? AND revision=?").get(run.id, revision); ensure(snapshot?.approvedAt && snapshot.artifacts, "CORRECTION_CONFIRMED_SNAPSHOT_REQUIRED");
    const plan = JSON.parse(snapshot.plan), evidence = db.prepare("SELECT * FROM ResearchEvidence WHERE runId=? AND revision=? ORDER BY id").all(run.id, revision); assertPlanScope(plan);
    for (const table of ["Survey", "ImportedResponseFile", "ResearchGroupMembership", "ResearchMemoryGrant", "ResearchMemoryUsage"]) ensure(db.prepare(`SELECT count(*) AS n FROM "${table}"`).get().n === 0, "CORRECTION_PRIVATE_OR_SHARED_INPUT_FORBIDDEN");
    ensure(evidence.every(row => isPublicCorrectionEvidence({ ...JSON.parse(row.data), sourceId: row.sourceId, kind: row.kind })), "CORRECTION_PUBLIC_ONLY_INPUT_REQUIRED");
    const history = preservedHistory(Object.fromEntries(HISTORY_TABLES.map(table => [table, db.prepare(`SELECT * FROM "${table}" WHERE runId=? AND revision<=? ORDER BY id`).all(run.id, revision)])));
    return { caseId, runId: run.id, projectId: run.projectId, revision, snapshotId: snapshot.id, plan, evidence: evidence.map(e => ({ ...e, hypothesisIds: JSON.parse(e.hypothesisIds) })), history, originalSnapshot: { id: snapshot.id, revision, rowSha256: sha(JSON.stringify(snapshot)), reportSha256: sha(snapshot.report), artifactsSha256: sha(snapshot.artifacts) } };
  } finally { db.close(); }
}
export async function sealedSource(contract) {
  validateParentContract(contract, contract.caseId);
  const {caseId, execution, batch: parentBatch, sourceSha256: parentSourceSha256} = contract;
  const folder = await safeFolder(parentBatch), manifest = await json(path.join(folder, "manifest.json"));
  ensure(manifest.sourceSha256 === parentSourceSha256 && await fileHash(path.join(folder, "manifest.json")) === contract.manifestSha256, "CORRECTION_PARENT_SOURCE_CHANGED"); await verifyPrepared(manifest);
  const arm = path.join(folder, `${caseId}-engine3`); await exact(arm); ensure(!await exists(path.join(arm, ".active-execution")), "CORRECTION_PARENT_STILL_ACTIVE");
  const identity = await json(await exact(path.join(arm, "identity.json"))), out = await exact(path.join(arm, execution)), packet = `blind-${sha(`${parentBatch}:${caseId}:${identity.runId}`).slice(0, 12)}.json`;
  await inspectReview({ source: path.relative(ROOT, path.join(out, packet)), allowedSourceBatch: parentBatch });
  const owner = await json(path.join(out, "released-executor-lock/owner.json")), child = await json(path.join(out, "released-executor-lock/child.json")); ensure(owner.execution === execution && !alive(owner.pid) && !alive(child.pid), "CORRECTION_PARENT_PROCESS_UNVERIFIED");
  const database = await exact(path.join(arm, "research.db")); ensure((await stat(database)).nlink === 1, "CORRECTION_DATABASE_HARDLINK_FORBIDDEN");
  for (const suffix of ["-wal", "-shm", "-journal"]) ensure(!await exists(database + suffix), "CORRECTION_PARENT_DATABASE_SIDECAR");
  const raw = await readFile(database); ensure(raw[18] === 1 && raw[19] === 1, "CORRECTION_CLOSED_ROLLBACK_DATABASE_REQUIRED");
  const source = inspectCompletedDatabase(database, caseId); ensure(source.runId === identity.runId && source.projectId === identity.projectId, "CORRECTION_PARENT_IDENTITY_MISMATCH");
  const run = await json(path.join(out, "run.json")); ensure(run.research.revision === source.revision && run.research.snapshotId === source.snapshotId, "CORRECTION_LATEST_COMPLETED_EXECUTION_REQUIRED");
  ensure(same(run.research.plan, source.plan) && source.evidence.length === run.research.evidence.length && source.evidence.every(row => { const sealed = run.research.evidence.find(e => e.id === row.id), data = JSON.parse(row.data); return sealed && sealed.sourceId === row.sourceId && sealed.url === row.url && sealed.contentHash === row.contentHash && sealed.text === data.text && same(sealed.hypothesisIds, row.hypothesisIds); }), "CORRECTION_DATABASE_DIFFERS_FROM_SEALED_REPORT");
  assertParentContractMatches(contract, { schemaVersion: 1, caseId, batch: parentBatch, execution, sourceSha256: manifest.sourceSha256, manifestSha256: await fileHash(path.join(folder, "manifest.json")), databaseSha256: sha(raw), executionTreeSha256: await treeDigest(arm, execution), baseRevision: source.revision, baseSnapshotId: source.snapshotId, status: run.status, approved: true, closed: true, publicOnly: true, engineVersion: run.engine_version, serverAdvance: run.server_advance });
  return { folder, manifest, arm, out, execution, identity, database, databaseSha256: sha(raw), source, parentArmTreeSha256: await treeDigest(folder, `${caseId}-engine3`) };
}
async function helperHashes() { return Object.fromEntries(await Promise.all(HELPERS.map(async file => [file, await fileHash(path.join(ROOT, "scripts", file))]))); }
export async function prepareCorrection(options) {
  const registrationRaw = await readFile(await exact(path.resolve(ROOT, options.parentContractFile)));
  ensure(sha(registrationRaw) === options.parentContractSha256, "CORRECTION_V2_PARENT_CONTRACT_HASH"); assertNoSecrets(registrationRaw, []);
  const registration = validateParentContract(JSON.parse(registrationRaw.toString("utf8")), options.caseId);
  ensure(options.batch !== registration.batch, "CORRECTION_V2_DESTINATION_MUST_BE_NEW");
  const parent = await sealedSource(registration), inputFile = await exact(path.resolve(ROOT, options.correctionFile)), raw = await readFile(inputFile); ensure(sha(raw) === options.correctionSha256, "CORRECTION_INPUT_HASH_MISMATCH"); assertNoSecrets(raw, []);
  const input = validateCorrectionInput(JSON.parse(raw.toString("utf8")), parent.source), phase2 = await phaseTwoSourceContract(ROOT), folder = await safeFolder(options.batch); await mkdir(folder);
  const correctionSource = await freezeCorrectionSource({ parentFolder: parent.folder, destination: path.join(folder, "current-source"), parentManifest: parent.manifest, sourceSha256: options.sourceSha256 });
  const directory = `${options.caseId}-engine3`, arm = path.join(folder, directory); await mkdir(arm); await copyFile(parent.database, path.join(arm, "research.db"), constants.COPYFILE_EXCL);
  ensure(await fileHash(path.join(arm, "research.db")) === parent.databaseSha256, "CORRECTION_BYTE_CLONE_FAILED");
  const from = { batch: registration.batch, execution: registration.execution, caseId: options.caseId, sourceSha256: registration.sourceSha256, manifestSha256: await fileHash(path.join(parent.folder, "manifest.json")), databaseSha256: parent.databaseSha256, parentArmTreeSha256: parent.parentArmTreeSha256, identitySha256: await fileHash(path.join(parent.arm, "identity.json")), executionTreeSha256: await treeDigest(parent.arm, registration.execution), baseRevision: parent.source.revision, baseSnapshotId: parent.source.snapshotId };
  ensure(same(phase2, await phaseTwoSourceContract(path.join(folder, "current-source"))), "CORRECTION_V2_PHASE2_SOURCE_CHANGED");
  await writeNew(path.join(folder, "parent-contract.json"), registration);
  await writeNew(path.join(folder, "correction-input.json"), input); await writeNew(path.join(folder, "base-revision.json"), parent.source);
  await writeNew(path.join(arm, "identity.json"), { ...parent.identity, sourceSha256: correctionSource.sourceSha256, researchOrigin: "correction_revision_validation", correctionFrom: from });
  ensure(await treeDigest(parent.folder, `${options.caseId}-engine3`) === parent.parentArmTreeSha256, "CORRECTION_PARENT_CHANGED_DURING_PREPARE");
  const manifest = { ...parent.manifest, batch: options.batch, preparedAt: new Date().toISOString(), sourceSha256: correctionSource.sourceSha256, correctionSource, arms: [parent.manifest.arms.find(a => a.caseId === options.caseId)], researchOrigin: "correction_revision_validation", freshResearch: false, correctionProtocol: PROTOCOL, correctionFrom: from, phase2, parentContractSha256: await fileHash(path.join(folder, "parent-contract.json")), correctionInputSha256: await fileHash(path.join(folder, "correction-input.json")), baseRevisionSha256: await fileHash(path.join(folder, "base-revision.json")), correctionHelpers: await helperHashes(), scope: "Real explicitly supplied engineering-review corrections applied through production insights APIs to a byte-exact isolated clone of a naturally completed public fixture. An explicitly pinned source-only fix may be frozen separately; parent source/results stay unchanged. Not user testimony, new primary evidence, human quality approval or a fair fresh-run comparison. Approved goal, users, hypotheses, sources and markets remain fixed; in-scope public gap-driven collection is allowed. No private imports, surveys, new platforms, investment approval or code execution.", preparationNetworkCalls: 0, preparationDatabaseRowEdits: 0, qualityAcceptance: false, humanReview: "not_performed" };
  await writeNew(path.join(folder, "manifest.json"), manifest); await verifyCorrection(options.batch); return manifest;
}
export async function verifyCorrection(batch) {
  const folder = await safeFolder(batch), manifest = await json(path.join(folder, "manifest.json")); await verifyPrepared(manifest);
  const registration = validateParentContract(await json(path.join(folder, "parent-contract.json")), manifest.correctionFrom?.caseId);
  ensure(await fileHash(path.join(folder, "parent-contract.json")) === manifest.parentContractSha256, "CORRECTION_V2_PARENT_CONTRACT_CHANGED");
  ensure(manifest.correctionProtocol === PROTOCOL && manifest.researchOrigin === "correction_revision_validation" && manifest.correctionFrom?.batch === registration.batch && manifest.correctionFrom.sourceSha256 === registration.sourceSha256 && isHash(manifest.sourceSha256) && manifest.qualityAcceptance === false && manifest.arms.length === 1, "CORRECTION_MANIFEST_INVALID");
  ensure(manifest.correctionSource?.parentSourceSha256 === registration.sourceSha256 && manifest.correctionSource.sourceSha256 === manifest.sourceSha256 && manifest.correctionSource.mode === "explicit_current_workspace_source_freeze" && manifest.correctionSource.databaseMigrationsApplied === 0, "CORRECTION_SOURCE_LINEAGE_INVALID");
  ensure(same(manifest.phase2, await phaseTwoSourceContract(path.join(folder, "current-source"))), "CORRECTION_V2_PHASE2_SOURCE_CHANGED");
  ensure(same(await helperHashes(), manifest.correctionHelpers) && await fileHash(path.join(folder, "correction-input.json")) === manifest.correctionInputSha256 && await fileHash(path.join(folder, "base-revision.json")) === manifest.baseRevisionSha256, "CORRECTION_FROZEN_INPUT_OR_HELPER_CHANGED");
  const source = await json(path.join(folder, "base-revision.json")), input = validateCorrectionInput(await json(path.join(folder, "correction-input.json")), source);
  const parent = await sealedSource(registration);
  ensure(parent.source.runId === source.runId && parent.source.projectId === source.projectId && parent.source.revision === source.revision && parent.source.snapshotId === source.snapshotId && same(parent.source.history, source.history) && parent.databaseSha256 === manifest.correctionFrom.databaseSha256 && parent.parentArmTreeSha256 === manifest.correctionFrom.parentArmTreeSha256, "CORRECTION_ORIGINAL_PARENT_CHANGED");
  return { folder, manifest, source, input };
}
export async function main(args = process.argv.slice(2)) {
  const options = argumentsForCorrection(args);
  if (options.mode === "prepare-correction") { const m = await prepareCorrection(options); console.log(JSON.stringify({ status: "prepared_offline_no_database_row_edits", batch: m.batch, baseRevision: m.correctionFrom.baseRevision, caseId: m.correctionFrom.caseId })); return; }
  const { folder, manifest, source } = await verifyCorrection(options.batch), arm = path.join(folder, `${source.caseId}-engine3`), execution = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`, out = path.join(arm, execution); await mkdir(out);
  const lock = await claimArm(arm, execution, options.mode === "resume");
  try {
    if (options.mode === "run") ensure(await fileHash(path.join(arm, "research.db")) === manifest.correctionFrom.databaseSha256, "CORRECTION_INITIAL_DATABASE_CHANGED_USE_EXPLICIT_RESUME");
    const { env } = await credentialPreflight(manifest.sourceConfiguration); await writeNew(path.join(out, "execution.json"), { mode: options.mode, sourceSha256: manifest.sourceSha256, sourceConfiguration: manifest.sourceConfiguration, correctionInputSha256: manifest.correctionInputSha256, startedAt: new Date().toISOString(), authority: "explicit --execute-authorized; engineering test operator, not quality endorsement" });
    const result = await new Promise(resolve => { const child = spawn(process.execPath, [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(ROOT, "scripts/correction-phase2-acceptance-v07.config.ts")], { cwd: ROOT, env: { ...env, N2C_CORRECTION_V2_AUTHORIZED: "1", N2C_CORRECTION_V2_BATCH: options.batch, N2C_CORRECTION_V2_EXECUTION: execution, N2C_CORRECTION_V2_SNAPSHOT: path.join(folder, "current-source"), N2C_CORRECTION_V2_RESUME: options.mode === "resume" ? "1" : "0" }, stdio: "inherit", windowsHide: true }); let failure; const marker = child.pid ? lock.child(child.pid).catch(e => { failure = safeFailure(e); child.kill(); }) : Promise.resolve(); child.on("error", e => { failure = safeFailure(e); }); child.on("close", async (exitCode, signal) => { await marker; resolve({ caseId: source.caseId, execution, exitCode, signal, ...(failure ? { spawnFailure: failure } : {}) }); }); });
    await verifyCorrection(options.batch); await writeNew(path.join(out, "process-result.json"), { ...result, closedAt: new Date().toISOString(), processExitIsNotQualityAcceptance: true }); console.log(JSON.stringify({ status: "correction_execution_finished_not_quality_acceptance", ...result })); if (result.exitCode !== 0) process.exitCode = 1;
  } finally { await lock.release(path.join(out, "released-executor-lock")); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
