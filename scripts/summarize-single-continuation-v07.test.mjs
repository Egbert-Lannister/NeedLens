/** Offline fixtures only. No real batch, API, database, or research writes. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BATCHES, validateScope, snapshotSummary, validateTerminal, accountUsage, validateDeveloperSeed, assertWritableSummary, renderSingleSummary, writeSummaryFiles, main } from "./summarize-single-continuation-v07.mjs";
import { aggregateUsage, SAVED_REVIEWS } from "./developer-model-continuation-v07.mjs";
import { partitionUsage } from "./summarize-provider-continuation-v07.mjs";

const batch = "developer-model-continuation-20261003-r1", fieldBatch = "field-repair-continuation-20261003-r1", selectionBatch = "selection-protocol-continuation-20261003-r1", hash = "a".repeat(64);
const tables = ["ResearchUsage", "ResearchPlan", "ResearchEvidence", "ResearchProcessedEvidenceV3", "ResearchSnapshot", "ResearchEvaluation"];
async function cleanup(directory) {
  const resolved = path.resolve(directory);
  assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
  assert.ok(path.basename(resolved).startsWith("n2c-single-summary-"));
  await rm(resolved, { recursive: true, force: true });
}
const usage = (id, model = "openai/gpt-5.5", tokens = 10) => ({ id, model, inputTokens: tokens, outputTokens: 0, totalTokens: tokens, estimatedCostUsd: null, durationMs: 200, status: "success" });
function fixture(name = batch) {
  const contract = BATCHES[name], initial = { run: { id: "run", projectId: "project", status: "failed", stage: "evaluating", engineVersion: 3, revision: 1, serverAdvance: 0, leaseToken: null, leaseUntil: null, purged: false }, hashes: Object.fromEntries(tables.map(t => [t, [{ id: "old", hash }]])), retainedReviews: [], usage: [usage("old", "openai/deepseek-v4-1-flash", 100)] };
  const final = structuredClone(initial); final.run.status = "completed"; final.run.stage = "complete"; final.usage.push(usage("new"));
  const manifest = { batch: name, ...contract, directory: `${contract.caseId}-engine3`, runId: "run", timeoutMs: 300000, target: { adapterModelLabel: "openai/gpt-5.5", gatewayDeclaredModel: "gpt-5.5", endpoint: "https://sytokens.cn/v1" }, sourceHashes: { database: hash }, parentTarget: { gatewayDeclaredModel: "deepseek-v4-1-flash" }, snapshot: { sourceSha256: hash, semanticModuleSha256: hash }, sourceSha256: hash, semanticModuleSha256: hash, semanticPolicy: "policy" };
  const metrics = { caseId: contract.caseId, kind: contract.kind, status: "completed_pending_semantic_review", stage: "complete", runStatus: "completed", sourceHashes: manifest.sourceHashes, model: "openai/gpt-5.5", gatewayDeclaredModel: "gpt-5.5", timeoutMs: 300000, sharedDependenciesNotIndependent: true, finalDatabaseSha256: hash, failure: null, integrityFailure: null, frozenSourceSha256: hash, semanticModuleSha256: hash, parentTarget: manifest.parentTarget, fairSameConfigurationComparison: false, integrity: { parentVerified: true, runtimeVerified: true, accountingValid: true, additionalUsageModelsVerified: true }, sourceSha256: hash, semanticPolicy: "policy", semanticAcceptance: false, seedApiCalls: 0,
    historicalUsage: aggregateUsage(initial.usage), newUsage: aggregateUsage([final.usage[1]]) };
  if (contract.kind === BATCHES[fieldBatch].kind) { const split = partitionUsage(initial.usage, final.usage); metrics.historicalUsage = split.historical; metrics.newUsage = split.new; }
  return { manifest, initial, final, metrics, child: { caseId: contract.caseId, exitCode: 0 }, source: { checkpoint: structuredClone(initial) } };
}
function writable() {
  const f = fixture(), accounting = accountUsage(f.manifest, f.initial, f.final, f.metrics, [f.final.usage[1]]);
  return { batch, caseId: "developer", status: "terminal_verified_accounting", outcome: "failed_not_accepted", terminal: true, accepted: false, childExitCode: 1, stage: "evaluating", round: 3,
    integrity: Object.fromEntries(["manifestVerified", "closedChildVerified", "runtimeAndParentsVerified", "originalAndFinalHistoryVerified", "finalDatabaseVerified", "retainedReviewProofVerified", "usageIdPartitionVerified", "artifactHashesVerified"].map(k => [k, true])),
    audit: { allArchiveHashesVerified: true, lineageVerified: true, activeReviewsVerified: true }, accounting,
    runtime: { sourceSha256: hash }, gateway: { adapterModelLabel: "openai/gpt-5.5" }, retainedReviewProof: { initialStoredUnits: 1208, finalStoredUnits: 1400 }, report: { reportPresent: false }, failure: { code: "RESEARCH_STAGE_FAILED" } };
}

test("only registered single-case batches and exactly one matching child are accepted", () => {
  for (const name of [batch, fieldBatch, selectionBatch]) { const f = fixture(name); assert.doesNotThrow(() => validateScope(name, f.manifest, { kind: f.manifest.kind, results: [f.child] })); }
  const f = fixture();
  for (const mutate of [m => { m.batch = "other"; }, m => { m.caseId = "consumer"; }, m => { m.directory = "../outside"; }, m => { m.sourceBatch = "other"; }]) { const m = structuredClone(f.manifest); mutate(m); assert.throws(() => validateScope(batch, m), /SCOPE/); }
  assert.throws(() => validateScope("__proto__", f.manifest), /SCOPE/);
  assert.throws(() => validateScope(batch, f.manifest, { kind: f.manifest.kind, results: [f.child, f.child] }), /CHILD_SCOPE/);
});
test("even terminal-looking snapshots remain unverified and unwritable", () => {
  const f = fixture(), snapshot = snapshotSummary(batch, f.manifest, { kind: f.manifest.kind, results: [f.child] }, f.metrics, null);
  assert.equal(snapshot.status, "snapshot_unverified"); assert.equal(snapshot.terminal, false); assert.equal(snapshot.integrityVerified, false); assert.equal(snapshot.accepted, false); assert.equal(snapshot.childClosed, true);
  assert.equal(snapshot.reportedNewUsage.estimatedCostUsd, null); assert.throws(() => assertWritableSummary(snapshot), /NOT_WRITABLE/);
});
test("missing active usage stays unknown; snapshot exposes no arbitrary model text", () => {
  const f = fixture(), snapshot = snapshotSummary(batch, f.manifest, null, null, { caseId: "developer", kind: f.manifest.kind, stage: "analyzing", unknownPrivate: "private model content" });
  assert.equal(snapshot.childClosed, false); assert.equal(snapshot.reportedNewUsage, null); assert.equal(JSON.stringify(snapshot).includes("private model content"), false);
});
test("valid completed terminal fixtures pass for every registered batch", () => {
  for (const name of [batch, fieldBatch, selectionBatch]) assert.doesNotThrow(() => validateTerminal(fixture(name)));
});
test("selection protocol is a probe-full sibling, never a continuation of failed field-r1", () => {
  const f = fixture(selectionBatch);
  assert.equal(f.manifest.caseId, "consumer"); assert.equal(f.manifest.kind, BATCHES[fieldBatch].kind);
  assert.equal(f.manifest.sourceBatch, "probe-full-continuation-20261003-r1");
  assert.equal(f.manifest.sourceBatch, BATCHES[fieldBatch].sourceBatch);
  f.manifest.sourceBatch = fieldBatch;
  assert.throws(() => validateScope(selectionBatch, f.manifest), /UNREGISTERED_SCOPE/);
});
test("a valid failed run can be reported without claiming acceptance", () => {
  const f = fixture(); f.metrics.status = "failed_not_accepted"; f.metrics.failure = { code: "RESEARCH_STAGE_FAILED" }; f.final.run.status = "failed"; f.child.exitCode = 1;
  assert.doesNotThrow(() => validateTerminal(f)); assert.equal(writable().accepted, false);
});
for (const [name, mutate] of [
  ["open child", f => { f.child.exitCode = null; }],
  ["wrong child", f => { f.child.caseId = "consumer"; }],
  ["launch failure", f => { f.child.launchFailure = {}; }],
  ["completed child failed", f => { f.child.exitCode = 1; }],
  ["completion has failure", f => { f.metrics.failure = {}; }],
  ["failed outcome exit zero", f => { f.metrics.status = "failed_not_accepted"; }],
  ["completed status not saved", f => { f.final.run.status = "failed"; }],
  ["model mismatch", f => { f.metrics.model = "openai/other"; }],
  ["source hashes changed", f => { f.metrics.sourceHashes = {}; }],
  ["initial history changed", f => { f.initial.run.projectId = "other"; }],
  ["final immutable row changed", f => { f.final.hashes.ResearchEvidence[0].hash = "b".repeat(64); }],
  ["lease held", f => { f.final.run.leaseToken = "live"; }],
  ["server background active", f => { f.final.run.serverAdvance = 1; }],
  ["missing final hash", f => { f.metrics.finalDatabaseSha256 = null; }],
  ["unverified runtime", f => { f.metrics.integrity.runtimeVerified = false; }],
  ["worker integrity failure", f => { f.metrics.integrityFailure = {}; }],
]) test(`rejects terminal inconsistency: ${name}`, () => { const f = fixture(); mutate(f); assert.throws(() => validateTerminal(f)); });
test("field source/runtime/seed/acceptance labels remain mandatory", () => {
  for (const key of ["sourceSha256", "semanticModuleSha256", "semanticPolicy", "runStatus", "seedApiCalls", "semanticAcceptance"]) { const f = fixture(fieldBatch); f.metrics[key] = "wrong"; assert.throws(() => validateTerminal(f), /FIELD_RUNTIME/); }
});
test("retains every old field-run evaluation and allows only new evaluation IDs", () => {
  const f = fixture(fieldBatch); f.final.hashes.ResearchEvaluation.push({ id: "new-evaluation", hash: "b".repeat(64) });
  assert.doesNotThrow(() => validateTerminal(f));
  for (const mutate of [
    rows => { rows[0].hash = "c".repeat(64); },
    rows => { rows.splice(0, 1); },
    rows => { rows.push({ ...rows[0] }); },
  ]) { const changed = structuredClone(f); mutate(changed.final.hashes.ResearchEvaluation); assert.throws(() => validateTerminal(changed), /EVALUATION_HISTORY_CHANGED/); }
});
test("missing initial evaluation history cannot be represented as verified", () => {
  const f = fixture(fieldBatch); delete f.initial.hashes.ResearchEvaluation; delete f.source.checkpoint.hashes.ResearchEvaluation;
  assert.throws(() => validateTerminal(f), /EVALUATION_HISTORY_MISSING/);
});
test("ID accounting preserves same-model historical rows as historical", () => {
  const f = fixture(); f.initial.usage[0].model = "openai/gpt-5.5"; f.final.usage[0].model = "openai/gpt-5.5"; f.metrics.historicalUsage = aggregateUsage(f.initial.usage);
  const result = accountUsage(f.manifest, f.initial, f.final, f.metrics, [f.final.usage[1]]);
  assert.equal(result.historicalCopiedTotal.calls, 1); assert.equal(result.continuationAdditional.calls, 1); assert.equal(result.continuationAdditional.totalTokens, 10); assert.equal(result.seedApiCalls, 0);
  assert.notEqual(result.historicalCopiedTotal.usageIdsSha256, result.continuationAdditional.usageIdsSha256); assert.equal(result.historicalCopiedTotal.estimatedCostUsd, null);
});
test("zero observed tokens on new failed calls remain unknown cost, not zero", () => {
  const f = fixture(); f.final.usage[1] = { ...usage("new", "openai/gpt-5.5", 0), status: "failed" }; f.metrics.newUsage = aggregateUsage([f.final.usage[1]]);
  const result = accountUsage(f.manifest, f.initial, f.final, f.metrics, [f.final.usage[1]]);
  assert.equal(result.continuationAdditional.failedCalls, 1); assert.equal(result.continuationAdditional.estimatedCostUsd, null);
});
test("no new calls is a known zero call count, not an invented gateway price", () => {
  const f = fixture(); f.final.usage = structuredClone(f.initial.usage); f.metrics.newUsage = aggregateUsage([]);
  const result = accountUsage(f.manifest, f.initial, f.final, f.metrics, []); assert.equal(result.continuationAdditional.calls, 0); assert.equal(result.continuationAdditional.estimatedCostUsd, null);
});
for (const [name, mutate] of [
  ["changed historical row", f => { f.final.usage[0].totalTokens++; }],
  ["duplicate IDs", f => { f.final.usage[1].id = "old"; }],
  ["foreign new model", f => { f.final.usage[1].model = "openai/other"; }],
  ["wrong new total", f => { f.metrics.newUsage.totalTokens++; }],
  ["wrong old total", f => { f.metrics.historicalUsage.totalTokens++; }],
]) test(`rejects accounting corruption: ${name}`, () => { const f = fixture(); mutate(f); assert.throws(() => accountUsage(f.manifest, f.initial, f.final, f.metrics, [f.final.usage[1]])); });
test("new usage artifact must match every unseen-ID row", () => { const f = fixture(); assert.throws(() => accountUsage(f.manifest, f.initial, f.final, f.metrics, []), /NEW_USAGE_ARTIFACT/); });
test("all field-runner branches use its existing metric shape", () => {
  for (const name of [fieldBatch, selectionBatch]) { const f = fixture(name); assert.equal(accountUsage(f.manifest, f.initial, f.final, f.metrics, [f.final.usage[1]]).continuationAdditional.calls, 1); }
});
test("the failed sibling's 2 calls and 198146 tokens are neither inherited nor recounted by selection-r1", async () => {
  const failed = fixture(fieldBatch), selected = fixture(selectionBatch);
  const siblingRows = [usage("failed-field-call-1", "openai/gpt-5.5", 98912), usage("failed-field-call-2", "openai/gpt-5.5", 99234)];
  for (const row of siblingRows) row.status = "failed";
  failed.final.usage = [...failed.initial.usage, ...siblingRows];
  const split = partitionUsage(failed.initial.usage, failed.final.usage); failed.metrics.historicalUsage = split.historical; failed.metrics.newUsage = split.new;
  failed.final.run.status = "failed"; failed.metrics.status = "failed_not_accepted"; failed.metrics.runStatus = "failed"; failed.metrics.failure = { code: "RESEARCH_STAGE_FAILED" }; failed.child.exitCode = 1;
  validateTerminal(failed);
  const oldAccounting = accountUsage(failed.manifest, failed.initial, failed.final, failed.metrics, siblingRows);
  const newAccounting = accountUsage(selected.manifest, selected.initial, selected.final, selected.metrics, [selected.final.usage[1]]);
  assert.equal(oldAccounting.continuationAdditional.calls, 2); assert.equal(oldAccounting.continuationAdditional.totalTokens, 198146);
  assert.equal(newAccounting.historicalCopiedTotal.calls, 1); assert.equal(newAccounting.historicalCopiedTotal.totalTokens, 100);
  assert.equal(newAccounting.continuationAdditional.calls, 1); assert.equal(newAccounting.continuationAdditional.totalTokens, 10);
  assert.notEqual(newAccounting.historicalCopiedTotal.usageIdsSha256, oldAccounting.continuationAdditional.usageIdsSha256);
  const dir = await mkdtemp(path.join(os.tmpdir(), "n2c-single-summary-"));
  try {
    const oldSummary = { ...writable(), batch: fieldBatch, caseId: "consumer", accounting: oldAccounting };
    const oldFiles = await writeSummaryFiles(oldSummary, dir), oldJson = await readFile(oldFiles.json, "utf8"), oldMd = await readFile(oldFiles.markdown, "utf8");
    await writeSummaryFiles({ ...writable(), batch: selectionBatch, caseId: "consumer", accounting: newAccounting }, dir);
    assert.equal(await readFile(oldFiles.json, "utf8"), oldJson); assert.equal(await readFile(oldFiles.markdown, "utf8"), oldMd);
    assert.equal(JSON.parse(oldJson).accounting.continuationAdditional.totalTokens, 198146);
    assert.equal((await readdir(dir)).length, 4);
  } finally { await cleanup(dir); }
});
test("developer seed proof matches all saved units, count and original worker assertion", () => {
  const f = fixture(); f.manifest.savedReviews = SAVED_REVIEWS; f.initial.retainedReviews = Array.from({ length: SAVED_REVIEWS }, (_, n) => ({ claimId: `c${n}`, hash }));
  const validation = { storedUnits: SAVED_REVIEWS, validUnits: SAVED_REVIEWS, eligibleUnits: 2457, pendingUnits: 1249, nextBatchUnits: 12, originalReviewsReusedWithoutRelabeling: true };
  const proof = { validation, audit: { archivedReviewUnits: SAVED_REVIEWS, pendingInvalidations: 0, writeOnceAuditFiles: SAVED_REVIEWS } }; f.metrics.initialValidation = structuredClone(validation);
  assert.doesNotThrow(() => validateDeveloperSeed(f.manifest, f.initial, f.metrics, proof));
  for (const key of ["validUnits", "pendingUnits", "nextBatchUnits"]) { const changed = structuredClone(proof); changed.validation[key] = -1; assert.throws(() => validateDeveloperSeed(f.manifest, f.initial, f.metrics, changed)); }
  const changed = structuredClone(proof); changed.audit.pendingInvalidations = 1; assert.throws(() => validateDeveloperSeed(f.manifest, f.initial, f.metrics, changed), /SEED_COUNT/);
});
test("each independent integrity flag and each ledger proof is required to write", () => {
  const valid = writable(); assert.doesNotThrow(() => assertWritableSummary(valid));
  for (const key of Object.keys(valid.integrity)) { const s = structuredClone(valid); s.integrity[key] = false; assert.throws(() => assertWritableSummary(s), /NOT_WRITABLE/); }
  for (const key of Object.keys(valid.audit)) { const s = structuredClone(valid); s.audit[key] = false; assert.throws(() => assertWritableSummary(s), /NOT_WRITABLE/); }
  const accepted = structuredClone(valid); accepted.accepted = true; assert.throws(() => assertWritableSummary(accepted));
});
test("report language keeps failure, unknown cost and semantic limits explicit", () => {
  const rendered = renderSingleSummary(writable());
  for (const text of ["failed_not_accepted", "unknown, not zero", "Seed validity is not semantic acceptance", "not user acceptance", "RESEARCH_STAGE_FAILED"]) assert.ok(rendered.includes(text));
  assert.equal(rendered.includes("$0"), false);
});
test("write uses exclusive new files and never overwrites prior output", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "n2c-single-summary-"));
  try {
    const result = await writeSummaryFiles(writable(), dir), first = await readFile(result.json, "utf8");
    await assert.rejects(writeSummaryFiles(writable(), dir), /OUTPUT_EXISTS/); assert.equal(await readFile(result.json, "utf8"), first);
    assert.deepEqual((await readdir(dir)).sort(), [`${batch}-single-summary.json`, `${batch}-single-summary.md`]);
  } finally { await cleanup(dir); }
});
test("an existing Markdown output prevents creating even the JSON counterpart", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "n2c-single-summary-"));
  try { const name = `${batch}-single-summary.md`; await writeFile(path.join(dir, name), "keep"); await assert.rejects(writeSummaryFiles(writable(), dir), /OUTPUT_EXISTS/); assert.deepEqual(await readdir(dir), [name]); }
  finally { await cleanup(dir); }
});
test("unverified summary writes no files", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "n2c-single-summary-"));
  try { await assert.rejects(writeSummaryFiles({ ...writable(), terminal: false }, dir), /NOT_WRITABLE/); assert.deepEqual(await readdir(dir), []); }
  finally { await cleanup(dir); }
});
test("CLI rejects mixed/unknown modes before touching research files", async () => {
  for (const args of [["--write", "--snapshot", `--batch=${batch}`], ["--prepare", `--batch=${batch}`], [`--batch=${batch}`, `--batch=${fieldBatch}`]]) await assert.rejects(main(args), /ARGUMENTS/);
});
