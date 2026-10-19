import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, writeFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { PARENT, PARENT_SOURCE, failureArguments, assertDeadRegistration, classifyExecution, assertPauseAudit, assertSnapshotConfigurationUnchanged, prepareFailedContinuation } from "./prepare-failed-r7-sparse-continuation-v07.mjs";
import { ROOT, KIND, TARGET, OWNER, FIXTURES, SOURCES, objectiveFor, fileHash, treeDigest, sha } from "./current-agent-acceptance-v07.mjs";
import { HARNESS, SNAPSHOT_FILES, DEPENDENCY_FILES, migrationContract, dependencyFingerprint } from "./prepare-current-agent-continuation-v07.mjs";
import { PROTECTED_TABLES } from "./inspect-failed-r7-sparse-v07.mjs";

const EXECUTION = "2026-10-04T17-14-35-267Z-e01a9f8a", UNKNOWN = "2026-10-04T11-00-00-000Z-interrupted";
const identity = { caseId: "sparse", runId: "run-sparse", projectId: "project-sparse", sourceSha256: PARENT_SOURCE, objectiveSha256: sha(objectiveFor("sparse")) };
function terminal() { return { latest: true, execution: EXECUTION, caseId: "sparse", identity, failureCode: "RESEARCH_STAGE_FAILED", metrics: { kind: KIND, caseId: "sparse", engine: 3, sourceSha256: PARENT_SOURCE, sourceSnapshotUnchanged: true, qualityAcceptance: false, humanReview: "not_performed", reportsEditedByHarness: false, gateway: TARGET, status: "failed_not_accepted", failure: { code: "RESEARCH_STAGE_FAILED" }, stage: "analyzing", runId: identity.runId, projectId: identity.projectId }, run: { id: identity.runId, project_id: identity.projectId, engine_version: 3, server_advance: false, objective: objectiveFor("sparse"), status: "failed", error: "Fixture semantic protocol error", current_stage: "analyzing" }, result: { caseId: "sparse", execution: EXECUTION, exitCode: 1, signal: null, closedAt: "2026-10-04T14:01:00Z" } }; }
const argv = () => ["--prepare-failed-continuation", "--prepare-authorized", `--parent=${PARENT}`, "--batch=current-production-20261004-r8", "--case=sparse", `--execution=${EXECUTION}`, `--expected-parent-source-sha256=${PARENT_SOURCE}`, `--expected-parent-manifest-sha256=${"a".repeat(64)}`, `--expected-source-sha256=${"b".repeat(64)}`, "--expected-failure-code=RESEARCH_STAGE_FAILED", "--pause-audit=operator-controls/pause-fixture/sparse/result.json", `--expected-pause-audit-sha256=${"c".repeat(64)}`, `--expected-before-pause-db-sha256=${"d".repeat(64)}`];
test("CLI pins one failed arm and hashes, never accepts live/resume or credentials", () => {
  assert.equal(failureArguments(argv()).caseId, "sparse");
  for (const batch of [PARENT, "current-production-20261004-r9", "current-production-20261005-r8"]) assert.throws(() => failureArguments(argv().map(a => a.startsWith("--batch=") ? `--batch=${batch}` : a)), /NEW_BATCH/);
  for (const args of [argv().filter(a => a !== "--prepare-authorized"), [...argv(), "--resume"], [...argv(), "--cases=sparse,consumer"], [...argv(), "--api-key=secret"], argv().map(a => a.startsWith("--pause-audit=") ? "--pause-audit=../private.json" : a), argv().filter(a => !a.startsWith("--expected-before-pause-db-sha256="))]) assert.throws(() => failureArguments(args));
});
test("registered owner and child must both be confirmed dead; PID reuse and missing identities reject", () => {
  assert.doesNotThrow(() => assertDeadRegistration({ execution: EXECUTION, pid: 12 }, { pid: 13 }, EXECUTION, () => false));
  for (const [owner, child, alive] of [[{ execution: EXECUTION, pid: 12 }, { pid: 13 }, () => true], [{ execution: EXECUTION, pid: 12 }, null, () => false], [{ execution: "other", pid: 12 }, { pid: 13 }, () => false]]) assert.throws(() => assertDeadRegistration(owner, child, EXECUTION, alive));
});
test("only earlier wholly missing terminal records are unknown, never latest or partial terminals", () => {
  const value = { ...terminal(), latest: false, metrics: undefined, run: undefined, result: undefined };
  assert.equal(classifyExecution(value), "unknown_interrupted");
  assert.throws(() => classifyExecution({ ...value, latest: true }));
  assert.throws(() => classifyExecution({ ...value, result: terminal().result }));
});
test("completed, paused, absent failures, wrong source/gateway and forged exits cannot masquerade as latest failed", () => {
  assert.equal(classifyExecution(terminal()), "failed_not_accepted");
  const t = terminal();
  for (const value of [{ ...t, metrics: { ...t.metrics, failure: undefined } }, { ...t, run: { ...t.run, status: "completed" } }, { ...t, metrics: { ...t.metrics, sourceSha256: "0".repeat(64) } }, { ...t, result: { ...t.result, exitCode: 0 } }, { ...t, result: { ...t.result, signal: "SIGTERM" } }, { ...t, run: { ...t.run, error: "" } }]) assert.throws(() => classifyExecution(value));
});
function auditFixture() {
  const options = failureArguments(argv()), checkpoint = { runId: identity.runId, projectId: identity.projectId, revision: 1, stage: "analyzing", databaseSha256: "e".repeat(64) };
  const before = { runId: identity.runId, projectId: identity.projectId, owner: OWNER, status: "failed", stage: "analyzing", revision: 1, error: terminal().run.error, databaseSha256: options.beforePauseDatabaseSha256, leaseHeld: false, observedAt: "2026-10-04T14:01:30Z" };
  const tables = Object.fromEntries(PROTECTED_TABLES.map(table => [table, { rows: 0, sha256: sha("[]") }]));
  return { options, checkpoint, run: terminal().run, audit: { caseId: "sparse", runId: identity.runId, action: "pause", sourceSha256: PARENT_SOURCE, attemptedNetworkCalls: 0, failureErrorPreserved: true, preservedFailedSteps: 1, protectedResearchTables: { before: tables, after: structuredClone(tables), unchanged: true }, alreadyTerminal: false, before, after: { ...before, status: "paused", leaseHeld: false, databaseSha256: checkpoint.databaseSha256 }, command: { expectedRevision: 1, expectedUpdatedAt: "2026-10-04T14:01:00Z", idempotencyKey: "fixture-pause" }, pausedAt: "2026-10-04T14:02:00Z" } };
}
test("pause must preserve every registered research table, not just report an unchanged boolean", () => {
  const f = auditFixture(), closedAt = terminal().result.closedAt;
  for (const protectedResearchTables of [undefined, { unchanged: true, before: {}, after: {} }, { ...f.audit.protectedResearchTables, unchanged: false }, { ...f.audit.protectedResearchTables, after: { ...f.audit.protectedResearchTables.after, AgentStep: { rows: 1, sha256: sha("changed") } } }]) assert.throws(() => assertPauseAudit({ ...f.audit, protectedResearchTables }, f.options, f.checkpoint, f.run, closedAt), /TABLES_NOT_PROVEN/);
});
test("pause audit binds exact failed error/revision and before/after database hashes", () => {
  const f = auditFixture(), closedAt = terminal().result.closedAt; assert.doesNotThrow(() => assertPauseAudit(f.audit, f.options, f.checkpoint, f.run, closedAt));
  for (const changed of [{ ...f.audit, before: { ...f.audit.before, status: "running" } }, { ...f.audit, after: { ...f.audit.after, error: null } }, { ...f.audit, after: { ...f.audit.after, databaseSha256: "f".repeat(64) } }, { ...f.audit, after: { ...f.audit.after, revision: 2 } }, { ...f.audit, attemptedNetworkCalls: 1 }]) assert.throws(() => assertPauseAudit(changed, f.options, f.checkpoint, f.run, closedAt));
});

