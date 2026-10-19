import test from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  ROOT, BATCH_RELATIVE, SOURCE, SOURCE_SHA256, MODEL, BASE_URL, APPENDIX_MARKER,
  MAX_REQUEST_BYTES, buildRequest, sha256, prepareReview, verifyPreparedReview,
  parseCredentials, assertNoSecret, singleRequest, validateReview, usageSummary,
  runReview, parseArguments,
} from "./gateway-report-review-v07.mjs";

// Tests never read real credentials and never use the real network. Only the
// approved metadata-minimized packet is read; every write is in an OS temp dir.
const sourceBytes = await readFile(path.join(ROOT, SOURCE));
const packet = JSON.parse(sourceBytes);
const built = buildRequest(packet);
const API_KEY = "unit-test-secret-0123456789";
const envBytes = Buffer.from(`N2C_RESUME_BASE_URL=${BASE_URL}\nN2C_RESUME_API_KEY=${API_KEY}\n`);
const credentials = parseCredentials(envBytes);
const clone = value => structuredClone(value);

function goodReview() {
  return {
    status: "uncertain", summary: "Fixture only, not a semantic conclusion.", findings: [],
    hypothesisVerdicts: built.content.expectedHypothesisIds.map(hypothesisId => ({ hypothesisId, status: "uncertain", explanation: "Synthetic test verdict.", evidenceIds: [], evidenceQuotes: [] })),
    coverage: { reviewedHypothesisIds: [...built.content.expectedHypothesisIds], reviewedEvidenceIds: [], mainReportReviewed: false, allOriginalsReviewed: false, limitations: ["Test fixture does not perform semantic review."] },
  };
}
function withFinding() {
  const result = goodReview(), original = built.content.originals[0];
  result.findings.push({ priority: "P2", kind: "claim", hypothesisIds: ["h1"], evidenceIds: [original.id], evidenceQuotes: [{ evidenceId: original.id, quote: original.text.slice(0, 30) }], reportQuote: built.content.mainReport.slice(0, 20), explanation: "Test finding only." });
  return result;
}
function envelope(review = goodReview(), extra = {}) {
  return { model: MODEL, choices: [{ finish_reason: "stop", message: { content: JSON.stringify(review) } }], ...extra };
}
const jsonResponse = value => new Response(JSON.stringify(value), { status: 200 });
async function tempWorkspace(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "need2code-gateway-review-test-"));
  t.after(async () => {
    const resolved = path.resolve(directory);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith("need2code-gateway-review-test-"));
    await rm(resolved, { recursive: true, force: true });
  });
  for (const relative of [SOURCE, "scripts/gateway-report-review-v07.mjs", "scripts/gateway-report-review-v07.test.mjs", "package.json", "package-lock.json"]) {
    const target = path.join(directory, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(path.join(ROOT, relative), target);
  }
  return directory;
}
const batchFile = (workspace, name) => path.join(workspace, BATCH_RELATIVE, name);

test("pinned input and request retain every full original and entire main report", () => {
  assert.equal(sha256(sourceBytes), SOURCE_SHA256);
  const request = JSON.parse(built.bytes), content = JSON.parse(request.messages[1].content);
  assert.equal(request.model, MODEL);
  assert.deepEqual(content.originals, packet.evidence);
  assert.equal(content.originals.length, 195);
  assert.deepEqual(content.evaluation, packet.evaluation);
  assert.deepEqual(content.hypotheses, packet.hypotheses);
  assert.deepEqual(content.markets, packet.markets);
  assert.equal(content.objective, packet.objective);
  assert.equal(content.audience, packet.audience);
  assert.equal(content.mainReport, packet.report.slice(0, packet.report.indexOf(APPENDIX_MARKER)));
  assert.ok(!content.mainReport.includes(APPENDIX_MARKER));
  assert.ok(built.bytes.length < MAX_REQUEST_BYTES);
  assert.ok(!Object.hasOwn(content, "blinding"));
  assert.ok(!Object.hasOwn(content, "instructions"));
});

test("ambiguous/missing appendix, missing originals and oversize fail without truncation", () => {
  for (const report of ["no boundary", `${packet.report}\n${APPENDIX_MARKER}\n`]) assert.throws(() => buildRequest({ ...packet, report }), /APPENDIX_BOUNDARY_NOT_UNIQUE/);
  assert.throws(() => buildRequest({ ...packet, evidence: packet.evidence.slice(1) }), /ALL_195_ORIGINALS_REQUIRED/);
  const large = clone(packet); large.evidence[0].text += "x".repeat(MAX_REQUEST_BYTES);
  assert.throws(() => buildRequest(large), /REQUEST_SIZE_GUARD_NO_TRUNCATION/);
});

