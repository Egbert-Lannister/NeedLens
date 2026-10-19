// @ts-nocheck -- real source/SDK/package; only DNS and transport responses are offline seams.
import { test, expect, vi } from "vitest";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { OWNER, TARGET, sha, objectiveFor } from "./current-agent-acceptance-v07.mjs";
import { createPublicFetch } from "./baseline-public-fetch-v07.mjs";
// Native safeFetch validates DNS before invoking fetch; stub only OS DNS, never an app/source function.
vi.mock("node:dns/promises", () => ({ lookup: vi.fn(async () => [{ address: "8.8.8.8", family: 4 }]) }));
const source = process.env.N2C_V3_NATIVE_SOURCE;
const credentials = { gatewayKey: "synthetic-gateway-key-only", TAVILY_API_KEY: "synthetic-tavily-key-only", FIRECRAWL_API_KEY: "synthetic-firecrawl-key-only", GITHUB_TOKEN: "synthetic-github-key-only", STACKEXCHANGE_KEY: "synthetic-stackexchange-key-only" };
const context = { caseId: "specific", ownerId: OWNER, objectiveSha256: sha(objectiveFor("specific")), publicOnly: true, credentials };
const response = value => ({ status: 200, statusText: "offline synthetic transport", headers: new Headers({ "content-type": "application/json" }), bytes: Buffer.from(JSON.stringify(value)) });
test("v3 actual SDK official web shim uses the common guard without changing retry or payload", async () => {
  let requests = 0; const previous = globalThis.fetch;
  const guard = createPublicFetch({ context, lookup: async () => [{ address: "8.8.8.8", family: 4 }], dispatch: async () => { requests++; return response({ id: "offline-v3", choices: [{ index: 0, message: { role: "assistant", content: "Synthetic offline response; never research evidence" }, finish_reason: "stop" }] }); } });
  try {
    globalThis.fetch = guard.fetch;
    await import(pathToFileURL(path.join(source, "node_modules/openai/shims/web.mjs")).href);
    const { default: OpenAI } = await import(pathToFileURL(path.join(source, "node_modules/openai/index.mjs")).href);
    const sdk = new OpenAI({ apiKey: credentials.gatewayKey, baseURL: TARGET.endpoint });
    expect(sdk.fetch).toBe(guard.fetch); expect(sdk.maxRetries).toBe(2);
    expect((await sdk.chat.completions.create({ model: TARGET.model, messages: [{ role: "user", content: "Offline transport verification only" }] })).id).toBe("offline-v3");
    expect(requests).toBe(1);
  } finally { globalThis.fetch = previous; }
});
test("v3 real deep Google Play package passes safeFetch through the same guard; source locale is not changed", async () => {
  const previous = globalThis.fetch; let resolutions = 0, dispatched = 0; const requested = [];
  const guard = createPublicFetch({ context, lookup: async () => { resolutions++; return [{ address: "127.0.0.1", family: 4 }]; }, dispatch: async () => { dispatched++; throw Error("MUST_NOT_DISPATCH"); } });
  try {
    globalThis.fetch = (input, init) => { requested.push(String(input)); return guard.fetch(input, init); };
    const native = await vi.importActual(path.join(source, "src/lib/research/deep-connectors/stores-reddit.ts"));
    await expect(native.googleplay({ kind: "extract", language: "zh", region: "cn", url: "https://play.google.com/store/apps/details?id=com.synthetic.offline&hl=zh&gl=cn" }, { signal: new AbortController().signal }, { v: 1, binding: "synthetic", phase: "body" })).rejects.toThrow();
    expect(requested.length).toBeGreaterThan(0); expect(resolutions).toBeGreaterThan(0); expect(dispatched).toBe(0);
    for (const raw of requested) { const url = new URL(raw); expect(url.hostname).toBe("play.google.com"); expect(url.searchParams.get("hl")).toBe("zh"); expect(url.searchParams.get("gl")).toBe("cn"); }
  } finally { globalThis.fetch = previous; }
});
test("v3 safeFetch's native dispatcher cannot bypass common redirect/DNS boundaries", async () => {
  const previous = globalThis.fetch; let dispatched = 0;
  const guard = createPublicFetch({ context, lookup: async () => { throw Error("Literal public IP requires no DNS"); }, dispatch: async (url, init, addresses) => { dispatched++; expect(url).toBe("https://8.8.8.8/"); expect(addresses).toEqual([{ address: "8.8.8.8", family: 4 }]); expect(init.dispatcher).toBeUndefined(); return response({ offline: true }); } });
  try {
    globalThis.fetch = guard.fetch;
    const native = await vi.importActual(path.join(source, "src/lib/research/connectors/transport.ts"));
    expect(await native.jsonFetch("https://8.8.8.8/", { signal: new AbortController().signal })).toEqual({ offline: true }); expect(dispatched).toBe(1);
  } finally { globalThis.fetch = previous; }
});