test("formal pause timestamps must be ordered after the actual failed process exit", () => {
  const f = auditFixture(), closedAt = terminal().result.closedAt;
  for (const changed of [{ ...f.audit, pausedAt: "2026-10-04T14:00:00Z" }, { ...f.audit, before: { ...f.audit.before, observedAt: "2026-10-04T14:00:30Z" } }, { ...f.audit, before: { ...f.audit.before, observedAt: undefined } }, { ...f.audit, pausedAt: "invalid" }]) assert.throws(() => assertPauseAudit(changed, f.options, f.checkpoint, f.run, closedAt), /PAUSE_|FORMAL_/);
  assert.throws(() => assertPauseAudit(f.audit, f.options, f.checkpoint, f.run, undefined), /PAUSE_MUST_FOLLOW/);
});

test("formal pause must preserve a failed step and use a timestamp-scoped nonempty idempotency command", () => {
  const f = auditFixture(), closedAt = terminal().result.closedAt;
  for (const changed of [{ ...f.audit, preservedFailedSteps: 0 }, { ...f.audit, preservedFailedSteps: undefined }, { ...f.audit, command: { ...f.audit.command, expectedUpdatedAt: undefined } }, { ...f.audit, command: { ...f.audit.command, idempotencyKey: "" } }, { ...f.audit, before: { ...f.audit.before, leaseHeld: true } }, { ...f.audit, after: { ...f.audit.after, leaseUntil: "2026-10-04T14:10:00Z" } }]) assert.throws(() => assertPauseAudit(changed, f.options, f.checkpoint, f.run, closedAt));
});