test("reference validator accepts exact quotes but does not declare quality", () => {
  assert.equal(validateReview(withFinding(), built.content).status, "uncertain");
  const pass = goodReview(); pass.status = "pass"; pass.hypothesisVerdicts.forEach(v => { v.status = "pass"; });
  assert.throws(() => validateReview(pass, built.content), /PASS_WITH_INCOMPLETE_OR_ADVERSE_REVIEW/);
});

test("wrong evidence/report quotes, unknown ids and incomplete verdicts fail", () => {
  const cases = [
    [r => { r.findings[0].evidenceQuotes[0].quote = "fabricated-not-in-original-abcdef"; }, "EVIDENCE_QUOTE_NOT_EXACT"],
    [r => { r.findings[0].reportQuote = "fabricated-not-in-report-abcdef"; }, "REPORT_QUOTE_NOT_EXACT"],
    [r => { r.findings[0].evidenceIds = ["r999999"]; }, "UNKNOWN_OR_DUPLICATE_EVIDENCE_ID"],
    [r => { r.findings[0].evidenceQuotes[0].evidenceId = "r999999"; }, "UNKNOWN_EVIDENCE_ID"],
    [r => { r.findings[0].hypothesisIds = ["h999"]; }, "UNKNOWN_FINDING_HYPOTHESIS"],
    [r => { r.findings[0].evidenceQuotes = []; }, "CITATION_IDS_NOT_ALIGNED"],
    [r => { r.hypothesisVerdicts.pop(); }, "HYPOTHESIS_VERDICTS_INCOMPLETE"],
    [r => { r.hypothesisVerdicts[0].hypothesisId = "h2"; }, "HYPOTHESIS_VERDICTS_INCOMPLETE"],
    [r => { r.coverage.reviewedEvidenceIds = ["r999"]; }, "UNKNOWN_COVERAGE_REFERENCE"],
    [r => { r.coverage.allOriginalsReviewed = true; }, "COVERAGE_CLAIM_INCONSISTENT"],
    [r => { r.hypothesisVerdicts[0].status = "needs_revision"; }, "OVERALL_STATUS_NOT_CONSERVATIVE"],
  ];
  for (const [change, code] of cases) { const review = withFinding(); change(review); assert.throws(() => validateReview(review, built.content), new RegExp(code)); }
  const omission = withFinding(); omission.findings[0].kind = "omission"; omission.findings[0].reportQuote = null;
  assert.equal(validateReview(omission, built.content), omission);
});

test("credentials require the exact gateway and never fallback or expand", () => {
  assert.deepEqual(credentials, { baseUrl: BASE_URL, apiKey: API_KEY });
  assert.throws(() => parseCredentials(Buffer.from(`N2C_RESUME_BASE_URL=https://example.com/v1\nN2C_RESUME_API_KEY=${API_KEY}`)), /CREDENTIAL_BASE_NOT_EXACT_TARGET/);
  assert.throws(() => parseCredentials(Buffer.from(`N2C_RESUME_BASE_URL=${BASE_URL}/\nN2C_RESUME_API_KEY=${API_KEY}`)), /CREDENTIAL_BASE_NOT_EXACT_TARGET/);
  assert.throws(() => parseCredentials(Buffer.from(`${envBytes}\nN2C_RESUME_API_KEY=duplicate`)), /DUPLICATE_CREDENTIAL_VARIABLE/);
  assert.throws(() => parseCredentials(Buffer.from(`OPENAI_API_KEY=${API_KEY}`)), /CREDENTIAL_BASE_NOT_EXACT_TARGET/);
});

test("secret scanner detects literal, JSON-escaped, URL and base64 forms", () => {
  const complexKey = 'unit-test-"escaped\\secret-long';
  for (const leak of [complexKey, JSON.stringify(complexKey).slice(1, -1), encodeURIComponent(complexKey), Buffer.from(complexKey).toString("base64")]) assert.throws(() => assertNoSecret(Buffer.from(leak), complexKey), /RESPONSE_SECRET_DETECTED/);
});

test("prepare is offline, write-once and frozen inputs verify", async t => {
  const workspaceRoot = await tempWorkspace(t);
  const prepared = await prepareReview({ workspaceRoot });
  assert.equal(prepared.manifest.originalCount, 195);
  assert.equal(prepared.manifest.maxCalls, 1);
  assert.equal(prepared.manifest.retries, 0);
  assert.equal((await verifyPreparedReview({ workspaceRoot })).bytes.length, built.bytes.length);
  await assert.rejects(prepareReview({ workspaceRoot }), { code: "EEXIST" });
  assert.deepEqual((await readdir(prepared.destination)).sort(), ["manifest.json", "request.json"]);
});

