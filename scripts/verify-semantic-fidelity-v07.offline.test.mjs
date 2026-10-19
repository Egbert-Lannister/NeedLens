/** Offline verifier fixtures, not model accuracy tests; no API, prepare, resume or real artifact writes. */
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { runInThisContext } from "node:vm";
import ts from "typescript";
import { BATCH, KIND, MODULE, OLD_POLICY, POLICY, TARGET, owner, folderFor, sha, expectedModelInput, readFixedSource } from "./semantic-fidelity-probe-v07.mjs";
import { parseArguments, assertClosed, schemaTables, expectedEmptyTables, validateTableInventory, readArmDatabase, validateDatabase, usageSummary, frozenRequestBody, reviewFingerprint, validateArmData, assertClosureFiles, assertDisjointUsage, writeVerifiedSummary, renderSummary } from "./verify-semantic-fidelity-v07.mjs";

const { corpus } = await readFixedSource(); // Fixed closed source only; no active child DB is opened.
const date = "2026-10-03T00:00:00.000Z";
const registeredTables = schemaTables(await readFile(new URL("../prisma/schema.prisma", import.meta.url), "utf8"));
const emptyCounts = Object.fromEntries(expectedEmptyTables(registeredTables).map(name => [name, 0]));
const tableNames = [...registeredTables, "ResearchMemoryFts", "ResearchMemoryFts_content", "ResearchMemoryFts_docsize", "ResearchMemoryFts_idx", "ResearchMemoryFts_data", "ResearchMemoryFts_config"].sort();
function bundle(arm = "old", { failure = false, repair = false } = {}) {
  const policy = arm === "old" ? OLD_POLICY : POLICY, sourceHashes = { fixture: sha("source") };
  const manifest = { inputSha256: sha("input"), sourceHashes, runtimeFiles: { old: { [MODULE]: sha("old") }, new: { [MODULE]: sha("new") } } };
  const systemText = "Frozen synthetic system for offline accounting only", claims = structuredClone(corpus.input.claims), groups = [], usage = [], attempts = [], guards = [], requests = [];
  const activeGroups = failure ? corpus.groups.slice(0, 4) : corpus.groups;
  for (const [index, indices] of activeGroups.entries()) {
    const groupNumber = index + 1, failed = failure && index === activeGroups.length - 1;
    const result = { groupNumber, registeredIndices: indices, attempts: [], usage: [], reviews: [], status: "ai_reviewed_pending_independent_check" };
    const calls = repair && index === 0 ? 2 : 1;
    for (let call = 0; call < calls; call++) {
      const number = attempts.length + 1, attempt = { attempt: number, groupNumber, registeredIndices: indices, startedAt: date, networkStarted: true, httpStatus: 200 };
      const row = { id: `${arm}-u${number}`, runId: `semantic-fidelity-${arm}`, revision: 1, purpose: "research_v3_semantic_review", model: TARGET.adapterModelLabel, inputTokens: failed ? 0 : 10, outputTokens: failed ? 0 : 5, totalTokens: failed ? 0 : 15, durationMs: 100, estimatedCostUsd: null, status: failed || call < calls - 1 ? "failed" : "success", createdAt: date };
      const input = expectedModelInput(corpus, indices, arm), body = frozenRequestBody(corpus, indices, arm, systemText);
      const request = { attempt: number, groupNumber, kind: call > 0 ? "structural_repair" : "initial_or_transport_retry", registeredInputSha256: sha(JSON.stringify(input)), actualRequestSha256: sha(JSON.stringify(body)), systemSha256: sha(systemText) };
      usage.push(row); attempts.push(attempt); guards.push({ attempt: number, groupNumber, registeredIndices: indices, startedAt: date, networkStarted: false }); requests.push(request); result.usage.push(row); result.attempts.push(attempt);
    }
    if (!failed) for (const claimIndex of indices) {
      const claim = claims[claimIndex];
      claim.semanticReview = { protocolVersion: 1, policyRevision: policy, fingerprint: reviewFingerprint(corpus.input, claim, policy), citations: [{ citationIndex: 0, audienceFit: "uncertain", grounding: "qualified", role: "context", groundedStatement: "Synthetic fixture, not a factual conclusion", reason: "Offline structural test", limitations: [], model: TARGET.adapterModelLabel, reviewedAt: date }] };
      result.reviews.push({ auditId: corpus.units[claimIndex].auditId, claim });
    }
    const dispatch = { groupNumber, registeredIndices: indices, registeredAuditIds: indices.map(i => corpus.units[i].auditId), sourceInputSha256: manifest.inputSha256 };
    groups.push({ dispatch, result: failed ? null : result, failed: failed ? { ...result, failure: { code: "FIXTURE_MODEL_FAILED" } } : null });
  }
  const audits = claims.flatMap(claim => (claim.semanticReview?.citations || []).map(({ citationIndex: _index, ...fields }) => { void _index; return { hypothesisId: claim.hypothesisId, evidenceId: claim.citations[0].evidenceId, quote: claim.citations[0].quote, originalStatement: claim.statement, ...fields }; }));
  const summary = { reviewer: "ai", protocolVersion: 1, totalCitationUnits: 23, reviewedCitationUnits: audits.length, pendingCitationUnits: 23 - audits.length, audits, limitations: [] };
  const status = failure ? "failed_not_accepted" : "complete_pending_independent_semantic_review";
  const database = { users: [{ id: owner }], credentialRows: 0, projects: [{ id: `semantic-fidelity-project-${arm}`, userId: owner, ideaDescription: corpus.input.plan.objective }], runs: [{ id: `semantic-fidelity-${arm}`, projectId: `semantic-fidelity-project-${arm}`, objective: corpus.input.plan.objective, engineVersion: 3, serverAdvance: 0, status: "running", currentStage: "analyzing", researchState: JSON.stringify({ revision: 1, probeOnly: true }), leaseToken: null, leaseUntil: null }], tableNames, emptyCounts, usage: structuredClone(usage) };
  const metrics = { kind: KIND, arm, policy, inputSha256: manifest.inputSha256, semanticModuleSha256: manifest.runtimeFiles[arm][MODULE], sourceHashes, semanticAcceptance: false, historicalCacheUnits: 0, historicalUsageRows: 0, integrityFailure: null, closureFailures: [], status, failure: failure ? { code: "FIXTURE_MODEL_FAILED" } : null, usage: usageSummary(usage), guardedCalls: attempts.length, networkRequests: requests.length, groupsRegistered: corpus.groups.length, groupsCompleted: groups.filter(g => g.result).length, reviewedUnits: audits.length, pendingUnits: 23 - audits.length, elapsedMs: 1000, finalDatabaseSha256: sha("db") };
  return { arm, manifest, corpus, child: { exitCode: failure ? 1 : 0 }, metrics, closure: { status }, database, registeredTables, usage, attempts, claims, summary, groups, guards, requests, launch: { arm, inputSha256: manifest.inputSha256 }, worker: { arm, inputSha256: manifest.inputSha256 }, fingerprintCheck: { verifiedOriginalUnits: 23, reusedAsCurrentCache: 0 }, systemText };
}

