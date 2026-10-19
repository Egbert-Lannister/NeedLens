import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { validateParentContract, assertParentContractMatches, auditPhaseTwo, assertPhaseTwoComplete, modelRequestHypotheses } from "./correction-phase2-contract-v07.mjs";
import { argumentsForCorrection, inspectCompletedDatabase, phaseTwoSourceContract, freezeCorrectionSource, PROTOCOL } from "./correction-phase2-acceptance-v07.mjs";
import { OWNER, FIXTURES, objectiveFor, sha, treeDigest, fileHash } from "./current-agent-acceptance-v07.mjs";

const h = letter => letter.repeat(64);
const registration = caseId => ({schemaVersion: 1, caseId, batch: "current-production-20990101-r9001", execution: "synthetic-completed-execution", sourceSha256: h("a"), manifestSha256: h("b"), databaseSha256: h("c"), executionTreeSha256: h("d"), baseRevision: 1, baseSnapshotId: "synthetic-snapshot"});
const observed = contract => ({...contract, status: "completed", approved: true, closed: true, publicOnly: true, engineVersion: 3, serverAdvance: false});
const cleanTemp = async folder => {
  const relative = path.relative(os.tmpdir(), folder);
  assert.ok(relative.startsWith("n2c-correction-v2-") && !relative.includes(path.sep) && !path.isAbsolute(relative));
  await rm(folder, {recursive: true, force: true});
};

test("new harness has an independent protocol and explicit immutable preparation inputs", () => {
  assert.equal(PROTOCOL, "production_correction_revision_validation_v2");
  const args = ["--prepare-correction", "--prepare-authorized", "--batch=current-production-20990101-r9002", "--case=sparse", "--parent-contract=operator-reviewed-parent.json", `--expected-parent-contract-sha256=${h("a")}`, "--correction-file=operator-reviewed-corrections.json", `--expected-correction-sha256=${h("b")}`, `--source-sha256=${h("c")}`];
  assert.equal(argumentsForCorrection(args).caseId, "sparse");
  for (const missing of ["--prepare-authorized", "--parent-contract=", "--expected-parent-contract-sha256=", "--source-sha256="]) assert.throws(() => argumentsForCorrection(args.filter(arg => !arg.startsWith(missing))));
  assert.throws(() => argumentsForCorrection([...args, "--parent-execution=invented"]));
  assert.throws(() => argumentsForCorrection([...args, "--source-sha256=latest"]));
  for (const action of ["run", "resume"]) {
    assert.equal(argumentsForCorrection([`--${action}`, "--execute-authorized", "--batch=current-production-20990101-r9002"]).mode, action);
    assert.throws(() => argumentsForCorrection([`--${action}`, "--execute-authorized", "--batch=current-production-20990101-r9002", "--case=sparse"]));
  }
});
test("worker config disables implicit dotenv while retaining explicit snapshot aliases", async () => {
  const config = await readFile(new URL("./correction-phase2-acceptance-v07.config.ts", import.meta.url), "utf8");
  assert.match(config, /defineConfig\(\{ envDir: false,/);
  assert.equal((config.match(/envDir\s*:/g) || []).length, 1);
  assert.doesNotMatch(config, /\.\.\./);
});

test("all four cases require exact parent case, batch, source, execution, database and snapshot pins", () => {
  for (const caseId of Object.keys(FIXTURES)) {
    const value = registration(caseId);
    assert.equal(validateParentContract(value, caseId), value);
    assert.doesNotThrow(() => assertParentContractMatches(value, observed(value)));
    for (const key of ["sourceSha256", "manifestSha256", "databaseSha256", "executionTreeSha256", "baseSnapshotId", "execution", "batch", "baseRevision"]) assert.throws(() => assertParentContractMatches(value, {...observed(value), [key]: key === "baseRevision" ? 2 : "different"}), /PIN_MISMATCH/);
    assert.throws(() => validateParentContract({...value, arbitraryLatest: true}, caseId), /CONTRACT_SCHEMA/);
    assert.throws(() => validateParentContract({...value, sourceSha256: "latest"}, caseId), /PINS_REQUIRED/);
    assert.throws(() => validateParentContract({...value, execution: "../other"}, caseId), /IDENTITY/);
    assert.throws(() => validateParentContract(value, "not-a-case"), /IDENTITY/);
  }
});

test("failed, pending, unapproved, open, private and background parents are never promoted to completed", () => {
  const value = registration("consumer"), original = observed(value);
  for (const bad of [{status: "failed"}, {status: "running"}, {status: "awaiting_approval"}, {approved: false}, {closed: false}, {publicOnly: false}, {engineVersion: 2}, {serverAdvance: true}]) assert.throws(() => assertParentContractMatches(value, {...original, ...bad}), /NATURAL_COMPLETION/);
});

test("the actual readonly database gate refuses incomplete parents before any correction clone", async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "n2c-correction-v2-pending-")), database = path.join(folder, "synthetic.db");
  try {
    const db = new DatabaseSync(database);
    db.exec("CREATE TABLE User(id TEXT); CREATE TABLE Project(id TEXT,userId TEXT,ideaDescription TEXT,targetUsers TEXT); CREATE TABLE ValidationRun(id TEXT,projectId TEXT,researchState TEXT,status TEXT,engineVersion INTEGER,serverAdvance INTEGER,leaseToken TEXT,leaseUntil TEXT,objective TEXT)");
    db.prepare("INSERT INTO User VALUES(?)").run(OWNER);
    db.prepare("INSERT INTO Project VALUES(?,?,?,?)").run("synthetic-project", OWNER, objectiveFor("consumer"), FIXTURES.consumer.audience);
    db.prepare("INSERT INTO ValidationRun VALUES(?,?,?,?,?,?,?,?,?)").run("synthetic-run", "synthetic-project", JSON.stringify({revision: 1}), "failed", 3, 0, null, null, objectiveFor("consumer"));
    for (const status of ["failed", "running", "paused", "awaiting_approval"]) {
      db.prepare("UPDATE ValidationRun SET status=?").run(status);
      assert.throws(() => inspectCompletedDatabase(database, "consumer"), /NATURALLY_COMPLETED_FIXTURE/);
    }
    db.close();
  } finally { await cleanTemp(folder); }
});

