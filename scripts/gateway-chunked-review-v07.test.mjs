import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { MODEL, BASE_URL, sha256, usageSummary } from "./gateway-report-review-v07.mjs";
import { executeUnit, decodeReview, summarizeUsage, renderResult } from "./gateway-chunked-review-v07.mjs";

// All inputs are synthetic. No real credentials, public packet, gateway or DB is read.
const credentials = { baseUrl: BASE_URL, apiKey: "synthetic-unit-secret-1234567890" };
const requestBytes = Buffer.from(JSON.stringify({ model: MODEL, messages: [], response_format: { type: "json_object" } }));
const unit = { id: "shard-1", bytes: requestBytes };
const jsonBytes = value => Buffer.from(JSON.stringify(value));
const reviewBytes = value => jsonBytes({ model: MODEL, choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }] });
const passValidator = value => value;
const response = (value, extra = {}) => ({ ok: true, httpStatus: 200, durationMs: 1, bytes: reviewBytes(value), ...extra });
const failure = (status = 429, extra = {}) => ({ ok: false, httpStatus: status, code: "HTTP_NON_SUCCESS", durationMs: 1, bytes: jsonBytes({ error: { message: "fixture" } }), ...extra });
async function temporary(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "need2code-chunked-driver-test-"));
  const dir = path.join(root, unit.id); await mkdir(dir);
  t.after(async () => {
    const target = path.resolve(root);
    assert.equal(path.dirname(target), path.resolve(os.tmpdir()));
    assert.ok(path.basename(target).startsWith("need2code-chunked-driver-test-"));
    await rm(target, { recursive: true, force: true });
  });
  return dir;
}
const readJson = async file => JSON.parse(await readFile(file, "utf8"));
function options(dir, extra = {}) {
  return { dir, unit, credentials, validator: passValidator, verifyIntegrity: async () => {}, sleep: async () => {}, random: () => 0, ...extra };
}

test("retryable failures consume exactly three physical slots and archive every safe response", async t => {
  const dir = await temporary(t); let calls = 0; const waits = [];
  const result = await executeUnit(options(dir, { request: async () => { calls++; return failure(); }, sleep: async ms => waits.push(ms) }));
  assert.equal(calls, 3); assert.deepEqual(waits, [5000, 10000]); assert.equal(result.attempt, 3);
  assert.equal(result.status, "failed"); assert.equal(result.retryScheduled, false);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const start = await readJson(path.join(dir, `attempt-${attempt}.start.json`));
    const saved = await readJson(path.join(dir, `attempt-${attempt}.result.json`));
    const bytes = await readFile(path.join(dir, `attempt-${attempt}.response.json`));
    assert.equal(start.requestSha256, sha256(requestBytes)); assert.equal(saved.responseSha256, sha256(bytes));
  }
});

test("401 is terminal and a valid needs_revision is never retried to select a nicer answer", async t => {
  for (const raw of [failure(401), response({ verdict: "needs_revision", summary: "fixture only" })]) {
    const dir = await temporary(t); let calls = 0;
    const result = await executeUnit(options(dir, { request: async () => { calls++; return raw; }, sleep: async () => assert.fail("must not sleep") }));
    assert.equal(calls, 1); assert.equal(result.retryScheduled, false);
    assert.equal(result.status, raw.ok ? "validated" : "failed");
    if (raw.ok) assert.equal(result.output.verdict, "needs_revision");
  }
});

test("schema-invalid HTTP 200 is terminal with safe raw response retained", async t => {
  const dir = await temporary(t); let calls = 0;
  const result = await executeUnit(options(dir, {
    request: async () => { calls++; return response({ invalid: true }); },
    validator() { throw Object.assign(new Error("fixture validation failure"), { code: "INVALID_SHARD_KEYS" }); },
  }));
  assert.equal(calls, 1); assert.equal(result.status, "failed"); assert.equal(result.code, "INVALID_SHARD_KEYS");
  assert.equal(result.retryScheduled, false); assert.equal(result.inputsUnchanged, true);
  assert.equal((await readFile(path.join(dir, "attempt-1.response.json"))).toString(), reviewBytes({ invalid: true }).toString());
});

test("saved validated result resumes without a call and checks raw bytes and output", async t => {
  const dir = await temporary(t); const args = options(dir, { request: async () => response({ verdict: "uncertain" }) });
  const first = await executeUnit(args);
  const resumed = await executeUnit({ ...args, request: async () => assert.fail("resume must not call") });
  assert.deepEqual(resumed, first);
  await writeFile(path.join(dir, "attempt-1.response.json"), reviewBytes({ verdict: "pass" }));
  await assert.rejects(executeUnit(args), /RESUME_RESPONSE_CHANGED/);
  await writeFile(path.join(dir, "attempt-1.response.json"), reviewBytes({ verdict: "uncertain" }));
  const edited = { ...first, output: { verdict: "pass" } };
  await writeFile(path.join(dir, "result.json"), jsonBytes(edited));
  await assert.rejects(executeUnit(args), /RESUME_OUTPUT_CHANGED/);
});

