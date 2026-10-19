/** One native-fetch attempt. No reads, writes, logging, semantic grading, or hidden retries. */
import {
  BASE_URL, MODEL, TIMEOUT_MS, MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES,
  assertNoSecret, usageSummary,
} from "./gateway-report-review-v07.mjs";

export const ENDPOINT = "https://sytokens.cn/v1/chat/completions";
export const RETRY_POLICY = Object.freeze({
  maxAttempts: 3, maxRetries: 2, timeoutMs: TIMEOUT_MS,
  baseDelayMs: 5_000, maxRetryAfterMs: 60_000, maxJitterMs: 1_000,
  httpStatuses: Object.freeze([408, 409, 429, 500, 502, 503, 504]),
});
const ensure = (value, code) => { if (!value) throw Object.assign(new Error(code), { code }); };
const SAFE_CODES = new Set([
  "CREDENTIAL_BASE_NOT_EXACT_TARGET", "CREDENTIAL_KEY_INVALID", "REQUEST_INVALID_BYTES",
  "REQUEST_INVALID_JSON", "REQUEST_TARGET_OR_SIZE_INVALID", "REQUEST_PROTOCOL_INVALID",
  "INVALID_TIMEOUT", "INVALID_FETCH", "INVALID_HEADERS_CALLBACK", "HEADERS_CALLBACK_FAILED",
  "INVALID_HTTP_STATUS", "RESPONSE_BODY_MISSING", "RESPONSE_SECRET_DETECTED",
  "RESPONSE_SIZE_GUARD", "REQUEST_TIMEOUT", "RESPONSE_MODEL_MISMATCH", "RESPONSE_POLICY_ERROR",
]);
const POLICY_CODES = new Set([
  "content_policy_violation", "content_filter", "content_filtered", "policy_violation",
  "safety_violation", "moderation_blocked", "responsible_ai_policy_violation",
]);

/** HTTP-date Retry-After values are deliberately unsupported; never persist the raw header. */
export function parseRetryAfterMs(value) {
  if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim())) return undefined;
  const seconds = Number(value.trim());
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.min(RETRY_POLICY.maxRetryAfterMs, Math.ceil(seconds * 1_000));
}

/** attempt is the 1-based number of the attempt that just completed. */
export function shouldRetry(result, attempt) {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt >= RETRY_POLICY.maxAttempts) return false;
  if (!result || result.ok !== false) return false;
  // An explicitly terminal status wins even if reading that response later times out.
  if (result.httpStatus != null && !RETRY_POLICY.httpStatuses.includes(result.httpStatus)
    && !(result.httpStatus >= 200 && result.httpStatus <= 299)) return false;
  if (result.code === "REQUEST_TIMEOUT" || result.code === "NETWORK_ERROR") return true;
  return result.code === "HTTP_NON_SUCCESS" && RETRY_POLICY.httpStatuses.includes(result.httpStatus);
}

/** Retry-After is a minimum within its 60s cap; exponential backoff is 5s, then 10s. */
export function backoffMs(result, attempt, random = Math.random) {
  ensure(shouldRetry(result, attempt), "RETRY_NOT_ALLOWED");
  ensure(typeof random === "function", "INVALID_JITTER_SOURCE");
  const jitter = random();
  ensure(typeof jitter === "number" && Number.isFinite(jitter) && jitter >= 0 && jitter <= 1, "INVALID_JITTER_VALUE");
  const retryAfter = result.retryAfterMs;
  ensure(retryAfter === undefined || (Number.isFinite(retryAfter) && retryAfter >= 0), "INVALID_RETRY_AFTER");
  const base = Math.max(RETRY_POLICY.baseDelayMs * 2 ** (attempt - 1), Math.min(retryAfter ?? 0, RETRY_POLICY.maxRetryAfterMs));
  return base + Math.floor(jitter * RETRY_POLICY.maxJitterMs);
}

