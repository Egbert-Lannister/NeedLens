import test from "node:test";
import assert from "node:assert/strict";
import { buildBaselineEnvironment, publicUrl, assertPublicResolution, scopeGithubSearch, publicRequestPolicy, assertRedirectAllowed, assertGithubResponsePublic, secretSafePublicSummary } from "./baseline-public-transport-v07.mjs";
import { TARGET, OWNER, objectiveFor, sha } from "./current-agent-acceptance-v07.mjs";

const credentials = { baseUrl: TARGET.endpoint, model: TARGET.model, gatewayKey: "fixture-gateway-secret-only", TAVILY_API_KEY: "fixture-tavily-secret-only", FIRECRAWL_API_KEY: "fixture-firecrawl-secret-only", GITHUB_TOKEN: "fixture-github-secret-only", STACKEXCHANGE_KEY: "fixture-stackexchange-secret-only" };
const repo = { id: 123, full_name: "public/repo", private: false, visibility: "public", verifiedAnonymously: true };
const context = () => ({ caseId: "specific", ownerId: OWNER, objectiveSha256: sha(objectiveFor("specific")), publicOnly: true, credentials, publicRepos: { "public/repo": repo } });
const model = () => ({ role: "model", url: `${TARGET.endpoint}/chat/completions`, method: "POST", headers: { authorization: `Bearer ${credentials.gatewayKey}`, "content-type": "application/json" }, body: JSON.stringify({ model: TARGET.model, messages: [{ role: "user", content: "Public fixture question" }], temperature: 0.3 }) });
const query = () => ({ url: "https://api.github.com/search/repositories?q=Bruno&page=2&per_page=10", headers: { authorization: `Bearer ${credentials.GITHUB_TOKEN}` } });