test("every copied configuration remains pinned in both workspace and snapshot", async () => {
  const base = await mkdtemp(path.join(tmpdir(), "n2c-failed-config-")), root = path.join(base, "root"), snapshot = path.join(base, "snapshot");
  try {
    for (const directory of [root, snapshot]) for (const file of SNAPSHOT_FILES) { await mkdir(path.dirname(path.join(directory, file)), { recursive: true }); await writeFile(path.join(directory, file), `fixture:${file}`); }
    const reviewed = Object.fromEntries(await Promise.all(SNAPSHOT_FILES.map(async file => [file, await fileHash(path.join(root, file))])));
    await assertSnapshotConfigurationUnchanged(root, snapshot, reviewed);
    await writeFile(path.join(root, "tsconfig.json"), "changed-workspace");
    await assert.rejects(() => assertSnapshotConfigurationUnchanged(root, snapshot, reviewed), /CONFIGURATION_CHANGED/);
    await writeFile(path.join(root, "tsconfig.json"), "fixture:tsconfig.json");
    await writeFile(path.join(snapshot, "package.json"), "changed-copy");
    await assert.rejects(() => assertSnapshotConfigurationUnchanged(root, snapshot, reviewed), /CONFIGURATION_CHANGED/);
    await assert.rejects(() => assertSnapshotConfigurationUnchanged(root, snapshot, {}), /CONFIGURATION_INCOMPLETE/);
  } finally { assert(base.startsWith(path.join(tmpdir(), "n2c-failed-config-"))); await rm(base, { recursive: true }); }
});

