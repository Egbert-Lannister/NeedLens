import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { EventEmitter } from "node:events";
import { interruptionArguments, assertRecoverableRun, inspectInterruption, recoveryWorker, runRecoveryChild } from "./fresh-matrix-interruption-v07.mjs";

const sha = x => createHash("sha256").update(x).digest("hex"), batch = "fresh-comparison-20261004-r2";
const owner = "benchmark-v07-isolated-owner";
const baseArgs = ["--batch=" + batch, "--case=consumer", "--engine=3", "--expected-arm-sha256=" + "a".repeat(64)];
const removeFixture = async root => {
  const absolute = path.resolve(root), base = path.resolve(tmpdir());
  assert(absolute.startsWith(base + path.sep) && path.basename(absolute).startsWith("n2c-interruption-"));
  await rm(absolute, { recursive: true, force: true });
};
test("explicit phases, fixed scope and authority; no recovery via plan approval", () => {
  assert.equal(interruptionArguments(["--inspect-interruption", ...baseArgs]).mode, "inspect");
  assert.equal(interruptionArguments(["--prepare-interruption", ...baseArgs, "--expected-checkpoint-sha256=" + "b".repeat(64)]).mode, "prepare");
  const resume = ["--resume-interruption", ...baseArgs, "--review=interruption-reviews/recovery-test/review.json", "--expected-review-sha256=" + "b".repeat(64)];
  assert.throws(() => interruptionArguments(resume), /AUTHORIZATION/);
  assert.equal(interruptionArguments([...resume, "--execute-authorized"]).mode, "resume");
  for (const args of [
    ["--inspect-interruption", ...baseArgs, "--execute-authorized"],
    ["--inspect-interruption", ...baseArgs, "--case=developer"],
    ["--inspect-interruption", ...baseArgs.map(x => x === "--engine=3" ? "--engine=2" : x)],
    ["--prepare-interruption", ...baseArgs],
    [...resume, "--execute-authorized", "--review=../../escape"],
  ]) assert.throws(() => interruptionArguments(args));
});
function nativeRun(engine = 3) {
  return { userId: owner, objective: "fixed", ideaDescription: "fixed", targetUsers: "audience", engineVersion: engine, status: "running", serverAdvance: 0, currentStage: engine === 1 ? "search_market" : "planning", leaseUntil: 500, leaseToken: "fixture-not-secret", researchState: '{"revision":1}' };
}
test("only expired leases on the exact owner/run/stage can be recovered", () => {
  const manifest = { objective: "fixed", audience: "audience", engine: 3 };
  assert.doesNotThrow(() => assertRecoverableRun(nativeRun(), manifest, 1000));
  for (const change of [{ userId: "other" }, { leaseUntil: 1500 }, { leaseUntil: null }, { leaseToken: null }, { status: "failed" }, { currentStage: "reporting" }, { serverAdvance: 1 }, { researchState: '{"revision":2}' }]) assert.throws(() => assertRecoverableRun({ ...nativeRun(), ...change }, manifest, 1000));
});
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "n2c-interruption-"));
  const arm = path.join(root, "prisma/backups/verification/bench-v07", batch, "consumer-engine3");
  await mkdir(path.join(arm, ".active-execution"), { recursive: true }); await mkdir(path.join(arm, "execution/calls"), { recursive: true });
  const accessProfile = { model: { endpoint: "https://sytokens.cn/v1", model: "gpt-6-luna" }, publicMaterialsOnly: true };
  const manifest = { workspaceRoot: root, batch, caseId: "consumer", engine: 3, owner, freshResearch: true, objective: "fixed", audience: "audience", sourceSha256: "s".repeat(64), accessProfileSha256: sha(JSON.stringify(accessProfile)) };
  const write = async (relative, data) => writeFile(path.join(arm, relative), JSON.stringify(data));
  await write("arm-manifest.json", manifest); const armSha256 = sha(await readFile(path.join(arm, "arm-manifest.json")));
  await write(".active-execution/owner.json", { pid: 1, execution: "execution", caseId: "consumer", engine: 3, armManifestSha256: armSha256 }); await write(".active-execution/child.json", { pid: 2 });
  await write("execution/execution.json", { mode: "fresh", owner, armManifestSha256: armSha256, sourceSha256: manifest.sourceSha256, accessProfile, credentialPresenceNotEligibilityProof: true });
  const modelRequest = { model: "gpt-6-luna", messages: [{ role: "user", content: "synthetic fixed public fixture" }] }, body = JSON.stringify(modelRequest);
  await write("execution/calls/000001.started.json", { number: 1, type: "started", caseId: "consumer", service: "model", method: "POST", origin: "https://sytokens.cn", path: "/v1/chat/completions", startedAt: "2026-10-04T18:34:18.421Z", policy: "baseline_guarded_public_fetch_v1", checkedAddresses: [{ family: 4, address: "8.8.8.8" }], publicRequest: { url: "https://sytokens.cn/v1/chat/completions", method: "POST", body, headers: {}, credentialFieldsRemoved: true, byteExactAuthenticatedRequest: false }, modelRequest, requestBodySha256: sha(body) });
  const database = path.join(arm, "research.db"), db = new DatabaseSync(database);
  db.exec("CREATE TABLE User(id TEXT);CREATE TABLE Project(id TEXT,userId TEXT,ideaDescription TEXT,targetUsers TEXT);CREATE TABLE ValidationRun(id TEXT,projectId TEXT,engineVersion INTEGER,status TEXT,currentStage TEXT,leaseUntil INTEGER,leaseToken TEXT,updatedAt INTEGER,researchState TEXT,objective TEXT,serverAdvance INTEGER);CREATE TABLE ResearchPlan(id TEXT);CREATE TABLE ResearchSnapshot(id TEXT);CREATE TABLE AiOutput(id TEXT);");
  db.prepare("INSERT INTO User VALUES (?)").run(owner); db.prepare("INSERT INTO Project VALUES (?,?,?,?)").run("p", owner, "fixed", "audience");
  db.prepare("INSERT INTO ValidationRun VALUES (?,?,?,?,?,?,?,?,?,?,?)").run("r", "p", 3, "running", "planning", 500, "fixture", 400, '{"revision":1}', "fixed", 0); db.close();
  return { root, arm, database, write, options: { batch, caseId: "consumer", engine: 3, armSha256 }, deps: { root, alive: () => false, verify: false, now: 1000 } };
}
test("read-only interrupted snapshot preserves unknown model outcome and database bytes", async () => {
  const f = await fixture(); try {
    const before = sha(await readFile(f.database)); const result = await inspectInterruption(f.options, f.deps);
    assert.equal(result.checkpoint.databaseSha256, before); assert.equal(sha(await readFile(f.database)), before);
    assert.equal(result.checkpoint.originalTerminalOutcome, "unknown_process_interruption_no_terminal_receipt");
    assert.equal(result.checkpoint.physicalRequestStarts, 1); assert.equal(result.checkpoint.finishedReceipts, 0);
    assert.deepEqual(result.checkpoint.unknownStartedRequestFiles, ["calls/000001.started.json"]); assert.equal(result.networkCalls, 0);
    assert.equal((await inspectInterruption({ ...f.options, checkpointSha256: result.checkpointSha256 }, f.deps)).checkpointSha256, result.checkpointSha256);
    await assert.rejects(inspectInterruption({ ...f.options, checkpointSha256: "f".repeat(64) }, f.deps), /CHECKPOINT_CHANGED/);
  } finally { await removeFixture(f.root); }
});
test("live PID, terminal records and database sidecars cannot be bypassed", async () => {
  const f = await fixture(); try {
    await assert.rejects(inspectInterruption(f.options, { ...f.deps, alive: () => true }), /EXECUTOR_ALIVE/);
    await writeFile(f.database + "-wal", "fixture"); await assert.rejects(inspectInterruption(f.options, f.deps), /DATABASE_SIDECAR/); await rm(f.database + "-wal");
    await f.write("execution/process-result.json", { exitCode: 1 }); await assert.rejects(inspectInterruption(f.options, f.deps), /NOT_UNCLOSED/);
  } finally { await removeFixture(f.root); }
});
test("corrupted received response and mismatched physical-call pairing fail closed", async () => {
  const f = await fixture(); try {
    const finished = { number: 1, type: "finished", caseId: "consumer", service: "model", method: "POST", origin: "https://sytokens.cn", path: "/v1/chat/completions", startedAt: "2026-10-04T18:34:18.421Z", endedAt: "2026-10-04T18:34:20.000Z", rawResponseEncoding: "utf8", rawResponse: "{}", responseBytes: 2, responseSha256: "f".repeat(64) };
    await f.write("execution/calls/000001.finished.json", finished); await assert.rejects(inspectInterruption(f.options, f.deps), /RAW_RESPONSE_CHANGED/);
    await f.write("execution/calls/000001.finished.json", { ...finished, responseSha256: sha("{}"), service: "other" }); await assert.rejects(inspectInterruption(f.options, f.deps), /CALL_PAIR_CHANGED/);
  } finally { await removeFixture(f.root); }
});
test("real frozen worker gets only audited harness changes; native loop and provider stay intact", async () => {
  const original = await readFile("prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/consumer-engine3/harness/baseline-arm-runner-v07.worker.test.ts");
  const result = recoveryWorker(original), source = original.toString("utf8");
  assert.equal(result.substitutions.length, 12); assert.throws(() => recoveryWorker(Buffer.concat([original, Buffer.from("\n")])), /WORKER_BASE_CHANGED/);
  const nativeLoop = text => text.slice(text.indexOf('    while (run.status !== "completed"'), text.indexOf('    status = "completed_pending_independent_review";'));
  const addedCheck = '      await verifyRecoveryHarness(interruption.reviewFile, process.env.N2C_INTERRUPTION_REVIEW_SHA256);\n';
  assert.equal(nativeLoop(result.source).replace(addedCheck, ""), nativeLoop(source));
  assert.ok(result.source.includes("if (!review && !interruption) execFileSync"));
  assert.ok(result.source.includes("interruptionProtocol: \"fresh_consumer_interruption_recovery_v1\""));
  assert.ok(result.source.includes('ensure(run.serverAdvance === false, "INTERRUPTION_SERVER_ADVANCE_CHANGED")'));
  assert.ok(!result.source.includes('continuation: Boolean(review)'));
  assert.ok(result.source.includes('idempotencyKey: path.basename(output) + ":" + (++actionSequence) + ":" + randomUUID()'));
});
test("ambiguous double terminal receipts and changed public/model request proof are refused", async () => {
  const f = await fixture(); try {
    const startFile = path.join(f.arm, "execution/calls/000001.started.json"), start = JSON.parse(await readFile(startFile));
    for (const change of [{ policy: "unknown" }, { checkedAddresses: [{ family: 4, address: "127.0.0.1" }] }, { requestBodySha256: "f".repeat(64) }]) {
      await f.write("execution/calls/000001.started.json", { ...start, ...change }); await assert.rejects(inspectInterruption(f.options, f.deps));
    }
    await f.write("execution/calls/000001.started.json", start);
    await f.write("execution/calls/000001.finished.json", { ...start, type: "finished", endedAt: "2026-10-04T18:34:20.000Z", rawResponseEncoding: "utf8", rawResponse: "{}", responseBytes: 2, responseSha256: sha("{}") });
    await f.write("execution/calls/000001.failed.json", { ...start, type: "failed", endedAt: "2026-10-04T18:34:20.100Z" });
    await assert.rejects(inspectInterruption(f.options, f.deps), /CONFLICTING_TERMINAL/);
  } finally { await removeFixture(f.root); }
});
test("failed child registration is handled, kills only the child and waits for actual close", async () => {
  const child = new EventEmitter(); child.pid = 123; let kills = 0, resolved = false;
  child.kill = () => { kills++; setImmediate(() => child.emit("close", null, "SIGTERM")); return true; };
  const outcome = await runRecoveryChild({ spawnChild: () => child, registerChild: async pid => { assert.equal(pid, 123); throw Error("synthetic write failure"); }, now: () => "synthetic-time" }).then(value => { resolved = true; return value; });
  assert.equal(kills, 1); assert.equal(resolved, true); assert.deepEqual(outcome, { exitCode: null, signal: "SIGTERM", closedAt: "synthetic-time", spawnFailure: "INTERRUPTION_CHILD_REGISTRATION_FAILED" });
});
test("successful registration and spawn errors both settle without unhandled rejection", async () => {
  const child = new EventEmitter(); child.pid = 124;
  const success = runRecoveryChild({ spawnChild: () => child, registerChild: async () => { setImmediate(() => child.emit("close", 0, null)); } });
  assert.equal((await success).exitCode, 0);
  const broken = new EventEmitter();
  const failure = runRecoveryChild({ spawnChild: () => broken, registerChild: async () => { throw Error("must not register absent pid"); } });
  broken.emit("error", Error("synthetic spawn failure")); broken.emit("close", 1, null);
  assert.equal((await failure).spawnFailure, "INTERRUPTION_CHILD_SPAWN_FAILED");
});
