/** R5 specific-only, anonymous GET /repos metadata audit. No research/model calls or DB writes. */
import assert from "node:assert/strict";
import { mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, OWNER, fileHash, treeDigest, sha, ensure, verifyPrepared, writeNew, safeFailure, assertNoSecrets } from "./current-agent-acceptance-v07.mjs";
import { metadataUrl } from "./audit-current-agent-r4-github-public.mjs";
import { assertPauseManifest } from "./pause-current-agent-r5.mjs";
import { classifyExecution, assertDeadRegistration, assertPauseAudit } from "./prepare-failed-current-agent-continuation-v07.mjs";
import { inspectCheckpoint, migrationContract } from "./prepare-current-agent-continuation-v07.mjs";

export const PIN = Object.freeze({
  batch: "current-production-20261004-r5", caseId: "specific", sourceSha256: "5d1e942f667aad0a2821fe365dc4cdd66669adf7aaf737c25d3abbbe0ea0c903",
  execution: "2026-10-04T16-15-27-394Z-bd12b562", runId: "cmutnfwuj0003hvy0uo8ibigv", projectId: "cmutnfvgz0001hvy079hkh04q",
  manifestSha256: "e67d7d1808f56a1dbbf97f6bbbc8f106df4d5a34c94dd1f700e16ddc9ce65efe", identitySha256: "966dd51b1801b0db23f7c7591c928eb31ed8ac7650ee2de087748f0b76125873",
  beforeDatabaseSha256: "c16cb71903eae6eb76123ee25ba3c4ea02ae57a92a0b4747f1a947154d87a715",
  inventorySha256: "20a0dae30ccaa202b15a1fe950941db4615eb597a3a7bd9e9b66643f791ebe4a", evidenceCount: 60, repositoryCount: 17,
  executionTreeSha256: "a13fb87823a6a1fc804ae3ff96080fbdf43d0b735c36efaefc734ee023c46f93",
  metricsSha256: "40710efe463311df727e273b397bfa41c67ff281410241b71fa8a7ebd23346b5", runSha256: "74e97b4019c089c7ad1d13f663f17da0670da077c43da2ba7ab2fd475f45372d",
  processResultSha256: "ba05ed226b82567573e0e2b6c44b732f53a45b63bdf03c0ba7344bc1f3d5591a",
  failedStepSha256: "d5c3ccd58e473e9ec0cef51bc796427f5fc549082d7b3cb3a9f0ff30cc0e6fea",
});
const HOME = path.join(ROOT, "prisma/backups/verification/bench-v07"), FOLDER = path.join(HOME, PIN.batch);
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const json = async file => JSON.parse(await readFile(file, "utf8"));
const exists = async file => stat(file).then(() => true).catch(error => { if (error.code === "ENOENT") return false; throw error; });
const exact = async file => { ensure((await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase(), "SPECIFIC_AUDIT_PATH_ALIAS"); return file; };
const alive = pid => { ensure(Number.isSafeInteger(pid) && pid > 0, "SPECIFIC_AUDIT_PID_REQUIRED"); try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };

export function auditArguments(args) {
  const values = {}, flags = new Set();
  for (const arg of args) {
    const m = /^--([a-z][a-z0-9-]*)(?:=(.*))?$/.exec(arg); ensure(m && !flags.has(m[1]), "SPECIFIC_AUDIT_UNKNOWN_OR_DUPLICATE_ARGUMENT"); flags.add(m[1]);
    if (["inspect", "audit-public-visibility", "execute-authorized"].includes(m[1])) ensure(m[2] === undefined, "SPECIFIC_AUDIT_FLAG_VALUE_FORBIDDEN");
    else { ensure(["batch", "case", "execution", "output", "pause-audit", "expected-pause-audit-sha256", "expected-database-sha256"].includes(m[1]) && m[2], "SPECIFIC_AUDIT_UNKNOWN_ARGUMENT"); values[m[1]] = m[2]; }
  }
  ensure(flags.has("inspect") !== flags.has("audit-public-visibility"), "SPECIFIC_AUDIT_EXPLICIT_MODE_REQUIRED");
  const execute = flags.has("audit-public-visibility");
  ensure(execute ? flags.has("execute-authorized") && values.batch === PIN.batch && values.case === "specific" && values.execution === PIN.execution && /^[\w-]+$/.test(values.output || "") : !flags.has("execute-authorized") && values.output === undefined && values.batch === undefined && values.case === undefined && values.execution === undefined, "SPECIFIC_AUDIT_SCOPE_AND_AUTHORIZATION_REQUIRED");
  const pauseAudit = values["pause-audit"], pauseAuditSha256 = values["expected-pause-audit-sha256"], databaseSha256 = values["expected-database-sha256"];
  if (execute || pauseAudit !== undefined || pauseAuditSha256 !== undefined || databaseSha256 !== undefined) ensure(/^operator-controls\/pause-[\w-]+\/specific\/result\.json$/.test(pauseAudit || "") && hash(pauseAuditSha256) && hash(databaseSha256), "SPECIFIC_AUDIT_EXPLICIT_PAUSED_PINS_REQUIRED");
  return { execute, output: values.output, pauseAudit, pauseAuditSha256, databaseSha256: databaseSha256 || PIN.beforeDatabaseSha256 };
}

export function assertPinnedInventory(inventory) {
  ensure(Array.isArray(inventory) && inventory.length === PIN.evidenceCount && inventory.every(row => row.caseId === "specific" && row.runId === PIN.runId && typeof row.evidenceId === "string"), "SPECIFIC_AUDIT_INVENTORY_SCOPE_MISMATCH");
  for (const row of inventory) { metadataUrl(row.repo); const u = new URL(row.url); ensure(u.protocol === "https:" && u.hostname === "github.com" && !u.username && !u.password && u.pathname.split("/").filter(Boolean).slice(0, 2).join("/").toLowerCase() === row.repo.toLowerCase(), "SPECIFIC_AUDIT_SOURCE_IDENTITY_MISMATCH"); }
  ensure(sha(JSON.stringify(inventory)) === PIN.inventorySha256 && new Set(inventory.map(row => row.repo.toLowerCase())).size === PIN.repositoryCount, "SPECIFIC_AUDIT_REGISTERED_INVENTORY_CHANGED");
}

export async function inspectSpecific(options = { execute: false, databaseSha256: PIN.beforeDatabaseSha256 }) {
  const folder = await exact(FOLDER), arm = await exact(path.join(folder, "specific-engine3")), database = await exact(path.join(arm, "research.db"));
  ensure(!await exists(path.join(arm, ".active-execution")), "SPECIFIC_AUDIT_EXECUTOR_ACTIVE");
  ensure((await stat(database)).nlink === 1, "SPECIFIC_AUDIT_DATABASE_HARDLINK");
  for (const suffix of ["-wal", "-shm", "-journal"]) ensure(!await exists(database + suffix), "SPECIFIC_AUDIT_DATABASE_SIDECAR");
  ensure(await fileHash(database) === options.databaseSha256, "SPECIFIC_AUDIT_DATABASE_PIN_CHANGED");
  const manifestFile = await exact(path.join(folder, "manifest.json")), identityFile = await exact(path.join(arm, "identity.json"));
  ensure(await fileHash(manifestFile) === PIN.manifestSha256 && await fileHash(identityFile) === PIN.identitySha256, "SPECIFIC_AUDIT_CONTRACT_CHANGED");
  const manifest = await json(manifestFile), identity = await json(identityFile); assertPauseManifest(manifest); const { snapshot } = await verifyPrepared(manifest);
  ensure(identity.caseId === "specific" && identity.runId === PIN.runId && identity.projectId === PIN.projectId && identity.sourceSha256 === PIN.sourceSha256, "SPECIFIC_AUDIT_IDENTITY_CHANGED");
  const entries = await readdir(arm, { withFileTypes: true }); ensure(entries.every(e => !e.isSymbolicLink()), "SPECIFIC_AUDIT_LINK_FORBIDDEN");
  const names = [], recovered = new Map();
  for (const entry of entries.filter(e => e.isDirectory())) {
    if (await exists(path.join(arm, entry.name, "execution.json"))) names.push(entry.name);
    if (/^recovered-lock-[\w-]+$/.test(entry.name)) { const owner = await json(await exact(path.join(arm, entry.name, "owner.json"))), child = await json(await exact(path.join(arm, entry.name, "child.json"))); ensure(!recovered.has(owner.execution), "SPECIFIC_AUDIT_DUPLICATE_REGISTRATION"); recovered.set(owner.execution, { owner, child }); }
  }
  names.sort(); ensure(names.at(-1) === PIN.execution && names.length === 4, "SPECIFIC_AUDIT_LATEST_EXECUTION_CHANGED");
  const histories = []; let failedRun, exit;
  for (const execution of names) {
    const output = await exact(path.join(arm, execution)), optional = async file => await exists(path.join(output, file)) ? json(await exact(path.join(output, file))) : undefined;
    const metrics = await optional("metrics.json"), run = await optional("run.json"), result = await optional("process-result.json");
    const classification = classifyExecution({ latest: execution === PIN.execution, metrics, run, result, execution, caseId: "specific", identity, failureCode: "RESEARCH_STAGE_FAILED" });
    const released = path.join(output, "released-executor-lock"), registration = await exists(released) ? { owner: await json(await exact(path.join(released, "owner.json"))), child: await json(await exact(path.join(released, "child.json"))) } : recovered.get(execution);
    ensure(registration, "SPECIFIC_AUDIT_REGISTRATION_MISSING"); assertDeadRegistration(registration.owner, registration.child, execution, alive);
    const digest = await treeDigest(arm, execution); histories.push({ execution, classification, treeSha256: digest, registeredOwner: registration.owner.pid, registeredChild: registration.child.pid });
    if (execution === PIN.execution) { ensure(digest === PIN.executionTreeSha256 && await fileHash(path.join(output, "metrics.json")) === PIN.metricsSha256 && await fileHash(path.join(output, "run.json")) === PIN.runSha256 && await fileHash(path.join(output, "process-result.json")) === PIN.processResultSha256, "SPECIFIC_AUDIT_FAILURE_TRANSCRIPT_CHANGED"); failedRun = run; exit = result; }
  }
  const db = new DatabaseSync(database, { readOnly: true }); let record, inventory, counts, phase1, runningSteps, contentTableDigests;
  try {
    ensure(db.prepare("PRAGMA quick_check").get().quick_check === "ok" && db.prepare("PRAGMA foreign_key_check").all().length === 0, "SPECIFIC_AUDIT_DATABASE_INTEGRITY_FAILED");
    ensure(["User", "Project", "ValidationRun"].every(table => db.prepare(`SELECT count(*) n FROM ${table}`).get().n === 1), "SPECIFIC_AUDIT_SINGLE_FIXTURE_REQUIRED");
    record = db.prepare("SELECT r.*,p.userId FROM ValidationRun r JOIN Project p ON p.id=r.projectId").get();
    ensure(record.id === PIN.runId && record.projectId === PIN.projectId && record.userId === OWNER && record.engineVersion === 3 && record.serverAdvance === 0 && record.currentStage === "evaluating" && record.error === failedRun.error && !record.leaseToken && !record.leaseUntil && JSON.parse(record.researchState).revision === 1, "SPECIFIC_AUDIT_RUN_STATE_CHANGED");
    ensure(record.status === (options.pauseAudit ? "paused" : "failed"), "SPECIFIC_AUDIT_EXPECTED_FAILED_OR_PAUSED");
    const failed = db.prepare("SELECT sequence,error FROM AgentStep WHERE status=? ORDER BY sequence").all("failed"); ensure(failed.length === 1 && failed[0].sequence === 460 && failed[0].error === failedRun.error, "SPECIFIC_AUDIT_FAILED_STEP_CHANGED");
    ensure(sha(JSON.stringify(db.prepare("SELECT * FROM AgentStep WHERE sequence=460").get())) === PIN.failedStepSha256, "SPECIFIC_AUDIT_FAILED_STEP_BYTES_CHANGED");
    runningSteps = db.prepare("SELECT * FROM AgentStep WHERE sequence IN (252,286,349) ORDER BY sequence").all().map(row => ({ id: row.id, sequence: row.sequence, stage: row.stage, tool: row.tool, status: row.status, startedAt: row.startedAt, completedAt: row.completedAt, error: row.error, originalRowSha256: sha(JSON.stringify(row)) }));
    ensure(runningSteps.length === 3 && runningSteps.every(step => step.status === (options.pauseAudit ? "interrupted" : "running")), "SPECIFIC_AUDIT_ORPHAN_STEP_TRANSITION_CHANGED");
    inventory = db.prepare("SELECT id,runId,kind,url FROM ResearchEvidence WHERE sourceId=?").all("github").map(e => ({ caseId: "specific", evidenceId: e.id, runId: e.runId, repo: new URL(e.url).pathname.split("/").filter(Boolean).slice(0, 2).join("/"), url: e.url, kind: e.kind })).sort((a, b) => a.evidenceId.localeCompare(b.evidenceId));
    assertPinnedInventory(inventory);
    const claims = db.prepare("SELECT data FROM ResearchClaimV3").all().map(row => JSON.parse(row.data)); phase1 = { claims: claims.length, claimsWithSemanticReview: claims.filter(c => c.semanticReview).length, semanticCitationRecords: claims.reduce((n, c) => n + (c.semanticReview?.citations?.length || 0), 0), citationRecords: claims.reduce((n, c) => n + (c.citations?.length || 0), 0) };
    const tables = ["ResearchEvidence", "ResearchClaimV3", "ResearchPlan", "ResearchEvaluation", "ResearchSnapshot", "ResearchTask", "CollectionCheckpointV3", "ResearchUsage"];
    contentTableDigests = Object.fromEntries(tables.map(table => { const rows = db.prepare(`SELECT * FROM ${table} ORDER BY id`).all(); return [table, { rows: rows.length, sha256: sha(JSON.stringify(rows)) }]; })); counts = Object.fromEntries(Object.entries(contentTableDigests).map(([table, value]) => [table, value.rows]));
    ensure(counts.ResearchEvidence === 108 && counts.ResearchClaimV3 === 560 && counts.ResearchEvaluation === 0 && counts.ResearchSnapshot === 0 && phase1.semanticCitationRecords === 690, "SPECIFIC_AUDIT_RESEARCH_OUTPUT_CHANGED");
  } finally { db.close(); }
  let pauseProof = null;
  if (options.pauseAudit) {
    const auditPath = await exact(path.join(folder, options.pauseAudit)); ensure(await fileHash(auditPath) === options.pauseAuditSha256, "SPECIFIC_AUDIT_PAUSE_HASH_CHANGED");
    const audit = await json(auditPath), checkpoint = await inspectCheckpoint(database, "specific", identity, await migrationContract(snapshot));
    assertPauseAudit(audit, { caseId: "specific", beforePauseDatabaseSha256: PIN.beforeDatabaseSha256 }, checkpoint, failedRun, exit.closedAt);
    ensure(audit.preservedFailedSteps === 1 && audit.before.leaseHeld === false && !audit.before.leaseUntil && Number.isFinite(Date.parse(audit.command.expectedUpdatedAt)) && audit.command.idempotencyKey.length > 0, "SPECIFIC_AUDIT_FORMAL_PAUSE_PROOF_REQUIRED");
    pauseProof = { path: options.pauseAudit, sha256: options.pauseAuditSha256, beforeDatabaseSha256: PIN.beforeDatabaseSha256, afterDatabaseSha256: options.databaseSha256, pausedAt: audit.pausedAt };
  }
  ensure(await fileHash(database) === options.databaseSha256 && await fileHash(manifestFile) === PIN.manifestSha256 && !await exists(path.join(arm, ".active-execution")), "SPECIFIC_AUDIT_CHANGED_DURING_INSPECTION");
  return { status: options.pauseAudit ? "verified_paused_specific_inventory" : "verified_failed_specific_inventory", batch: PIN.batch, caseId: "specific", sourceSha256: PIN.sourceSha256, manifestSha256: PIN.manifestSha256, identitySha256: PIN.identitySha256, databaseSha256: options.databaseSha256, runId: PIN.runId, projectId: PIN.projectId, currentStage: record.currentStage, counts, phase1, contentTableDigests, orphanStepState: { count: runningSteps.length, recordsSha256: sha(JSON.stringify(runningSteps)), steps: runningSteps }, histories, inventory, inventorySha256: PIN.inventorySha256, repositories: [...new Set(inventory.map(row => row.repo))].sort((a, b) => a.localeCompare(b)), pauseProof, networkCalls: 0, databaseWrites: 0 };
}

async function limitedBody(response) {
  const max = 2 * 1024 * 1024; ensure(Number(response.headers.get("content-length") || "0") <= max, "SPECIFIC_METADATA_TOO_LARGE");
  const reader = response.body?.getReader(); ensure(reader, "SPECIFIC_METADATA_EMPTY_BODY"); const chunks = []; let size = 0;
  try { while (true) { const next = await reader.read(); if (next.done) break; size += next.value.byteLength; ensure(size <= max, "SPECIFIC_METADATA_TOO_LARGE"); chunks.push(Buffer.from(next.value)); } } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}
export async function auditAnonymousRepository(repo, registeredRepositories, { fetchImpl = fetch, savePublicRaw, timestamp = () => new Date().toISOString() } = {}) {
  ensure(registeredRepositories instanceof Set && registeredRepositories.has(repo.toLowerCase()), "SPECIFIC_METADATA_REPOSITORY_NOT_REGISTERED");
  const url = metadataUrl(repo), startedAt = timestamp(); let http = null;
  try {
    const response = await fetchImpl(url, { method: "GET", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(15_000), headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Need2Code-R5-specific-anonymous-metadata-audit" } });
    http = response.status;
    if (response.redirected || (response.url && response.url !== url)) { await response.body?.cancel(); throw Object.assign(Error("SPECIFIC_METADATA_REDIRECT_REJECTED"), { code: "SPECIFIC_METADATA_REDIRECT_REJECTED" }); }
    if (http !== 200) { await response.body?.cancel(); return { repo, http, private: null, visibility: null, startedAt, checkedAt: timestamp(), status: "unverified", code: "HTTP_NOT_PUBLICLY_VERIFIED", stopFurtherRequests: [401, 403, 429].includes(http), rawStored: false }; }
    const raw = await limitedBody(response); assertNoSecrets(raw, []); const data = JSON.parse(raw.toString("utf8"));
    const identity = data && !Array.isArray(data) && Number.isSafeInteger(data.id) && data.id > 0 && data.full_name?.toLowerCase() === repo.toLowerCase() && data.url?.toLowerCase() === url.toLowerCase() && data.html_url?.toLowerCase() === `https://github.com/${repo}`.toLowerCase();
    if (!identity || data.private !== false || data.visibility !== "public") return { repo, http, private: identity && typeof data.private === "boolean" ? data.private : null, visibility: identity && ["private", "public", "internal"].includes(data.visibility) ? data.visibility : null, status: "unverified", code: "NOT_EXACT_PUBLIC_REPOSITORY", startedAt, checkedAt: timestamp(), rawStored: false };
    const checkedAt = timestamp(), rawFile = `raw/repository-${sha(repo.toLowerCase()).slice(0, 16)}.json`; ensure(typeof savePublicRaw === "function", "SPECIFIC_METADATA_STORAGE_REQUIRED"); await savePublicRaw(rawFile, raw);
    return { repo, http, private: false, visibility: "public", status: "public", startedAt, checkedAt, checkedAtPrecision: "per_repository_response", repositoryId: String(data.id), rawStored: true, rawFile, rawSha256: sha(raw), rawBytes: raw.length };
  } catch (error) { return { repo, http, private: null, visibility: null, status: "unverified", startedAt, checkedAt: timestamp(), code: error?.name === "TimeoutError" || error?.name === "AbortError" ? "METADATA_REQUEST_TIMEOUT" : safeFailure(error).code, rawStored: false }; }
}
export async function auditAnonymousInventory(inventory, options = {}) {
  const jobs = new Map(); for (const row of inventory) { if (!jobs.has(row.repo.toLowerCase())) jobs.set(row.repo.toLowerCase(), { repo: row.repo, evidence: [] }); jobs.get(row.repo.toLowerCase()).evidence.push({ caseId: row.caseId, evidenceId: row.evidenceId, runId: row.runId }); }
  const registered = new Set(jobs.keys()), results = []; let stopped = false;
  for (const job of [...jobs.values()].sort((a, b) => a.repo.localeCompare(b.repo))) {
    const result = stopped ? { repo: job.repo, http: null, private: null, visibility: null, status: "unverified", code: "NOT_REQUESTED_AFTER_AUTH_OR_RATE_STOP", checkedAt: null, rawStored: false } : await auditAnonymousRepository(job.repo, registered, options);
    if (result.stopFurtherRequests) stopped = true; results.push({ ...result, evidence: job.evidence });
  }
  return results;
}
export function buildAudit(proof, repositories, checkWindow) {
  assertPinnedInventory(proof.inventory); ensure(proof.pauseProof && hash(proof.pauseProof.sha256) && proof.pauseProof.afterDatabaseSha256 === proof.databaseSha256, "SPECIFIC_AUDIT_PAUSED_PROOF_REQUIRED"); const publicConfirmed = repositories.filter(row => row.status === "public").length;
  return { schemaVersion: 1, kind: "operator_github_public_visibility_metadata_audit", classification: "engineering_ai_check_not_human_acceptance", batch: PIN.batch, sourceSha256: PIN.sourceSha256, checkedAt: checkWindow.completedAt, checkWindow, resultBasis: "Fresh anonymous official GitHub GET /repos/{owner}/{repo} metadata for the exact formally paused R5 specific inventory. Verified-public response bytes retained. No R4 result was relabeled; no other research arm was inspected or stopped.", method: { endpoint: "https://api.github.com/repos/{owner}/{repo}", credentials: "none; no env file or API key read; Authorization/Cookie absent", redirects: "error", timeoutMs: 15000, concurrency: 1, automaticRetries: 0, stopOnHttp: [401, 403, 429], issueBodiesRead: 0, commentsRead: 0, searchesPerformed: 0 }, parentProof: { manifestSha256: proof.manifestSha256, sourceSha256: PIN.sourceSha256, selectedExecution: PIN.execution, databases: { specific: { databaseSha256: proof.databaseSha256, runId: PIN.runId, projectId: PIN.projectId } }, pauseProof: proof.pauseProof, contentTableDigests: proof.contentTableDigests, histories: proof.histories }, summary: { evidenceCount: proof.inventory.length, caseCounts: { specific: proof.inventory.length }, repositoryCount: repositories.length, publicConfirmed, privateConfirmed: repositories.filter(row => row.private === true).length, unverified: repositories.filter(row => row.status !== "public" && row.private !== true).length }, inventory: proof.inventory, inventorySha256: PIN.inventorySha256, inventoryHashDefinition: "SHA-256 of JSON.stringify(inventory); specific evidence ID order and stored property order.", repositories, limitations: ["Point-in-time engineering visibility check, not historical/permanent authorization or semantic/human quality acceptance.", "Anonymous denial or rate limiting stays unverified; no authenticated fallback or automatic retries.", "Only already registered public repository metadata is requested, never issue/comment bodies, searches or model endpoints."] };
}
export async function main(args = process.argv.slice(2)) {
  const options = auditArguments(args), proof = await inspectSpecific(options);
  if (!options.execute) { console.log(JSON.stringify(proof, null, 2)); return; }
  ensure(options.pauseAudit && !Object.entries(process.env).some(([name, value]) => value && /^(NODE_OPTIONS|NODE_PATH|NODE_USE_ENV_PROXY|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY)$/i.test(name)), "SPECIFIC_AUDIT_CLEAN_PROCESS_REQUIRED");
  const base = path.join(FOLDER, "operator-audits"); await exact(base); const destination = path.join(base, options.output); await mkdir(destination); await mkdir(path.join(destination, "raw"));
  await writeNew(path.join(destination, "request.json"), { mode: "anonymous_metadata_only", pins: PIN, expectedDatabaseSha256: options.databaseSha256, pauseAudit: options.pauseAudit, pauseAuditSha256: options.pauseAuditSha256, helperSha256: await fileHash(fileURLToPath(import.meta.url)), requestedAt: new Date().toISOString(), authorization: "Explicit --execute-authorized for this fixed specific inventory", otherArms: "Not read or changed" });
  const startedAt = new Date().toISOString(), repositories = await auditAnonymousInventory(proof.inventory, { savePublicRaw: async (relative, bytes) => { ensure(/^raw\/repository-[a-f0-9]{16}\.json$/.test(relative), "SPECIFIC_AUDIT_RAW_PATH_INVALID"); await writeFile(path.join(destination, relative), bytes, { flag: "wx" }); } });
  const after = await inspectSpecific(options); assert.deepEqual(after, proof); // No hash, checkpoint or historical record may change during the metadata-only calls.
  const audit = buildAudit(proof, repositories, { startedAt, completedAt: new Date().toISOString() }); await writeNew(path.join(destination, "audit.json"), audit);
  console.log(JSON.stringify({ status: audit.summary.unverified || audit.summary.privateConfirmed ? "limited_not_all_public_verified" : "all_existing_repositories_public_at_check_time", auditRelativeToBench: `${PIN.batch}/operator-audits/${options.output}/audit.json`, auditSha256: await fileHash(path.join(destination, "audit.json")), summary: audit.summary, databaseWrites: 0 }));
  if (audit.summary.unverified || audit.summary.privateConfirmed) process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