test("pre-call integrity failure sends nothing; post-call failure saves the response and stops retries", async t => {
  for (const after of [false, true]) {
    const dir = await temporary(t); let checks = 0, calls = 0;
    const args = options(dir, { verifyIntegrity: async () => {
      checks++; if (!after || checks > 2) throw Object.assign(new Error("fixture changed"), { code: "FROZEN_REQUEST_CHANGED" });
    }, request: async () => { calls++; return failure(); } });
    if (!after) await assert.rejects(executeUnit(args), { code: "FROZEN_REQUEST_CHANGED" });
    else {
      const result = await executeUnit(args);
      assert.equal(result.inputsUnchanged, false); assert.equal(result.retryScheduled, false); assert.equal(result.code, "FROZEN_REQUEST_CHANGED");
      assert.ok(result.responseSha256);
    }
    assert.equal(calls, after ? 1 : 0);
  }
});

test("interrupted start with no result requires reconciliation and never guesses another call", async t => {
  const dir = await temporary(t);
  await writeFile(path.join(dir, "attempt-1.start.json"), jsonBytes({ requestSha256: sha256(requestBytes), attempt: 1 }));
  await assert.rejects(executeUnit(options(dir, { request: async () => assert.fail("ambiguous call must not repeat") })), /INTERRUPTED_ATTEMPT_REQUIRES_RECONCILIATION/);
});

test("resume after attempt result but before unit summary still verifies the response", async t => {
  const dir = await temporary(t);
  await executeUnit(options(dir, { request: async () => response({ verdict: "uncertain" }) }));
  await rm(path.join(dir, "result.json"));
  await writeFile(path.join(dir, "attempt-1.response.json"), reviewBytes({ verdict: "pass" }));
  await assert.rejects(executeUnit(options(dir, { request: async () => assert.fail("completed call must not repeat") })), /RESUME_RESPONSE_CHANGED/);
});

test("resume does not trust a terminal failure's forged retryScheduled flag", async t => {
  const dir = await temporary(t);
  await executeUnit(options(dir, { request: async () => failure(401) }));
  await rm(path.join(dir, "result.json"));
  const file = path.join(dir, "attempt-1.result.json"), saved = await readJson(file);
  saved.retryScheduled = true; await writeFile(file, jsonBytes(saved));
  let calls = 0;
  try { await executeUnit(options(dir, { request: async () => { calls++; return failure(401); } })); } catch { /* Failing closed is also safe. */ }
  assert.equal(calls, 0, "an existing 401 must remain terminal on resume");
});

test("resume honors a pending retry delay rather than immediately sending the next slot", async t => {
  const dir = await temporary(t);
  await assert.rejects(executeUnit(options(dir, { request: async () => failure(429, { retryAfterMs: 60000 }), sleep: async () => { throw new Error("simulated process exit during wait"); } })), /simulated process exit/);
  let slept = false, calls = 0;
  await executeUnit(options(dir, { sleep: async ms => { assert.ok(ms > 0 && ms <= 61000); slept = true; }, request: async () => {
    assert.equal(slept, true, "Retry-After must be honored after resume"); calls++; return response({ verdict: "uncertain" });
  } }));
  assert.equal(calls, 1);
});

test("decoding rejects mismatched model, malformed envelope and malformed review", () => {
  assert.throws(() => decodeReview(Buffer.from("not-json"), passValidator), /RESPONSE_INVALID_JSON/);
  assert.throws(() => decodeReview(jsonBytes({ model: "other" }), passValidator), /RESPONSE_MODEL_MISMATCH/);
  assert.throws(() => decodeReview(jsonBytes({ model: MODEL, choices: [] }), passValidator), /RESPONSE_CONTENT_OR_FINISH_INVALID/);
  assert.throws(() => decodeReview(jsonBytes({ model: MODEL, choices: [{ finish_reason: "stop", message: { content: "not-json" } }] }), passValidator), /REVIEW_INVALID_JSON/);
  assert.equal(decodeReview(reviewBytes({ verdict: "needs_revision" }), passValidator).output.verdict, "needs_revision");
});

test("usage rollup separates unknown calls from known provider subtotals", () => {
  const result = summarizeUsage([{ usage: usageSummary(null) }, { usage: usageSummary({ usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 } }) }]);
  assert.equal(result.physicalCalls, 2); assert.equal(result.unknownUsageCalls, 1); assert.equal(result.allCallsUsageKnown, false);
  assert.equal(result.knownReportedTokens.totalTokens, 5); assert.equal(result.cost, null); assert.equal(result.pricing, "unknown");
});

test("render includes market source refs and exact selected market passage", () => {
  const marketText = "Synthetic exact market quotation.";
  const result = {
    finishedAt: "2026-10-04T00:00:00.000Z", shards: [], usage: summarizeUsage([]),
    aggregate: { output: { verdict: "uncertain", summary: "fixture", hypotheses: [], findingAssessments: [],
      marketDifferences: [{ market: "zh", assessment: "fixture", sourceRefs: ["p0-0"], evidenceQuotes: [{ ref: "p0-0", evidenceId: "r1", quote: marketText }], limitations: ["fixture limit"] }], limitations: ["limited"], nextActions: ["confirm"] } },
  };
  const rendered = renderResult(result, { hypotheses: [] });
  assert.ok(rendered.includes("p0-0")); assert.ok(rendered.includes(marketText));
  assert.ok(rendered.includes("模型复核不是人工验收"));
});
