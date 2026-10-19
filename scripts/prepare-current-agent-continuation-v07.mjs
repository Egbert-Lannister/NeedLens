/** Offline, explicitly authorized checkpoint cloning. Never resumes, reads keys or calls APIs. */
import { constants } from "node:fs";
import { copyFile, cp, lstat, mkdir, readFile, readdir, realpath, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, OWNER, KIND, TARGET, FIXTURES, SOURCES, objectiveFor, sha, fileHash, treeDigest, ensure, writeNew, assertPlanScope, safeFailure } from "./current-agent-acceptance-v07.mjs";

export const PROTOCOL = "current_agent_checkpoint_continuation_v1";
export const HARNESS = ["current-agent-acceptance-v07.mjs", "current-agent-acceptance-v07.config.ts", "current-agent-acceptance-v07.worker.test.ts", "gateway-report-review-v07.mjs", "continue-benchmark-v07.mjs", "replay-evaluation-v07.mjs"];
export const SNAPSHOT_FILES = ["package.json", "package-lock.json", "tsconfig.json", "prisma/schema.prisma"];
export const DEPENDENCY_FILES = ["package.json", "package-lock.json", "node_modules/.package-lock.json", "node_modules/@prisma/client/package.json", "node_modules/.prisma/client/schema.prisma", "node_modules/openai/package.json", "node_modules/vitest/package.json"];
const HOME = "prisma/backups/verification/bench-v07";
const batchName = value => typeof value === "string" && /^current-production-[0-9]{8}-r[1-9][0-9]*$/.test(value);
const hashValue = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const same = isDeepStrictEqual;
const exists = async file => stat(file).then(() => true).catch(error => { if (error.code === "ENOENT") return false; throw error; });
const json = async file => JSON.parse(await readFile(file, "utf8"));
const exact = async file => { ensure((await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase() && !(await lstat(file)).isSymbolicLink(), "CONTINUATION_PATH_ALIAS_FORBIDDEN"); return file; };
const processAlive = pid => { ensure(Number.isSafeInteger(pid) && pid > 0, "CONTINUATION_PID_MISSING"); try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };

export function continuationArguments(args) {
  const names = new Set(), values = {};
  for (const arg of args) {
    const match = /^--([a-z][a-z0-9-]*)(?:=(.*))?$/.exec(arg);
    ensure(match && !names.has(match[1]), "CONTINUATION_UNKNOWN_OR_DUPLICATE_ARGUMENT");
    const [, name, value] = match; names.add(name);
    if (["prepare-continuation", "prepare-authorized"].includes(name)) ensure(value === undefined, "CONTINUATION_UNKNOWN_OR_DUPLICATE_ARGUMENT");
    else { ensure(["parent", "batch", "cases", "expected-parent-source-sha256", "expected-parent-manifest-sha256", "expected-source-sha256", "github-visibility-audit", "expected-github-visibility-audit-sha256"].includes(name) && value, "CONTINUATION_UNKNOWN_OR_DUPLICATE_ARGUMENT"); values[name] = value; }
  }
  ensure(names.has("prepare-continuation") && names.has("prepare-authorized"), "EXPLICIT_CONTINUATION_PREPARE_AUTHORIZATION_REQUIRED");
  const cases = values.cases?.split(",") || [];
  const options = { parent: values.parent, batch: values.batch, cases, parentSourceSha256: values["expected-parent-source-sha256"], parentManifestSha256: values["expected-parent-manifest-sha256"], sourceSha256: values["expected-source-sha256"], githubVisibilityAudit: values["github-visibility-audit"], githubVisibilityAuditSha256: values["expected-github-visibility-audit-sha256"], authorized: true };
  validateOptions(options); return options;
}
function validateOptions(options) {
  ensure(options.authorized === true, "EXPLICIT_CONTINUATION_PREPARE_AUTHORIZATION_REQUIRED");
  ensure(batchName(options.parent) && batchName(options.batch) && options.parent !== options.batch, "CONTINUATION_EXPLICIT_BATCH_SCOPE_REQUIRED");
  ensure(Array.isArray(options.cases) && options.cases.length > 0 && new Set(options.cases).size === options.cases.length && options.cases.every(c => Object.hasOwn(FIXTURES, c)), "CONTINUATION_EXPLICIT_CASE_SCOPE_REQUIRED");
  ensure([options.parentSourceSha256, options.parentManifestSha256, options.sourceSha256].every(hashValue), "CONTINUATION_EXPECTED_HASHES_REQUIRED");
  ensure(options.parentSourceSha256 !== options.sourceSha256, "CONTINUATION_NEW_SOURCE_REQUIRED");
  ensure(options.githubVisibilityAudit === undefined ? options.githubVisibilityAuditSha256 === undefined : typeof options.githubVisibilityAudit === "string" && hashValue(options.githubVisibilityAuditSha256), "CONTINUATION_GITHUB_AUDIT_PIN_REQUIRED");
}
export async function dependencyFingerprint(root) {
  return { independentInstall: false, rationale: "Current installed production dependencies, fingerprinted; no baseline comparison or npm install", node: process.version, files: Object.fromEntries(await Promise.all(DEPENDENCY_FILES.map(async file => [file, await fileHash(await exact(path.join(root, file)))]))) };
}
const schemaRows = db => db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> '_prisma_migrations' ORDER BY type,name").all().map(row => ({ ...row }));
export async function migrationContract(snapshot) {
  const root = path.join(snapshot, "prisma/migrations"), files = [];
  for (const entry of (await readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    ensure(!entry.isSymbolicLink(), "CONTINUATION_MIGRATION_LINK_FORBIDDEN");
    if (entry.isDirectory()) { const sql = await readFile(await exact(path.join(root, entry.name, "migration.sql"))); files.push({ name: entry.name, checksum: sha(sql), sql: sql.toString("utf8") }); }
  }
  ensure(files.length > 0, "CONTINUATION_MIGRATIONS_MISSING");
  const db = new DatabaseSync(":memory:");
  try { for (const file of files) db.exec(file.sql); return { migrations: files.map(({ name, checksum }) => ({ name, checksum })), schemaSha256: sha(JSON.stringify(schemaRows(db))) }; }
  finally { db.close(); }
}
function publicMetadata(value, depth = 0) {
  if (depth > 20) return false;
  if (!value || typeof value !== "object") return true;
  return Object.entries(value).every(([key, child]) => {
    if (/private|memory|shared|import|survey|interview/i.test(key) && child !== false && child !== null && child !== undefined && child !== "" && !(Array.isArray(child) && child.length === 0)) return false;
    if (/scope|access|visibility/i.test(key) && typeof child === "string" && /private|restricted|owner.only|internal.only/i.test(child)) return false;
    return publicMetadata(child, depth + 1);
  });
}
export async function inspectCheckpoint(database, caseId, identity, contract) {
  await exact(database);
  ensure((await stat(database)).nlink === 1, "CONTINUATION_DATABASE_HARDLINK_FORBIDDEN");
  for (const suffix of ["-wal", "-shm", "-journal"]) ensure(!await exists(database + suffix), "CONTINUATION_DATABASE_SIDECAR_PRESENT");
  const bytes = await readFile(database);
  ensure(bytes.subarray(0, 16).toString("binary") === "SQLite format 3\0" && bytes[18] === 1 && bytes[19] === 1, "CONTINUATION_CLOSED_ROLLBACK_DATABASE_REQUIRED");
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    ensure(db.prepare("PRAGMA quick_check").all().every(r => r.quick_check === "ok") && db.prepare("PRAGMA foreign_key_check").all().length === 0, "CONTINUATION_DATABASE_INTEGRITY_FAILED");
    const migrations = db.prepare("SELECT migration_name,checksum,finished_at,rolled_back_at FROM _prisma_migrations ORDER BY migration_name").all();
    ensure(migrations.length === contract.migrations.length && migrations.every((m, i) => m.migration_name === contract.migrations[i].name && m.checksum === contract.migrations[i].checksum && m.finished_at !== null && m.rolled_back_at === null), "CONTINUATION_DATABASE_MIGRATIONS_MISMATCH");
    ensure(sha(JSON.stringify(schemaRows(db))) === contract.schemaSha256, "CONTINUATION_DATABASE_SCHEMA_MISMATCH");
    const users = db.prepare("SELECT * FROM User").all(), projects = db.prepare("SELECT * FROM Project").all(), runs = db.prepare("SELECT * FROM ValidationRun").all();
    ensure(users.length === 1 && projects.length === 1 && runs.length === 1, "CONTINUATION_ISOLATED_FIXTURE_REQUIRED");
    const user = users[0], project = projects[0], run = runs[0];
    ensure(user.id === OWNER && project.userId === OWNER && run.projectId === project.id && identity.runId === run.id && identity.projectId === project.id, "CONTINUATION_OWNER_OR_IDENTITY_MISMATCH");
    ensure(!user.llmApiKey && !user.tavilyApiKey && !user.firecrawlApiKey && !user.githubToken, "CONTINUATION_STORED_CREDENTIALS_FORBIDDEN");
    ensure(project.ideaDescription === objectiveFor(caseId) && project.targetUsers === FIXTURES[caseId].audience && run.objective === objectiveFor(caseId) && run.engineVersion === 3 && !run.serverAdvance, "CONTINUATION_FIXTURE_SCOPE_MISMATCH");
    ensure(run.status === "paused" && !run.leaseToken && !run.leaseUntil && !run.completedAt, "CONTINUATION_FORMAL_PAUSE_REQUIRED");
    const state = JSON.parse(run.researchState);
    assertPlanScope({ markets: state.markets, sourceIds: state.sourceIds });
    ensure(Number.isInteger(state.revision) && state.revision >= 1 && Number.isInteger(state.planVersion) && state.planVersion >= 1, "CONTINUATION_APPROVED_PLAN_REQUIRED");
    const plan = db.prepare("SELECT * FROM ResearchPlan WHERE runId=? AND revision=? AND version=?").get(run.id, state.revision, state.planVersion);
    ensure(plan?.approvedAt, "CONTINUATION_APPROVED_PLAN_REQUIRED"); assertPlanScope(JSON.parse(plan.data));
    // No personal imports or shared material may enter this public-fixture continuation.
    for (const table of ["Survey", "ImportedResponseFile", "ResearchGroupMembership", "ResearchMemoryGrant", "ResearchMemoryUsage"]) ensure(db.prepare(`SELECT count(*) AS n FROM "${table}"`).get().n === 0, "CONTINUATION_PRIVATE_OR_SHARED_DATA_FORBIDDEN");
    const allowed = new Set([...SOURCES, "web"]), evidence = db.prepare("SELECT id,runId,sourceId,kind,url,data FROM ResearchEvidence").all();
    ensure(evidence.every(e => e.runId === run.id && allowed.has(e.sourceId) && !["manual", "survey"].includes(e.kind) && publicMetadata(JSON.parse(e.data).metadata) && !JSON.parse(e.data).metadata?.userAttested), "CONTINUATION_EVIDENCE_SCOPE_MISMATCH");
    const githubInventory = evidence.filter(e => e.sourceId === "github").map(e => {
      const url = new URL(e.url), parts = url.pathname.split("/").filter(Boolean);
      ensure(url.protocol === "https:" && url.hostname === "github.com" && !url.username && !url.password && parts.length >= 2, "CONTINUATION_GITHUB_IDENTITY_INVALID");
      return { caseId, evidenceId: e.id, runId: e.runId, repo: `${parts[0]}/${parts[1]}`, url: e.url, kind: e.kind };
    });
    return { runId: run.id, projectId: project.id, owner: OWNER, caseId, objectiveSha256: sha(run.objective), status: run.status, stage: run.currentStage, revision: state.revision, planVersion: state.planVersion, evidenceRecords: evidence.length, githubInventory, schemaSha256: contract.schemaSha256, databaseSha256: sha(bytes), claimsValidity: "not_assumed_new_controller_revalidates_reuse", historicalUsage: "retained_not_new_execution_cost" };
  } finally { db.close(); }
}

export async function verifyGithubVisibilityAudit(options, home, inventory) {
  if (!inventory.length && options.githubVisibilityAudit === undefined) return { required: false, selectedGithubRecords: 0 };
  ensure(typeof options.githubVisibilityAudit === "string" && hashValue(options.githubVisibilityAuditSha256), "CONTINUATION_GITHUB_AUDIT_REQUIRED");
  const relative = options.githubVisibilityAudit.replaceAll("\\", "/"), parts = relative.split("/");
  ensure(parts.length >= 3 && parts[0] === options.parent && parts.every(part => part && ![".", ".."].includes(part)) && relative.endsWith(".json") && !path.isAbsolute(relative), "CONTINUATION_GITHUB_AUDIT_PATH_INVALID");
  const file = await exact(path.join(home, ...parts));
  ensure(await fileHash(file) === options.githubVisibilityAuditSha256, "CONTINUATION_GITHUB_AUDIT_HASH_MISMATCH");
  const audit = await json(file);
  ensure(audit.schemaVersion === 1 && audit.kind === "operator_github_public_visibility_metadata_audit" && audit.classification === "engineering_ai_check_not_human_acceptance" && audit.batch === options.parent && audit.sourceSha256 === options.parentSourceSha256, "CONTINUATION_GITHUB_AUDIT_IDENTITY_MISMATCH");
  ensure(Array.isArray(audit.inventory) && hashValue(audit.inventorySha256) && sha(JSON.stringify(audit.inventory)) === audit.inventorySha256 && Array.isArray(audit.repositories), "CONTINUATION_GITHUB_AUDIT_INVENTORY_INVALID");
  const start = Date.parse(audit.checkWindow?.startedAt), end = Date.parse(audit.checkWindow?.completedAt);
  ensure(Number.isFinite(start) && Number.isFinite(end) && start <= end && typeof audit.resultBasis === "string" && audit.resultBasis.length > 0, "CONTINUATION_GITHUB_AUDIT_PROVENANCE_MISSING");
  const key = row => `${row.caseId}:${row.evidenceId}`, rows = new Map(), repoRows = new Map();
  for (const row of audit.inventory) {
    ensure(Object.hasOwn(FIXTURES, row.caseId) && typeof row.evidenceId === "string" && typeof row.runId === "string" && typeof row.repo === "string" && typeof row.url === "string" && typeof row.kind === "string" && !rows.has(key(row)), "CONTINUATION_GITHUB_AUDIT_INVENTORY_INVALID");
    const url = new URL(row.url), parts = url.pathname.split("/").filter(Boolean);
    ensure(url.protocol === "https:" && url.hostname === "github.com" && !url.username && !url.password && parts.length >= 2 && `${parts[0]}/${parts[1]}`.toLowerCase() === row.repo.toLowerCase(), "CONTINUATION_GITHUB_AUDIT_INVENTORY_INVALID");
    rows.set(key(row), row); const repo = row.repo.toLowerCase(); if (!repoRows.has(repo)) repoRows.set(repo, new Set()); repoRows.get(repo).add(key(row));
  }
  const seenRepos = new Set(), verifiedRawFiles = [], timestampPrecisions = new Set();
  for (const repo of audit.repositories) {
    const normalized = typeof repo.repo === "string" ? repo.repo.toLowerCase() : "", expected = repoRows.get(normalized), checked = Date.parse(repo.checkedAt);
    ensure(expected && !seenRepos.has(normalized) && repo.http === 200 && repo.private === false && repo.visibility === "public" && Number.isFinite(checked) && checked >= start && checked <= end && Array.isArray(repo.evidence), "CONTINUATION_GITHUB_PUBLIC_VERDICT_REQUIRED");
    const ids = new Set(); for (const e of repo.evidence) { ensure(expected.has(key(e)) && !ids.has(key(e)) && rows.get(key(e)).runId === e.runId, "CONTINUATION_GITHUB_AUDIT_COVERAGE_MISMATCH"); ids.add(key(e)); }
    ensure(ids.size === expected.size, "CONTINUATION_GITHUB_AUDIT_COVERAGE_MISMATCH"); seenRepos.add(normalized);
    ensure(["batch_completion", "per_repository_response"].includes(repo.checkedAtPrecision), "CONTINUATION_GITHUB_TIMESTAMP_PRECISION_MISSING"); timestampPrecisions.add(repo.checkedAtPrecision);
    if (repo.rawStored === true) {
      ensure(repo.rawFile === `raw/repository-${sha(normalized).slice(0, 16)}.json` && hashValue(repo.rawSha256) && Number.isInteger(repo.rawBytes) && repo.rawBytes > 0 && repo.rawBytes <= 2 * 1024 * 1024, "CONTINUATION_GITHUB_RAW_PROOF_INVALID");
      const rawPath = await exact(path.join(path.dirname(file), repo.rawFile)), raw = await readFile(rawPath);
      ensure(raw.length === repo.rawBytes && sha(raw) === repo.rawSha256, "CONTINUATION_GITHUB_RAW_HASH_MISMATCH");
      let data; try { data = JSON.parse(raw.toString("utf8")); } catch { throw Object.assign(Error("CONTINUATION_GITHUB_RAW_IDENTITY_MISMATCH"), { code: "CONTINUATION_GITHUB_RAW_IDENTITY_MISMATCH" }); }
      ensure(data && !Array.isArray(data) && Number.isSafeInteger(data.id) && data.id > 0 && String(data.id) === repo.repositoryId && data.private === false && data.visibility === "public" && data.full_name?.toLowerCase() === normalized && data.url?.toLowerCase() === `https://api.github.com/repos/${normalized}` && data.html_url?.toLowerCase() === `https://github.com/${normalized}`, "CONTINUATION_GITHUB_RAW_IDENTITY_MISMATCH");
      verifiedRawFiles.push({ repo: repo.repo, pathRelativeToAudit: repo.rawFile, sha256: repo.rawSha256, bytes: raw.length });
    } else ensure(repo.rawFile === undefined && repo.rawSha256 === undefined && repo.rawBytes === undefined, "CONTINUATION_GITHUB_RAW_PROOF_INVALID");
  }
  ensure(seenRepos.size === repoRows.size && audit.summary?.evidenceCount === rows.size && audit.summary?.repositoryCount === repoRows.size && audit.summary?.publicConfirmed === repoRows.size && audit.summary?.privateConfirmed === 0 && audit.summary?.unverified === 0, "CONTINUATION_GITHUB_AUDIT_COVERAGE_MISMATCH");
  const selected = new Map(inventory.map(row => [key(row), row]));
  ensure(inventory.every(row => same(rows.get(key(row)), row)) && audit.inventory.filter(row => options.cases.includes(row.caseId)).every(row => same(selected.get(key(row)), row)), "CONTINUATION_GITHUB_DATABASE_COVERAGE_MISMATCH");
  return { required: inventory.length > 0, selectedGithubRecords: inventory.length, pathRelativeToBench: relative, sha256: options.githubVisibilityAuditSha256, inventorySha256: audit.inventorySha256, checkWindow: audit.checkWindow, resultBasis: audit.resultBasis, classification: audit.classification, responseRetention: { repositories: audit.repositories.length, retainedAndVerified: verifiedRawFiles.length, mode: verifiedRawFiles.length === audit.repositories.length ? "all_verified_public_response_bytes_retained" : verifiedRawFiles.length ? "mixed_response_retention" : "no_raw_response_transcripts_recorded", files: verifiedRawFiles }, timestampPrecisions: [...timestampPrecisions].sort(), limitations: `Point-in-time engineering audit, not historical or permanent access proof. ${verifiedRawFiles.length ? `${verifiedRawFiles.length}/${audit.repositories.length} public response bodies were retained and independently hash/identity checked.` : "Original HTTP transcripts were not retained."} Recorded timestamp precision: ${[...timestampPrecisions].sort().join(", ")}. No evidence metadata was rewritten; new collection must pass production public-only checks.` };
}
async function stoppedArm(folder, arm, manifest, contract, alive) {
  const directory = path.join(folder, arm.directory); await exact(directory);
  ensure(!await exists(path.join(directory, ".active-execution")), "CONTINUATION_ACTIVE_EXECUTION_FORBIDDEN");
  const identityFile = await exact(path.join(directory, "identity.json")), identity = await json(identityFile);
  ensure(identity.caseId === arm.caseId && identity.sourceSha256 === manifest.sourceSha256 && identity.objectiveSha256 === arm.objectiveSha256, "CONTINUATION_PARENT_IDENTITY_MISMATCH");
  const executionNames = [];
  for (const item of await readdir(directory, { withFileTypes: true })) {
    ensure(!item.isSymbolicLink(), "CONTINUATION_PATH_ALIAS_FORBIDDEN");
    if (item.isDirectory() && await exists(path.join(directory, item.name, "execution.json"))) executionNames.push(item.name);
  }
  ensure(executionNames.length > 0, "CONTINUATION_PARENT_EXECUTION_MISSING");
  const executions = [];
  for (const name of executionNames.sort()) {
    ensure(/^[\w-]+$/.test(name), "CONTINUATION_EXECUTION_PATH_INVALID");
    const execution = path.join(directory, name), files = {};
    for (const file of ["execution.json", "metrics.json", "run.json", "process-result.json", "released-executor-lock/owner.json", "released-executor-lock/child.json"]) files[file] = await fileHash(await exact(path.join(execution, file)));
    const launch = await json(path.join(execution, "execution.json")), metrics = await json(path.join(execution, "metrics.json")), run = await json(path.join(execution, "run.json")), processResult = await json(path.join(execution, "process-result.json")), owner = await json(path.join(execution, "released-executor-lock/owner.json")), child = await json(path.join(execution, "released-executor-lock/child.json"));
    ensure(!alive(owner.pid) && !alive(child.pid) && owner.execution === name, "CONTINUATION_PARENT_PROCESS_ACTIVE_OR_UNKNOWN");
    ensure(processResult.caseId === arm.caseId && processResult.execution === name && processResult.exitCode === 1 && processResult.signal === null && !processResult.spawnFailure && typeof processResult.closedAt === "string", "CONTINUATION_PARENT_EXIT_UNVERIFIED");
    ensure(metrics.kind === KIND && metrics.caseId === arm.caseId && metrics.engine === 3 && metrics.status === "stopped_by_operator" && !metrics.failure && metrics.qualityAcceptance === false && metrics.humanReview === "not_performed" && metrics.reportsEditedByHarness === false && metrics.sourceSnapshotUnchanged === true && same(metrics.gateway, TARGET), "CONTINUATION_PARENT_NOT_OPERATOR_STOPPED");
    ensure(metrics.runId === identity.runId && metrics.projectId === identity.projectId && run.id === identity.runId && run.project_id === identity.projectId && run.status === "paused" && run.engine_version === 3 && run.server_advance === false && run.objective === objectiveFor(arm.caseId), "CONTINUATION_PARENT_TERMINAL_IDENTITY_MISMATCH");
    ensure(metrics.sourceSha256 === manifest.sourceSha256 && launch.sourceSha256 === manifest.sourceSha256 && same(launch.sourceConfiguration, manifest.sourceConfiguration), "CONTINUATION_PARENT_EXECUTION_SOURCE_MISMATCH");
    executions.push({ execution: name, files, treeSha256: await treeDigest(directory, name), status: metrics.status, physicalRequests: metrics.physicalRequestsThisExecution, elapsedMs: metrics.elapsedMs, qualityAcceptance: false });
  }
  const checkpoint = await inspectCheckpoint(path.join(directory, "research.db"), arm.caseId, identity, contract);
  return { directory, identity, identitySha256: await fileHash(identityFile), checkpoint, executions };
}

export async function prepareContinuation(options, { workspaceRoot = ROOT, alive = processAlive } = {}) {
  validateOptions(options);
  const home = await exact(path.join(workspaceRoot, HOME)), parent = await exact(path.join(home, options.parent)), destination = path.join(home, options.batch);
  ensure(!await exists(destination), "CONTINUATION_DESTINATION_ALREADY_EXISTS");
  const parentManifestFile = await exact(path.join(parent, "manifest.json"));
  ensure(await fileHash(parentManifestFile) === options.parentManifestSha256, "CONTINUATION_PARENT_MANIFEST_HASH_MISMATCH");
  const manifest = await json(parentManifestFile), snapshot = path.join(parent, "current-source"); await exact(snapshot);
  ensure(manifest.kind === KIND && manifest.batch === options.parent && same(manifest.target, TARGET) && manifest.qualityAcceptance === false && manifest.humanReview === "not_performed", "CONTINUATION_PARENT_MANIFEST_INVALID");
  ensure(manifest.sourceSha256 === options.parentSourceSha256 && await treeDigest(snapshot) === manifest.sourceSha256, "CONTINUATION_PARENT_SOURCE_HASH_MISMATCH");
  ensure(same(Object.keys(manifest.harness).sort(), [...HARNESS].sort()) && same(Object.keys(manifest.snapshotFiles).sort(), [...SNAPSHOT_FILES].sort()), "CONTINUATION_FROZEN_MANIFEST_INCOMPLETE");
  ensure(["tavily", "auto"].includes(manifest.sourceConfiguration?.searchProvider), "CONTINUATION_SOURCE_CONFIGURATION_REQUIRED");
  ensure(Array.isArray(manifest.arms) && manifest.arms.length > 0 && new Set(manifest.arms.map(a => a.caseId)).size === manifest.arms.length && manifest.arms.every(a => Object.hasOwn(FIXTURES, a.caseId) && a.directory === `${a.caseId}-engine3` && a.objectiveSha256 === sha(objectiveFor(a.caseId))) && options.cases.every(c => manifest.arms.some(a => a.caseId === c)), "CONTINUATION_ARM_SCOPE_MISMATCH");
  for (const file of HARNESS) ensure(await fileHash(await exact(path.join(workspaceRoot, "scripts", file))) === manifest.harness[file], "CONTINUATION_STABLE_HARNESS_CHANGED");
  for (const file of SNAPSHOT_FILES) ensure(await fileHash(await exact(path.join(snapshot, file))) === manifest.snapshotFiles[file], "CONTINUATION_PARENT_CONFIG_CHANGED");
  const dependencies = await dependencyFingerprint(workspaceRoot);
  ensure(same(dependencies, manifest.dependencies), "CONTINUATION_DEPENDENCY_CHANGE_REQUIRES_MIGRATION_PLAN");
  ensure(await fileHash(path.join(workspaceRoot, "prisma/schema.prisma")) === manifest.snapshotFiles["prisma/schema.prisma"] && await treeDigest(snapshot, "prisma/migrations") === manifest.migrationsSha256 && await treeDigest(workspaceRoot, "prisma/migrations") === manifest.migrationsSha256, "CONTINUATION_SCHEMA_OR_MIGRATION_CHANGE_UNSUPPORTED");
  ensure(await treeDigest(workspaceRoot) === options.sourceSha256, "CONTINUATION_REVIEWED_SOURCE_CHANGED");
  const reviewedConfig = Object.fromEntries(await Promise.all(SNAPSHOT_FILES.map(async file => [file, await fileHash(await exact(path.join(workspaceRoot, file)))])));
  const contract = await migrationContract(snapshot), arms = new Map();
  // All parent arms must be stopped, even when only a subset will be copied.
  for (const arm of manifest.arms) arms.set(arm.caseId, await stoppedArm(parent, arm, manifest, contract, alive));
  const githubVisibilityAudit = await verifyGithubVisibilityAudit(options, home, options.cases.flatMap(caseId => arms.get(caseId).checkpoint.githubInventory));
  const parentTreeSha256 = await treeDigest(home, options.parent);
  await mkdir(destination); // Exclusive; a partially prepared directory is never treated as usable.
  const nextSnapshot = path.join(destination, "current-source"); await mkdir(path.join(nextSnapshot, "prisma"), { recursive: true });
  await cp(path.join(workspaceRoot, "src"), path.join(nextSnapshot, "src"), { recursive: true, errorOnExist: true, force: false });
  await cp(path.join(workspaceRoot, "prisma/migrations"), path.join(nextSnapshot, "prisma/migrations"), { recursive: true, errorOnExist: true, force: false });
  const snapshotFiles = {};
  for (const file of SNAPSHOT_FILES) { await copyFile(await exact(path.join(workspaceRoot, file)), path.join(nextSnapshot, file), constants.COPYFILE_EXCL); snapshotFiles[file] = await fileHash(path.join(nextSnapshot, file)); }
  ensure(await treeDigest(workspaceRoot) === options.sourceSha256 && await treeDigest(nextSnapshot) === options.sourceSha256 && await treeDigest(nextSnapshot, "prisma/migrations") === manifest.migrationsSha256 && same(await dependencyFingerprint(workspaceRoot), dependencies), "CONTINUATION_SOURCE_CHANGED_DURING_FREEZE");
  ensure(same(snapshotFiles, reviewedConfig), "CONTINUATION_CONFIG_CHANGED_DURING_FREEZE");
  for (const file of SNAPSHOT_FILES) ensure(await fileHash(path.join(workspaceRoot, file)) === reviewedConfig[file], "CONTINUATION_CONFIG_CHANGED_DURING_FREEZE");
  for (const file of HARNESS) ensure(await fileHash(path.join(workspaceRoot, "scripts", file)) === manifest.harness[file], "CONTINUATION_STABLE_HARNESS_CHANGED");
  const lineage = [];
  for (const caseId of options.cases) {
    const source = arms.get(caseId), target = path.join(destination, `${caseId}-engine3`); await mkdir(target);
    for (const suffix of ["-wal", "-shm", "-journal"]) ensure(!await exists(path.join(source.directory, "research.db") + suffix), "CONTINUATION_DATABASE_SIDECAR_PRESENT");
    await copyFile(path.join(source.directory, "research.db"), path.join(target, "research.db"), constants.COPYFILE_EXCL);
    ensure(await fileHash(path.join(target, "research.db")) === source.checkpoint.databaseSha256 && await fileHash(path.join(source.directory, "research.db")) === source.checkpoint.databaseSha256, "CONTINUATION_DATABASE_CHANGED_DURING_COPY");
    const continuationFrom = { batch: options.parent, directory: `${caseId}-engine3`, sourceSha256: manifest.sourceSha256, manifestSha256: options.parentManifestSha256, identitySha256: source.identitySha256, databaseSha256: source.checkpoint.databaseSha256, parentTreeSha256, githubVisibilityAudit, executions: source.executions, checkpoint: source.checkpoint };
    await writeNew(path.join(target, "identity.json"), { ...source.identity, sourceSha256: options.sourceSha256, researchOrigin: "checkpoint_continuation", continuationFrom });
    await writeNew(path.join(target, "continuation-checkpoint.json"), { protocol: PROTOCOL, originalIdentity: source.identity, continuationFrom, bytesCopiedWithoutRowEdits: true, publicVisibility: "existing audit remains a point-in-time external record, not a rewritten evidence label", inheritedClaimsValid: "not_assumed" });
    lineage.push({ caseId, ...continuationFrom });
  }
  // No parent file, including old source, raw calls, stopped metrics or DB, may change.
  ensure(await treeDigest(home, options.parent) === parentTreeSha256, "CONTINUATION_PARENT_CHANGED_DURING_PREPARE");
  for (const arm of manifest.arms) ensure(!await exists(path.join(parent, arm.directory, ".active-execution")), "CONTINUATION_PARENT_RESTARTED_DURING_PREPARE");
  const child = { ...manifest, batch: options.batch, preparedAt: new Date().toISOString(), sourceSha256: options.sourceSha256, snapshotFiles, dependencies, arms: options.cases.map(caseId => ({ caseId, directory: `${caseId}-engine3`, objectiveSha256: sha(objectiveFor(caseId)) })), researchOrigin: "checkpoint_continuation", freshResearch: false, continuationProtocol: PROTOCOL, continuationFrom: { batch: options.parent, sourceSha256: manifest.sourceSha256, manifestSha256: options.parentManifestSha256, parentTreeSha256, githubVisibilityAudit, arms: lineage }, preparationHelper: { file: path.basename(fileURLToPath(import.meta.url)), sha256: await fileHash(fileURLToPath(import.meta.url)) }, compatibilityKind: "The unchanged KIND is the stable runner wire contract; researchOrigin and continuationFrom define this mixed-history continuation, NOT a fresh-from-zero run.", scope: "Offline byte-exact continuation of formally paused isolated fixtures under a newly frozen production source. Same owner, project, run, objective, approved market/source scope and existing research history; NOT fresh research, fair same-code comparison, evidence validation or quality acceptance. No original DB rows, old model outputs or parent artifacts edited. New controller decides validity of inherited candidates and caches.", externalScope: "Preparation makes zero network calls and reads no credentials. Only a later explicitly authorized stable --resume may send unchanged fixture/public research scope and model prompts to the same gateway. Existing materials are not relabeled as newly acquired.", approvalPolicy: manifest.approvalPolicy, prepareAuthorization: "Explicit --prepare-continuation --prepare-authorized with pinned parent manifest/source and reviewed child source hashes; does not authorize execution.", automaticResume: false, preparationNetworkCalls: 0, databaseMigrationsApplied: 0, qualityAcceptance: false, humanReview: "not_performed", fairThreeEngineComparison: false };
  await writeNew(path.join(destination, "manifest.json"), child); // Commit marker written last.
  return { status: "checkpoint_continuation_prepared_no_network_no_resume", batch: options.batch, cases: options.cases, sourceSha256: options.sourceSha256, parent: options.parent, manifest: child };
}
export async function main(args = process.argv.slice(2)) { const result = await prepareContinuation(continuationArguments(args)); console.log(JSON.stringify({ ...result, manifest: undefined })); }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
