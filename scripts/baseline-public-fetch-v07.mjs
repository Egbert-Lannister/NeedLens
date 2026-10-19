/** Transport-only boundary. No model/source result fabrication, implicit retry or credential loading. */
import { lookup as nodeLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import path from "node:path";
import { publicRequestPolicy, publicUrl, assertPublicResolution, assertRedirectAllowed, assertGithubResponsePublic, secretSafePublicSummary } from "./baseline-public-transport-v07.mjs";
import { TARGET, ensure } from "./current-agent-acceptance-v07.mjs";

export const FETCH_POLICY = "baseline_guarded_public_fetch_v1";
export const MAX_BYTES = 8 * 1024 * 1024;
const sha = value => createHash("sha256").update(value).digest("hex");
const secretForms = secret => [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1), Buffer.from(secret).toString("base64")];
export function assertNoCredentialReflection(text, credentials) {
  for (const value of Object.values(credentials || {})) if (typeof value === "string" && value.length >= 8 && value !== TARGET.endpoint && value !== TARGET.model) ensure(!secretForms(value).some(s => text.includes(s)), "RESPONSE_CREDENTIAL_REFLECTION_FORBIDDEN");
}
export async function publicAddresses(url, lookup = nodeLookup) {
  const u = publicUrl(url);
  return assertPublicResolution(url, isIP(u.hostname) ? [{ address: u.hostname, family: 4 }] : await lookup(u.hostname, { all: true, family: 4, verbatim: true }));
}
export function pinnedLookup(hostname, addresses) {
  return (host, options, callback) => {
    if (typeof options === "function") { callback = options; options = {}; }
    if (host.toLowerCase() !== hostname.toLowerCase()) return callback(Object.assign(Error("PINNED_DNS_HOST_MISMATCH"), { code: "ENOTFOUND" }));
    return options?.all ? callback(null, addresses) : callback(null, addresses[0].address, 4);
  };
}
/** The socket resolver is pinned to the checked address set; never re-resolves after validation. */
export function createPinnedDispatch(baseline) {
  const require = createRequire(path.join(baseline, "package.json"));
  const resolved = require.resolve("undici");
  ensure(resolved.startsWith(path.join(baseline, "node_modules") + path.sep), "BASELINE_DISPATCH_DEPENDENCY_ESCAPE");
  const { Agent, fetch } = require("undici");
  return async (url, init, addresses) => {
    const agent = new Agent({ connect: { lookup: pinnedLookup(new URL(url).hostname, addresses) } });
    try {
      const response = await fetch(url, { ...init, redirect: "manual", dispatcher: agent });
      const reader = response.body?.getReader(), chunks = []; let length = 0;
      if (reader) while (true) {
        const { value, done } = await reader.read(); if (done) break;
        length += value.byteLength;
        if (length > MAX_BYTES) { await reader.cancel(); throw Error("PUBLIC_RESPONSE_BYTE_LIMIT"); }
        chunks.push(Buffer.from(value));
      }
      return { status: response.status, statusText: response.statusText, headers: new Headers(response.headers), bytes: Buffer.concat(chunks), url: response.url };
    } finally { await agent.close(); }
  };
}
export async function normalizeFetchRequest(input, init = {}) {
  const request = new Request(input, init);
  ensure(request.credentials !== "include", "BROWSER_CREDENTIALS_FORBIDDEN");
  ensure(!["host", "proxy-authorization", "forwarded", "x-forwarded-host"].some(h => request.headers.has(h)), "TRANSPORT_ROUTING_HEADER_FORBIDDEN");
  const body = ["GET", "HEAD"].includes(request.method) ? undefined : await request.text();
  ensure(body === undefined || Buffer.byteLength(body) <= MAX_BYTES, "PUBLIC_REQUEST_BYTE_LIMIT");
  return { url: request.url, method: request.method, headers: request.headers, body, signal: request.signal, redirect: request.redirect, credentials: "omit", role: request.url === `${TARGET.endpoint}/chat/completions` ? "model" : "source" };
}

