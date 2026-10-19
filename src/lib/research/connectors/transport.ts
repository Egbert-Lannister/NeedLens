import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent } from "undici";
import { assertSafePublicHttpUrl } from "@/lib/discovery/url-safety";
import type { ConnectorContext, ConnectorResult, SourceAvailability } from "../types";

export class ConnectorError extends Error {
  constructor(public status: SourceAvailability, message: string, public retryAfterMs?: number) { super(message); }
}
const responseAgents = new WeakMap<Response, Agent>();

export function privateAddress(address: string): boolean {
  if (address.includes(":")) return true; // Conservative: public IPv4 only for arbitrary feed/forum hosts.
  const [a, b] = address.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
}

export async function safeFetch(url: string, context: ConnectorContext, init: RequestInit = {}, policy?: { redirects: "reject" }): Promise<Response> {
  let target = url;
  for (let redirects = 0; redirects < 5; redirects++) {
    context.signal?.throwIfAborted();
    const parsed = assertSafePublicHttpUrl(target);
    if (parsed.username || parsed.password) throw new ConnectorError("access_denied", "Credentials in target URLs are not allowed");
    const addresses = isIP(parsed.hostname) ? [{ address: parsed.hostname, family: 4 }] : await lookup(parsed.hostname, { all: true, family: 4 });
    if (!addresses.length || addresses.some((a) => privateAddress(a.address))) throw new ConnectorError("access_denied", "Target resolves to a private or unsupported address");
    // Pin the validated addresses for the actual connection (DNS rebinding defense).
    const agent = new Agent({ connect: { lookup: (_hostname, options, callback) => callback(null, options.all ? addresses : addresses[0].address, 4) } });
    let response: Response;
    try {
      response = await fetch(parsed, { ...init, dispatcher: agent, redirect: "manual", signal: context.signal ? AbortSignal.any([context.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000) } as RequestInit);
    } catch (error) { await agent.destroy(); throw error; }
    responseAgents.set(response, agent);
    // Public-only GitHub requests must re-authorize any transferred target rather
    // than following even a same-origin redirect with a broadly scoped token.
    if (policy?.redirects === "reject" && ([301, 302, 303, 307, 308].includes(response.status) || response.redirected || (response.url && response.url !== parsed.href))) {
      await discardResponse(response);
      throw new ConnectorError("access_denied", "Redirect or changed target refused for public-only source verification");
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      await agent.destroy();
      const location = response.headers.get("location");
      if (!location) throw new ConnectorError("failed", "Redirect without location");
      const next = new URL(location, parsed);
      if (next.origin !== parsed.origin && init.headers) throw new ConnectorError("access_denied", "Cross-origin redirect refused for authenticated request");
      target = next.href;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      await agent.destroy();
      const retry = Number(response.headers.get("retry-after"));
      const status = response.status === 429 ? "rate_limited" : response.status === 401 ? "needs_login" : response.status === 403 ? "access_denied" : response.status === 404 ? "empty" : "failed";
      throw new ConnectorError(status, `HTTP ${response.status} from ${parsed.hostname}`, Number.isFinite(retry) && retry > 0 ? retry * 1000 : undefined);
    }
    return response;
  }
  throw new ConnectorError("failed", "Too many redirects");
}

export async function discardResponse(response: Response): Promise<void> {
  try { await response.body?.cancel(); } finally { await responseAgents.get(response)?.destroy(); }
}

export async function responseText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) { await responseAgents.get(response)?.destroy(); return ""; }
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > 3_000_000) throw new ConnectorError("failed", "Response exceeds 3 MB safety budget");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally { await reader.cancel(); await responseAgents.get(response)?.destroy(); }
}

export async function jsonFetch<T>(url: string, context: ConnectorContext, headers?: Record<string, string>): Promise<T> {
  return JSON.parse(await responseText(await safeFetch(url, context, headers ? { headers } : {}))) as T;
}

export function failure(error: unknown): ConnectorResult {
  if (error instanceof ConnectorError) return { status: error.status, error: error.message, warnings: [], retryAfterMs: error.retryAfterMs };
  const message = error instanceof Error ? error.message : "Source request failed";
  const status: SourceAvailability = /429|rate.limit|quota/i.test(message) ? "rate_limited" : /403|forbidden|denied/i.test(message) ? "access_denied" : /401|unauthoriz|invalid.*key|configur|api.key/i.test(message) ? "needs_configuration" : /login|cookie|登录/i.test(message) ? "needs_login" : /blocked|captcha|验证/i.test(message) ? "blocked" : /no (records|reviews|usable)|not found|404/i.test(message) ? "empty" : "failed";
  const cause = error instanceof Error && error.cause && typeof error.cause === "object" ? error.cause as { code?: string } : {};
  const code = typeof cause.code === "string" && /^(?:E[A-Z_]+|UND_ERR_[A-Z_]+)$/.test(cause.code) ? cause.code : undefined;
  // Do not expose raw provider errors, URL query tokens, headers or response bodies.
  return { status, error: `Source request ${status}; ${error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name) ? "cancelled or timed out" : code ? `network ${code}` : "inspect source configuration or retry"}`, warnings: [] };
}
