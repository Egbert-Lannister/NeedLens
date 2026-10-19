/** Offline contracts only. Synthetic verdicts never establish model quality. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BATCH, AUDIT_ID, SOURCE_BATCH, TARGET, OLD_MODULE_SHA, OLD_POLICY, POLICY, MODULE, parseArguments, executionEnvironment, fixedGroups, reconstructCorpus, expectedModelInput, validateModelRequest, assertDiskCapacity, assertRuntimePair, summarizeUsage, readFixedSource, writeNew, sha, jsonValue, executeRegisteredArms } from "./semantic-fidelity-probe-v07.mjs";
import { unitProjection } from "./versioned-review-audit-v07.mjs";
import { buildNeutralAuditPacket } from "./prepare-versioned-audit-review-v07.mjs";

function sourceFixture() {
  const plan = { objective: "Verify an idea", targetUsers: "Saved-content users", hypotheses: [{ id: "h1", question: "What is known?", importance: "core", requiresDirectFeedback: false }], markets: [{ language: "zh", priority: 1 }], sourceIds: ["v2ex"], tasks: [], assumptions: ["Unverified input"] };
  const records = Array.from({ length: 17 }, (_, i) => ({ id: `e${i}`, sourceId: "v2ex", externalId: String(i), url: `https://example.invalid/${i}`, author: `account-${i}`, title: "Orientation title", text: `Original full text ${i}`, kind: "discussion", language: "zh", method: "fixture", completeness: "full", publishedAt: "2020-01-01", retrievedAt: "2026-01-01", hypothesisIds: ["h1"], independentKey: `independent-${i}`, contentHash: sha(`Original full text ${i}`), metadata: { languageVerified: true, marketVerified: false } }));
  const events = Array.from({ length: 23 }, (_, i) => {
    const record = records[i % records.length], claim = { id: `c${i}`, hypothesisId: "h1", language: "zh", statement: "Fallible original statement", stance: "support", semanticKey: `key${i}`, limitations: ["Fallible original limitation"], relation: "new", citations: [{ evidenceId: record.id, quote: record.text }], evidenceIds: [record.id], independentKeys: [record.independentKey] };
    const review = { citationIndex: 0, role: "context", audienceFit: "uncertain", grounding: "qualified", groundedStatement: "Synthetic retained interpretation", reason: "Synthetic test, not semantics", limitations: [], model: "fixture", reviewedAt: "2026-01-01T00:00:00.000Z" };
    const proof = { plan, claims: [claim], evidence: [record], corrections: [] };
    const projection = jsonValue(unitProjection(proof, { claim, record, citationIndex: 0 }));
    return { protocol: "append-only-review-audit-v1", type: "review-version", semanticModuleSha256: OLD_MODULE_SHA, key: `${claim.id}:0`, origin: "new_unit_review", fingerprint: "fixture", canonicalProof: proof, projection, projectionHash: sha(JSON.stringify(projection)), review, reviewHash: sha(JSON.stringify(review)), execution: { kind: "live_continuation", batch: SOURCE_BATCH, caseId: "consumer" } };
  });
  const packet = buildNeutralAuditPacket(events, AUDIT_ID, { kind: "live_continuation", batch: SOURCE_BATCH, caseId: "consumer" }).packet;
  return { events, packet };
}
function corpusFixture() { const { events, packet } = sourceFixture(); return reconstructCorpus(events, packet); }
function payload(corpus, arm = "old", group = corpus.groups[0]) { return { model: "gpt-5.5", temperature: 0.2, response_format: { type: "json_object" }, messages: [{ role: "system", content: "Frozen module system message" }, { role: "user", content: JSON.stringify(expectedModelInput(corpus, group, arm)) }] }; }

test("only explicit prepare and separately approved run are registered", () => {
  assert.deepEqual(parseArguments(["--prepare", `--batch=${BATCH}`]), { mode: "prepare", batch: BATCH });
  assert.deepEqual(parseArguments(["--run", "--execute-approved", `--batch=${BATCH}`]), { mode: "run", batch: BATCH });
  for (const extra of ["--policy=x", "--units=a7", "--review-cache=x", "--retry", "--endpoint=https://x", "--batch=other", "--source=other"]) assert.throws(() => parseArguments(["--prepare", `--batch=${BATCH}`, extra]));
  for (const args of [["--run", `--batch=${BATCH}`], ["--prepare", "--execute-approved", `--batch=${BATCH}`], ["--prepare", "--prepare", `--batch=${BATCH}`], ["--prepare", "--run", "--execute-approved", `--batch=${BATCH}`]]) assert.throws(() => parseArguments(args));
});
test("runtime environment omits source keys, fallback providers, proxies and business database", () => {
  const env = executionEnvironment({ N2C_CONTINUATION_API_KEY: "fixture-not-real-secret", Path: "safe", DATABASE_URL: "private", DEEPSEEK_API_KEY: "private", TAVILY_API_KEY: "private", NODE_OPTIONS: "unsafe", HTTPS_PROXY: "private", DEBUG: "true" });
  assert.equal(env.OPENAI_MODEL, "gpt-5.5"); assert.equal(env.OPENAI_BASE_URL, TARGET.endpoint); assert.equal(env.DEBUG, "false"); assert.equal(env.RESEARCH_MODEL_TIMEOUT_MS, "300000"); assert.equal(env.RESEARCH_MODEL_PRICES_JSON, "{}");
  for (const key of ["N2C_CONTINUATION_API_KEY", "DATABASE_URL", "DEEPSEEK_API_KEY", "TAVILY_API_KEY", "NODE_OPTIONS", "HTTPS_PROXY"]) assert.equal(env[key], undefined);
  assert.throws(() => executionEnvironment({}));
});
test("all canonical unit fields are reconstructed with zero review cache; proofs stay unchanged", () => {
  const { events, packet } = sourceFixture(), original = JSON.stringify(events), corpus = reconstructCorpus(events, packet);
  assert.equal(corpus.input.claims.length, 23); assert.equal(corpus.input.evidence.length, 17); assert.deepEqual(fixedGroups(corpus.input), corpus.groups);
  assert.ok(corpus.input.claims.every(c => !c.semanticReview)); assert.equal(JSON.stringify(events), original);
  assert.match(corpus.scope, /NOT bitwise replay/); assert.match(corpus.scope, /not a holdout/);
  for (const [i, claim] of corpus.input.claims.entries()) { assert.equal(claim.stance, events[i].canonicalProof.claims[0].stance); assert.deepEqual(claim.limitations, events[i].canonicalProof.claims[0].limitations); assert.equal(claim.statement, events[i].canonicalProof.claims[0].statement); }
});
test("unknown or omitted canonical orientation fields fail even when neutral packet ignores them", () => {
  const fixture = sourceFixture(); fixture.events[0].projection.unit.sourceContext.title = "Different orientation"; fixture.events[0].projectionHash = sha(JSON.stringify(fixture.events[0].projection));
  assert.throws(() => reconstructCorpus(fixture.events, fixture.packet), /FIDELITY_CANONICAL_PROJECTION_CHANGED/);
});
test("scope, unit count, policy and retained old answers cannot silently change", () => {
  const { events, packet } = sourceFixture();
  const altered = structuredClone(packet); altered.audits[0].reason = "answer contamination"; assert.throws(() => reconstructCorpus(events, altered), /FIDELITY_KNOWN_PACKET_CHANGED/);
  const wrongPolicy = structuredClone(events); wrongPolicy[0].semanticModuleSha256 = "changed"; assert.throws(() => reconstructCorpus(wrongPolicy, packet), /FIDELITY_ORIGINAL_POLICY_CHANGED/);
  const fewer = structuredClone(events).slice(1); const smaller = buildNeutralAuditPacket(fewer, AUDIT_ID, { kind: "live_continuation", batch: SOURCE_BATCH, caseId: "consumer" }).packet; assert.throws(() => reconstructCorpus(fewer, smaller), /FIDELITY_FIXED_CORPUS_SIZE_CHANGED/);
});
test("old/new actual input contracts differ only in registered policy and author orientation", () => {
  const corpus = corpusFixture(), group = corpus.groups[0], old = expectedModelInput(corpus, group, "old"), next = expectedModelInput(corpus, group, "new");
  assert.equal(old.semanticPolicyRevision, OLD_POLICY); assert.equal(next.semanticPolicyRevision, POLICY);
  for (const unit of old.units) assert.equal(unit.sourceContext.author, undefined);
  for (const unit of next.units) { assert.ok(unit.sourceContext.author); delete unit.sourceContext.author; }
  next.semanticPolicyRevision = OLD_POLICY; assert.deepEqual(old, next);
  assert.equal(validateModelRequest(payload(corpus), corpus, group, "old").kind, "initial_or_transport_retry");
});
test("actual initial and repair requests cannot omit stance, qualifiers, evidence or change group order", () => {
  const corpus = corpusFixture(), group = corpus.groups[0];
  for (const field of ["originalProposedStance", "originalClaimLimitations", "quote", "before", "sourceContext"]) {
    const request = payload(corpus), input = JSON.parse(request.messages[1].content); delete input.units[0][field]; request.messages[1].content = JSON.stringify(input); assert.throws(() => validateModelRequest(request, corpus, group, "old"), /FIDELITY_MODEL_INPUT_CHANGED/);
  }
  const swapped = payload(corpus), input = JSON.parse(swapped.messages[1].content); input.units.reverse(); swapped.messages[1].content = JSON.stringify(input); assert.throws(() => validateModelRequest(swapped, corpus, group, "old"));
  const repair = payload(corpus); repair.messages[1].content = JSON.stringify({ originalInput: expectedModelInput(corpus, group, "old"), invalidOutputOmitted: true, validation: { failureKind: "schema" }, instruction: "Bounded structural repair" });
  assert.equal(validateModelRequest(repair, corpus, group, "old").kind, "structural_repair");
  const data = JSON.parse(repair.messages[1].content); data.originalInput.targetUsers = "different audience"; repair.messages[1].content = JSON.stringify(data); assert.throws(() => validateModelRequest(repair, corpus, group, "old"), /FIDELITY_REPAIR_INPUT_CHANGED/);
});
test("runtime pair permits only semantic module differences", () => {
  const old = { [MODULE]: OLD_MODULE_SHA, "src/lib/research/model.ts": "shared", "package-lock.json": "shared-lock" }, next = { ...old, [MODULE]: "new-module" };
  assertRuntimePair(old, next); assert.throws(() => assertRuntimePair(old, { ...next, "src/lib/research/model.ts": "other" })); assert.throws(() => assertRuntimePair(old, { ...next, added: "file" })); assert.throws(() => assertRuntimePair(old, old));
});
test("one GiB storage safety is not a study budget", () => { assertDiskCapacity(1073741824); assert.throws(() => assertDiskCapacity(1073741823)); });
test("usage records successful and failed calls separately and never prices gateway at zero", () => {
  const rows = ["success", "failed"].map((status, i) => ({ id: `u${i}`, purpose: "research_v3_semantic_review", model: "openai/gpt-5.5", status, inputTokens: 3, outputTokens: 4, totalTokens: 7, estimatedCostUsd: 0 }));
  assert.deepEqual(summarizeUsage(rows), { calls: 2, successfulCalls: 1, failedCalls: 1, inputTokens: 6, outputTokens: 8, totalTokens: 14, estimatedCostUsd: null, costStatus: "gateway_price_unknown", inheritedCalls: 0 });
  assert.throws(() => summarizeUsage([...rows, rows[0]])); assert.throws(() => summarizeUsage([{ ...rows[0], model: "other" }])); assert.throws(() => summarizeUsage([{ ...rows[0], purpose: "research_v3_evaluation" }])); assert.equal(summarizeUsage([]).estimatedCostUsd, null);
});
test("exclusive artifacts cannot overwrite an earlier attempt", async () => { const folder = await mkdtemp(path.join(os.tmpdir(), "n2c-fidelity-offline-")); try { const file = path.join(folder, "record.json"); await writeNew(file, { fixture: true }); await assert.rejects(writeNew(file, { changed: true }), { code: "EEXIST" }); } finally { await rm(folder, { recursive: true, force: true }); } });
test("real closed source reproduces all 23 known units without prepare or model access", async () => {
  const source = await readFixedSource(); assert.equal(source.corpus.units.length, 23); assert.equal(source.corpus.input.evidence.length, 17); assert.equal(source.corpus.groups.length, 20); assert.equal(Object.keys(source.sourceHashes.archives).length, 185); assert.ok(source.corpus.input.claims.every(c => !c.semanticReview));
});
for (const mode of ["spawn_failure", "second_arm_preflight_failure", "normal_failed_arm", "terminal_verify_failure"]) test(`launcher preserves closure and attempted scope on ${mode}`, async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "n2c-fidelity-launch-fixture-"));
  try {
    await mkdir(path.join(folder, "old")); await mkdir(path.join(folder, "new")); await writeNew(path.join(folder, "manifest.json"), { inputSha256: "fixture" });
    let verified = 0, launched = 0;
    const result = await executeRegisteredArms(folder, {
      verify: async () => { verified++; if (mode === "second_arm_preflight_failure" && verified === 2 || mode === "terminal_verify_failure" && verified === 3) throw Object.assign(Error("No raw message saved"), { code: "FIXTURE_VERIFY_FAILED" }); },
      disk: async () => {},
      launch: async () => { launched++; if (mode === "spawn_failure") throw Object.assign(Error("No raw credential-bearing text saved"), { code: "EPERM" }); return mode === "normal_failed_arm" && launched === 1 ? 1 : 0; },
    });
    const closed = JSON.parse(await readFile(path.join(folder, "execution-finished.json"), "utf8"));
    assert.equal(closed.semanticAcceptance, false); assert.equal(closed.results.length, mode === "spawn_failure" ? 1 : 2);
    assert.equal(launched, ["spawn_failure", "second_arm_preflight_failure"].includes(mode) ? 1 : 2);
    assert.equal(closed.allChildrenClosed, !["spawn_failure", "second_arm_preflight_failure"].includes(mode));
    if (mode === "normal_failed_arm") { assert.equal(result.failure, null); assert.equal(closed.results[0].exitCode, 1); assert.equal(closed.results[1].exitCode, 0); }
    else assert.ok(result.failure);
    if (mode === "terminal_verify_failure") assert.equal(closed.sourceAndRuntimeVerified, false);
    assert.doesNotMatch(JSON.stringify(closed), /credential-bearing|No raw/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