test("changed source, frozen body, dependency and target each fail closed", async t => {
  for (const mode of ["source", "body", "dependency", "model"]) {
    const workspaceRoot = await tempWorkspace(t); await prepareReview({ workspaceRoot });
    let expected;
    if (mode === "source") { await writeFile(path.join(workspaceRoot, SOURCE), Buffer.concat([sourceBytes, Buffer.from("\n")])); expected = "SOURCE_PACKET_CHANGED"; }
    if (mode === "body") { await writeFile(batchFile(workspaceRoot, "request.json"), "{}"); expected = "FROZEN_REQUEST_CHANGED"; }
    if (mode === "dependency") { await writeFile(path.join(workspaceRoot, "package.json"), "{}"); expected = "FROZEN_DEPENDENCY_CHANGED"; }
    if (mode === "model") { const file = batchFile(workspaceRoot, "manifest.json"), manifest = JSON.parse(await readFile(file)); manifest.model = "different-model"; await writeFile(file, JSON.stringify(manifest)); expected = "FROZEN_TARGET_CHANGED"; }
    let reads = 0, calls = 0;
    await assert.rejects(runReview({ workspaceRoot, executeApproved: true, credentialReader: async () => { reads++; return envBytes; }, fetchImpl: async () => { calls++; return jsonResponse(envelope()); } }), new RegExp(expected));
    assert.equal(reads, 0); assert.equal(calls, 0);
  }
});

test("run requires explicit approval", async () => {
  await assert.rejects(runReview(), /EXPLICIT_EXECUTION_APPROVAL_REQUIRED/);
  assert.equal(parseArguments(["--prepare"]), "prepare");
  assert.equal(parseArguments(["--run", "--execute-approved"]), "run");
  for (const args of [[], ["--run"], ["--prepare", "--execute-approved"], ["--run", "--execute-approved", "--repair"]]) assert.throws(() => parseArguments(args), /USE_PREPARE_OR_EXPLICIT_APPROVED_RUN/);
});

test("one exact request, safe response persistence, unknown usage and no duplicate batch run", async t => {
  const workspaceRoot = await tempWorkspace(t); await prepareReview({ workspaceRoot }); let calls = 0;
  const raw = JSON.stringify(envelope());
  const fetchImpl = async (url, options) => {
    calls++; assert.equal(url, `${BASE_URL}/chat/completions`); assert.equal(options.redirect, "error");
    assert.equal(options.method, "POST"); assert.equal(options.headers.authorization, `Bearer ${API_KEY}`);
    assert.ok(Buffer.from(options.body).equals(built.bytes)); assert.ok(options.signal instanceof AbortSignal);
    return new Response(raw, { status: 200 });
  };
  const args = { workspaceRoot, executeApproved: true, credentialReader: async () => envBytes, fetchImpl };
  const result = await runReview(args);
  assert.equal(result.outcome, "review_received"); assert.equal(result.semanticStatus, "uncertain");
  assert.equal(result.schemaAndReferencesValid, true); assert.equal(result.qualityAcceptance, false);
  assert.equal(result.fullAgentAcceptance, false); assert.equal(result.underlyingModelIdentityVerified, false);
  assert.equal(result.usage.promptTokens, null); assert.equal(result.usage.cost, null);
  assert.equal(await readFile(batchFile(workspaceRoot, "response.raw.json"), "utf8"), raw);
  await assert.rejects(runReview(args), { code: "EEXIST" }); assert.equal(calls, 1);
});