test("only fixed snapshot/write modes are accepted", () => { assert.equal(parseArguments(["--snapshot", `--batch=${BATCH}`]).mode, "snapshot"); for (const args of [["--write"], ["--write", `--batch=${BATCH}`, "--force"], ["--snapshot", "--write", `--batch=${BATCH}`], ["--write", "--batch=other"]]) assert.throws(() => parseArguments(args)); });
test("a running/missing child cannot satisfy terminal checks", () => {
  const execution = { allChildrenClosed: true, failure: null, sourceAndRuntimeVerified: true, semanticAcceptance: false, results: ["old", "new"].map(arm => ({ arm, exitCode: 0, launchFailed: false })) };
  const children = Object.fromEntries(["old", "new"].map(arm => [arm, { arm, exitCode: 0, launchFailed: false, childExitObserved: true, closedAt: date }]));
  assertClosed(execution, children);
  for (const change of [e => e.allChildrenClosed = false, e => e.results.pop(), e => e.sourceAndRuntimeVerified = false, e => e.results[1].exitCode = null]) { const e = structuredClone(execution); change(e); assert.throws(() => assertClosed(e, children)); }
  assert.throws(() => assertClosed(execution, { old: children.old }));
});
test("pure fingerprint recomputation matches all 23 historical original units", () => { for (const unit of corpus.units) assert.equal(reviewFingerprint(unit.canonicalProof, unit.canonicalProof.claims[0], OLD_POLICY), unit.fingerprintAtArchive); });
test("new body follows the frozen author key position without changing registered JSON values", () => {
  const group = corpus.groups.find(indices => expectedModelInput(corpus, indices, "new").units.some(u => u.sourceContext.author !== undefined));
  assert.ok(group);
  const registered = expectedModelInput(corpus, group, "new"), input = JSON.parse(frozenRequestBody(corpus, group, "new", "fixture").messages[1].content);
  assert.deepEqual(input, registered);
  assert.notEqual(JSON.stringify(input), JSON.stringify(registered));
  const context = input.units.find(u => u.sourceContext.author !== undefined).sourceContext;
  assert.equal(Object.keys(context).indexOf("author"), Object.keys(context).indexOf("kind") + 1);
});

