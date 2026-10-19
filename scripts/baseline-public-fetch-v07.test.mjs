import test from "node:test";
import assert from "node:assert/strict";
import { createPublicFetch, pinnedLookup, publicAddresses, normalizeFetchRequest, assertNoCredentialReflection } from "./baseline-public-fetch-v07.mjs";
import { TARGET, OWNER, objectiveFor, sha } from "./current-agent-acceptance-v07.mjs";
const credentials = { gatewayKey: "fixture-gateway-key-only", TAVILY_API_KEY: "fixture-tavily-key-only", FIRECRAWL_API_KEY: "fixture-firecrawl-key-only", GITHUB_TOKEN: "fixture-github-key-only", STACKEXCHANGE_KEY: "fixture-stackexchange-key-only" };
const ctx = () => ({ caseId: "specific", ownerId: OWNER, objectiveSha256: sha(objectiveFor("specific")), credentials, publicOnly: true });
const dns = async () => [{ address: "8.8.8.8", family: 4 }];
const response = (value, status = 200, headers = {}) => ({ status, statusText: "fixture", headers: new Headers(headers), bytes: Buffer.from(typeof value === "string" ? value : JSON.stringify(value)) });
const pub = { id: 123, full_name: "public/repo", private: false, visibility: "public" };
function harness(dispatch, lookup = dns) { const events = []; const guard = createPublicFetch({ context: ctx(), dispatch, lookup, journal: async e => { events.push(e); } }); return { ...guard, events }; }

test("checked DNS set is passed to dispatch and pinned callback cannot re-resolve or change hostname", async () => {
  let calls = 0; const h = harness(async (url, init, addresses) => { calls++; assert.equal(url, "https://example.com/page"); assert.equal(init.redirect, "manual"); assert.deepEqual(addresses, await dns()); return response("public text"); });
  assert.equal(await (await h.fetch("https://example.com/page")).text(), "public text"); assert.equal(calls, 1);
  const pin = pinnedLookup("example.com", await dns());
  pin("example.com", { all: true }, (e, a) => { assert.equal(e, null); assert.deepEqual(a, [{ address: "8.8.8.8", family: 4 }]); });
  pin("other.example", e => assert.equal(e.code, "ENOTFOUND"));
  await assert.rejects(() => publicAddresses("https://example.com", async () => [{ address: "127.0.0.1", family: 4 }]), /DNS/);
});
test("redirect destinations are newly resolved; private, downgrade and auth-cross-host never dispatch", async () => {
  let calls = 0; const h = harness(async () => { calls++; return response("", 302, { location: "http://127.0.0.1/private" }); });
  await assert.rejects(() => h.fetch("https://example.com")); assert.equal(calls, 1);
  const hosts = []; const safe = harness(async url => response("ok", url.includes("first") ? 302 : 200, url.includes("first") ? { location: "https://second.example/page" } : {}), async host => { hosts.push(host); return dns(); });
  await safe.fetch("https://first.example/page"); assert.deepEqual(hosts, ["first.example", "second.example"]);
});
test("model payload unchanged, SDK status/Retry-After retained and every physical request accounted", async () => {
  const payload = JSON.stringify({ model: TARGET.model, messages: [{ role: "user", content: "public question" }], temperature: 0.3 });
  const h = harness(async (url, init) => { assert.equal(url, `${TARGET.endpoint}/chat/completions`); assert.equal(init.body, payload); return response({ error: { message: "rate limited" } }, 429, { "retry-after": "3" }); });
  const r = await h.fetch(`${TARGET.endpoint}/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${credentials.gatewayKey}` }, body: payload });
  assert.equal(r.status, 429); assert.equal(r.headers.get("retry-after"), "3"); assert.equal(h.status().physicalRequests, 1); assert.equal(h.events[1].costUsd, null); assert.equal(h.events[1].usageKnown, false);
  assert(!JSON.stringify(h.events).includes(credentials.gatewayKey));
});
test("GitHub repo reads first obtain real dispatch anonymous attestation; private responses never journal body", async () => {
  const calls = []; const h = harness(async (url, init) => { calls.push({ url, auth: init.headers.get("authorization") }); return response(url.endsWith("/issues") ? [] : pub); });
  await h.fetch("https://api.github.com/repos/public/repo/issues", { headers: { authorization: `Bearer ${credentials.GITHUB_TOKEN}` } });
  assert.equal(calls.length, 2); assert.equal(calls[0].auth, null); assert.equal(calls[1].auth, `Bearer ${credentials.GITHUB_TOKEN}`);
  const denied = harness(async () => response({ ...pub, private: true, visibility: "private", description: "must-not-retain-private-body" }));
  await assert.rejects(() => denied.fetch("https://api.github.com/repos/public/repo/issues"), /NOT_PUBLIC/);
  assert(!JSON.stringify(denied.events).includes("must-not-retain-private-body"));
});
test("GitHub search keeps original query but scopes public and checks every repository before returning", async () => {
  const calls = []; const h = harness(async url => { calls.push(url); return response(url.includes("/search/") ? { items: [pub] } : pub); });
  const r = await h.fetch("https://api.github.com/search/repositories?q=Bruno&page=2"); assert.equal((await r.json()).items[0].full_name, pub.full_name);
  assert.equal(new URL(calls[0]).searchParams.get("q"), "Bruno is:public"); assert.equal(new URL(calls[0]).searchParams.get("page"), "2"); assert(calls[1].endsWith("/repos/public/repo"));
});
test("Firecrawl nested target DNS is checked and cross-origin results are withheld", async () => {
  let calls = 0; const h = harness(async () => { calls++; return response({ success: true, data: { markdown: "public", metadata: { sourceURL: "https://elsewhere.example/" } } }); });
  await assert.rejects(() => h.fetch("https://api.firecrawl.dev/v1/scrape", { method: "POST", headers: { authorization: `Bearer ${credentials.FIRECRAWL_API_KEY}` }, body: JSON.stringify({ url: "https://example.com/", formats: ["markdown"], onlyMainContent: true }) }), /CROSS_ORIGIN/); assert.equal(calls, 1);
});
test("credential reflections and caller routing headers are rejected before persistence or dispatch", async () => {
  for (const secret of [credentials.gatewayKey, encodeURIComponent(credentials.gatewayKey), Buffer.from(credentials.gatewayKey).toString("base64")]) assert.throws(() => assertNoCredentialReflection(secret, credentials));
  const h = harness(async () => response(credentials.GITHUB_TOKEN)); await assert.rejects(() => h.fetch("https://example.com/"), /REFLECTION/); assert(!JSON.stringify(h.events).includes(credentials.GITHUB_TOKEN));
  await assert.rejects(() => normalizeFetchRequest("https://example.com", { headers: { host: "private.example" } }), /ROUTING/);
});
test("caller abort remains AbortError and transport unknown usage is not zero", async () => {
  const controller = new AbortController(); const h = harness(async () => { controller.abort(); throw Error("secret unavailable"); });
  await assert.rejects(() => h.fetch("https://example.com", { signal: controller.signal }), error => error.name === "AbortError");
  assert.equal(h.events.at(-1).usageKnown, false); assert.equal(h.events.at(-1).costUsd, null); assert.equal(h.status().outstanding, 0);
});
