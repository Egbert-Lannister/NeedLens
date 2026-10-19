/** Offline synthetic contracts, not real platform/content acceptance. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { nativePacket, buildFreshReviewUnits, validateFreshReview, digest, publicMetadata } from "./fresh-matrix-semantic-contract-v07.mjs";
import { inspectArguments, inspectFreshReview, verifyPublicProvenance, readRecoveryProvenance } from "./fresh-matrix-semantic-review-v07.mjs";
import { readTerminal } from "./fresh-matrix-terminal-summary-v07.mjs";
import { FIXTURES, objectiveFor } from "./current-agent-acceptance-v07.mjs";
import { prepareFreshReview, verifyFreshReview, runFreshReview, reviewDependencyPins, runnerArguments, parseUniqueReviewJson } from "./fresh-matrix-semantic-runner-v07.mjs";
import { fileURLToPath } from "node:url";

const H = "a".repeat(64), start = "2026-10-04T10:00:00.000Z", end = "2026-10-04T10:00:03.000Z";
function fixture(engine = 3) {
  const options = { batch: "fresh-comparison-20261004-r99", caseId: "specific", engine, execution: "execution", armSha256: H };
  const objective = objectiveFor("specific"), audience = FIXTURES.specific.audience;
  const evidence = { id: "e1", text: "A synthetic public observation with an explicit limitation.", kind: "discussion", sourceId: "web", url: "https://example.org/synthetic", language: "en", hypothesisIds: ["h1"] };
  const plan = { objective, targetUsers: audience, hypotheses: [{ id: "h1", question: "What remains unknown?" }], markets: [{ language: "en", priority: 1 }, { language: "zh", priority: 1 }] };
  const evaluation = { summary: "Insufficient actual behavior.", hypotheses: [{ hypothesisId: "h1", status: "insufficient", citations: [{ evidenceId: "e1", quote: evidence.text }] }], unknowns: ["Payment and Chinese context remain unknown."] };
  const legacyMaterials = { comments: [{ id: "e1", content: evidence.text, sourceType: "discussion", sourceName: "Fixture", url: evidence.url, metadata: "{}" }], pages: [], outputs: [{ id: "o1", type: "action_plan", content: "Native full action plan. No invented citations." }, { id: "o2", type: "duplicate_export", content: "Native full action plan. No invented citations." }] };
  const run = engine === 1 ? { id: "run", engineVersion: 1, objective, status: "completed", currentStage: "complete", result: "Native insufficient result", steps: [{ id: "s1", tool: "search_market", output: "DO_NOT_SEND_INTERNAL_LOG", status: "completed" }], decisions: [] } : { id: "run", engine_version: engine, objective, status: "completed", current_stage: "complete", research: { plan, evaluation, evidence: [evidence], artifacts: { report: "Native report [evidence:e1]\n\nAI appendix retained exactly." }, tasks: [], sourceStatuses: [] } };
  const response = JSON.stringify({ public: "synthetic" });
  const base = { number: 1, caseId: "specific", service: "public_web", origin: "https://example.org", path: "/synthetic", method: "GET", startedAt: "2026-10-04T10:00:01.000Z" };
  const calls = [{ ...base, type: "started", policy: "baseline_guarded_public_fetch_v1", checkedAddresses: ["93.184.216.34"], publicRequest: { url: "https://example.org/synthetic", method: "GET", credentialFieldsRemoved: true } }, { ...base, type: "finished", endedAt: "2026-10-04T10:00:02.000Z", httpStatus: 200, responseBytes: Buffer.byteLength(response), responseSha256: digest(response), rawResponse: response, rawResponseEncoding: "utf8", usageKnown: false }];
  return { options, manifest: { objective, audience }, metrics: { status: "completed_pending_independent_review" }, result: { exitCode: 0 }, saved: { run, legacyMaterials: engine === 1 ? legacyMaterials : null }, terminalSha256: H, calls };
}

test("legacy retains native results/artifacts and unsupported capabilities without invented research shape", () => {
  const s = fixture(1), before = JSON.stringify(s), p = nativePacket(s), built = buildFreshReviewUnits(p);
  assert.equal(p.capabilities.initialPlan, "unsupported"); assert.equal(p.citationCheck.support, "unsupported"); assert.equal(p.citationCheck.checked, 0);
  assert.equal(p.artifacts.length, 2); assert.equal(p.artifacts[0].origins.length, 2); assert.equal(p.localIndexes.length, 1);
  assert.equal(built.manifest.artifactPaths, 3);
  const requests = built.units.map(u => u.bytes.toString()).join("\n");
  assert(!requests.includes("DO_NOT_SEND_INTERNAL_LOG")); assert(!requests.includes("specific-engine1")); assert(!requests.includes("fresh-comparison-")); assert(!requests.includes("hypothesisIds"));
  assert(requests.includes("Native full action plan")); assert(requests.includes("Native insufficient result")); assert.equal(JSON.stringify(s), before);
});
test("all native v2/v3 plan/evaluation/artifacts and appendices survive exact slicing", () => {
  for (const engine of [2, 3]) {
    const s = fixture(engine); s.saved.run.research.artifacts.report += "😀".repeat(4500);
    const p = nativePacket(s), built = buildFreshReviewUnits(p);
    assert.equal(p.citationCheck.checked, 2); assert.equal(p.citationCheck.invalid.length, 0);
    for (const a of p.artifacts) {
      const passages = built.units.filter(u => u.context.kind === "artifact_review").flatMap(u => u.context.passages).filter(v => v.artifactId === a.id);
      const covered = new Set(); for (const part of passages) { assert.equal(part.text, a.content.slice(part.start, part.end)); for (let i = part.start; i < part.end; i++) covered.add(i); assert(!/^[\uDC00-\uDFFF]/.test(part.text)); }
      assert.equal(covered.size, a.content.length);
    }
    assert(built.units.some(u => u.bytes.toString().includes("AI appendix retained exactly")));
  }
});
test("wrong/missing references fail engineering check, not semantic laundering", () => {
  for (const mutate of [s => s.saved.run.research.evaluation.hypotheses[0].citations[0].quote = "Invented", s => s.saved.run.research.artifacts.report += "[evidence:missing]"]) { const s = fixture(); mutate(s); assert.throws(() => nativePacket(s), /REFERENCE_INTEGRITY/); }
});
test("AI appendix original identity, exact quote and every nested span are engineering checked", () => {
  const make = () => { const s = fixture(), quote = s.saved.run.research.evidence[0].text; s.saved.run.research.evaluation.semanticReviewSummary = { audits: [{ evidenceId: "e1", quote, quoteFidelity: { applicability: { quoteSpans: [{ start: 0, end: 11, text: quote.slice(0, 11) }] }, fields: [{ assertions: [{ quoteSpans: [{ start: 12, end: 18, text: quote.slice(12, 18) }] }] }] } }] }; return s; };
  assert.equal(nativePacket(make()).citationCheck.checked, 5);
  for (const change of [a => a.evidenceId = "missing", a => a.quote = "Fabricated original", a => a.quoteFidelity.applicability.quoteSpans[0].start = 0.5, a => a.quoteFidelity.applicability.quoteSpans[0].text = "Paraphrase", a => a.quoteFidelity.fields[0].assertions[0].quoteSpans[0].end = 10000, a => a.quoteFidelity.fields[0].assertions[0].quoteSpans[0].text = "Wrong"]) {
    const s = make(); change(s.saved.run.research.evaluation.semanticReviewSummary.audits[0]); assert.throws(() => nativePacket(s), /REFERENCE_INTEGRITY/);
  }
});
test("structured audit records and Markdown details carry original context over slice boundaries", () => {
  const s = fixture(), quote = s.saved.run.research.evidence[0].text;
  s.saved.run.research.evaluation.semanticReviewSummary = { audits: [{ evidenceId: "e1", quote, reason: "Long native reason. ".repeat(700) }] };
  s.saved.run.research.artifacts.report = `<details>\n<summary>Native appendix</summary>\n[evidence:e1]\n${"Long native discussion. ".repeat(700)}\n</details>`;
  const p = nativePacket(s), built = buildFreshReviewUnits(p), evaluationId = p.artifacts.find(a => a.origins.some(o => o.kind === "native_evaluation")).id;
  const auditUnits = built.units.filter(u => u.context.kind === "artifact_review" && u.context.passages.some(v => v.artifactId === evaluationId && v.text.includes("Long native reason")));
  const reportUnits = built.units.filter(u => u.context.kind === "artifact_review" && u.context.passages.some(v => v.text.includes("Long native discussion")));
  assert(auditUnits.length > 2 && reportUnits.length > 2);
  for (const unit of [...auditUnits, ...reportUnits]) assert(unit.context.passages.some(p => p.kind === "original" && p.originalId === "e1"));
});
test("private material, forged URL, incomplete capture and nonterminal packets fail closed", () => {
  for (const mutate of [s => s.saved.run.research.evidence[0].metadata = { private: true }, s => s.saved.run.research.evidence[0].url = "http://127.0.0.1/private", s => s.result.exitCode = 1, s => s.metrics.status = "needs_operator_scope_review_not_native_failure", s => s.saved.run.status = "running", s => s.manifest.objective = "Expanded"]) { const s = fixture(); mutate(s); assert.throws(() => nativePacket(s)); }
  const old = fixture(1); delete old.saved.legacyMaterials; assert.throws(() => nativePacket(old), /CAPTURE_INCOMPLETE/);
});
test("explicit private visibility/access/scope never becomes public merely through a public URL", () => {
  for (const metadata of [{ visibility: "private" }, { access: "restricted" }, { scope: "owner-only" }, { nested: { accessScope: "internal_only" } }, { nested: { visibility: "PRIVATE" } }]) {
    assert.equal(publicMetadata(metadata), false);
    const s = fixture(); s.saved.run.research.evidence[0].metadata = metadata; assert.throws(() => nativePacket(s), /PRIVATE_MATERIAL/);
  }
  assert.equal(publicMetadata({ visibility: "public", scope: "public_web", private: false }), true);
  const s = fixture(); s.saved.run.research.evidence[0].method = "manual_import"; assert.throws(() => nativePacket(s), /PRIVATE_METHOD/);
});
test("empty evidence is disclosed, not support; original identities remain distinct despite identical text", () => {
  const s = fixture(1); s.saved.legacyMaterials.comments.push({ ...s.saved.legacyMaterials.comments[0], id: "e2", url: "https://another.example/synthetic" });
  assert.equal(nativePacket(s).materials.length, 2);
  s.saved.legacyMaterials.comments = []; const units = buildFreshReviewUnits(nativePacket(s)).units;
  assert.equal(units.find(u => u.context.kind === "material_census").context.emptyOriginalCorpus, true);
});
test("semantic findings are exact registered passages, no fake legacy hypothesis requirement", () => {
  const unit = buildFreshReviewUnits(nativePacket(fixture(1))).units[0], refs = Object.keys(unit.registry);
  const valid = { status: "pass", summary: "Synthetic validator test, not content acceptance", findings: [], coverage: { passageRefs: refs, limitations: [] } };
  assert.equal(validateFreshReview(valid, unit).qualityAcceptance, false);
  assert.throws(() => validateFreshReview({ ...valid, coverage: { passageRefs: refs.slice(1), limitations: [] } }, unit), /COVERAGE/);
  const omission = { kind: "omitted_counterevidence", passageRefs: [refs[0]], explanation: "Fixture finding" };
  assert.throws(() => validateFreshReview({ ...valid, status: "needs_revision", findings: [omission] }, unit), /BOTH_ORIGINAL/);
  const out = validateFreshReview({ ...valid, status: "needs_revision", findings: [{ ...omission, passageRefs: refs }] }, unit);
  assert.equal(out.findings[0].quotations[0].text, unit.registry[refs[0]].text);
  assert.throws(() => validateFreshReview({ ...valid, hypotheses: [] }, unit), /OUTPUT_INVALID/);
});
test("admission uses actual pinned public metadata and never assumes GitHub public from login or URL", () => {
  const s = fixture(1); s.saved.legacyMaterials.comments[0].url = "https://github.com/example/repo/issues/1";
  const p = nativePacket(s); assert.throws(() => verifyPublicProvenance(s, p), /NOT_PUBLICLY_ATTESTED/);
  const raw = JSON.stringify({ full_name: "example/repo", html_url: "https://github.com/example/repo", private: false, visibility: "public" });
  const start = { ...s.calls[0], number: 2, service: "github_metadata", origin: "https://api.github.com", path: "/repos/example/repo", publicRequest: { url: "https://api.github.com/repos/example/repo", credentialFieldsRemoved: true } };
  s.calls.push(start, { ...s.calls[1], number: 2, service: "github_metadata", origin: start.origin, path: start.path, rawResponse: raw, responseSha256: digest(raw), responseBytes: Buffer.byteLength(raw) });
  assert.equal(verifyPublicProvenance(s, p).github.length, 1);
  s.calls.at(-1).rawResponse = raw.replace('"private":false', '"private":true'); assert.throws(() => verifyPublicProvenance(s, p), /RESPONSE_CHANGED/);
});
test("inspect CLI has no run/write/credential mode and requires both source pins", () => {
  const args = ["--inspect-review", "--batch=fresh-comparison-20261004-r1", "--case=specific", "--engine=1", "--execution=execution", `--expected-arm-sha=${H}`, `--expected-terminal-sha=${H}`];
  assert.equal(inspectArguments(args).engine, 1);
  for (const extra of ["--run", "--prepare", "--execute-authorized", "--key=secret", "--output=real.db"]) assert.throws(() => inspectArguments([...args, extra]));
  assert.throws(() => inspectArguments(args.slice(0, -1)));
});

async function onDisk(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "n2c-fresh-review-"));
  t.after(async () => { const target = path.resolve(root); assert(target.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(target).startsWith("n2c-fresh-review-")); await rm(target, { recursive: true, force: true }); });
  const s = fixture(1), arm = path.join(root, "prisma/backups/verification/bench-v07", s.options.batch, "specific-engine1"), output = path.join(arm, "execution");
  await mkdir(path.join(output, "calls"), { recursive: true }); await mkdir(path.join(output, "released-executor-lock")); await mkdir(path.join(arm, "harness"));
  const put = async (relative, value) => { const bytes = JSON.stringify(value, null, 2) + "\n"; await writeFile(path.join(arm, relative), bytes); return digest(bytes); };
  const helperHashes = {}; for (const name of ["baseline-public-fetch-v07.mjs", "baseline-public-transport-v07.mjs", "baseline-arm-runner-v07.worker.test.ts"]) { await writeFile(path.join(arm, "harness", name), "synthetic never executable fixture"); helperHashes[name] = digest("synthetic never executable fixture"); }
  const accessProfile = { publicMaterialsOnly: true, browserSidecar: false };
  const plan = { batch: s.options.batch, kind: "offline_fresh_three_engine_comparison_plan_v1", accessProfile, arms: [{ caseId: "specific", engine: 1, objective: s.manifest.objective, objectiveSha256: digest(s.manifest.objective), audience: s.manifest.audience, initialState: "fresh_empty_database", archivedEvidenceAllowed: false, resumedHistoryAllowed: false }] };
  const planSha256 = await put("../comparison-plan.json", plan);
  const manifest = { ...s.manifest, kind: "fresh_fixed_1008d3a_baseline_arm_v1", batch: s.options.batch, caseId: "specific", engine: 1, owner: "benchmark-v07-isolated-owner", freshResearch: true, sourceSha256: H, planSha256, accessProfileSha256: digest(JSON.stringify(accessProfile)), helperHashes };
  s.options.armSha256 = await put("arm-manifest.json", manifest);
  await put("execution/execution.json", { startedAt: start, mode: "fresh", owner: manifest.owner, armManifestSha256: s.options.armSha256, sourceSha256: H, accessProfile, credentialPresenceNotEligibilityProof: true, sourceCredentialPresence: { FIXTURE_KEY: true } });
  await put("execution/metrics.json", { ...s.metrics, startedAt: start, endedAt: end, caseId: "specific", engine: 1, execution: "execution", continuation: false, sourceSha256: H, freshResearch: true, qualityAcceptance: false, humanReview: "not_performed", sourceAndDependenciesUnchanged: true, terminalDiagnostics: [], databaseSha256: H, physicalRequests: 1, modelRequests: 0, unknownOutcomeRequests: 0 });
  await put("execution/run.json", s.saved); await put("execution/process-result.json", { exitCode: 0, signal: null, closedAt: "2026-10-04T10:00:04.000Z" });
  await put("execution/released-executor-lock/owner.json", { pid: 123456, caseId: "specific", engine: 1, execution: "execution", armManifestSha256: s.options.armSha256 }); await put("execution/released-executor-lock/child.json", { pid: 123457 });
  for (const c of s.calls) await put(`execution/calls/${String(c.number).padStart(6, "0")}.${c.type}.json`, c);
  await mkdir(path.join(arm, "research.db")); // Proves inspect never opens/rewrites a DB.
  const terminal = await readTerminal(s.options, { root, alive: () => false });
  return { root, arm, options: { ...s.options, terminalSha256: terminal.terminalSha256 } };
}
test("real filesystem inspect only reads completed pinned terminal/harness; mutation or active executor rejects", async t => {
  const f = await onDisk(t), before = await readFile(path.join(f.arm, "execution/run.json"));
  const result = await inspectFreshReview(f.options, { root: f.root, alive: () => false });
  assert.equal(result.status, "inspected_no_network_no_write_no_database"); assert.equal(result.unitManifest.citationCheck.support, "unsupported"); assert.equal(result.runImplemented, false);
  assert((await readFile(path.join(f.arm, "execution/run.json"))).equals(before));
  await assert.rejects(inspectFreshReview(f.options, { root: f.root, alive: () => true }), /EXECUTOR_ALIVE/);
  await writeFile(path.join(f.arm, "harness/baseline-public-fetch-v07.mjs"), "tampered");
  await assert.rejects(inspectFreshReview(f.options, { root: f.root, alive: () => false }), /HELPER_CHANGED/);
});

test("interruption review verifies derived harness and joins old actual public receipts without laundering unknown calls or number collisions", async t => {
  const f = await onDisk(t), s = await readTerminal(f.options, { root: f.root, alive: () => false });
  s.options.execution = "resume-interruption-synthetic";
  s.interruptionHistory = { syntheticHelperFixtureOnly: true };
  const relative = "interruption-reviews/recovery-synthetic/review.json", directory = path.join(f.arm, path.posix.dirname(relative));
  await mkdir(path.join(directory, "harness"), { recursive: true });
  const helperNames = [...Object.keys(s.manifest.helperHashes), "interrupted-arm-v07.worker.test.ts", "interrupted-arm-v07.config.mjs", "fresh-matrix-interruption-v07.mjs"], recoveryHarnessHashes = {};
  for (const name of helperNames) {
    const data = s.manifest.helperHashes[name] ? await readFile(path.join(f.arm, "harness", name)) : Buffer.from("synthetic non-executable derived fixture");
    await writeFile(path.join(directory, "harness", name), data); recoveryHarnessHashes[name] = digest(data);
  }
  const pin = async (name, value) => { const bytes = Buffer.from(JSON.stringify(value)); await writeFile(path.join(f.arm, name), bytes); s.inventory = s.inventory.filter(i => i.file !== name); s.inventory.push({ file: name, sha256: digest(bytes), bytes: bytes.length }); };
  const rawResponse = JSON.stringify({ full_name: "example/repo", html_url: "https://github.com/example/repo", private: false, visibility: "public" });
  const initial = { ...s.calls.find(c => c.type === "started"), number: 1, type: "started", service: "github_metadata", origin: "https://api.github.com", path: "/repos/example/repo" };
  await pin("execution/calls/000001.started.json", initial);
  await pin("execution/calls/000001.finished.json", { ...initial, type: "finished", endedAt: end, httpStatus: 200, rawResponseEncoding: "utf8", rawResponse, responseBytes: Buffer.byteLength(rawResponse), responseSha256: digest(rawResponse) });
  await pin("execution/calls/000002.started.json", { ...initial, number: 2, path: "/repos/unknown/repo" });
  const review = { recoveryHarnessHashes, workerDelta: { derivedSha256: recoveryHarnessHashes["interrupted-arm-v07.worker.test.ts"], nativeSourceChanged: false }, physicalRequestStarts: 2, finishedReceipts: 1, failedReceipts: 0 };
  await pin(relative, review); s.execution.interruptionReview = relative;
  const recovered = await readRecoveryProvenance(s, f.root);
  const packet = nativePacket(fixture(1)); packet.materials[0].url = "https://github.com/example/repo/issues/1";
  const proof = verifyPublicProvenance(s, packet, recovered.calls);
  assert.equal(proof.github[0].execution, "execution"); assert.equal(proof.inheritedFinishedReceipts, 1); assert.equal(proof.inheritedUnknownStarts, 1);
  packet.materials[0].url = "https://github.com/unknown/repo/issues/1";
  assert.throws(() => verifyPublicProvenance(s, packet, recovered.calls), /NOT_PUBLICLY_ATTESTED/);
  await writeFile(path.join(directory, "harness/interrupted-arm-v07.worker.test.ts"), "changed derived worker");
  await assert.rejects(readRecoveryProvenance(s, f.root), /RECOVERY_HELPER_CHANGED/);
});

async function runnableFixture(t) {
  const f = await onDisk(t), root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  await mkdir(path.join(f.root, "scripts"));
  for (const name of Object.keys(await reviewDependencyPins(root))) await writeFile(path.join(f.root, "scripts", name), await readFile(path.join(root, "scripts", name)));
  const batch = "fresh-semantic-synthetic-test-r1", prepared = await prepareFreshReview({ root: f.root, source: f.options, batch, processAlive: () => false });
  return { ...f, batch, prepared, args: { root: f.root, batch, expectedManifestSha256: prepared.manifestSha256, processAlive: () => false } };
}
const syntheticCredentials = async () => Buffer.from("N2C_RESUME_BASE_URL=https://sytokens.cn/v1\nN2C_RESUME_API_KEY=synthetic-offline-credential\n");
const syntheticResponse = requestBytes => {
  const context = JSON.parse(JSON.parse(requestBytes).messages[1].content);
  const review = { status: "uncertain", summary: "Synthetic response; no real semantic acceptance", findings: [], coverage: { passageRefs: context.passages.map(p => p.ref), limitations: ["Synthetic fixture only"] } };
  return { ok: true, httpStatus: 200, bytes: Buffer.from(JSON.stringify({ model: "gpt-6-luna", choices: [{ finish_reason: "stop", message: { content: JSON.stringify(review) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })), durationMs: 1 };
};
test("fresh runner prepares offline, requires pins/authorization, preserves research and resumes completed units without another call", async t => {
  const f = await runnableFixture(t), before = await readFile(path.join(f.arm, "execution/run.json"));
  assert.equal(f.prepared.status, "prepared_no_network_no_credentials_no_database");
  await assert.rejects(prepareFreshReview({ root: f.root, source: f.options, batch: f.batch, processAlive: () => false }), /EEXIST/);
  await assert.rejects(verifyFreshReview({ ...f.args, expectedManifestSha256: "f".repeat(64) }), /MANIFEST_CHANGED/);
  let calls = 0;
  await assert.rejects(runFreshReview({ ...f.args, credentialReader: () => { throw Error("must not read"); } }), /AUTHORIZATION/);
  const result = await runFreshReview({ ...f.args, executeAuthorized: true, credentialReader: syntheticCredentials, request: async ({ requestBytes }) => { calls++; return syntheticResponse(requestBytes); }, emit: () => {} });
  assert.equal(result.semanticOutcome, "uncertain"); assert.equal(result.qualityAcceptance, false); assert.equal(result.reportWriteback, false);
  assert.equal(calls, f.prepared.manifest.units.length); assert.equal(result.usage.physicalCalls, calls);
  const again = await runFreshReview({ ...f.args, executeAuthorized: true, resume: true, credentialReader: syntheticCredentials, request: async () => { throw Error("must not call again"); }, emit: () => {} });
  assert.equal(again.usage.physicalCalls, calls); assert((await readFile(path.join(f.arm, "execution/run.json"))).equals(before));
});
test("fresh runner keeps bounded retry receipts and rejects request mutation", async t => {
  const f = await runnableFixture(t); let calls = 0;
  const result = await runFreshReview({ ...f.args, executeAuthorized: true, credentialReader: syntheticCredentials, request: async ({ requestBytes }) => { calls++; return calls < 3 ? { ok: false, httpStatus: 503, code: "HTTP_NON_SUCCESS", durationMs: 1 } : syntheticResponse(requestBytes); }, sleep: async () => {}, random: () => 0, emit: () => {} });
  assert.equal(calls, result.expectedUnits + 2); assert.equal(result.usage.unknownUsageCalls, 2);
  const unit = f.prepared.manifest.units[0]; await writeFile(path.join(f.prepared.destination, unit.id, "request.json"), "mutated");
  await assert.rejects(verifyFreshReview(f.args), /REQUEST_CHANGED/);
});
test("fresh runner never guesses an interrupted call outcome", async t => {
  const f = await runnableFixture(t), dir = path.join(f.prepared.destination, f.prepared.manifest.units[0].id);
  await writeFile(path.join(dir, "attempt-1.start.json"), JSON.stringify({ startedAt: start, requestSha256: f.prepared.manifest.units[0].sha256, attempt: 1 }));
  await assert.rejects(runFreshReview({ ...f.args, executeAuthorized: true, resume: true, credentialReader: syntheticCredentials, request: async () => { throw Error("must not send"); }, emit: () => {} }), /INTERRUPTED_ATTEMPT/);
  assert.equal(await readFile(path.join(dir, "attempt-1.start.json"), "utf8"), JSON.stringify({ startedAt: start, requestSha256: f.prepared.manifest.units[0].sha256, attempt: 1 }));
});
test("fresh review rejects duplicate escaped/nested JSON keys without changing last-key-wins responses", () => {
  for (const raw of ['{"status":"pass","status":"uncertain"}', '{"x":{"status":1,"sta\\u0074us":2}}', "[".repeat(129) + "0" + "]".repeat(129)]) assert.throws(() => parseUniqueReviewJson(raw), /DUPLICATE_JSON_KEYS|NESTING_LIMIT/);
  assert.deepEqual(parseUniqueReviewJson('{"a":{"status":1},"b":{"status":2}}'), { a: { status: 1 }, b: { status: 2 } });
});
test("terminal auth errors stop the batch; schema/duplicate errors keep raw receipt and do not retry", async t => {
  const f = await runnableFixture(t); let calls = 0;
  const auth = await runFreshReview({ ...f.args, executeAuthorized: true, credentialReader: syntheticCredentials, request: async () => { calls++; return { ok: false, httpStatus: 403, code: "HTTP_NON_SUCCESS", durationMs: 1 }; }, emit: () => {} });
  assert.equal(calls, 1); assert.equal(auth.semanticOutcome, "failed"); assert.equal(auth.semanticCounts.not_run, auth.expectedUnits - 1);
  const other = await runnableFixture(t); calls = 0;
  const failed = await runFreshReview({ ...other.args, executeAuthorized: true, credentialReader: syntheticCredentials, request: async () => { calls++; return { ok: true, httpStatus: 200, durationMs: 1, bytes: Buffer.from(JSON.stringify({ model: "gpt-6-luna", choices: [{ finish_reason: "stop", message: { content: '{"status":"pass","status":"pass"}' } }] })) }; }, emit: () => {} });
  assert.equal(calls, failed.expectedUnits); assert(failed.units.every(u => u.code === "FRESH_REVIEW_DUPLICATE_JSON_KEYS" && u.attempt === 1 && u.status === "failed" && u.responseSha256));
});
test("fresh runner rejects helper mutations and a live review lock before reading credentials", async t => {
  const f = await runnableFixture(t); const lock = path.join(f.prepared.destination, ".active-review");
  await mkdir(lock); await writeFile(path.join(lock, "owner.json"), JSON.stringify({ id: "synthetic-lock", pid: process.pid }));
  // Source released PIDs use the test fixture, only the current review PID is alive.
  await assert.rejects(runFreshReview({ ...f.args, processAlive: pid => pid === process.pid, executeAuthorized: true, resume: true, credentialReader: () => { throw Error("must not read"); } }), /EXECUTOR_ALIVE/);
  await writeFile(path.join(f.root, "scripts/fresh-matrix-semantic-contract-v07.mjs"), "mutation");
  await assert.rejects(verifyFreshReview(f.args), /DEPENDENCIES_CHANGED/);
});
test("fresh runner CLI disallows scope changes, implicit pins and credential arguments", () => {
  const prep = ["--prepare-review", "--review-batch=fresh-semantic-fixture-r1", "--batch=fresh-comparison-20261004-r2", "--case=specific", "--engine=3", "--execution=execution", `--expected-arm-sha=${H}`, `--expected-terminal-sha=${H}`];
  assert.equal(runnerArguments(prep).source.engine, 3);
  const run = ["--run-review", "--review-batch=fresh-semantic-fixture-r1", `--expected-review-sha=${H}`, "--execute-authorized"];
  assert.equal(runnerArguments(run).expectedManifestSha256, H);
  for (const extra of ["--key=synthetic", "--case=consumer", "--units=review-0001"]) assert.throws(() => runnerArguments([...run, extra]));
  assert.throws(() => runnerArguments(run.slice(0, -1))); assert.throws(() => runnerArguments(prep.filter(a => !a.startsWith("--expected-terminal-sha="))));
});