test("optional frozen-runtime integration: actual semantic and model modules reach mocked SDK with exact 40 body hashes", { skip: !existsSync(path.join(folderFor(BATCH), "manifest.json")) }, async () => {
  // Read-only integration, separately labelled: no historical outputs or live DBs are loaded.
  // In-memory TS translation executes frozen modules; provider/DB imports are replaced before evaluation.
  const folder = folderFor(BATCH), manifest = JSON.parse(await readFile(path.join(folder, "manifest.json"), "utf8")), require = createRequire(import.meta.url);
  const allowedModules = new Set([MODULE, "src/lib/research/v3/types.ts", "src/lib/research/model.ts", "src/lib/research/model-field-repair.ts"]);
  for (const arm of ["old", "new"]) {
    const runtime = path.join(folder, "runtime", arm), modules = new Map(), requests = [];
    const load = relative => {
      assert.ok(allowedModules.has(relative), "No unexpected runtime module may execute");
      if (modules.has(relative)) return modules.get(relative).exports;
      const source = readFileSync(path.join(runtime, relative), "utf8"); assert.equal(sha(source), manifest.runtimeFiles[arm][relative]);
      const moduleRecord = { exports: {} }; modules.set(relative, moduleRecord);
      const localRequire = name => {
        if (name === "@/lib/ai/provider") return { getAiClient: async () => ({ model: TARGET.gatewayDeclaredModel, label: TARGET.adapterModelLabel, client: { chat: { completions: { create: async body => {
          requests.push(structuredClone(body)); const input = JSON.parse(body.messages[1].content);
          return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ reviews: input.units.map(u => ({ unitRef: u.unitRef, audienceFit: "uncertain", grounding: "qualified", role: "context", groundedStatement: "Offline synthetic output, not semantic acceptance", reason: "Offline transport contract", limitations: [] })) }) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
        } } } } }) };
        if (name === "@/lib/db") return { prisma: { researchUsage: { create: async () => { throw Error("DB writes forbidden by offline contract"); } } } };
        if (["node:crypto", "node:async_hooks", "openai", "zod"].includes(name)) return require(name);
        assert.ok(name.startsWith("."), "No unexpected package or network import");
        return load(path.posix.normalize(path.posix.join(path.posix.dirname(relative), `${name}.ts`)));
      };
      const javascript = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
      runInThisContext(`(function(require,module,exports){${javascript}\n})`, { filename: path.join(runtime, relative) })(localRequire, moduleRecord, moduleRecord.exports);
      return moduleRecord.exports;
    };
    const semantic = load(MODULE); let claims = structuredClone(corpus.input.claims);
    for (const group of corpus.groups) {
      assert.deepEqual(semantic.selectSemanticReviewBatch({ ...corpus.input, claims }).map(u => u.claimIndex), group);
      claims = (await semantic.reviewClaimBatch({ ...corpus.input, claims, userId: "offline-fixture" })).claims;
      const actual = requests.at(-1), expected = frozenRequestBody(corpus, group, arm, actual.messages[0].content);
      assert.equal(sha(JSON.stringify(actual)), sha(JSON.stringify(expected)));
    }
    assert.equal(requests.length, 20);
  }
});
test("schema registry refuses unsupported mappings, malformed declarations and missing required models", () => {
  const source = registeredTables.map(name => `model ${name} {\n}`).join("\n");
  assert.deepEqual(schemaTables(source), registeredTables);
  for (const text of [source + '\n@@map("other")', source.replace("model User {", "model User-x {"), source.replace("model User {", "model Other {"), source + "\nmodel Extra { invalid-inline }"]) assert.throws(() => schemaTables(text));
});
test("all frozen application tables are required and unknown tables are rejected", () => {
  validateTableInventory([...tableNames, "sqlite_sequence", "_prisma_migrations"], registeredTables);
  assert.throws(() => validateTableInventory([...tableNames, "UnexpectedMemory"], registeredTables));
  assert.throws(() => validateTableInventory(tableNames.filter(name => name !== "ResearchGapV3"), registeredTables));
});
test("complete known-regression engineering data is verified without semantic acceptance", () => { const result = validateArmData(bundle()); assert.equal(result.reviewedUnits, 23); assert.equal(result.usage.calls, 20); assert.equal(result.semanticAcceptance, false); assert.equal(result.usage.estimatedCostUsd, null); });
test("new policy has its own fingerprints and identical original claim scope", () => { const result = validateArmData(bundle("new")); assert.equal(result.policy, POLICY); assert.equal(result.reviewedUnits, 23); });
test("schema repair and failed calls remain in accounting and do not double count returned usage", () => { const data = bundle("old", { repair: true }), result = validateArmData(data); assert.equal(result.usage.calls, 21); assert.equal(result.usage.failedCalls, 1); assert.equal(result.structureRepairRequests, 1); });
test("closed failed arm is truthfully partial, unknown price even for zero-token request", () => { const result = validateArmData(bundle("old", { failure: true })); assert.equal(result.status, "failed_not_accepted"); assert.equal(result.groupsCompleted, 3); assert.ok(result.pendingUnits > 0); assert.equal(result.usage.failedCalls, 1); assert.equal(result.usage.estimatedCostUsd, null); });