const unit = (overrides = {}) => {
  const quote = "Synthetic exact quote, not real source evidence.";
  const binding = {policyRevision: "synthetic-policy", fingerprint: h("a"), semanticFingerprint: h("b"), phase1OutputHash: h("c"), exactQuoteHash: sha(JSON.stringify(quote))};
  return {revision: 2, claimId: "c1", citationIndex: 0, hypothesisId: "h1", evidenceId: "e1", language: "en", quote, role: "support", grounding: "explicit", phaseOneCurrent: true, binding, check: {...binding, citationIndex: 0, verdict: "passed"}, ...overrides};
};
const auditInput = () => ({revision: 2, baseRevision: 1, policy: "synthetic-policy", units: [unit()], citations: [{hypothesisId: "h1", evidenceId: "e1", quote: unit().quote, role: "support"}], dirtyHypothesisIds: ["h1"], rawClaimCount: 1});
const failedInput = () => {
  const input = {...auditInput(), runId: "synthetic-run", citations: [], conclusion: {sufficiency: "insufficient", opportunity: "uncertain", hypotheses: [{hypothesisId: "h1", status: "insufficient"}]}};
  const current = input.units[0], requestPayloadSha256 = h("e"), batchUnitFingerprints = [current.binding.fingerprint];
  current.check = undefined;
  current.failure = {...current.binding, protocolVersion: 1, status: "check_failed", runId: input.runId, revision: 2, claimId: current.claimId, citationIndex: 0, requestPayloadSha256, batchUnitFingerprints, unitRef: "u0", batchFingerprint: sha(JSON.stringify({protocolVersion: 1, runId: input.runId, revision: 2, requestPayloadSha256, batchUnitFingerprints})), errorCode: "INVALID_MODEL_OUTPUT", attempts: [1,2].map(i => ({finishReason: "stop", failureKind: "schema", responseSha256: String(i).repeat(64)}))};
  return input;
};

test("scoped technical failure is settled without semantic or citation permission", () => {
  const input = failedInput(), result = auditPhaseTwo(input);
  assert.equal(result.pendingUnits, 0); assert.equal(result.technicalFailedUnits, 1); assert.equal(result.passedUnits, 0);
  assert.equal(result.units[0].role, null); assert.equal(result.units[0].state, "check_failed");
  assert.doesNotThrow(() => assertPhaseTwoComplete(result));
  for (const role of ["support", "oppose", "context"]) {
    const cited = {...input, citations: [{hypothesisId: "h1", evidenceId: "e1", quote: unit().quote, role}]};
    assert.throws(() => assertPhaseTwoComplete(auditPhaseTwo(cited)), /NOT_COMPLETE/);
  }
});

test("technical failure cannot validate optimistic or undisclosed conclusions", () => {
  for (const conclusion of [undefined, {sufficiency: "sufficient", opportunity: "uncertain", hypotheses: [{hypothesisId: "h1", status: "insufficient"}]}, {sufficiency: "insufficient", opportunity: "build", hypotheses: [{hypothesisId: "h1", status: "insufficient"}]}, {sufficiency: "partial", opportunity: "uncertain", hypotheses: [{hypothesisId: "h1", status: "supported"}]}, {sufficiency: "partial", opportunity: "uncertain", hypotheses: []}]) {
    assert.throws(() => assertPhaseTwoComplete(auditPhaseTwo({...failedInput(), conclusion})), /NOT_COMPLETE/);
  }
});