/** lookup/dispatch/journal injection is only an offline test seam. Live worker installs real pinned dispatch. */
export function createPublicFetch({ context, lookup = nodeLookup, dispatch, journal = async () => {} }) {
  ensure(typeof dispatch === "function", "PINNED_DISPATCH_REQUIRED");
  context = { ...context, publicRepos: {} }; // Do not trust caller-supplied stale public attestations.
  let sequence = 0, outstanding = 0;
  const attest = async repo => {
    if (context.publicRepos[repo.toLowerCase()]) return;
    await request({ url: `https://api.github.com/repos/${repo}`, method: "GET", headers: new Headers({ accept: "application/vnd.github+json", "user-agent": "Need2Code-Public-Comparison" }), role: "public_metadata", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(20_000) });
  };
  const request = async (original, depth = 0) => {
    ensure(depth <= 20, "PUBLIC_REDIRECT_LIMIT");
    const originalUrl = publicUrl(original.url);
    if (originalUrl.origin === "https://api.github.com" && original.role !== "public_metadata") {
      const match = /^\/repos\/([^/]+\/[^/]+)(?:\/|$)/.exec(originalUrl.pathname);
      if (match) await attest(match[1]);
    }
    const description = publicRequestPolicy(original, context);
    const addresses = await publicAddresses(description.actualUrl, lookup);
    for (const target of description.nestedPublicUrls || []) await publicAddresses(target, lookup);
    const number = ++sequence, startedAt = new Date().toISOString(), start = Date.now();
    const summary = secretSafePublicSummary(description);
    // Never persist authenticated source request headers or credential-bearing URLs/bodies.
    const modelRequest = description.service === "model" ? JSON.parse(original.body) : undefined;
    const journalUrl = new URL(description.actualUrl); journalUrl.searchParams.delete("key");
    let publicBody = original.body;
    if (description.service === "tavily_search") { const body = JSON.parse(original.body); delete body.api_key; publicBody = JSON.stringify(body); }
    const publicRequest = { url: journalUrl.href, method: original.method, body: publicBody, headers: Object.fromEntries([...original.headers].filter(([k]) => ["content-type", "accept", "user-agent"].includes(k))), credentialFieldsRemoved: true, byteExactAuthenticatedRequest: false };
    assertNoCredentialReflection(JSON.stringify(publicRequest), context.credentials);
    await journal({ type: "started", number, ...summary, startedAt, policy: FETCH_POLICY, checkedAddresses: addresses, publicRequest, modelRequest, requestBodySha256: modelRequest ? sha(original.body) : undefined, usageKnown: false, costUsd: null });
    let received = false; outstanding++;
    try {
      const response = await dispatch(description.actualUrl, { method: original.method, headers: original.headers, body: original.body, signal: original.signal, redirect: "manual" }, addresses);
      received = true;
      ensure(Number.isInteger(response.status) && response.status >= 200 && response.status <= 599 && response.bytes.length <= MAX_BYTES, "PUBLIC_RESPONSE_INVALID");
      const text = response.bytes.toString("utf8"); assertNoCredentialReflection(text, context.credentials);
      let json; try { json = JSON.parse(text); } catch { /* Non-JSON public pages are retained as text. */ }
      const redirect = [301, 302, 303, 307, 308].includes(response.status), location = response.headers.get("location");
      if (redirect && location) assertRedirectAllowed(original, location, context);
      if (response.status >= 200 && response.status < 300 && description.service.startsWith("github")) {
        if (description.service === "github_search") {
          for (const item of json?.items || []) {
            const repo = new URL(description.actualUrl).pathname === "/search/repositories" ? item.full_name : publicUrl(item.repository_url).pathname.slice(7);
            ensure(typeof repo === "string" && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo), "GITHUB_RESPONSE_REPOSITORY_INVALID");
            await attest(repo);
          }
        }
        assertGithubResponsePublic(description, json, context.publicRepos);
        if (description.service === "github_metadata") context.publicRepos[description.repo.toLowerCase()] = { ...json, verifiedAnonymously: true };
      }
      if (description.service === "firecrawl_public_scrape" && json?.success === true) {
        for (const final of [json.data?.metadata?.sourceURL, json.data?.metadata?.url].filter(Boolean)) {
          publicRequestPolicy({ url: final }, context); await publicAddresses(final, lookup);
          ensure(publicUrl(final).origin === publicUrl(description.nestedPublicUrls[0]).origin, "FIRECRAWL_CROSS_ORIGIN_RESULT_REQUIRES_REVIEW");
        }
      }
      const usage = description.service === "model" && json?.usage && typeof json.usage === "object" ? json.usage : undefined;
      const exactUtf8 = Buffer.from(text, "utf8").equals(response.bytes);
      await journal({ type: "finished", number, ...summary, startedAt, endedAt: new Date().toISOString(), elapsedMs: Date.now() - start, httpStatus: response.status, rawResponse: exactUtf8 ? text : undefined, rawResponseBase64: exactUtf8 ? undefined : response.bytes.toString("base64"), rawResponseEncoding: exactUtf8 ? "utf8" : "base64", responseSha256: sha(response.bytes), responseBytes: response.bytes.length, responseHeaders: Object.fromEntries([...response.headers].filter(([k]) => ["date", "content-type", "retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset"].includes(k))), reportedModel: description.service === "model" ? json?.model : undefined, usageKnown: Boolean(usage), usage, costUsd: null, scopeFenceApplied: description.scopeFenceApplied || false, originalPublicQuery: description.originalQuery, actualPublicQuery: description.actualQuery, note: "Public transport admission is not content/quality acceptance; provider delegates Firecrawl target network resolution." });
      if (redirect && location && original.redirect !== "manual") {
        ensure(original.redirect !== "error", "PUBLIC_REDIRECT_DISALLOWED_BY_CALLER");
        return request({ ...original, url: new URL(location, original.url).href }, depth + 1);
      }
      const result = new Response([204, 205, 304].includes(response.status) || original.method === "HEAD" ? null : response.bytes, { status: response.status, statusText: response.statusText, headers: response.headers });
      Object.defineProperty(result, "url", { value: description.actualUrl });
      return result;
    } catch (error) {
      // Reflected secrets/private repository bodies are not journaled or returned to the engine.
      const code = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : "PUBLIC_TRANSPORT_FAILED";
      await journal({ type: "failed", number, ...summary, startedAt, endedAt: new Date().toISOString(), elapsedMs: Date.now() - start, receivedResponse: received, failure: code, usageKnown: false, costUsd: null });
      if (original.signal?.aborted) throw new DOMException("Public request aborted", "AbortError");
      throw Object.assign(Error(code), { cause: undefined });
    } finally { outstanding--; }
  };
  const guarded = async (input, init) => request(await normalizeFetchRequest(input, init));
  return { fetch: guarded, status: () => ({ physicalRequests: sequence, outstanding, policy: FETCH_POLICY }) };
}
