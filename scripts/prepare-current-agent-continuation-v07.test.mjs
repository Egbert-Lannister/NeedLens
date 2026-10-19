import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile, symlink } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { ROOT, KIND, TARGET, OWNER, FIXTURES, SOURCES, objectiveFor, sha, fileHash, treeDigest } from "./current-agent-acceptance-v07.mjs";
import { continuationArguments, prepareContinuation, dependencyFingerprint, migrationContract, verifyGithubVisibilityAudit, HARNESS, SNAPSHOT_FILES, DEPENDENCY_FILES } from "./prepare-current-agent-continuation-v07.mjs";

const PARENT = "current-production-20261004-r3", CHILD = "current-production-20261004-r4", EXECUTION = "2026-10-04T09-59-23-737Z-fixture";
const write = async (file, value) => { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, typeof value === "string" ? value : JSON.stringify(value, null, 2)); };
const read = async file => JSON.parse(await readFile(file, "utf8"));
const homeOf = root => path.join(root, "prisma/backups/verification/bench-v07");
const stopped = () => false;
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "n2c-checkpoint-continuation-")), parent = path.join(homeOf(root), PARENT), snapshot = path.join(parent, "current-source");
  await mkdir(snapshot, { recursive: true });
  await cp(path.join(ROOT, "prisma/migrations"), path.join(root, "prisma/migrations"), { recursive: true });
  await cp(path.join(ROOT, "prisma/schema.prisma"), path.join(root, "prisma/schema.prisma"));
  for (const file of new Set([...DEPENDENCY_FILES, ...SNAPSHOT_FILES])) if (file !== "prisma/schema.prisma") await write(path.join(root, file), file.endsWith(".prisma") ? "fixture generated schema fingerprint" : "{}\n");
  for (const file of HARNESS) await write(path.join(root, "scripts", file), `// frozen fixture harness ${file}\n`);
  await write(path.join(root, "src/version.ts"), 'export const version = "parent";\n');
  await cp(path.join(root, "src"), path.join(snapshot, "src"), { recursive: true });
  await cp(path.join(root, "prisma/migrations"), path.join(snapshot, "prisma/migrations"), { recursive: true });
  for (const file of SNAPSHOT_FILES) await cp(path.join(root, file), path.join(snapshot, file));
  const sourceSha256 = await treeDigest(snapshot), contract = await migrationContract(snapshot), sourceConfiguration = { searchProvider: "tavily", authority: "fixture frozen source configuration" };
  const manifest = { kind: KIND, batch: PARENT, preparedAt: "2026-10-04T09:59:08.851Z", target: TARGET, sourceSha256, sourceConfiguration, migrationsSha256: await treeDigest(snapshot, "prisma/migrations"), snapshotFiles: Object.fromEntries(await Promise.all(SNAPSHOT_FILES.map(async file => [file, await fileHash(path.join(snapshot, file))]))), dependencies: await dependencyFingerprint(root), harness: Object.fromEntries(await Promise.all(HARNESS.map(async file => [file, await fileHash(path.join(root, "scripts", file))]))), arms: ["consumer", "specific"].map(caseId => ({ caseId, directory: `${caseId}-engine3`, objectiveSha256: sha(objectiveFor(caseId)) })), approvalPolicy: "unchanged fixture only", qualityAcceptance: false, humanReview: "not_performed" };
  await write(path.join(parent, "manifest.json"), manifest);
  for (const arm of manifest.arms) {
    const caseId = arm.caseId, directory = path.join(parent, arm.directory), output = path.join(directory, EXECUTION), runId = `run-${caseId}`, projectId = `project-${caseId}`;
    await mkdir(directory, { recursive: true });
    const db = new DatabaseSync(path.join(directory, "research.db"));
    for (const migration of contract.migrations) db.exec(await readFile(path.join(snapshot, "prisma/migrations", migration.name, "migration.sql"), "utf8"));
    db.exec("CREATE TABLE _prisma_migrations (migration_name TEXT,checksum TEXT,finished_at DATETIME,rolled_back_at DATETIME)");
    for (const migration of contract.migrations) db.prepare("INSERT INTO _prisma_migrations VALUES (?,?,1,NULL)").run(migration.name, migration.checksum);
    db.prepare("INSERT INTO User (id,email,passwordHash,updatedAt) VALUES (?,?,?,?)").run(OWNER, "benchmark-v07@example.invalid", "fixture-not-a-login", 1);
    db.prepare("INSERT INTO Project (id,userId,title,ideaDescription,targetUsers,updatedAt) VALUES (?,?,?,?,?,?)").run(projectId, OWNER, FIXTURES[caseId].title, objectiveFor(caseId), FIXTURES[caseId].audience, 1);
    const plan = { markets: [{ language: "zh", priority: 1 }, { language: "en", priority: 1 }], sourceIds: SOURCES };
    db.prepare("INSERT INTO ValidationRun (id,projectId,status,currentStage,objective,engineVersion,serverAdvance,researchState,updatedAt) VALUES (?,?,?,?,?,?,?,?,?)").run(runId, projectId, "paused", "analyzing", objectiveFor(caseId), 3, 0, JSON.stringify({ ...plan, revision: 1, planVersion: 1 }), 1);
    db.prepare("INSERT INTO ResearchPlan (id,runId,revision,version,data,approvedAt) VALUES (?,?,1,1,?,1)").run(`plan-${caseId}`, runId, JSON.stringify(plan));
    db.close();
    await write(path.join(directory, "identity.json"), { runId, projectId, caseId, objectiveSha256: arm.objectiveSha256, sourceSha256 });
    await write(path.join(output, "execution.json"), { mode: "run", sourceSha256, sourceConfiguration });
    await write(path.join(output, "metrics.json"), { kind: KIND, caseId, engine: 3, status: "stopped_by_operator", runId, projectId, sourceSha256, sourceSnapshotUnchanged: true, reportsEditedByHarness: false, qualityAcceptance: false, humanReview: "not_performed", gateway: TARGET, physicalRequestsThisExecution: 2, elapsedMs: 100 });
    await write(path.join(output, "run.json"), { id: runId, project_id: projectId, status: "paused", engine_version: 3, server_advance: false, objective: objectiveFor(caseId) });
    await write(path.join(output, "process-result.json"), { caseId, execution: EXECUTION, exitCode: 1, signal: null, closedAt: "2026-10-04T10:00:00.000Z" });
    await write(path.join(output, "released-executor-lock/owner.json"), { pid: 123456, execution: EXECUTION });
    await write(path.join(output, "released-executor-lock/child.json"), { pid: 123457 });
    await write(path.join(output, "calls/000001.response.raw.json"), '{"original":"unchanged historical model output"}\n');
  }
  await write(path.join(root, "src/version.ts"), 'export const version = "child";\n');
  const options = { parent: PARENT, batch: CHILD, cases: ["consumer", "specific"], parentSourceSha256: sourceSha256, parentManifestSha256: await fileHash(path.join(parent, "manifest.json")), sourceSha256: await treeDigest(root), authorized: true };
  return { root, parent, manifest, options, arm: caseId => path.join(parent, `${caseId}-engine3`), output: caseId => path.join(parent, `${caseId}-engine3`, EXECUTION) };
}
async function isolated(fn) { const f = await fixture(); try { await fn(f); } finally { assert.ok(f.root.startsWith(path.join(tmpdir(), "n2c-checkpoint-continuation-"))); await rm(f.root, { recursive: true }); } }
const prepare = f => prepareContinuation(f.options, { workspaceRoot: f.root, alive: stopped });
const mutateJson = async (file, fn) => { const data = await read(file); fn(data); await write(file, data); };
const mutateDb = (f, sql, caseId = "consumer") => { const db = new DatabaseSync(path.join(f.arm(caseId), "research.db")); try { db.exec(sql); } finally { db.close(); } };
const noChild = async f => assert.equal((await readdir(homeOf(f.root))).includes(CHILD), false);
async function githubAudit(f) {
  const row = { caseId: "consumer", evidenceId: "github-record", runId: "run-consumer", repo: "public-owner/public-repo", url: "https://github.com/public-owner/public-repo/issues/1", kind: "discussion" };
  const db = new DatabaseSync(path.join(f.arm("consumer"), "research.db"));
  db.prepare("INSERT INTO ResearchEvidence (id,runId,revision,dedupeKey,contentHash,independentKey,sourceId,kind,url,data) VALUES (?,?,1,?,?,?,'github',?,?,?)").run(row.evidenceId, row.runId, row.evidenceId, "body-hash", "independent-key", row.kind, row.url, JSON.stringify({ metadata: {}, text: "Synthetic public test material" })); db.close();
  const checkedAt = "2026-10-04T10:37:05.718Z", audit = { schemaVersion: 1, kind: "operator_github_public_visibility_metadata_audit", classification: "engineering_ai_check_not_human_acceptance", batch: PARENT, sourceSha256: f.options.parentSourceSha256, checkWindow: { startedAt: "2026-10-04T10:36:54.353Z", completedAt: checkedAt }, resultBasis: "Synthetic offline test attestation, no HTTP calls", inventory: [row], inventorySha256: sha(JSON.stringify([row])), repositories: [{ repo: row.repo, http: 200, private: false, visibility: "public", checkedAt, checkedAtPrecision: "batch_completion", evidence: [{ caseId: row.caseId, evidenceId: row.evidenceId, runId: row.runId }] }], summary: { evidenceCount: 1, repositoryCount: 1, publicConfirmed: 1, privateConfirmed: 0, unverified: 0 } };
  f.options.githubVisibilityAudit = `${PARENT}/operator-audits/github-public.json`;
  const file = path.join(homeOf(f.root), f.options.githubVisibilityAudit); await write(file, audit); f.options.githubVisibilityAuditSha256 = await fileHash(file);
  return { row, audit, file, save: async value => { await write(file, value); f.options.githubVisibilityAuditSha256 = await fileHash(file); } };
}

