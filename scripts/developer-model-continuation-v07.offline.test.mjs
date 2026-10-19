/** Offline only: no dotenv, provider, fetch or continuation launch. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { developerTarget, assertFreeSpace, assertDeveloperSource, assertParentBinding, assertSavedReviews, assertControllerSelection, protocolDiagnostics, assertAdditionalModels, partitionDeveloperUsage, aggregateUsage, readDeveloperSource, readReviewInput, readReviewRows, readSnapshot, SAVED_REVIEWS, MIN_FREE_BYTES, PARENT_DATABASE_SHA, home, sha, fileHash, SOURCE_SHA, SNAPSHOT_BATCH } from "./developer-model-continuation-v07.mjs";
import { VersionedReviewAudit, unitKey } from "./versioned-review-audit-v07.mjs";
import { verifyAuditLedger } from "./summarize-versioned-repair-v07.mjs";

test("explicit target rejects old model, arbitrary model and alternate endpoint", () => {
  assert.equal(developerTarget("https://sytokens.cn/v1", "gpt-5.5").adapterModelLabel, "openai/gpt-5.5");
  for (const model of ["deepseek-v4-1-flash", "gpt-5.4", "", undefined]) assert.throws(() => developerTarget("https://sytokens.cn/v1", model));
  assert.throws(() => developerTarget("https://api.openai.com/v1", "gpt-5.5"));
});
test("one GiB filesystem safety threshold is exact, not an API budget", () => {
  assert.throws(() => assertFreeSpace(BigInt(MIN_FREE_BYTES) - 1n), /INSUFFICIENT_DISK/);
  assert.throws(() => assertFreeSpace(MIN_FREE_BYTES), /INSUFFICIENT_DISK/);
  assert.equal(assertFreeSpace(BigInt(MIN_FREE_BYTES)).minimumBytes, MIN_FREE_BYTES);
  assert.match(assertFreeSpace(5n * BigInt(MIN_FREE_BYTES)).purpose, /not research/);
});
function fakeSource() {
  return { hashes: { database: PARENT_DATABASE_SHA }, target: { endpoint: "https://sytokens.cn/v1", gatewayDeclaredModel: "deepseek-v4-1-flash" }, checkpoint: { run: { status: "failed", stage: "analyzing", round: 1, revision: 1, engineVersion: 3, serverAdvance: 0, leaseToken: null, leaseUntil: null, purged: false }, counts: { ResearchEvidence: 189, ResearchClaimV3: 1168, ResearchProcessedEvidenceV3: 524, ResearchUsage: 596, ResearchSnapshot: 0, ResearchEvaluation: 0 }, retainedReviews: Array.from({ length: SAVED_REVIEWS }, () => ({ model: "openai/deepseek-v4-1-flash" })), approvedPlans: 1, taskStatuses: { completed: 98, failed: 1 } } };
}
test("developer source rejects database/target/count/scope drift", () => {
  assert.doesNotThrow(() => assertDeveloperSource(fakeSource()));
  for (const change of [s => s.hashes.database = "changed", s => s.target.gatewayDeclaredModel = "gpt-5.5", s => s.checkpoint.counts.ResearchUsage++, s => s.checkpoint.counts.ResearchSnapshot++, s => s.checkpoint.retainedReviews.pop(), s => s.checkpoint.approvedPlans = 0, s => s.checkpoint.taskStatuses.pending = 1]) {
    const source = fakeSource(); change(source); assert.throws(() => assertDeveloperSource(source));
  }
});
test("developer source rejects active leases and nonterminal controls", () => {
  for (const [key, value] of [["leaseToken", "other-owner"], ["leaseUntil", 1], ["status", "running"], ["stage", "evaluating"], ["revision", 2], ["round", 2], ["serverAdvance", 1], ["purged", true]]) {
    const source = fakeSource(); source.checkpoint.run[key] = value; assert.throws(() => assertDeveloperSource(source), /NOT_QUIESCENT/);
  }
});
test("manifest binds run ID, original target and every source hash to the parent", () => {
  const source = fakeSource(); source.checkpoint.run.id = "fixed-developer-run";
  const manifest = { runId: source.checkpoint.run.id, directory: "developer-engine3", parentTarget: structuredClone(source.target), sourceHashes: structuredClone(source.hashes) };
  assert.doesNotThrow(() => assertParentBinding(manifest, source));
  for (const mutate of [m => m.runId = "other-run", m => m.directory = "other-engine3", m => m.parentTarget.gatewayDeclaredModel = "gpt-5.5", m => m.sourceHashes.database = "changed", m => m.sourceHashes.extra = "not-source"]) {
    const changed = structuredClone(manifest); mutate(changed); assert.throws(() => assertParentBinding(changed, source), /PARENT_BINDING_MISMATCH/);
  }
});
function cacheFixture() {
  const units = Array.from({ length: SAVED_REVIEWS }, (_, index) => ({ claim: { id: `c${index}` }, citationIndex: 0, review: { model: "openai/deepseek-v4-1-flash", reason: `unchanged-${index}` } }));
  const pending = { claim: { id: "pending" }, citationIndex: 0 };
  return { checkpoint: { retainedReviews: units.map(u => ({ claimId: u.claim.id, citationIndex: 0, hash: sha(JSON.stringify(u.review)) })) }, units, pending };
}
test("all 1208 original hashes and pending-only selection are required", () => {
  const fixture = cacheFixture(), semantic = { semanticReviewUnits: () => [...fixture.units, fixture.pending], selectSemanticReviewBatch: () => [fixture.pending] };
  assert.equal(assertSavedReviews(fixture.checkpoint, {}, semantic).validUnits, SAVED_REVIEWS);
  fixture.units[0].review.reason = "new"; assert.throws(() => assertSavedReviews(fixture.checkpoint, {}, semantic), /HASH_MISMATCH/);
});
test("stored-unit reselection and malformed cached units fail closed", () => {
  const fixture = cacheFixture();
  assert.throws(() => assertSavedReviews(fixture.checkpoint, {}, { semanticReviewUnits: () => fixture.units, selectSemanticReviewBatch: () => [fixture.units[0]] }), /RESELECTED/);
  assert.throws(() => assertSavedReviews(fixture.checkpoint, {}, { semanticReviewUnits: () => fixture.units.slice(1), selectSemanticReviewBatch: () => [fixture.pending] }), /COUNT_MISMATCH/);
  assert.throws(() => assertSavedReviews(fixture.checkpoint, {}, { semanticReviewUnits: () => [...fixture.units, { ...fixture.units[0], claim: { id: "extra" } }], selectSemanticReviewBatch: () => [fixture.pending] }), /COUNT_MISMATCH/);
});
const usage = (id, model = "openai/deepseek-v4-1-flash") => ({ id, model, inputTokens: 10, outputTokens: 2, totalTokens: 12, durationMs: 34, estimatedCostUsd: null });
test("historical usage remains byte-identical and never counted as new", () => {
  const before = [usage("old")], after = [...before, usage("new", "openai/gpt-5.5")], result = partitionDeveloperUsage(before, after);
  assert.deepEqual(result.historical, before); assert.equal(result.additional.length, 1);
  assert.deepEqual(aggregateUsage(result.additional), { calls: 1, modelCalls: 1, toolCalls: 0, inputTokens: 10, outputTokens: 2, totalTokens: 12, durationMs: 34, estimatedCostUsd: null, unpricedCalls: 1 });
  assert.throws(() => partitionDeveloperUsage(before, [{ ...before[0], model: "openai/gpt-5.5" }]), /HISTORICAL_USAGE_CHANGED/);
  assert.throws(() => partitionDeveloperUsage(before, []), /HISTORICAL_USAGE_CHANGED/);
  assert.throws(() => partitionDeveloperUsage(before, [before[0], before[0]]), /HISTORICAL_USAGE_CHANGED/);
});
test("new model usage cannot silently fall back to historical provider or another gateway model", () => {
  assert.doesNotThrow(() => assertAdditionalModels([usage("new", "openai/gpt-5.5"), usage("source", "source/v2ex")]));
  for (const label of ["openai/deepseek-v4-1-flash", "deepseek/deepseek-chat", "openai/gpt-5.4", "source/", "source/private url", undefined]) assert.throws(() => assertAdditionalModels([usage("wrong", label)]), /MODEL_MISMATCH/);
  assert.throws(() => partitionDeveloperUsage([usage("old")], [usage("old"), usage("new", "openai/deepseek-v4-1-flash")]), /MODEL_MISMATCH/);
});
test("createdAt ties and evidence insertion order never receive a hidden ID sort", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE ValidationRun(id TEXT,researchState TEXT); CREATE TABLE ResearchPlan(runId TEXT,revision INTEGER,version INTEGER,data TEXT); CREATE TABLE ResearchEvidence(id TEXT,runId TEXT,revision INTEGER,data TEXT); CREATE TABLE ResearchClaimV3(id TEXT,runId TEXT,revision INTEGER,createdAt INTEGER,data TEXT);");
    db.prepare("INSERT INTO ValidationRun VALUES (?,?)").run("run", JSON.stringify({ revision: 1 }));
    db.prepare("INSERT INTO ResearchPlan VALUES (?,?,?,?)").run("run", 1, 1, "{}");
    for (const id of ["z-before", "a-after"]) {
      db.prepare("INSERT INTO ResearchEvidence VALUES (?,?,?,?)").run(id, "run", 1, "{}");
      db.prepare("INSERT INTO ResearchClaimV3 VALUES (?,?,?,?,?)").run(id, "run", 1, 100, "{}");
    }
    const stored = readReviewRows(db);
    assert.deepEqual(stored.claims.map(c => c.id), ["z-before", "a-after"]);
    assert.deepEqual(stored.evidenceRows.map(e => e.id), ["z-before", "a-after"]);
    assert.deepEqual(db.prepare("SELECT id FROM ResearchClaimV3 ORDER BY createdAt,id").all().map(r => r.id), ["a-after", "z-before"]);
  } finally { db.close(); }
});
test("actual-controller comparison rejects order drift before dispatch", () => {
  const a = { claims: [{ id: "z" }, { id: "a" }] }, b = { claims: [{ id: "a" }, { id: "z" }] };
  const semantic = { selectSemanticReviewBatch: input => [{ claim: input.claims[0], citationIndex: 0, fingerprint: "same" }] };
  assert.doesNotThrow(() => assertControllerSelection(a, structuredClone(a), semantic));
  assert.throws(() => assertControllerSelection(a, b, semantic), /INPUT_ORDER_MISMATCH/);
});
test("schema diagnostics retain only closed safe metadata", () => {
  const result = protocolDiagnostics("secret-prefix Diagnostics: " + JSON.stringify({ secret: "secret-value", attempts: [{ finishReason: "stop", failureKind: "schema", outputTokens: 3, outputCharacters: 10, issues: [{ code: "too_big", path: ["reviews", 0, "reason"], message: "secret-message", constraints: { maximum: 600 } }, { code: "secret-code", path: ["secret-field"] }] }] }));
  assert.deepEqual(result.attempts[0].issues[0], { code: "too_big", path: ["reviews", 0, "reason"], maximum: 600 });
  assert.ok(!JSON.stringify(result).includes("secret"));
  assert.equal(protocolDiagnostics("raw sdk error"), null);
});

// In-memory TypeScript transpilation loads exactly the frozen pure functions. The
// researchJson dependency throws unconditionally; no provider module is imported.
const native = createRequire(import.meta.url), ts = native("typescript");
function loadPure(file, dependencies = {}) {
  const compiled = { exports: {} }, code = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function("module", "exports", "require", code)(compiled, compiled.exports, name => {
    if (name in dependencies) return dependencies[name];
    if (["node:crypto", "zod"].includes(name)) return native(name);
    throw Error("OFFLINE_UNREGISTERED_DEPENDENCY");
  });
  return compiled.exports;
}
const snapshotRoot = path.join(home, SNAPSHOT_BATCH, "snapshot"), sourcePath = file => path.join(snapshotRoot, "src/lib/research", file);
const evidence = loadPure(sourcePath("evidence.ts"));
const semantic = loadPure(sourcePath("v3/semantic-review.ts"), { "./types": loadPure(sourcePath("v3/types.ts")), "../model": { researchJson() { throw Error("OFFLINE_MODEL_CALL_FORBIDDEN"); } } });
let actual;
async function actualFixture() {
  if (!actual) {
    const source = await readDeveloperSource(), stored = readReviewInput(source.database);
    actual = { source, input: { ...stored, evidence: evidence.readEvidence(stored.evidenceRows) } };
  }
  return actual;
}
test("real frozen developer input retains 1208 valid reviews with 1249 pending", async () => {
  const { source, input } = await actualFixture(), check = assertSavedReviews(source.checkpoint, input, semantic);
  assert.deepEqual(check, { storedUnits: 1208, validUnits: 1208, eligibleUnits: 2457, pendingUnits: 1249, nextBatchUnits: 8, originalReviewsReusedWithoutRelabeling: true });
  assert.equal(await fileHash(source.database), PARENT_DATABASE_SHA);
});
test("real fixed snapshot reference and owner/privacy/lineage checks pass read-only", async () => {
  const snapshot = await readSnapshot(), { source } = await actualFixture();
  assert.equal(snapshot.sourceSha256, SOURCE_SHA);
  assert.equal(snapshot.snapshotRoot, snapshotRoot);
  assert.equal(source.checkpoint.run.leaseToken, null);
  assert.equal(source.checkpoint.run.leaseUntil, null);
  assert.equal(source.checkpoint.counts.ResearchUsage, 596);
});
test("a real saved claim seeds write-once canonical audits without changing model/time", async () => {
  const { input, source } = await actualFixture(), first = semantic.semanticReviewUnits(input).find(u => u.review);
  const single = { ...input, claims: [first.claim] }, before = JSON.stringify(single), units = semantic.semanticReviewUnits(single).filter(u => u.review);
  const temp = await mkdtemp(path.join(tmpdir(), "n2c-developer-audit-test-")), directory = path.join(temp, "review-audits");
  try {
    const audit = new VersionedReviewAudit(directory, semantic, { batch: "offline-test", caseId: "developer", sourceHashes: source.hashes });
    const seeded = await audit.seed(single, single);
    assert.equal(seeded.archivedReviewUnits, units.length); assert.equal(seeded.pendingInvalidations, 0);
    assert.equal(JSON.stringify(single), before);
    const closure = await audit.close(); assert.equal(closure.integrityVerified, true);
    const index = JSON.parse(await readFile(path.join(directory, "audit-index.json"), "utf8"));
    for (const unit of units) {
      const record = index.latest.find(r => r.key === unitKey(unit)), event = JSON.parse(await readFile(path.join(directory, record.archive.file), "utf8"));
      assert.deepEqual(event.review, unit.review); assert.equal(event.origin, "source-current-valid");
      assert.equal(event.review.model, "openai/deepseek-v4-1-flash");
    }
    const reviews = units.map(unit => ({ claimId: unit.claim.id, citationIndex: unit.citationIndex, hash: sha(JSON.stringify(unit.review)), model: unit.review.model }));
    const options = { lineage: audit.lineage, closure, initialReviews: reviews, finalReviews: reviews, expectedSummary: seeded };
    const verified = await verifyAuditLedger(directory, options);
    assert.equal(verified.allArchiveHashesVerified, true); assert.equal(verified.lineageVerified, true); assert.equal(verified.activeReviewsVerified, true);
    await assert.rejects(verifyAuditLedger(directory, { ...options, finalReviews: [{ ...reviews[0], hash: "changed" }] }), /does not match its latest archive/);
    await assert.rejects(verifyAuditLedger(directory, { ...options, initialReviews: [{ ...reviews[0], hash: "missing-old-review" }] }), /absent from immutable archives/);
    assert.equal(await fileHash(source.database), PARENT_DATABASE_SHA);
  } finally {
    // Only the mkdtemp directory just created by this test can be removed.
    assert.equal(path.dirname(temp), tmpdir()); assert.ok(path.basename(temp).startsWith("n2c-developer-audit-test-"));
    await rm(temp, { recursive: true });
  }
});
