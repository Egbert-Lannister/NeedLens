import test from "node:test";
import assert from "node:assert/strict";
import { MODEL, BASE_URL, MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES, parseCredentials } from "./gateway-report-review-v07.mjs";
import { ENDPOINT, RETRY_POLICY, attemptRequest, parseRetryAfterMs, shouldRetry, backoffMs } from "./gateway-retry-transport-v07.mjs";

// Only synthetic inputs and injected fetch are used. No filesystem/credential/network reads.
const API_KEY = "synthetic-test-key-0123456789";
const credentials = parseCredentials(Buffer.from(`N2C_RESUME_BASE_URL=${BASE_URL}\nN2C_RESUME_API_KEY=${API_KEY}`));
const requestBytes = Buffer.from(JSON.stringify({ model: MODEL, response_format: { type: "json_object" }, messages: [{ role: "user", content: "synthetic fixture" }] }));
const call = options => attemptRequest({ requestBytes, credentials, ...options });
const envelope = extra => ({ model: MODEL, choices: [{ finish_reason: "stop", message: { content: '{"status":"needs_revision"}' } }], ...extra });

test("one exact non-streaming native fetch call and safe complete bytes", async () => {
  let calls = 0; const raw = JSON.stringify(envelope({ usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 } }));
  const result = await call({ fetchImpl: async (url, options) => {
    calls++; assert.equal(url, ENDPOINT); assert.equal(url, "https://sytokens.cn/v1/chat/completions");
    assert.equal(options.method, "POST"); assert.equal(options.redirect, "error");
    assert.equal(options.headers.authorization, `Bearer ${API_KEY}`);
    assert.ok(options.body.equals(requestBytes)); assert.ok(options.signal instanceof AbortSignal);
    return new Response(raw, { status: 200 });
  } });
  assert.equal(calls, 1); assert.equal(result.ok, true); assert.equal(result.httpStatus, 200);
  assert.equal(result.bytes.toString(), raw); assert.ok(result.durationMs >= 0);
  assert.equal(result.usage.promptTokens, 4); assert.equal(result.usage.cost, null);
  assert.equal(shouldRetry(result, 1), false);
});

test("HTTP error bytes are retained after checking secrets; unknown usage stays unknown", async () => {
  for (const status of [403, 429, 500]) {
    const raw = JSON.stringify({ error: { message: "synthetic failure" } });
    const result = await call({ fetchImpl: async () => new Response(raw, { status, headers: { "retry-after": "2" } }) });
    assert.equal(result.ok, false); assert.equal(result.httpStatus, status); assert.equal(result.code, "HTTP_NON_SUCCESS");
    assert.equal(result.bytes.toString(), raw); assert.equal(result.retryAfterMs, 2000); assert.equal(result.usage.totalTokens, null);
    assert.equal(shouldRetry(result, 1), status !== 403);
  }
});

test("bad model, protocol, request size, target and timeout fail before fetch", async () => {
  let calls = 0; const fetchImpl = async () => { calls++; throw new Error("must never send"); };
  for (const options of [
    { requestBytes: Buffer.from('{"model":"wrong"}') },
    { requestBytes: Buffer.alloc(MAX_REQUEST_BYTES + 1) },
    { requestBytes: Buffer.from("not-json") },
    { requestBytes: Buffer.from(JSON.stringify({ model: MODEL, stream: true })) },
    { credentials: { ...credentials, baseUrl: "https://example.com/v1" } },
    { credentials: { ...credentials, apiKey: "short" } },
    { timeoutMs: 300001 }, { timeoutMs: 0 },
  ]) {
    const result = await call({ ...options, fetchImpl });
    assert.equal(result.ok, false); assert.equal(result.httpStatus, null); assert.equal(shouldRetry(result, 1), false);
  }
  assert.equal(calls, 0);
});

test("timeout aborts a fake fetch and does not hide retry inside transport", async () => {
  let signal, calls = 0;
  const result = await call({ timeoutMs: 10, fetchImpl: async (_url, options) => {
    calls++; signal = options.signal;
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error(`raw ${API_KEY}`)), { once: true }));
  } });
  assert.equal(result.code, "REQUEST_TIMEOUT"); assert.equal(result.httpStatus, null);
  assert.equal(calls, 1); assert.equal(signal.aborted, true); assert.equal(shouldRetry(result, 1), true);
  assert.ok(!JSON.stringify(result).includes(API_KEY));
});

test("received HTTP status and safe header metadata survive body timeout", async () => {
  for (const status of [200, 403, 429]) {
    const headers = [];
    const result = await call({ timeoutMs: 10, onHeaders: async value => { headers.push(value); }, fetchImpl: async () => new Response(new ReadableStream({ pull() { return new Promise(() => {}); } }), { status, headers: { "retry-after": "120", "x-request-id": API_KEY } }) });
    assert.equal(result.code, "REQUEST_TIMEOUT"); assert.equal(result.httpStatus, status);
    assert.equal(result.retryAfterMs, 60000); assert.deepEqual(headers, [{ httpStatus: status, retryAfterMs: 60000 }]);
    assert.equal(result.bytes, undefined); assert.equal(shouldRetry(result, 1), status !== 403);
  }
});

