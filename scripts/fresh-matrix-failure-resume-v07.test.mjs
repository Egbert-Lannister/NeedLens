import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { BATCH, REVIEWED, failureArguments, assertFailureRun, assertNaturalFailure, inspectFailure, failureWorker, assertResumedCheckpoint, verifyFailureHistory } from "./fresh-matrix-failure-resume-v07.mjs";

const sha = x => createHash("sha256").update(x).digest("hex"), owner = "benchmark-v07-isolated-owner";
const args = id => [`--batch=${BATCH}`, `--case=${id}`, "--engine=3", `--execution=${REVIEWED[id].execution}`, `--expected-arm-sha256=${REVIEWED[id].arm}`, `--expected-terminal-sha256=${REVIEWED[id].terminal}`];
test("CLI binds all four exact failed arms, separate phases and explicit execution permission", () => {
  for (const id of Object.keys(REVIEWED)) assert.equal(failureArguments(["--inspect-failure", ...args(id)]).caseId, id);
  assert.equal(failureArguments(["--prepare-failure", ...args("developer"), "--expected-checkpoint-sha256=" + "a".repeat(64)]).mode, "prepare");
  const resume = ["--resume-failure", ...args("sparse"), "--review=failure-reviews/recovery-fixture/review.json", "--expected-review-sha256=" + "b".repeat(64)];
  assert.throws(() => failureArguments(resume), /AUTHORIZATION/);
  assert.equal(failureArguments([...resume, "--execute-authorized"]).mode, "resume");
  for (const more of [["--retry-failed"], ["--execute-authorized"], ["--batch=another"], ["--inspect-failure"]]) assert.throws(() => failureArguments(["--inspect-failure", ...args("developer"), ...more]));
  for (const [before, after] of [["--engine=3", "--engine=2"], ["--execution=execution", "--execution=resume-plan-invented"], [`--expected-terminal-sha256=${REVIEWED.developer.terminal}`, "--expected-terminal-sha256=" + "0".repeat(64)]]) assert.throws(() => failureArguments(["--inspect-failure", ...args("developer").map(a => a === before ? after : a)]));
});
const native = () => ({ id: "r", userId: owner, objective: "fixed", ideaDescription: "fixed", targetUsers: "audience", engineVersion: 3, status: "failed", currentStage: "analyzing", error: "Connection error.", serverAdvance: 0, completedAt: null, leaseToken: null, leaseUntil: null, updatedAt: 1000, researchState: '{"revision":1,"round":1,"questions":[]}' });
test("only exact failed analysis, owner and released/expired lease are admitted", () => {
  const manifest = { objective: "fixed", audience: "audience" };
  assert.doesNotThrow(() => assertFailureRun(native(), manifest, 2000));
  assert.doesNotThrow(() => assertFailureRun({ ...native(), leaseToken: "synthetic", leaseUntil: 1500 }, manifest, 2000));
  for (const delta of [{ userId: "other" }, { status: "running" }, { status: "cancelled" }, { currentStage: "reporting" }, { error: "JSON parse error" }, { engineVersion: 2 }, { completedAt: 1200 }, { serverAdvance: 1 }, { leaseToken: "live", leaseUntil: 3000 }, { leaseToken: "missing", leaseUntil: null }, { leaseToken: null, leaseUntil: 1000 }, { researchState: '{"revision":2,"round":1}' }, { researchState: '{"revision":1,"round":1,"snapshotId":"snap"}' }]) assert.throws(() => assertFailureRun({ ...native(), ...delta }, manifest, 2000));
});
function snapshot() {
  const calls = [];
  for (let number = 1; number <= 3; number++) {
    const base = { number, service: "model", caseId: "developer", method: "POST", origin: "https://sytokens.cn", path: "/v1/chat/completions", startedAt: "2026-10-05T04:00:00.000Z" };
    calls.push({ ...base, type: "started", modelRequest: { model: "gpt-6-luna" }, publicRequest: { url: "https://sytokens.cn/v1/chat/completions", method: "POST" } });
    calls.push({ ...base, type: "failed", failure: "PUBLIC_TRANSPORT_FAILED", receivedResponse: false, endedAt: "2026-10-05T04:00:01.000Z" });
  }
  return { options: { caseId: "developer", engine: 3, execution: "execution" }, manifest: { objective: "fixed", audience: "audience", sourceSha256: "cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18" }, execution: {}, result: { exitCode: 1, signal: null, closedAt: "2026-10-05T04:00:02.000Z" }, metrics: { status: "failed_not_accepted", failure: "BASELINE_TERMINAL_OR_OPERATOR_ATTENTION", startedAt: "2026-10-05T03:00:00.000Z", endedAt: "2026-10-05T04:00:01.000Z", physicalRequests: 3, modelRequests: 3, unknownOutcomeRequests: 3 }, saved: { run: { id: "r", status: "failed", current_stage: "analyzing", error: "Connection error.", updated_at: "1970-01-01T00:00:01.000Z", research: { tasks: [], sourceStatuses: [], evaluation: null, snapshotId: null, artifacts: {} } } }, calls, inventory: [], terminalSha256: REVIEWED.developer.terminal };
}
test("natural failure cannot be substituted by interruption, success, partial receipts or content errors", () => {
  assert.doesNotThrow(() => assertNaturalFailure(snapshot()));
  for (const change of [s => s.result.exitCode = 0, s => s.result.signal = "SIGTERM", s => s.result.spawnFailure = "failed", s => s.saved.run.error = "Invalid citation", s => s.saved.run.research.snapshotId = "new", s => s.calls.pop(), s => s.calls.at(-1).failure = "INVALID_MODEL_OUTPUT", s => s.calls.push({ ...s.calls.at(-1), type: "finished" })]) {
    const s = snapshot(); change(s); assert.throws(() => assertNaturalFailure(s));
  }
});
test("formal empty-body resume preserves source tasks/evidence, phase and revision", () => {
  const before = { id: "r", status: "failed", current_stage: "analyzing", error: "Connection error.", research: { revision: 1, tasks: [{ id: "completed", status: "completed" }, { id: "failed", status: "failed" }], evidence: [{ id: "e" }], plan: { id: "p" }, round: 1 } };
  const after = { ...before, status: "running", error: null };
  assert.doesNotThrow(() => assertResumedCheckpoint(before, after));
  for (const delta of [{ current_stage: "executing" }, { id: "other" }, { research: { ...before.research, revision: 2 } }, { research: { ...before.research, tasks: before.research.tasks.map(t => ({ ...t, status: "pending" })) } }, { research: { ...before.research, evidence: [] } }]) assert.throws(() => assertResumedCheckpoint(before, { ...after, ...delta }));
});
test("derived real frozen worker preserves native loop and uses only formal versioned resume", async () => {
  const original = await readFile("prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/developer-engine3/harness/baseline-arm-runner-v07.worker.test.ts");
  const derived = failureWorker(original), text = original.toString("utf8");
  assert.equal(derived.substitutions.length, 11);
  const loop = source => source.slice(source.indexOf('    while (run.status !== "completed"'), source.indexOf('    status = "completed_pending_independent_review";'));
  assert.equal(loop(derived.source).replace('      await verifyFailureHarness(continuation.reviewFile, process.env.N2C_FAILURE_REVIEW_SHA256);\n', ""), loop(text));
  assert.ok(derived.source.includes('run = await operation("resume", {}, () => controller.controlResearch(run.id, "resume", {}));'));
  assert.ok(derived.source.includes('if (!review && !continuation) execFileSync('));
  assert.ok(!derived.source.includes("retry_failed"));
  assert.ok(derived.source.includes('idempotencyKey: path.basename(output) + ":" + (++actionSequence) + ":" + randomUUID()'));
  assert.throws(() => failureWorker(Buffer.concat([original, Buffer.from("\n")])), /WORKER_BASE_CHANGED/);
});
async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "n2c-failure-resume-"));
  t.after(async () => { const resolved = path.resolve(root); assert(resolved.startsWith(path.resolve(tmpdir()) + path.sep) && path.basename(resolved).startsWith("n2c-failure-resume-")); await rm(resolved, { recursive: true, force: true }); });
  const arm = path.join(root, "prisma/backups/verification/bench-v07", BATCH, "developer-engine3");
  await mkdir(path.join(arm, "execution/released-executor-lock"), { recursive: true });
  await writeFile(path.join(arm, "execution/released-executor-lock/owner.json"), JSON.stringify({ pid: 10 })); await writeFile(path.join(arm, "execution/released-executor-lock/child.json"), JSON.stringify({ pid: 11 }));
  const database = path.join(arm, "research.db"), db = new DatabaseSync(database);
  db.exec("CREATE TABLE User(id TEXT);CREATE TABLE Project(id TEXT,userId TEXT,ideaDescription TEXT,targetUsers TEXT);CREATE TABLE ValidationRun(id TEXT,projectId TEXT,engineVersion INTEGER,status TEXT,currentStage TEXT,error TEXT,leaseUntil INTEGER,leaseToken TEXT,updatedAt INTEGER,researchState TEXT,objective TEXT,serverAdvance INTEGER,completedAt INTEGER);CREATE TABLE ResearchPlan(id TEXT,runId TEXT,revision INTEGER,version INTEGER,approvedAt INTEGER);CREATE TABLE ResearchSnapshot(id TEXT);CREATE TABLE ResearchEvaluation(id TEXT);CREATE TABLE AiOutput(id TEXT);CREATE TABLE ResearchTask(id TEXT);CREATE TABLE ResearchEvidence(id TEXT);CREATE TABLE ResearchClaimV3(id TEXT);");
  db.prepare("INSERT INTO User VALUES (?)").run(owner); db.prepare("INSERT INTO Project VALUES (?,?,?,?)").run("p", owner, "fixed", "audience");
  const r = native(); db.prepare("INSERT INTO ValidationRun VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").run("r", "p", 3, r.status, r.currentStage, r.error, null, null, r.updatedAt, r.researchState, "fixed", 0, null);
  db.prepare("INSERT INTO ResearchPlan VALUES (?,?,?,?,?)").run("plan", "r", 1, 1, 500); db.close();
  const s = snapshot(); s.manifest.workspaceRoot = root; s.metrics.databaseSha256 = sha(await readFile(database));
  const options = failureArguments(["--inspect-failure", ...args("developer")]);
  return { root, arm, database, s, options, deps: { root, alive: () => false, verify: false, now: 2000, readTerminalImpl: async () => s } };
}
test("isolated SQLite inspection is read-only, pins history and rejects checkpoint drift", async t => {
  const f = await fixture(t), before = sha(await readFile(f.database));
  const result = await inspectFailure(f.options, f.deps);
  assert.equal(result.checkpoint.databaseSha256, before); assert.equal(sha(await readFile(f.database)), before); assert.deepEqual(result.checkpoint.resumeBody, {});
  assert.equal(result.checkpoint.retryFailedSources, false); assert.equal(result.networkCalls, 0);
  assert.equal((await inspectFailure({ ...f.options, checkpointSha256: result.checkpointSha256 }, f.deps)).checkpointSha256, result.checkpointSha256);
  await assert.rejects(inspectFailure({ ...f.options, checkpointSha256: "a".repeat(64) }, f.deps), /CHECKPOINT_CHANGED/);
  await writeFile(path.join(f.arm, "execution/new-unlisted-record.json"), "{}");
  await assert.rejects(inspectFailure({ ...f.options, checkpointSha256: result.checkpointSha256 }, f.deps), /CHECKPOINT_CHANGED/);
});
test("read-only checks reject live processes, DB sidecars and changed closed DB", async t => {
  const f = await fixture(t);
  await assert.rejects(inspectFailure(f.options, { ...f.deps, alive: () => true }), /CHANGED_DURING_INSPECTION/);
  await writeFile(f.database + "-wal", "synthetic"); await assert.rejects(inspectFailure(f.options, f.deps), /DATABASE_SIDECAR/); await rm(f.database + "-wal");
  const db = new DatabaseSync(f.database); db.exec("UPDATE ValidationRun SET status='running'"); db.close();
  await assert.rejects(inspectFailure(f.options, f.deps), /DATABASE_NOT_CLOSED_CHECKPOINT/);
});
test("wrong owner or unapproved plan cannot enter native resume", async t => {
  const f = await fixture(t), db = new DatabaseSync(f.database); db.exec("UPDATE Project SET userId='another-owner'"); db.close(); f.s.metrics.databaseSha256 = sha(await readFile(f.database));
  await assert.rejects(inspectFailure(f.options, f.deps), /NATIVE_CHECKPOINT_CHANGED/);
  const db2 = new DatabaseSync(f.database); db2.prepare("UPDATE Project SET userId=?").run(owner); db2.exec("UPDATE ResearchPlan SET approvedAt=NULL"); db2.close(); f.s.metrics.databaseSha256 = sha(await readFile(f.database));
  await assert.rejects(inspectFailure(f.options, f.deps), /APPROVED_PLAN_REQUIRED/);
});
test("full terminal ancestry and newly added historical files remain immutable", async t => {
  const f = await fixture(t), inspected = await inspectFailure(f.options, f.deps);
  const old = path.join(f.arm, "ancestor-execution.json"); await writeFile(old, "{\"unknownOriginalRequest\":true}");
  const review = { ...inspected.checkpoint, terminalInputs: [{ file: "ancestor-execution.json", bytes: (await readFile(old)).length, sha256: sha(await readFile(old)) }] };
  await verifyFailureHistory(f.arm, review);
  await writeFile(old, "{\"unknownOriginalRequest\":false}"); await assert.rejects(verifyFailureHistory(f.arm, review), /TERMINAL_ANCESTRY_CHANGED/);
  await assert.rejects(verifyFailureHistory(f.arm, { ...review, terminalInputs: [{ file: "../../escape.json" }] }), /TERMINAL_INPUT_PATH/);
  await writeFile(path.join(f.arm, "execution/additional.json"), "{}"); await assert.rejects(verifyFailureHistory(f.arm, { ...review, terminalInputs: [] }), /OLD_EXECUTION_CHANGED/);
});