for (const [name, mutate] of [
  ["owner", b => b.database.users[0].id = "another-owner"], ["credentials", b => b.database.credentialRows = 1], ["plan", b => b.database.runs[0].objective = "another objective"], ["product completion", b => b.database.runs[0].status = "completed"], ["background", b => b.database.runs[0].serverAdvance = 1], ["extra research write", b => b.database.emptyCounts = { ...b.database.emptyCounts, ResearchEvaluation: 1 }],
  ["gap write", b => b.database.emptyCounts.ResearchGapV3 = 1], ["checkpoint write", b => b.database.emptyCounts.CollectionCheckpointV3 = 1], ["memory usage write", b => b.database.emptyCounts.ResearchMemoryUsage = 1], ["FTS content write", b => b.database.emptyCounts.ResearchMemoryFts_content = 1], ["unknown table", b => b.database.tableNames.push("UnexpectedMemory")], ["omitted table count", b => delete b.database.emptyCounts.AgentDecision],
  ["usage artifact", b => b.usage[0].totalTokens++], ["usage purpose", b => { b.usage[0].purpose = "research_v3_evaluation"; b.database.usage[0].purpose = "research_v3_evaluation"; }], ["usage model", b => { b.usage[0].model = "another"; b.database.usage[0].model = "another"; }], ["free-price claim", b => { b.usage[0].estimatedCostUsd = 0; b.database.usage[0].estimatedCostUsd = 0; }],
  ["request hash", b => b.requests[0].registeredInputSha256 = sha("wrong")], ["initial body", b => b.requests[0].actualRequestSha256 = sha("wrong body")], ["guard scope", b => b.guards[0].groupNumber = 99], ["attempt omission", b => b.attempts.pop()], ["group partition", b => b.groups[1].result.usage = b.groups[0].result.usage], ["group order", b => b.groups.reverse()],
  ["original statement", b => b.claims[0].statement = "Edited original"], ["policy reuse", b => b.claims[0].semanticReview.policyRevision = POLICY], ["fingerprint", b => b.claims[0].semanticReview.fingerprint = sha("wrong")], ["claim summary", b => b.summary.audits[0].reason = "other"], ["false completion", b => b.metrics.pendingUnits = 1], ["exit-only pass", b => b.metrics.groupsCompleted = 0],
]) test(`rejects altered ${name}`, () => { const b = structuredClone(bundle()); mutate(b); assert.throws(() => validateArmData(b)); });