test("oversize response and secret-bearing body are terminal with no bytes", async () => {
  for (const status of [200, 500]) {
    const large = await call({ fetchImpl: async () => new Response(Buffer.alloc(MAX_RESPONSE_BYTES + 1), { status }) });
    assert.equal(large.code, "RESPONSE_SIZE_GUARD"); assert.equal(large.httpStatus, status); assert.equal(large.bytes, undefined); assert.equal(shouldRetry(large, 1), false);
    for (const secret of [API_KEY, encodeURIComponent(API_KEY), Buffer.from(API_KEY).toString("base64"), "sk-1234567890abcdefghijklmnop"]) {
      const result = await call({ fetchImpl: async () => new Response(JSON.stringify({ error: secret }), { status }) });
      assert.equal(result.code, "RESPONSE_SECRET_DETECTED"); assert.equal(result.httpStatus, status); assert.equal(result.bytes, undefined);
      assert.equal(shouldRetry(result, 1), false); assert.ok(!JSON.stringify(result).includes(secret));
    }
  }
});

test("provider policy and model mismatch are terminal even with transient HTTP status", async () => {
  for (const status of [200, 500]) {
    for (const [raw, code] of [[{ error: { code: "content_policy_violation" } }, "RESPONSE_POLICY_ERROR"], [{ model: "different-model" }, "RESPONSE_MODEL_MISMATCH"]]) {
      const result = await call({ fetchImpl: async () => new Response(JSON.stringify(raw), { status }) });
      assert.equal(result.code, code); assert.equal(result.bytes.toString(), JSON.stringify(raw)); assert.equal(shouldRetry(result, 1), false);
    }
  }
});

test("network error and callback error expose only safe fixed codes", async () => {
  const network = await call({ fetchImpl: async () => { throw new Error(`provider ${API_KEY}`); } });
  assert.equal(network.code, "NETWORK_ERROR"); assert.equal(shouldRetry(network, 1), true); assert.ok(!JSON.stringify(network).includes(API_KEY));
  const callback = await call({ fetchImpl: async () => new Response("{}", { status: 429 }), onHeaders() { throw new Error(API_KEY); } });
  assert.equal(callback.code, "HEADERS_CALLBACK_FAILED"); assert.equal(callback.httpStatus, 429); assert.equal(shouldRetry(callback, 1), false);
});

test("retry classifier freezes three total attempts and excludes semantic decisions", () => {
  assert.ok(Object.isFrozen(RETRY_POLICY)); assert.ok(Object.isFrozen(RETRY_POLICY.httpStatuses));
  for (const status of RETRY_POLICY.httpStatuses) {
    const result = { ok: false, httpStatus: status, code: "HTTP_NON_SUCCESS" };
    assert.equal(shouldRetry(result, 1), true); assert.equal(shouldRetry(result, 2), true);
    for (const attempt of [0, 3, 4, -1, 1.5, NaN]) assert.equal(shouldRetry(result, attempt), false);
  }
  for (const status of [400, 401, 402, 403, 404, 501]) for (const code of ["HTTP_NON_SUCCESS", "NETWORK_ERROR", "REQUEST_TIMEOUT"]) assert.equal(shouldRetry({ ok: false, code, httpStatus: status }, 1), false);
  for (const code of ["RESPONSE_POLICY_ERROR", "RESPONSE_MODEL_MISMATCH", "RESPONSE_SECRET_DETECTED", "REVIEW_INVALID_JSON", "pass", "needs_revision"]) assert.equal(shouldRetry({ ok: false, code, httpStatus: 200 }, 1), false);
  for (const status of ["pass", "needs_revision", "uncertain"]) assert.equal(shouldRetry({ ok: true, semanticStatus: status, httpStatus: 200 }, 1), false);
});

test("numeric Retry-After parsing, capped exponential backoff and jitter validation", () => {
  assert.equal(parseRetryAfterMs(" 0 "), 0); assert.equal(parseRetryAfterMs("1.25"), 1250);
  assert.equal(parseRetryAfterMs("120"), 60000);
  for (const value of [undefined, 1, "-1", "NaN", "Infinity", "1e2", "Sun, 04 Oct 2026 10:00:00 GMT", ""]) assert.equal(parseRetryAfterMs(value), undefined);
  const result = { ok: false, httpStatus: 429, code: "HTTP_NON_SUCCESS" };
  assert.equal(backoffMs(result, 1, () => 0), 5000); assert.equal(backoffMs(result, 2, () => 1), 11000);
  assert.equal(backoffMs({ ...result, retryAfterMs: 60000 }, 1, () => 1), 61000);
  assert.equal(backoffMs({ ...result, retryAfterMs: 1000 }, 1, () => 0.5), 5500);
  assert.throws(() => backoffMs(result, 3), /RETRY_NOT_ALLOWED/);
  assert.throws(() => backoffMs(result, 1, () => 1.1), /INVALID_JITTER_VALUE/);
  assert.throws(() => backoffMs({ ...result, retryAfterMs: NaN }, 1), /INVALID_RETRY_AFTER/);
});
