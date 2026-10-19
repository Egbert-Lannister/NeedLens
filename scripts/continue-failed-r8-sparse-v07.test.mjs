import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { PIN, controlArguments, assertManifest, assertTerminal, assertPauseAudit, pauseEnvironment, PROTECTED_TABLES } from "./continue-failed-r8-sparse-v07.mjs";
import { KIND, TARGET, OWNER, objectiveFor, sha } from "./current-agent-acceptance-v07.mjs";
const tables = JSON.parse(await readFile(new URL("../docs/benchmark-v07/r8-prepause-audit-20261004.json", import.meta.url), "utf8")).protectedTables;
const scope = [`--parent=${PIN.batch}`, "--case=sparse", `--execution=${PIN.execution}`];
const prepare = () => ["--prepare", "--prepare-authorized", ...scope, `--batch=${PIN.destination}`, `--expected-source-sha256=${"a".repeat(64)}`, "--pause-audit=operator-controls/pause-synthetic/sparse/result.json", `--expected-pause-audit-sha256=${"b".repeat(64)}`, `--expected-after-pause-db-sha256=${"c".repeat(64)}`];
function terminal() { return { metrics: { kind: KIND, caseId: "sparse", engine: 3, sourceSha256: PIN.sourceSha256, sourceSnapshotUnchanged: true, status: "failed_not_accepted", failure: { code: "RESEARCH_STAGE_FAILED" }, qualityAcceptance: false, humanReview: "not_performed", physicalRequestsThisExecution: 15, unknownUsageRequests: 0, gateway: TARGET, runId: PIN.runId, projectId: PIN.projectId }, run: { id: PIN.runId, project_id: PIN.projectId, status: "failed", current_stage: "analyzing", engine_version: 3, server_advance: false, objective: objectiveFor("sparse"), error: "SYNTHETIC Diagnostics: failure" }, result: { execution: PIN.execution, caseId: "sparse", exitCode: 1, signal: null, closedAt: PIN.closedAt }, owner: { execution: PIN.execution, pid: PIN.ownerPid }, child: { pid: PIN.childPid }, ownerAlive: false, childAlive: false, activeLock: false }; }
function pauseFixture() {
  const options = controlArguments(prepare()), failedRun = terminal().run;
  const before = { runId: PIN.runId, projectId: PIN.projectId, owner: OWNER, status: "failed", stage: "analyzing", revision: 1, error: failedRun.error, leaseHeld: false, databaseSha256: PIN.beforeDatabaseSha256, observedAt: "2026-10-04T18:00:00.000Z" };
  const after = { ...before, status: "paused", databaseSha256: options.afterPauseDatabaseSha256 };
  return { options, failedRun, checkpoint: { runId: PIN.runId, projectId: PIN.projectId, stage: "analyzing", revision: 1, databaseSha256: options.afterPauseDatabaseSha256 }, audit: { caseId: "sparse", runId: PIN.runId, action: "pause", sourceSha256: PIN.sourceSha256, attemptedNetworkCalls: 0, failureErrorPreserved: true, alreadyTerminal: false, preservedFailedSteps: 4, before, after, protectedResearchTables: { before: tables, after: structuredClone(tables), unchanged: true }, command: { expectedRevision: 1, expectedUpdatedAt: "2026-10-04T17:54:51.765Z", idempotencyKey: "synthetic-not-executed" }, pausedAt: "2026-10-04T18:00:01.000Z" } };
}
test("inspect has no authority or scope override; pause pins exactly R8 sparse", () => {
  assert.deepEqual(controlArguments(["--inspect"]), { mode: "inspect" });
  assert.deepEqual(controlArguments(["--pause", "--execute-authorized", ...scope]), { mode: "pause" });
  for (const args of [[], ["--inspect", "--pause"], ["--inspect", "--execute-authorized"], ["--pause", ...scope], ["--pause", "--execute-authorized", ...scope, "--api-key=secret"], ["--pause", "--execute-authorized", ...scope.map(s => s === "--case=sparse" ? "--case=consumer" : s)]]) assert.throws(() => controlArguments(args));
});
test("prepare is offline, fixed R11, exact new source and post-pause pins; no resume/retries", () => {
  const o = controlArguments(prepare()); assert.equal(o.batch, PIN.destination); assert.equal(o.mode, "prepare");
  for (const bad of [prepare().filter(s => s !== "--prepare-authorized"), [...prepare(), "--resume"], prepare().map(s => s.startsWith("--batch=") ? "--batch=current-production-20261004-r10" : s), prepare().map(s => s.startsWith("--expected-source-sha256=") ? `--expected-source-sha256=${PIN.sourceSha256}` : s), prepare().map(s => s.startsWith("--pause-audit=") ? "--pause-audit=../secret.json" : s), prepare().filter(s => !s.startsWith("--expected-after-pause-db-sha256=")), [...prepare(), "--expected-source-sha256=" + "d".repeat(64)]]) assert.throws(() => controlArguments(bad));
});
test("environment does not inherit credentials, proxy, browser, DB or module injection", () => {
  assert.deepEqual(pauseEnvironment({ PATH: "fixture", TEMP: "fixture", API_KEY: "secret", DATABASE_URL: "secret", NODE_OPTIONS: "bad", NODE_PATH: "bad", BROWSER_SIDECAR_TOKEN: "secret", HTTPS_PROXY: "secret" }), { PATH: "fixture", TEMP: "fixture" });
});
test("Vitest config explicitly disables dotenv loading, with no overriding property or spread", async () => {
  const source = await readFile(new URL("./continue-failed-r8-sparse-v07.config.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("control.config.ts", source, ts.ScriptTarget.ESNext, true);
  const exported = ast.statements.find(ts.isExportAssignment);
  assert(exported && ts.isCallExpression(exported.expression));
  const config = exported.expression.arguments[0]; assert(config && ts.isObjectLiteralExpression(config));
  assert(config.properties.every(p => !ts.isSpreadAssignment(p)));
  const entries = config.properties.filter(p => ts.isPropertyAssignment(p) && p.name.getText(ast).replaceAll('"', "").replaceAll("'", "") === "envDir");
  assert.equal(entries.length, 1); assert.equal(entries[0].initializer.kind, ts.SyntaxKind.FalseKeyword);
});
test("fixed manifest requires original source, truthful limits and exact immediate ancestry", () => {
  const m = { batch: PIN.batch, sourceSha256: PIN.sourceSha256, kind: KIND, target: TARGET, qualityAcceptance: false, humanReview: "not_performed", arms: [{ caseId: "sparse" }], researchOrigin: "repaired_failure_continuation", freshResearch: false, continuationProtocol: "explicit_failed_r7_sparse_arm_continuation_v1", continuationFrom: { batch: "current-production-20261004-r7", sourceSha256: "2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7" } };
  assert.doesNotThrow(() => assertManifest(m)); for (const v of [{ ...m, batch: PIN.destination }, { ...m, sourceSha256: "a".repeat(64) }, { ...m, freshResearch: true }, { ...m, qualityAcceptance: true }, { ...m, arms: [{ caseId: "consumer" }] }, { ...m, continuationFrom: { ...m.continuationFrom, batch: "current-production-20261004-r6" } }]) assert.throws(() => assertManifest(v));
});
test("natural failure cannot be substituted by successful/partial/signal exits or live/reused PIDs", () => {
  const t = terminal(); assert.doesNotThrow(() => assertTerminal(t));
  for (const v of [{ ...t, ownerAlive: true }, { ...t, childAlive: true }, { ...t, activeLock: true }, { ...t, owner: { ...t.owner, pid: 1 } }, { ...t, result: { ...t.result, exitCode: 0 } }, { ...t, result: { ...t.result, signal: "SIGTERM" } }, { ...t, result: { ...t.result, closedAt: "later" } }, { ...t, metrics: { ...t.metrics, physicalRequestsThisExecution: 14 } }, { ...t, metrics: { ...t.metrics, sourceSnapshotUnchanged: false } }, { ...t, run: { ...t.run, status: "completed" } }]) assert.throws(() => assertTerminal(v));
});
test("observed protected metadata has all 18 tables and fixed aggregate hash", () => { assert.deepEqual(Object.keys(tables), [...PROTECTED_TABLES]); assert.equal(sha(JSON.stringify(tables)), PIN.protectedTablesSha256); });
test("synthetic pause receipt validates only exact transition, hash and unchanged protected metadata", () => {
  const f = pauseFixture(); assert.doesNotThrow(() => assertPauseAudit(f.audit, f.options, f.checkpoint, f.failedRun, PIN.closedAt));
  for (const v of [{ ...f.audit, attemptedNetworkCalls: 1 }, { ...f.audit, preservedFailedSteps: 3 }, { ...f.audit, before: { ...f.audit.before, status: "running" } }, { ...f.audit, after: { ...f.audit.after, databaseSha256: "d".repeat(64) } }, { ...f.audit, after: { ...f.audit.after, revision: 2 } }, { ...f.audit, after: { ...f.audit.after, error: null } }, { ...f.audit, protectedResearchTables: { before: {}, after: {}, unchanged: true } }, { ...f.audit, protectedResearchTables: { ...f.audit.protectedResearchTables, after: { ...tables, AgentStep: { rows: 0, sha256: sha("[]") } } } }]) assert.throws(() => assertPauseAudit(v, f.options, f.checkpoint, f.failedRun, PIN.closedAt));
});
test("pause before actual exit, missing revision/idempotency and residual lease reject", () => {
  const f = pauseFixture(); for (const v of [{ ...f.audit, before: { ...f.audit.before, observedAt: "2026-10-04T17:00:00Z" } }, { ...f.audit, pausedAt: "invalid" }, { ...f.audit, command: { ...f.audit.command, idempotencyKey: "" } }, { ...f.audit, command: { ...f.audit.command, expectedRevision: 2 } }, { ...f.audit, after: { ...f.audit.after, leaseUntil: "later" } }]) assert.throws(() => assertPauseAudit(v, f.options, f.checkpoint, f.failedRun, PIN.closedAt));
});