test("closure hashes include all files and reject traversal, extras and missing content", () => {
  const files = { "metrics.json": sha("metrics"), "research.db": sha("db") }, closure = { integrityVerified: true, semanticAcceptance: false, closureFailures: [], files }, actual = { ...files, "arm-closure.json": sha("closure"), "child-closed.json": sha("closed") };
  assertClosureFiles(closure, actual); assert.throws(() => assertClosureFiles(closure, { ...actual, "research.db": sha("changed") })); assert.throws(() => assertClosureFiles(closure, { ...actual, extra: sha("extra") })); assert.throws(() => assertClosureFiles({ ...closure, files: { "../escape": sha("x") } }, actual)); assert.throws(() => assertClosureFiles({ ...closure, integrityVerified: false }, actual));
});
test("cross-arm usage IDs never count twice", () => { const old = validateArmData(bundle()), next = validateArmData(bundle("new")); assertDisjointUsage([old, next]); next.usageIds[0] = old.usageIds[0]; assert.throws(() => assertDisjointUsage([old, next])); });
test("SQLite inspection uses read-only connection and normalizes stored dates without reading credentials", async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "fidelity-verifier-db-")), file = path.join(folder, "probe.db"), b = bundle();
  try {
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE User(id TEXT,llmProvider TEXT,llmApiKey TEXT,llmBaseUrl TEXT,llmModel TEXT,tavilyApiKey TEXT,firecrawlApiKey TEXT,githubToken TEXT); CREATE TABLE Project(id TEXT,userId TEXT,ideaDescription TEXT); CREATE TABLE ValidationRun(id TEXT,projectId TEXT,objective TEXT,engineVersion INTEGER,serverAdvance INTEGER,status TEXT,currentStage TEXT,researchState TEXT,leaseToken TEXT,leaseUntil INTEGER); CREATE TABLE ResearchUsage(id TEXT,runId TEXT,revision INTEGER,purpose TEXT,model TEXT,inputTokens INTEGER,outputTokens INTEGER,totalTokens INTEGER,durationMs INTEGER,estimatedCostUsd REAL,status TEXT,createdAt INTEGER);");
    for (const table of registeredTables.filter(name => !["User", "Project", "ValidationRun", "ResearchUsage"].includes(name))) db.exec(`CREATE TABLE ${table}(id TEXT)`);
    db.exec("CREATE VIRTUAL TABLE ResearchMemoryFts USING fts5(versionId UNINDEXED, tokens, tokenize='unicode61')");
    db.prepare("INSERT INTO User(id) VALUES(?)").run(owner); db.prepare("INSERT INTO Project VALUES(?,?,?)").run(...Object.values(b.database.projects[0])); db.prepare("INSERT INTO ValidationRun VALUES(?,?,?,?,?,?,?,?,?,?)").run(...Object.values(b.database.runs[0]));
    const statement = db.prepare("INSERT INTO ResearchUsage VALUES(?,?,?,?,?,?,?,?,?,?,?,?)"); for (const row of b.usage) statement.run(...Object.values({ ...row, createdAt: Date.parse(row.createdAt) })); db.close();
    const before = sha(await readFile(file)), snapshot = readArmDatabase(file, registeredTables); validateDatabase(snapshot, "old", corpus, registeredTables); assert.deepEqual([...snapshot.usage].sort((a, b) => a.id.localeCompare(b.id)), [...b.usage].sort((a, b) => a.id.localeCompare(b.id))); assert.equal(sha(await readFile(file)), before);
    for (const table of ["ResearchGapV3", "CollectionCheckpointV3", "ResearchMemoryUsage"]) {
      const writer = new DatabaseSync(file); writer.exec(`INSERT INTO ${table}(id) VALUES('fixture')`); writer.close();
      const altered = sha(await readFile(file)); assert.throws(() => validateDatabase(readArmDatabase(file, registeredTables), "old", corpus, registeredTables)); assert.equal(sha(await readFile(file)), altered);
    }
    const writer = new DatabaseSync(file); writer.exec("CREATE TABLE UnexpectedMemory(id TEXT)"); writer.close(); assert.throws(() => readArmDatabase(file, registeredTables));
  } finally { await rm(folder, { recursive: true, force: true }); }
});
test("unverified reports cannot write; verified output is exclusive and never claims semantic pass", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "fidelity-verifier-summary-"));
  try {
    await assert.rejects(writeVerifiedSummary({ integrityVerified: false }, directory));
    const arms = [validateArmData(bundle()), validateArmData(bundle("new"))], report = { batch: BATCH, integrityVerified: true, semanticAcceptance: false, checks: { bothChildrenClosed: true }, status: "both_policies_completed_pending_independent_semantic_review", corpus: { logicalGroupsPerPolicy: 20 }, arms, totalRecordedUsage: { calls: 40, totalTokens: 600, estimatedCostUsd: null } };
    const result = await writeVerifiedSummary(report, directory), original = await readFile(result.json, "utf8"); await assert.rejects(writeVerifiedSummary(report, directory)); assert.equal(await readFile(result.json, "utf8"), original); assert.match(renderSummary(report), /不是语义通过/); assert.match(renderSummary(report), /零 tokens 不等于免费/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