test("invalid JSON, wrong quote, model mismatch and truncated output preserve safe bytes", async t => {
  const badQuote = withFinding(); badQuote.findings[0].evidenceQuotes[0].quote = "invented-quote-does-not-exist-abcdefghijklmnopqrstuvwxyz";
  for (const [raw, code] of [
    ["not-json", "RESPONSE_INVALID_JSON"],
    [JSON.stringify(envelope(badQuote)), "EVIDENCE_QUOTE_NOT_EXACT"],
    [JSON.stringify(envelope({ ...goodReview(), status: "invalid" })), "INVALID_REVIEW_STATUS_OR_SUMMARY"],
    [JSON.stringify(envelope(goodReview(), { model: "other-model" })), "RESPONSE_MODEL_MISMATCH"],
    [JSON.stringify({ model: MODEL, choices: [{ finish_reason: "length", message: { content: "{}" } }] }), "RESPONSE_CONTENT_OR_FINISH_INVALID"],
  ]) {
    const workspaceRoot = await tempWorkspace(t); await prepareReview({ workspaceRoot }); let calls = 0;
    const result = await runReview({ workspaceRoot, executeApproved: true, credentialReader: async () => envBytes, fetchImpl: async () => { calls++; return new Response(raw, { status: 200 }); } });
    assert.equal(result.errorCode, code); assert.equal(result.outcome, "failed"); assert.equal(calls, 1);
    assert.equal(await readFile(batchFile(workspaceRoot, "response.raw.json"), "utf8"), raw);
    await assert.rejects(readFile(batchFile(workspaceRoot, "review.json")), { code: "ENOENT" });
  }
});

test("input changes during the call fail after preserving safe response bytes", async t => {
  for (const mode of ["source", "dependency", "manifest"]) {
    const workspaceRoot = await tempWorkspace(t); await prepareReview({ workspaceRoot });
    const raw = JSON.stringify(envelope());
    const result = await runReview({ workspaceRoot, executeApproved: true, credentialReader: async () => envBytes, fetchImpl: async () => {
      if (mode === "source") await writeFile(path.join(workspaceRoot, SOURCE), Buffer.concat([sourceBytes, Buffer.from("\n")]));
      if (mode === "dependency") await writeFile(path.join(workspaceRoot, "package.json"), "{}");
      if (mode === "manifest") { const file = batchFile(workspaceRoot, "manifest.json"), manifest = JSON.parse(await readFile(file)); manifest.preparedAt = "changed"; await writeFile(file, JSON.stringify(manifest)); }
      return new Response(raw, { status: 200 });
    } });
    assert.equal(result.outcome, "failed"); assert.equal(result.inputsUnchangedAfterCall, false);
    assert.equal(result.errorCode, "POST_CALL_INTEGRITY_FAILED"); assert.ok(result.postCallIntegrityError);
    assert.equal(await readFile(batchFile(workspaceRoot, "response.raw.json"), "utf8"), raw);
    await assert.rejects(readFile(batchFile(workspaceRoot, "review.json")), { code: "ENOENT" });
  }
});

test("HTTP errors and leaked secrets persist only allowlisted metadata", async t => {
  for (const [status, payload, expected] of [[403, `server error with ${API_KEY}`, "HTTP_NON_SUCCESS"], [200, `{"leaked":"${API_KEY}"}`, "RESPONSE_SECRET_DETECTED"]]) {
    const workspaceRoot = await tempWorkspace(t); await prepareReview({ workspaceRoot }); let calls = 0;
    const result = await runReview({ workspaceRoot, executeApproved: true, credentialReader: async () => envBytes, fetchImpl: async () => { calls++; return new Response(payload, { status }); } });
    assert.equal(result.errorCode, expected); assert.equal(calls, 1);
    await assert.rejects(readFile(batchFile(workspaceRoot, "response.raw.json")), { code: "ENOENT" });
    assert.ok(!(await readFile(batchFile(workspaceRoot, "result.json"), "utf8")).includes(API_KEY));
  }
});

test("transport timeout aborts and never retries; wrong request model never sends", async () => {
  let calls = 0, signal;
  const result = await singleRequest({ requestBytes: built.bytes, credentials, timeoutMs: 10, fetchImpl: async (_url, options) => { calls++; signal = options.signal; return new Promise(() => {}); } });
  assert.equal(result.code, "REQUEST_TIMEOUT"); assert.equal(calls, 1); assert.equal(signal.aborted, true);
  await assert.rejects(singleRequest({ requestBytes: Buffer.from('{"model":"wrong"}'), credentials, fetchImpl: async () => { calls++; } }), /REQUEST_TARGET_OR_SIZE_INVALID/);
  assert.equal(calls, 1);
});

test("usage records known nonnegative integer values, missing is unknown not zero", () => {
  assert.deepEqual(usageSummary({ usage: { prompt_tokens: 0, completion_tokens: 12, total_tokens: 12 } }), { promptTokens: 0, completionTokens: 12, totalTokens: 12, reasoningTokens: null, source: "provider_self_report", pricing: "unknown", cost: null });
  assert.equal(usageSummary({ usage: { prompt_tokens: -1, completion_tokens: "12", total_tokens: NaN } }).promptTokens, null);
  assert.equal(usageSummary(null).totalTokens, null);
});