/** Safe bytes are returned for HTTP failures too. The caller archives them before retrying. */
export async function attemptRequest({ requestBytes, credentials, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS, onHeaders } = {}) {
  const started = performance.now();
  let httpStatus = null, retryAfterMs, timer, reader, complete = false;
  const controller = new AbortController();
  const finish = fields => ({
    ...fields, httpStatus, durationMs: Math.max(0, Math.round(performance.now() - started)),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  });
  try {
    ensure(credentials?.baseUrl === BASE_URL, "CREDENTIAL_BASE_NOT_EXACT_TARGET");
    ensure(typeof credentials.apiKey === "string" && credentials.apiKey.length >= 8 && !/\s/.test(credentials.apiKey), "CREDENTIAL_KEY_INVALID");
    ensure(Buffer.isBuffer(requestBytes) || requestBytes instanceof Uint8Array, "REQUEST_INVALID_BYTES");
    ensure(requestBytes.byteLength <= MAX_REQUEST_BYTES, "REQUEST_TARGET_OR_SIZE_INVALID");
    const body = Buffer.from(requestBytes); // Stable per-attempt copy; caller cannot mutate a live request.
    let request;
    try { request = JSON.parse(body.toString("utf8")); } catch { ensure(false, "REQUEST_INVALID_JSON"); }
    ensure(request?.model === MODEL, "REQUEST_TARGET_OR_SIZE_INVALID");
    ensure((request.stream === undefined || request.stream === false) && request.response_format?.type === "json_object" && Array.isArray(request.messages), "REQUEST_PROTOCOL_INVALID");
    ensure(Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= TIMEOUT_MS, "INVALID_TIMEOUT");
    ensure(typeof fetchImpl === "function", "INVALID_FETCH");
    ensure(onHeaders === undefined || typeof onHeaders === "function", "INVALID_HEADERS_CALLBACK");
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(Object.assign(new Error("REQUEST_TIMEOUT"), { code: "REQUEST_TIMEOUT" }));
      }, timeoutMs);
    });
    const operation = (async () => {
      const response = await fetchImpl(ENDPOINT, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${credentials.apiKey}` },
        body, redirect: "error", signal: controller.signal,
      });
      ensure(!complete && !controller.signal.aborted, "REQUEST_TIMEOUT");
      ensure(Number.isInteger(response.status) && response.status >= 100 && response.status <= 599, "INVALID_HTTP_STATUS");
      httpStatus = response.status;
      retryAfterMs = parseRetryAfterMs(response.headers?.get?.("retry-after"));
      if (onHeaders) {
        try { await onHeaders({ httpStatus, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) }); }
        catch { ensure(false, "HEADERS_CALLBACK_FAILED"); }
      }
      ensure(!complete && !controller.signal.aborted, "REQUEST_TIMEOUT");
      reader = response.body?.getReader();
      ensure(reader, "RESPONSE_BODY_MISSING");
      const chunks = []; let length = 0;
      while (true) {
        const part = await reader.read();
        ensure(!complete && !controller.signal.aborted, "REQUEST_TIMEOUT");
        if (part.done) break;
        length += part.value.byteLength;
        ensure(length <= MAX_RESPONSE_BYTES, "RESPONSE_SIZE_GUARD");
        chunks.push(Buffer.from(part.value));
      }
      const bytes = Buffer.concat(chunks);
      assertNoSecret(bytes, credentials.apiKey);
      let envelope;
      try { envelope = JSON.parse(bytes.toString("utf8")); } catch { /* Caller validates JSON/schema. */ }
      const usage = usageSummary(envelope);
      if ([envelope?.error?.code, envelope?.error?.type].some(code => typeof code === "string" && POLICY_CODES.has(code.toLowerCase()))) {
        return { ok: false, code: "RESPONSE_POLICY_ERROR", bytes, usage };
      }
      if (envelope?.model !== undefined && envelope.model !== MODEL) return { ok: false, code: "RESPONSE_MODEL_MISMATCH", bytes, usage };
      return { ok: httpStatus >= 200 && httpStatus <= 299, ...(httpStatus < 200 || httpStatus >= 300 ? { code: "HTTP_NON_SUCCESS" } : {}), bytes, usage };
    })();
    return finish(await Promise.race([timeout, operation]));
  } catch (error) {
    // Never forward provider errors/messages, headers, or partial bodies into diagnostics.
    const code = SAFE_CODES.has(error?.code) ? error.code : controller.signal.aborted ? "REQUEST_TIMEOUT" : "NETWORK_ERROR";
    return finish({ ok: false, code });
  } finally {
    complete = true;
    clearTimeout(timer);
    controller.abort();
    // Cleanup must not extend the total deadline when a stream ignores abort/cancel.
    try { reader?.cancel().catch(() => {}); } catch { /* No raw errors escape. */ }
  }
}