test("failure audit refuses stale revision/claim/run/binding, malformed batch and unfinished attempts", () => {
  for (const patch of [{runId: "other"}, {revision: 1}, {claimId: "other"}, {policyRevision: "old"}, {citationIndex: 1}, {fingerprint: h("f")}, {phase1OutputHash: h("f")}, {exactQuoteHash: h("f")}, {batchFingerprint: h("f")}, {unitRef: "u1"}, {attempts: []}, {attempts: [{finishReason: "stop", failureKind: "schema", responseSha256: h("a")}]}, {attempts: [1,2].map(() => ({finishReason: "stop", failureKind: "network", responseSha256: h("a")}))}]) {
    const input = failedInput(); Object.assign(input.units[0].failure, patch); assert.throws(() => auditPhaseTwo(input));
  }
  const duplicate = failedInput(); duplicate.units[0].check = unit().check; assert.throws(() => auditPhaseTwo(duplicate), /CONTRADICTORY/);
  const missingScope = failedInput(); delete missingScope.runId; assert.throws(() => auditPhaseTwo(missingScope), /FAILURE_SCOPE/);
});

test("every final citation requires current exact-quote, phase-one-output, semantic and policy bindings", () => {
  const valid = auditPhaseTwo(auditInput());
  assert.equal(valid.passedUnits, 1); assert.equal(valid.unauthorizedCitations, 0); assert.equal(valid.qualityAcceptance, false); assert.doesNotThrow(() => assertPhaseTwoComplete(valid));
  for (const key of ["fingerprint", "semanticFingerprint", "phase1OutputHash", "exactQuoteHash"]) {
    const input = auditInput(); input.units[0].check[key] = h("f");
    assert.throws(() => auditPhaseTwo(input), /STALE/);
  }
  for (const patch of [{policyRevision: "old-policy"}, {verdict: "synthetic-pass"}, {citationIndex: 1}]) {
    const input = auditInput(); Object.assign(input.units[0].check, patch); assert.throws(() => auditPhaseTwo(input));
  }
  const changedQuote = auditInput(); changedQuote.units[0].quote = "changed"; assert.throws(() => auditPhaseTwo(changedQuote), /QUOTE_BINDING/);
});

test("missing old checks never become success, terminal rejection is retained but cannot authorize citations", () => {
  for (const patch of [{check: undefined}, {phaseOneCurrent: false, binding: undefined, check: undefined}]) {
    const input = auditInput(); Object.assign(input.units[0], patch); const audit = auditPhaseTwo(input);
    assert.equal(audit.pendingUnits, 1); assert.throws(() => assertPhaseTwoComplete(audit), /NOT_COMPLETE/);
  }
  for (const verdict of ["rejected", "uncertain"]) {
    const input = auditInput(); input.units[0].check.verdict = verdict;
    assert.throws(() => assertPhaseTwoComplete(auditPhaseTwo(input)), /NOT_COMPLETE/);
    input.citations = [];
    const audit = auditPhaseTwo(input); assert.equal(audit.pendingUnits, 0); assert.equal(audit.units[0].state, verdict); assert.doesNotThrow(() => assertPhaseTwoComplete(audit));
  }
});

test("same evidence with multiple quotes or opposite roles is checked per quote, not promoted by one passed neighbor", () => {
  const input = auditInput(); input.citations[0].quote = "unregistered neighbor";
  assert.throws(() => assertPhaseTwoComplete(auditPhaseTwo(input)), /NOT_COMPLETE/);
  const roleInput = auditInput(); roleInput.citations[0].role = "oppose";
  assert.throws(() => assertPhaseTwoComplete(auditPhaseTwo(roleInput)), /NOT_COMPLETE/);
  const dual = auditInput(); dual.citations[0] = {...dual.citations[0], role: undefined, allowedRoles: ["support", "oppose"]}; dual.requiredEvidenceRoles = [{hypothesisId: "h1", evidenceId: "e1", role: "support"}, {hypothesisId: "h1", evidenceId: "e1", role: "oppose"}];
  assert.throws(() => assertPhaseTwoComplete(auditPhaseTwo(dual)), /NOT_COMPLETE/);
  dual.units.push(unit({claimId: "c2", role: "oppose"})); assert.doesNotThrow(() => assertPhaseTwoComplete(auditPhaseTwo(dual)));
});