test("environment whitelists only fixed case/config and exact service credentials, strips all ambient routes", () => {
  const polluted = { PATH: "fixture-path", NODE_OPTIONS: "--require bad", DATABASE_URL: "private.db", HTTP_PROXY: "http://private", GOOGLE_PLAY_PROXY: "http://private", OPENAI_ORG_ID: "private", OPENAI_API_KEY: "wrong-secret", DEEPSEEK_API_KEY: "wrong-provider", NEXTAUTH_SECRET: "private", BROWSER_SIDECAR_URL: "http://localhost", NODE_EXTRA_CA_CERTS: "injected" };
  const result = buildBaselineEnvironment(polluted, credentials, credentials, { caseId: "sparse", engine: 2 });
  assert.equal(result.PATH, "fixture-path"); assert.equal(result.OPENAI_API_KEY, credentials.gatewayKey); assert.equal(result.OPENAI_BASE_URL, TARGET.endpoint); assert.equal(result.RESEARCH_AGENT_ENGINE, "v2");
  for (const key of ["NODE_OPTIONS", "DATABASE_URL", "HTTP_PROXY", "GOOGLE_PLAY_PROXY", "OPENAI_ORG_ID", "DEEPSEEK_API_KEY", "NEXTAUTH_SECRET", "BROWSER_SIDECAR_URL", "NODE_EXTRA_CA_CERTS"]) assert(!(key in result));
  assert.throws(() => buildBaselineEnvironment({}, credentials, credentials, { caseId: "new-user-private-case", engine: 2 }));
  assert.throws(() => buildBaselineEnvironment({}, { ...credentials, WEB_SEARCH_PROVIDER: "auto" }, credentials, { caseId: "sparse", engine: 1 }));
  assert.throws(() => buildBaselineEnvironment({}, { ...credentials, REDDIT_ACCESS_TOKEN: "extra-access" }, credentials, { caseId: "sparse", engine: 1 }));
  assert.throws(() => buildBaselineEnvironment({}, { ...credentials, GITHUB_TOKEN: credentials.gatewayKey }, credentials, { caseId: "sparse", engine: 1 }));
});
test("a configured sidecar address grants no comparison session and is never forwarded", () => {
  for (const engine of [1, 2, 3]) {
    const source = { ...credentials, BROWSER_SIDECAR_URL: "http://localhost:3067", BROWSER_PROFILE_DIR: "private-profile", BROWSER_COOKIE: "private-cookie" };
    const before = structuredClone(source);
    const result = buildBaselineEnvironment({}, source, credentials, { caseId: "consumer", engine });
    assert.deepEqual(source, before);
    for (const key of ["BROWSER_SIDECAR_URL", "BROWSER_SIDECAR_TOKEN", "BROWSER_PROFILE_DIR", "BROWSER_COOKIE"]) assert(!(key in result));
    assert.equal(result.REDDIT_API_ACCESS_APPROVED, "false");
    assert.throws(() => buildBaselineEnvironment({}, { ...source, BROWSER_SIDECAR_TOKEN: "configured-session-token" }, credentials, { caseId: "consumer", engine }));
    assert.throws(() => buildBaselineEnvironment({}, { ...source, REDDIT_API_ACCESS_APPROVED: "true" }, credentials, { caseId: "consumer", engine }));
  }
});
test("URL and resolved IP policy rejects local, metadata, private, mapped IPv6, reserved and mixed DNS", () => {
  for (const url of ["http://127.0.0.1/", "http://2130706433/", "http://169.254.169.254/", "https://10.1.2.3/", "http://[::ffff:127.0.0.1]/", "http://[::1]/", "file:///data", "https://public.example:8443/", "https://user:pass@public.example/", "https://localhost./", "https://service.internal/", "https://public.example/#fragment", "http://192.0.2.1/", "http://198.51.100.1/"]) assert.throws(() => publicUrl(url));
  assert.equal(publicUrl("https://example.com/page").hostname, "example.com");
  assert.deepEqual(assertPublicResolution("https://example.com/", [{ address: "8.8.8.8", family: 4 }]), [{ address: "8.8.8.8", family: 4 }]);
  for (const rows of [[], [{ address: "127.0.0.1", family: 4 }], [{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.1", family: 4 }], [{ address: "2001:4860:4860::8888", family: 6 }]]) assert.throws(() => assertPublicResolution("https://example.com/", rows));
});
test("model request pins gateway/model without editing original payload and rejects credentials elsewhere", () => {
  const request = model(), before = JSON.stringify(request), result = publicRequestPolicy(request, context());
  assert.equal(result.service, "model"); assert.equal(JSON.stringify(request), before);
  for (const bad of [{ ...request, url: "https://api.openai.com/v1/chat/completions" }, { ...request, role: "source" }, { ...request, body: JSON.stringify({ model: "other" }) }, { ...request, body: JSON.stringify({ model: TARGET.model, messages: [{ content: credentials.GITHUB_TOKEN }] }) }, { ...request, headers: { authorization: `Bearer ${credentials.TAVILY_API_KEY}` } }, { ...request, headers: { ...request.headers, "openai-project": "ambient" } }]) assert.throws(() => publicRequestPolicy(bad, context()));
  for (const url of ["https://example.com/", "https://api.github.com/search/issues?q=public", "https://api.tavily.com/search"]) assert.throws(() => publicRequestPolicy({ url, headers: { authorization: `Bearer ${credentials.gatewayKey}` } }, context()));
  for (const secret of [credentials.gatewayKey, encodeURIComponent(credentials.gatewayKey), Buffer.from(credentials.gatewayKey).toString("base64")]) assert.throws(() => publicRequestPolicy({ url: `https://example.com/?q=${secret}` }, context()));
  for (const changed of [{ ...context(), caseId: "private-case" }, { ...context(), ownerId: "business-owner" }, { ...context(), objectiveSha256: sha("other objective") }, { ...context(), publicOnly: false }]) assert.throws(() => publicRequestPolicy(request, changed));
});
test("Tavily and Firecrawl keys only reach their exact read service; Firecrawl private/action imports reject", () => {
  const tavily = { url: "https://api.tavily.com/search", method: "POST", body: JSON.stringify({ api_key: credentials.TAVILY_API_KEY, query: "public fixture", max_results: 5 }) };
  assert.equal(publicRequestPolicy(tavily, context()).service, "tavily_search");
  assert.throws(() => publicRequestPolicy({ ...tavily, url: "https://other.example/search" }, context()));
  assert.throws(() => publicRequestPolicy({ ...tavily, body: JSON.stringify({ api_key: credentials.TAVILY_API_KEY, query: credentials.gatewayKey }) }, context()));
  const firecrawl = { url: "https://api.firecrawl.dev/v1/scrape", method: "POST", headers: { authorization: `Bearer ${credentials.FIRECRAWL_API_KEY}` }, body: JSON.stringify({ url: "https://example.com/page", formats: ["markdown"], onlyMainContent: true }) };
  assert.deepEqual(publicRequestPolicy(firecrawl, context()).nestedPublicUrls, ["https://example.com/page"]);
  for (const payload of [{ url: "http://127.0.0.1/" }, { url: "https://example.com", actions: [{ type: "click" }] }, { url: "https://example.com", headers: { cookie: "session" } }, { url: "https://sytokens.cn/v1" }, { url: "https://example.com/?signature=private-link" }]) assert.throws(() => publicRequestPolicy({ ...firecrawl, body: JSON.stringify(payload) }, context()));
});
test("GitHub public search fence preserves native query and pagination, rejects contradictory scope", () => {
  const request = query(), before = JSON.stringify(request), description = publicRequestPolicy(request, context());
  assert.equal(JSON.stringify(request), before); assert.equal(description.originalQuery, "Bruno"); assert.equal(description.actualQuery, "Bruno is:public"); assert.equal(new URL(description.actualUrl).searchParams.get("page"), "2"); assert.equal(description.scopeFenceApplied, true);
  assert.equal(scopeGithubSearch(new URL("https://api.github.com/search/issues?q=Bruno+is%3Apublic")).scopeFenceApplied, false);
  for (const q of ["is:private", "is:internal", "visibility:private", "-is:public"]) assert.throws(() => scopeGithubSearch(new URL(`https://api.github.com/search/issues?q=${encodeURIComponent(q)}`)));
  assert.throws(() => publicRequestPolicy({ url: "https://api.github.com/user/repos", headers: query().headers }, context()));
  assert.throws(() => publicRequestPolicy({ url: "https://api.github.com/repos/private/repo/issues", headers: query().headers }, context()));
  assert.equal(publicRequestPolicy({ url: "https://api.github.com/repos/public/repo/issues/2/comments", headers: query().headers }, context()).repo, "public/repo");
  assert.equal(publicRequestPolicy({ url: "https://api.github.com/repositories/123/issues/2/comments", headers: query().headers }, context()).repo, "public/repo");
  assert.throws(() => publicRequestPolicy({ url: "https://api.github.com/repos/public/repo/issues", method: "POST", headers: query().headers, body: "{}" }, context()));
});
test("GitHub metadata must be anonymous and response qualification must precede source persistence/model context", () => {
  const description = publicRequestPolicy({ role: "public_metadata", url: "https://api.github.com/repos/public/repo" }, context());
  assert.throws(() => publicRequestPolicy({ role: "public_metadata", url: "https://api.github.com/repos/public/repo", headers: query().headers }, context()));
  assert.equal(assertGithubResponsePublic(description, repo), true);
  for (const bad of [{ ...repo, private: true }, { ...repo, visibility: "private" }, { ...repo, full_name: "other/repo" }]) assert.throws(() => assertGithubResponsePublic(description, bad));
  const search = publicRequestPolicy(query(), context()); assert.equal(assertGithubResponsePublic(search, { items: [repo] }), true); assert.throws(() => assertGithubResponsePublic(search, { items: [{ ...repo, private: true }] }));
  const issues = publicRequestPolicy({ ...query(), url: "https://api.github.com/search/issues?q=Bruno" }, context());
  const data = { items: [{ repository_url: "https://api.github.com/repos/public/repo" }] };
  assert.throws(() => assertGithubResponsePublic(issues, data)); assert.equal(assertGithubResponsePublic(issues, data, context().publicRepos), true);
});
test("Stack Exchange key stays in exact key field, and the public journal summary omits all queries/secrets", () => {
  const result = publicRequestPolicy({ url: `https://api.stackexchange.com/2.3/search/advanced?site=stackoverflow&q=test&key=${credentials.STACKEXCHANGE_KEY}` }, context());
  assert.equal(result.service, "stackexchange_public"); assert(!JSON.stringify(secretSafePublicSummary(result)).includes(credentials.STACKEXCHANGE_KEY)); assert(!JSON.stringify(secretSafePublicSummary(result)).includes("q=test"));
  assert.throws(() => publicRequestPolicy({ url: `https://api.stackexchange.com/2.3/search/advanced?q=${credentials.STACKEXCHANGE_KEY}` }, context()));
  assert.throws(() => publicRequestPolicy({ url: `https://other.example/?key=${credentials.STACKEXCHANGE_KEY}` }, context()));
  assert.throws(() => publicRequestPolicy({ url: "https://api.stackexchange.com/2.3/search/advanced?key=unregistered" }, context()));
});
test("Google Play only permits public review RPC and preserves actual fallback language/region", () => {
  const request = { url: "https://play.google.com/_/PlayStoreUi/data/batchexecute?rpcids=qnKhOb&hl=en&gl=sg&authuser", method: "POST", body: new URLSearchParams({ "f.req": JSON.stringify([[["UsvDTd", "[null,null]", null, "generic"]]]) }).toString() };
  const result = publicRequestPolicy(request, context()); assert.deepEqual(result.actualLocale, { language: "en", region: "sg" }); assert.equal(result.localeEdited, false);
  assert.throws(() => publicRequestPolicy({ ...request, body: new URLSearchParams({ "f.req": JSON.stringify([[["writeReview", "{}", null, "generic"]]]) }).toString() }, context()));
  assert.throws(() => publicRequestPolicy({ ...request, headers: { cookie: "signed-in" } }, context()));
});
test("arbitrary writes, ambient cookies, redirects to private/model destinations and auth redirects reject", () => {
  const request = { url: "https://example.com/page" };
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "CONNECT", "TRACE"]) assert.throws(() => publicRequestPolicy({ ...request, method }, context()));
  assert.throws(() => publicRequestPolicy({ ...request, headers: { cookie: "session" } }, context()));
  assert.throws(() => publicRequestPolicy({ ...request, credentials: "include" }, context()));
  assert.throws(() => publicRequestPolicy({ url: "https://example.com/file?signature=public-looking" }, context()));
  for (const target of ["http://127.0.0.1/", "http://example.com/", "https://sytokens.cn/v1/chat/completions"]) assert.throws(() => assertRedirectAllowed(request, target, context()));
  assert.throws(() => assertRedirectAllowed(query(), "https://example.com/", context()));
  assert.throws(() => assertRedirectAllowed(model(), "https://sytokens.cn/v1/chat/completions", context()));
  assert.equal(assertRedirectAllowed(request, "https://other.example/page", context()).service, "public_web");
});