test("byte-exact isolated failed continuation preserves mixed history and ignores another active arm", async () => {
  // Real migration/schema validation, synthetic rows/control transcript; ZERO source/model calls.
  const root = await mkdtemp(path.join(tmpdir(), "n2c-failed-continuation-")), home = path.join(root, "prisma/backups/verification/bench-v07"), parent = path.join(home, PARENT), snapshot = path.join(parent, "current-source"), arm = path.join(parent, "sparse-engine3");
  const originalSnapshot = path.join(ROOT, "prisma/backups/verification/bench-v07", PARENT, "current-source");
  const write = async (file, value) => { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, typeof value === "string" ? value : JSON.stringify(value, null, 2)); };
  const priorFetch = globalThis.fetch; let network = 0; globalThis.fetch = async () => { network++; throw Error("NO_NETWORK_IN_OFFLINE_FAILURE_TEST"); };
  try {
    await cp(originalSnapshot, snapshot, { recursive: true });
    assert.equal(await treeDigest(snapshot), PARENT_SOURCE);
    await cp(path.join(snapshot, "src"), path.join(root, "src"), { recursive: true });
    await cp(path.join(snapshot, "prisma"), path.join(root, "prisma"), { recursive: true });
    for (const file of new Set([...SNAPSHOT_FILES, ...DEPENDENCY_FILES])) if (!file.startsWith("prisma/")) { await mkdir(path.dirname(path.join(root, file)), { recursive: true }); await cp(path.join(ROOT, file), path.join(root, file)); }
    for (const file of HARNESS) await write(path.join(root, "scripts", file), `// isolated frozen harness ${file}\n`);
    await write(path.join(root, "src/offline-failure-fixture.ts"), "export const marker = true;\n");
    const manifest = { researchOrigin: "repaired_failure_continuation", freshResearch: false, continuationProtocol: "explicit_failed_r6_sparse_arm_continuation_v1", continuationFrom: { batch: "current-production-20261004-r6", sourceSha256: "3229614c9023a7f4aa47c5281027db1ea1aede303783cd24939893bdf1d7a49b" }, kind: KIND, batch: PARENT, target: TARGET, sourceSha256: PARENT_SOURCE, sourceConfiguration: { searchProvider: "tavily" }, migrationsSha256: await treeDigest(snapshot, "prisma/migrations"), snapshotFiles: Object.fromEntries(await Promise.all(SNAPSHOT_FILES.map(async f => [f, await fileHash(path.join(snapshot, f))]))), harness: Object.fromEntries(await Promise.all(HARNESS.map(async f => [f, await fileHash(path.join(root, "scripts", f))]))), dependencies: await dependencyFingerprint(root), arms: ["sparse", "consumer"].map(caseId => ({ caseId, directory: `${caseId}-engine3`, objectiveSha256: sha(objectiveFor(caseId)) })), qualityAcceptance: false, humanReview: "not_performed" };
    await write(path.join(parent, "manifest.json"), manifest);
    // The unrelated arm is active and deliberately malformed for continuation. It must not be inspected.
    await write(path.join(parent, "consumer-engine3/.active-execution/owner.json"), { pid: process.pid });
    await write(path.join(arm, "identity.json"), identity);
    const contract = await migrationContract(snapshot), database = path.join(arm, "research.db"), db = new DatabaseSync(database);
    for (const migration of contract.migrations) db.exec(await readFile(path.join(snapshot, "prisma/migrations", migration.name, "migration.sql"), "utf8"));
    db.exec("CREATE TABLE _prisma_migrations (migration_name TEXT,checksum TEXT,finished_at DATETIME,rolled_back_at DATETIME)");
    for (const m of contract.migrations) db.prepare("INSERT INTO _prisma_migrations VALUES (?,?,1,NULL)").run(m.name, m.checksum);
    db.prepare("INSERT INTO User (id,email,passwordHash,updatedAt) VALUES (?,?,?,1)").run(OWNER, "fixture@example.invalid", "not-a-login");
    db.prepare("INSERT INTO Project (id,userId,title,ideaDescription,targetUsers,updatedAt) VALUES (?,?,?,?,?,1)").run(identity.projectId, OWNER, "fixture", objectiveFor("sparse"), FIXTURES.sparse.audience);
    const plan = { markets: [{ language: "zh", priority: 1 }, { language: "en", priority: 1 }], sourceIds: SOURCES };
    db.prepare("INSERT INTO ValidationRun (id,projectId,status,currentStage,objective,engineVersion,serverAdvance,researchState,error,updatedAt) VALUES (?,?,'failed','analyzing',?,3,0,?,?,1)").run(identity.runId, identity.projectId, objectiveFor("sparse"), JSON.stringify({ ...plan, revision: 1, planVersion: 1 }), terminal().run.error);
    db.prepare("INSERT INTO ResearchPlan (id,runId,revision,version,data,approvedAt) VALUES ('plan',?,1,1,?,1)").run(identity.runId, JSON.stringify(plan)); db.close();
    const beforeHash = await fileHash(database), update = new DatabaseSync(database); update.prepare("UPDATE ValidationRun SET status='paused'").run(); update.close();
    const t = terminal();
    for (const name of [UNKNOWN, EXECUTION]) { await write(path.join(arm, name, "execution.json"), { sourceSha256: PARENT_SOURCE, sourceConfiguration: manifest.sourceConfiguration }); await write(path.join(arm, name, "calls/000001.started.json"), { usageKnown: false }); await write(path.join(arm, name, "calls/000001.request.json"), { fixture: "not actual research" }); }
    await write(path.join(arm, "recovered-lock-fixture/owner.json"), { execution: UNKNOWN, pid: 123456 }); await write(path.join(arm, "recovered-lock-fixture/child.json"), { pid: 123457 });
    for (const [name, value] of [["metrics.json", t.metrics], ["run.json", t.run], ["process-result.json", t.result], ["released-executor-lock/owner.json", { execution: EXECUTION, pid: 123458 }], ["released-executor-lock/child.json", { pid: 123459 }]]) await write(path.join(arm, EXECUTION, name), value);
    const options = { ...failureArguments(argv()), parentManifestSha256: await fileHash(path.join(parent, "manifest.json")), sourceSha256: await treeDigest(root), beforePauseDatabaseSha256: beforeHash };
    const f = auditFixture(); f.audit.before.databaseSha256 = beforeHash; f.audit.after.databaseSha256 = await fileHash(database);
    await write(path.join(parent, options.pauseAudit), f.audit); options.pauseAuditSha256 = await fileHash(path.join(parent, options.pauseAudit));
    const before = await treeDigest(parent, "sparse-engine3");
    await assert.rejects(() => prepareFailedContinuation(options, { workspaceRoot: root, alive: () => true }), /EXECUTOR_ALIVE_OR_PID_REUSED/);
    assert(!await readdir(home).then(names => names.includes(options.batch)));
    const result = await prepareFailedContinuation(options, { workspaceRoot: root, alive: () => false });
    assert.equal(result.status, "failed_arm_continuation_prepared_no_network_no_resume"); assert.equal(network, 0);
    assert.equal(await treeDigest(parent, "sparse-engine3"), before);
    assert.equal(await fileHash(path.join(home, options.batch, "sparse-engine3/research.db")), await fileHash(database));
    assert.equal(result.manifest.freshResearch, false); assert.equal(result.manifest.automaticResume, false); assert.equal(result.manifest.continuationFrom.histories[0].classification, "unknown_interrupted"); assert.equal(result.manifest.continuationFrom.histories[0].startedWithoutFinishedRecord, 1); assert.equal(result.manifest.continuationFrom.histories[1].classification, "failed_not_accepted");
    await assert.rejects(() => prepareFailedContinuation(options, { workspaceRoot: root, alive: () => false }), /DESTINATION_EXISTS/);
  } finally { globalThis.fetch = priorFetch; assert(root.startsWith(path.join(tmpdir(), "n2c-failed-continuation-"))); await rm(root, { recursive: true }); }
});