test("CLI requires explicit offline-only authorization, exact hashes, cases and distinct safe batches", () => {
  const valid = ["--prepare-continuation", "--prepare-authorized", `--parent=${PARENT}`, `--batch=${CHILD}`, "--cases=consumer,specific", `--expected-parent-source-sha256=${"a".repeat(64)}`, `--expected-parent-manifest-sha256=${"b".repeat(64)}`, `--expected-source-sha256=${"c".repeat(64)}`];
  assert.deepEqual(continuationArguments(valid).cases, ["consumer", "specific"]);
  for (const args of [valid.filter(x => x !== "--prepare-authorized"), [...valid, "--resume"], [...valid, "--execute-authorized"], [...valid, "--api-key=forbidden"], [...valid, "--cases=sparse"], valid.map(a => a === `--batch=${CHILD}` ? "--batch=../business" : a), valid.map(a => a === "--cases=consumer,specific" ? "--cases=consumer,consumer" : a), valid.filter(a => !a.startsWith("--expected-source-sha256="))]) assert.throws(() => continuationArguments(args));
});
test("successful prepare is byte-exact checkpoint continuation, parent/source/raw outputs unchanged, no network or automatic run", async () => isolated(async f => {
  const before = await treeDigest(homeOf(f.root), PARENT), network = globalThis.fetch; globalThis.fetch = async () => { throw Error("NETWORK_NOT_ALLOWED"); };
  try {
    const result = await prepare(f), child = path.join(homeOf(f.root), CHILD), manifest = await read(path.join(child, "manifest.json"));
    assert.equal(result.status, "checkpoint_continuation_prepared_no_network_no_resume");
    assert.equal(manifest.kind, KIND); assert.deepEqual(manifest.target, TARGET); assert.equal(manifest.researchOrigin, "checkpoint_continuation"); assert.equal(manifest.freshResearch, false); assert.equal(manifest.automaticResume, false); assert.equal(manifest.preparationNetworkCalls, 0);
    assert.deepEqual(manifest.harness, f.manifest.harness); assert.deepEqual(manifest.dependencies, f.manifest.dependencies); assert.deepEqual(manifest.sourceConfiguration, f.manifest.sourceConfiguration);
    assert.equal(manifest.continuationFrom.parentTreeSha256, before); assert.equal(manifest.continuationFrom.sourceSha256, f.options.parentSourceSha256);
    for (const caseId of f.options.cases) {
      const original = path.join(f.arm(caseId), "research.db"), clone = path.join(child, `${caseId}-engine3/research.db`), identity = await read(path.join(child, `${caseId}-engine3/identity.json`));
      assert.equal(await fileHash(clone), await fileHash(original)); assert.equal(identity.runId, `run-${caseId}`); assert.equal(identity.sourceSha256, f.options.sourceSha256); assert.equal(identity.continuationFrom.databaseSha256, await fileHash(original));
      assert.equal(identity.continuationFrom.executions[0].status, "stopped_by_operator"); assert.equal(identity.continuationFrom.checkpoint.claimsValidity, "not_assumed_new_controller_revalidates_reuse");
      assert.deepEqual((await readdir(path.dirname(clone))).sort(), ["continuation-checkpoint.json", "identity.json", "research.db"]);
    }
    assert.equal(await treeDigest(homeOf(f.root), PARENT), before);
    await assert.rejects(() => prepare(f), /DESTINATION_ALREADY_EXISTS/);
  } finally { globalThis.fetch = network; }
}));
test("an active arm blocks the whole parent even when that case is excluded from the copy", async () => isolated(async f => {
  f.options.cases = ["consumer"]; await mkdir(path.join(f.arm("specific"), ".active-execution"));
  await assert.rejects(() => prepare(f), /ACTIVE_EXECUTION/); await noChild(f);
}));
test("registered processes must be known dead, not just a disappeared active marker", async () => isolated(async f => {
  await assert.rejects(() => prepareContinuation(f.options, { workspaceRoot: f.root, alive: () => true }), /PROCESS_ACTIVE_OR_UNKNOWN/); await noChild(f);
}));
test("failed or completed parent metrics cannot be recast as operator pause", async () => isolated(async f => {
  for (const status of ["failed_not_accepted", "completed_pending_independent_semantic_review"]) {
    await mutateJson(path.join(f.output("consumer"), "metrics.json"), data => { data.status = status; });
    await assert.rejects(() => prepare(f), /NOT_OPERATOR_STOPPED/); await noChild(f);
  }
  await mutateJson(path.join(f.output("consumer"), "metrics.json"), data => { data.status = "stopped_by_operator"; data.failure = { code: "UNKNOWN_FAILURE" }; });
  await assert.rejects(() => prepare(f), /NOT_OPERATOR_STOPPED/); await noChild(f);
}));
test("missing process proof, abnormal signal or mismatched execution rejects the copy", async () => isolated(async f => {
  await mutateJson(path.join(f.output("consumer"), "process-result.json"), data => { data.signal = "SIGKILL"; });
  await assert.rejects(() => prepare(f), /EXIT_UNVERIFIED/); await noChild(f);
}));
test("pinned parent manifest, parent source and child source hashes are independently checked", async () => isolated(async f => {
  for (const [field, code] of [["parentManifestSha256", /MANIFEST_HASH/], ["parentSourceSha256", /SOURCE_HASH/], ["sourceSha256", /REVIEWED_SOURCE/]]) {
    const original = f.options[field]; f.options[field] = "0".repeat(64); await assert.rejects(() => prepare(f), code); f.options[field] = original; await noChild(f);
  }
  await mutateJson(path.join(f.arm("consumer"), "identity.json"), data => { data.sourceSha256 = "0".repeat(64); });
  await assert.rejects(() => prepare(f), /PARENT_IDENTITY/);
}));
test("business owner, changed fixture, stored credentials, active lease and nonpaused DB are refused", async () => isolated(async f => {
  const variants = [
    ["UPDATE Project SET userId='business-owner'", /INTEGRITY_FAILED|OWNER_OR_IDENTITY/, `UPDATE Project SET userId='${OWNER}'`],
    ["UPDATE Project SET targetUsers='different audience'", /FIXTURE_SCOPE/, "UPDATE Project SET targetUsers='" + FIXTURES.consumer.audience.replaceAll("'", "''") + "'"],
    ["UPDATE User SET githubToken='fixture-secret-not-logged'", /STORED_CREDENTIALS/, "UPDATE User SET githubToken=NULL"],
    ["UPDATE ValidationRun SET leaseToken='executor'", /FORMAL_PAUSE/, "UPDATE ValidationRun SET leaseToken=NULL"],
    ["UPDATE ValidationRun SET status='running'", /FORMAL_PAUSE/, "UPDATE ValidationRun SET status='paused'"],
  ];
  for (const [sql, code, restore] of variants) { mutateDb(f, "PRAGMA foreign_keys=OFF;" + sql); await assert.rejects(() => prepare(f), code); mutateDb(f, restore); await noChild(f); }
}));
test("WAL/SHM/journal sidecars and WAL-mode database are not copied as consistent checkpoints", async () => isolated(async f => {
  for (const suffix of ["-wal", "-shm", "-journal"]) { const file = path.join(f.arm("consumer"), "research.db") + suffix; await write(file, "fixture"); await assert.rejects(() => prepare(f), /SIDECAR/); await rm(file); await noChild(f); }
  mutateDb(f, "PRAGMA journal_mode=WAL"); await assert.rejects(() => prepare(f), /SIDECAR|CLOSED_ROLLBACK/); await noChild(f);
}));
test("schema and migration compatibility use actual database structure, not only manifest declarations", async () => isolated(async f => {
  mutateDb(f, "CREATE TABLE UnregisteredBusinessTable (id TEXT)"); await assert.rejects(() => prepare(f), /DATABASE_SCHEMA_MISMATCH/); await noChild(f);
  mutateDb(f, "DROP TABLE UnregisteredBusinessTable;UPDATE _prisma_migrations SET checksum='wrong' WHERE migration_name=(SELECT min(migration_name) FROM _prisma_migrations)");
  await assert.rejects(() => prepare(f), /DATABASE_MIGRATIONS_MISMATCH/); await noChild(f);
}));
test("current schema/dependency/stable harness edits reject continuation instead of implicit migrations", async () => isolated(async f => {
  for (const [file, code] of [["prisma/schema.prisma", /SCHEMA_OR_MIGRATION/], ["node_modules/openai/package.json", /DEPENDENCY_CHANGE/], ["scripts/current-agent-acceptance-v07.worker.test.ts", /STABLE_HARNESS/]]) {
    const target = path.join(f.root, file), original = await readFile(target); await writeFile(target, Buffer.concat([original, Buffer.from("\nchanged")]));
    await assert.rejects(() => prepare(f), code); await writeFile(target, original); await noChild(f);
  }
}));
test("path alias parent cannot designate another folder or business database", async () => isolated(async f => {
  const aliased = path.join(homeOf(f.root), "current-production-20261004-r8");
  await symlink(f.parent, aliased, "junction"); f.options.parent = path.basename(aliased);
  await assert.rejects(() => prepare(f), /PATH_ALIAS/); await noChild(f);
}));
test("any copied GitHub row requires a pinned matching point-in-time public audit and preserves its limitations", async () => isolated(async f => {
  const a = await githubAudit(f), pin = f.options.githubVisibilityAuditSha256, auditPath = f.options.githubVisibilityAudit;
  delete f.options.githubVisibilityAudit; delete f.options.githubVisibilityAuditSha256;
  await assert.rejects(() => prepare(f), /GITHUB_AUDIT_REQUIRED/); await noChild(f);
  f.options.githubVisibilityAudit = auditPath; f.options.githubVisibilityAuditSha256 = pin;
  const before = await treeDigest(homeOf(f.root), PARENT), result = await prepare(f);
  assert.equal(result.manifest.continuationFrom.githubVisibilityAudit.sha256, pin);
  assert.equal(result.manifest.continuationFrom.githubVisibilityAudit.selectedGithubRecords, 1);
  assert.match(result.manifest.continuationFrom.githubVisibilityAudit.limitations, /Point-in-time.*not historical/);
  assert.deepEqual(result.manifest.continuationFrom.githubVisibilityAudit.checkWindow, a.audit.checkWindow);
  assert.equal(await treeDigest(homeOf(f.root), PARENT), before);
}));
test("visibility audit rejects wrong pin, batch/source, missing or private verdict, altered inventory and wrong DB identity", async () => isolated(async f => {
  const a = await githubAudit(f), check = () => verifyGithubVisibilityAudit(f.options, homeOf(f.root), [a.row]);
  f.options.githubVisibilityAuditSha256 = "0".repeat(64); await assert.rejects(check, /AUDIT_HASH/); await a.save(a.audit);
  const mutations = [
    [d => { d.batch = CHILD; }, /AUDIT_IDENTITY/],
    [d => { d.sourceSha256 = "0".repeat(64); }, /AUDIT_IDENTITY/],
    [d => { d.repositories[0].private = true; }, /PUBLIC_VERDICT/],
    [d => { d.repositories[0].visibility = "private"; }, /PUBLIC_VERDICT/],
    [d => { d.repositories[0].http = 403; }, /PUBLIC_VERDICT/],
    [d => { d.repositories = []; }, /COVERAGE/],
    [d => { d.repositories[0].evidence = []; }, /COVERAGE/],
    [d => { d.inventory[0].runId = "other-run"; }, /INVENTORY/],
    [d => { d.inventory[0].url = "https://github.com/private-owner/private-repo/issues/9"; d.inventorySha256 = sha(JSON.stringify(d.inventory)); }, /INVENTORY/],
    [d => { d.inventory[0].kind = "search_snippet"; d.inventorySha256 = sha(JSON.stringify(d.inventory)); }, /DATABASE_COVERAGE/],
    [d => { d.checkWindow = {}; }, /PROVENANCE/],
  ];
  for (const [change, code] of mutations) { const modified = structuredClone(a.audit); change(modified); await a.save(modified); await assert.rejects(check, code); }
  await a.save(a.audit); await assert.rejects(() => verifyGithubVisibilityAudit(f.options, homeOf(f.root), [{ ...a.row, evidenceId: "not-audited" }]), /DATABASE_COVERAGE/);
  f.options.githubVisibilityAudit = `${PARENT}/../other/audit.json`; await assert.rejects(check, /AUDIT_PATH/);
}));
test("fresh raw audit proof is independently hashed and identity checked, while old reconstruction stays truthful", async () => isolated(async f => {
  const a = await githubAudit(f), check = () => verifyGithubVisibilityAudit(f.options, homeOf(f.root), [a.row]);
  const legacy = await check(); assert.equal(legacy.responseRetention.mode, "no_raw_response_transcripts_recorded"); assert.match(legacy.limitations, /HTTP transcripts were not retained/); assert.deepEqual(legacy.timestampPrecisions, ["batch_completion"]);
  const metadata = { id: 123, full_name: a.row.repo, private: false, visibility: "public", url: `https://api.github.com/repos/${a.row.repo}`, html_url: `https://github.com/${a.row.repo}` }, raw = Buffer.from(JSON.stringify(metadata) + "\n"), rawFile = `raw/repository-${sha(a.row.repo.toLowerCase()).slice(0, 16)}.json`, rawPath = path.join(path.dirname(a.file), rawFile);
  await write(rawPath, raw.toString("utf8"));
  const fresh = structuredClone(a.audit); Object.assign(fresh.repositories[0], { repositoryId: "123", rawStored: true, rawFile, rawSha256: sha(raw), rawBytes: raw.length, checkedAtPrecision: "per_repository_response" }); fresh.resultBasis = "Fresh official public metadata, original response bytes retained"; await a.save(fresh);
  const proof = await check(); assert.equal(proof.responseRetention.mode, "all_verified_public_response_bytes_retained"); assert.equal(proof.responseRetention.retainedAndVerified, 1); assert.deepEqual(proof.timestampPrecisions, ["per_repository_response"]); assert.match(proof.limitations, /1\/1 public response bodies were retained/); assert.doesNotMatch(proof.limitations, /not retained|batch.completion/);
  await write(rawPath, "tampered"); await assert.rejects(check, /RAW_HASH_MISMATCH/); await write(rawPath, raw.toString("utf8"));
  const privateRaw = Buffer.from(JSON.stringify({ ...metadata, private: true, visibility: "private" })); await write(rawPath, privateRaw.toString("utf8")); fresh.repositories[0].rawSha256 = sha(privateRaw); fresh.repositories[0].rawBytes = privateRaw.length; await a.save(fresh); await assert.rejects(check, /RAW_IDENTITY_MISMATCH/);
  fresh.repositories[0].rawFile = "../outside.json"; await a.save(fresh); await assert.rejects(check, /RAW_PROOF_INVALID/);
}));