test("revision and duplicate-unit boundaries, expanded gate scope and real model request scope stay separate", () => {
  const input = auditInput(); input.units.push(unit({claimId: "c2", hypothesisId: "h2"})); input.modelHypothesisIds = ["h3"];
  const result = auditPhaseTwo(input);
  assert.deepEqual(result.reassessmentScope.beyondCorrectionDirtyHypothesisIds, ["h2", "h3"]);
  assert.deepEqual(result.reassessmentScope.modelObservedHypothesisIds, ["h3"]);
  const invalid = auditInput(); invalid.units[0].revision = 1; assert.throws(() => auditPhaseTwo(invalid), /UNIT_IDENTITY/);
  const repeated = auditInput(); repeated.units.push(unit()); assert.throws(() => auditPhaseTwo(repeated), /UNIT_IDENTITY/);
  assert.throws(() => auditPhaseTwo({...auditInput(), revision: 3}), /INPUT_INVALID/);
  const request = {messages: [{role: "user", content: JSON.stringify({units: [{hypothesisId: "h2"}], plan: {hypotheses: [{id: "h1"}]}, narrative: "h3"})}, {role: "system", content: "h3"}]};
  assert.deepEqual(modelRequestHypotheses(request, ["h1", "h2", "h3"]), ["h1", "h2"]);
  const compact = {messages: [{role: "user", content: JSON.stringify({goal: {hypotheses: [{ref: "h0", question: "First?"}, {ref: "h1", question: "Second?"}]}, activeHypothesisRefs: ["h1"]})}]};
  assert.deepEqual(modelRequestHypotheses(compact, [{id: "h1", question: "First?"}, {id: "h2", question: "Second?"}]), ["h2"]);
  assert.deepEqual(modelRequestHypotheses(compact, [{id: "h1", question: "Changed?"}, {id: "h2", question: "Second?"}]), []);
});

test("phase2 source contract is required; dependency/schema transitions remain prohibited", async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "n2c-correction-v2-source-"));
  try {
    const root = path.join(folder, "workspace"), parent = path.join(folder, "parent"), destination = path.join(folder, "snapshot");
    await mkdir(path.join(root, "src/lib/research/v3"), {recursive: true}); await mkdir(path.join(root, "prisma/migrations/001"), {recursive: true}); await mkdir(parent);
    await writeFile(path.join(root, "prisma/migrations/001/migration.sql"), "-- Synthetic only\n");
    for (const file of ["quote-fidelity.ts", "semantic-review.ts", "controller.ts", "evaluation.ts", "quote-fidelity-failure.ts"]) await writeFile(path.join(root, "src/lib/research/v3", file), "// Synthetic only\n");
    const policyPath = path.join(root, "src/lib/research/v3/quote-fidelity-policy.ts");
    await writeFile(policyPath, 'export const QUOTE_FIDELITY_POLICY="synthetic-policy"; export function currentQuoteFidelity(){} export function fidelityBinding(){} export function effectiveQuoteReview(){}\n');
    const phase2 = await phaseTwoSourceContract(root); assert.equal(phase2.policy, "synthetic-policy"); assert.equal(Object.keys(phase2.files).length, 6); assert.equal(phase2.failureAudit, "scoped_technical_failure_not_citation_permission_v1");
    const snapshotFiles = {};
    for (const file of ["package.json", "package-lock.json", "tsconfig.json", "prisma/schema.prisma"]) {await writeFile(path.join(root, file), "synthetic unchanged\n"); snapshotFiles[file] = await fileHash(path.join(root, file));}
    const sourceSha256 = await treeDigest(root), parentManifest = {sourceSha256: h("a"), migrationsSha256: await treeDigest(root, "prisma/migrations"), snapshotFiles};
    await freezeCorrectionSource({parentFolder: parent, destination, parentManifest, sourceSha256, workspaceRoot: root});
    assert.deepEqual(await phaseTwoSourceContract(destination), phase2);
    await writeFile(path.join(root, "package.json"), "changed dependency\n");
    await assert.rejects(freezeCorrectionSource({parentFolder: parent, destination: path.join(folder, "blocked-deps"), parentManifest, sourceSha256: await treeDigest(root), workspaceRoot: root}), /CONFIG_UPGRADE_NOT_AUTHORIZED/);
    await writeFile(path.join(root, "package.json"), "synthetic unchanged\n"); await writeFile(path.join(root, "prisma/migrations/001/migration.sql"), "-- changed schema\n");
    await assert.rejects(freezeCorrectionSource({parentFolder: parent, destination: path.join(folder, "blocked-schema"), parentManifest, sourceSha256: await treeDigest(root), workspaceRoot: root}), /SCHEMA_UPGRADE_NOT_AUTHORIZED/);
    await writeFile(policyPath, "// No phase2 gate\n"); await assert.rejects(phaseTwoSourceContract(root), /PHASE2_SOURCE_REQUIRED/);
    assert.equal(await readFile(path.join(destination, "package.json"), "utf8"), "synthetic unchanged\n");
  } finally {await cleanTemp(folder);}
});
