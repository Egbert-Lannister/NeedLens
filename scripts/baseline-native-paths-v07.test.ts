// @ts-nocheck -- deliberate imports of fixed historical modules; never opens a database or real network.
import { test, expect, vi } from "vitest";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, OWNER, TARGET, sha, objectiveFor } from "./current-agent-acceptance-v07.mjs";
import { BASELINE_DIRECTORY, verifyBaseline, inspectBaselineDependencies } from "./prepare-baseline-comparison-v07.mjs";
import { createPublicFetch } from "./baseline-public-fetch-v07.mjs";
const baseline = path.join(ROOT, BASELINE_DIRECTORY);
const credentials = { gatewayKey: "synthetic-gateway-key-only", TAVILY_API_KEY: "synthetic-tavily-key-only", FIRECRAWL_API_KEY: "synthetic-firecrawl-key-only", GITHUB_TOKEN: "synthetic-github-key-only", STACKEXCHANGE_KEY: "synthetic-stackexchange-key-only" };
const context = { caseId: "specific", ownerId: OWNER, objectiveSha256: sha(objectiveFor("specific")), publicOnly: true, credentials };
const response = value => ({ status: 200, statusText: "offline synthetic response", headers: new Headers({ "content-type": "application/json" }), bytes: Buffer.from(JSON.stringify(value)) });
test("actual fixed SDK's official web shim routes completion into the exact guard, without SDK retry alteration", async () => {
  const previous = globalThis.fetch; let requests = 0;
  const guard = createPublicFetch({ context, lookup: async () => [{ address: "8.8.8.8", family: 4 }], dispatch: async () => { requests++; return response({ id: "offline-only", choices: [{ index: 0, message: { role: "assistant", content: "synthetic transport reply" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }); } });
  try {
    globalThis.fetch = guard.fetch;
    await import(pathToFileURL(path.join(baseline, "node_modules/openai/shims/web.mjs")).href);
    const { default: OpenAI } = await import(pathToFileURL(path.join(baseline, "node_modules/openai/index.mjs")).href);
    const sdk = new OpenAI({ apiKey: credentials.gatewayKey, baseURL: TARGET.endpoint });
    expect(sdk.fetch).toBe(guard.fetch); expect(sdk.maxRetries).toBe(2);
    expect((await sdk.chat.completions.create({ model: TARGET.model, messages: [{ role: "user", content: "Synthetic offline transport test, not research" }] })).id).toBe("offline-only");
    expect(requests).toBe(1);
  } finally { globalThis.fetch = previous; }
});
test("actual fixed Google Play package calls adapterFetch and preserves locale fallback while denied before dispatch", async () => {
  const previous = globalThis.fetch, names = ["GOOGLE_PLAY_PROXY", "HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"], saved = Object.fromEntries(names.map(n => [n, process.env[n]]));
  let resolutions = 0, dispatched = 0; const seen = [];
  const guard = createPublicFetch({ context, lookup: async () => { resolutions++; return [{ address: "127.0.0.1", family: 4 }]; }, dispatch: async () => { dispatched++; throw Error("MUST_NOT_DISPATCH"); } });
  try {
    for (const name of names) delete process.env[name];
    globalThis.fetch = async (input, init) => { seen.push(String(input)); return guard.fetch(input, init); };
    const adapter = await vi.importActual(path.join(baseline, "src/lib/discovery/site-adapters/googleplay.ts"));
    expect(adapter.buildGooglePlayLocaleAttempts({ lang: "zh", country: "cn" })).toEqual([{ lang: "zh", country: "cn" }, { lang: "en", country: "us" }, { lang: "en", country: "sg" }, { lang: "en", country: "gb" }]);
    await expect(adapter.importGooglePlay({ site: "googleplay", packageId: "com.synthetic.offline", lang: "zh", country: "cn", url: "https://play.google.com/store/apps/details?id=com.synthetic.offline" })).rejects.toThrow();
    expect(seen.length).toBeGreaterThan(0); expect(resolutions).toBeGreaterThan(0); expect(dispatched).toBe(0);
    expect(seen.every(url => new URL(url).hostname === "play.google.com")).toBe(true);
  } finally { globalThis.fetch = previous; for (const name of names) saved[name] === undefined ? delete process.env[name] : process.env[name] = saved[name]; }
});
test("actual v0.6 safeFetch cannot use its own dispatcher to bypass the outer guard", async () => {
  const previous = globalThis.fetch; let dispatched = 0;
  const guard = createPublicFetch({ context, lookup: async () => { throw Error("Literal public IP requires no DNS"); }, dispatch: async (url, init, addresses) => { dispatched++; expect(url).toBe("https://8.8.8.8/"); expect(addresses).toEqual([{ address: "8.8.8.8", family: 4 }]); expect(init.dispatcher).toBeUndefined(); return response({ fixture: true }); } });
  try {
    globalThis.fetch = guard.fetch;
    const transport = await vi.importActual(path.join(baseline, "src/lib/research/connectors/transport.ts"));
    expect(await transport.jsonFetch("https://8.8.8.8/", { signal: new AbortController().signal })).toEqual({ fixture: true });
    expect(dispatched).toBe(1);
  } finally { globalThis.fetch = previous; }
});
test("native path tests left exact baseline Git/dependencies unchanged and used no real DB", async () => {
  const source = await verifyBaseline(), dependencies = await inspectBaselineDependencies(source.path);
  expect(dependencies.separateNodeModules).toBe(true); expect(source.checkedFiles).toBeGreaterThan(20);
});
