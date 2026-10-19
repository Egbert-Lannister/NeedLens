/** Pure policies only. No fetch, DNS, environment loading, or credential persistence. */
import { isIP } from "node:net";
import { ACCESS_PROFILE } from "./prepare-baseline-comparison-v07.mjs";
import { FIXTURES, TARGET, OWNER, objectiveFor, sha, ensure } from "./current-agent-acceptance-v07.mjs";

export const TRANSPORT_POLICY = "four_public_fixtures_transport_scope_v1";
const SYSTEM_ENV = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|CI)$/i;
const SOURCE_KEYS = ACCESS_PROFILE.requiredSourceCredentials;
const MODEL_HOSTS = new Set(["sytokens.cn", "api.openai.com", "api.deepseek.com"]);
const GITHUB_NAME = /^[A-Za-z0-9_.-]+$/;
const SECRET_PARAMETER = /^(key|access_token|api_key|apikey|authorization|auth|cookie|password|passwd|secret|token|signature|sig|x-amz-signature|x-amz-credential)$/i;
const object = value => value && typeof value === "object" && !Array.isArray(value);
const has = (value, secret) => typeof secret === "string" && secret.length >= 8 && [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1), Buffer.from(secret).toString("base64")].some(s => value.includes(s));
const cleanObject = input => Object.fromEntries(Object.entries(input || {}).filter(([, value]) => typeof value === "string"));

export function buildBaselineEnvironment(systemEnv, sourceEnv, credentials, { caseId, engine } = {}) {
  ensure(Object.hasOwn(FIXTURES, caseId) && [1, 2, 3].includes(engine), "EXPLICIT_FIXED_CASE_AND_ENGINE_REQUIRED");
  ensure(credentials?.baseUrl === TARGET.endpoint && credentials.model === TARGET.model && typeof credentials.gatewayKey === "string" && credentials.gatewayKey.length >= 8, "EXACT_COMPARISON_MODEL_REQUIRED");
  ensure(!sourceEnv.WEB_SEARCH_PROVIDER || sourceEnv.WEB_SEARCH_PROVIDER === "tavily", "COMPARISON_SEARCH_CONFIG_CHANGED");
  ensure(!sourceEnv.WEB_SCRAPE_PROVIDER || sourceEnv.WEB_SCRAPE_PROVIDER === "auto", "COMPARISON_SCRAPE_CONFIG_CHANGED");
  for (const key of ACCESS_PROFILE.unavailableCredentials) ensure(!sourceEnv[key], "COMPARISON_ACCESS_PROFILE_CHANGED");
  ensure(!["true", "1"].includes(sourceEnv.REDDIT_API_ACCESS_APPROVED), "COMPARISON_QUALIFICATION_PROFILE_CHANGED");
  // A configured service address is not a logged-in session or access grant.
  // This comparison deliberately does not forward the address, token, cookies,
  // or browser profile. A token still fails the unavailable-credential gate above.
  const selected = {};
  for (const key of SOURCE_KEYS) { ensure(typeof sourceEnv[key] === "string" && sourceEnv[key].trim().length >= 8, "REQUIRED_COMPARISON_SOURCE_CREDENTIAL_MISSING"); ensure(sourceEnv[key] !== credentials.gatewayKey, "CREDENTIAL_SERVICE_REUSE_FORBIDDEN"); selected[key] = sourceEnv[key]; }
  return { ...Object.fromEntries(Object.entries(cleanObject(systemEnv)).filter(([key]) => SYSTEM_ENV.test(key))), ...selected, AI_PROVIDER: "openai", OPENAI_BASE_URL: TARGET.endpoint, OPENAI_MODEL: TARGET.model, OPENAI_API_KEY: credentials.gatewayKey, WEB_SEARCH_PROVIDER: "tavily", WEB_SCRAPE_PROVIDER: "auto", REDDIT_API_ACCESS_APPROVED: "false", DEBUG: "false", RESEARCH_MODEL_PRICES_JSON: "{}", RESEARCH_AGENT_ENGINE: engine === 1 ? "legacy" : engine === 2 ? "v2" : "v3" };
}

export function isPublicIpv4(address) {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split(".").map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 168 || b === 0 || b === 88 && c === 99) || a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) || a === 203 && b === 0 && c === 113);
}
export function publicUrl(input) {
  ensure(typeof input === "string" && input.length <= 8192, "PUBLIC_URL_REQUIRED");
  let url; try { url = new URL(input); } catch { ensure(false, "INVALID_PUBLIC_URL"); }
  const host = url.hostname.toLowerCase();
  ensure(["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.hash && !url.port, "PUBLIC_URL_SCHEME_AUTH_PORT_REJECTED");
  ensure(host && !host.endsWith(".") && !/^(localhost|localhost\.localdomain)$/.test(host) && !/\.(local|internal|localhost|onion)$/.test(host) && (isIP(host) ? isPublicIpv4(host) : /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host) && host.includes(".")), "PUBLIC_HOST_REQUIRED");
  return url;
}
/** A real executor must resolve with family:4 and pin THESE checked addresses in its dispatcher. */
export function assertPublicResolution(url, addresses) {
  publicUrl(url);
  ensure(Array.isArray(addresses) && addresses.length > 0 && addresses.every(item => item && item.family === 4 && isPublicIpv4(item.address)), "PRIVATE_OR_UNVERIFIED_DNS_RESULT");
  return addresses.map(({ address, family }) => ({ address, family }));
}
function assertRepoAttestation(name, attestations) {
  const row = attestations?.[name.toLowerCase()];
  ensure(row?.private === false && row.visibility === "public" && Number.isSafeInteger(row.id) && row.id > 0 && row.full_name?.toLowerCase() === name.toLowerCase() && row.verifiedAnonymously === true, "GITHUB_PUBLIC_METADATA_REQUIRED");
  return row;
}
/** Does not fetch metadata, add capabilities, filter evidence or alter model prompts. */
export function scopeGithubSearch(url) {
  ensure(url.origin === "https://api.github.com" && ["/search/issues", "/search/repositories"].includes(url.pathname), "GITHUB_SEARCH_PATH_REQUIRED");
  const query = url.searchParams.get("q");
  ensure(typeof query === "string" && query.trim() && !/(?:^|\s)(?:is|visibility):(?:private|internal)\b|(?:^|\s)-(?:is|visibility):public\b/i.test(query), "GITHUB_NONPUBLIC_SEARCH_SCOPE_FORBIDDEN");
  const scoped = new URL(url.href);
  if (!/(?:^|\s)(?:is|visibility):public\b/i.test(query)) scoped.searchParams.set("q", `${query} is:public`);
  return { actualUrl: scoped.href, scopeFenceApplied: scoped.href !== url.href, originalQuery: query, actualQuery: scoped.searchParams.get("q"), purpose: "Public authorization boundary only; native search terms/order/pagination retained" };
}
function getBody(input) {
  ensure(input === undefined || input === null || typeof input === "string", "UNINSPECTABLE_REQUEST_BODY_FORBIDDEN");
  return input || "";
}
function parsedJson(body) { try { const parsed = JSON.parse(body); ensure(object(parsed), "JSON_OBJECT_REQUIRED"); return parsed; } catch { ensure(false, "INVALID_REQUEST_JSON"); } }
function assertSecretsAbsent(text, credentials, allowed = []) {
  for (const key of ["gatewayKey", ...SOURCE_KEYS]) if (!allowed.includes(key)) ensure(!has(text, credentials[key]), "CREDENTIAL_WRONG_SERVICE_FORBIDDEN");
}
function githubPath(url, request, context) {
  ensure(["GET", "HEAD"].includes(request.method), "GITHUB_READ_ONLY_REQUIRED");
  if (["/search/issues", "/search/repositories"].includes(url.pathname)) return { service: "github_search", ...scopeGithubSearch(url), responseRequiresPublicCheck: true };
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] === "repos" && parts.length >= 3 && [parts[1], parts[2]].every(x => GITHUB_NAME.test(x) && ![".", ".."].includes(x))) {
    const repo = `${parts[1]}/${parts[2]}`;
    if (parts.length === 3 && request.role === "public_metadata") { ensure(!request.headers.has("authorization"), "PUBLIC_METADATA_MUST_BE_ANONYMOUS"); return { service: "github_metadata", actualUrl: url.href, repo, responseRequiresPublicCheck: true }; }
    assertRepoAttestation(repo, context.publicRepos);
    ensure(parts.length === 3 || /^issues(?:\/\d+(?:\/comments)?)?$/.test(parts.slice(3).join("/")), "GITHUB_NONRESEARCH_PATH_FORBIDDEN");
    return { service: "github_public_repo", actualUrl: url.href, repo };
  }
  if (parts[0] === "repositories" && /^\d+$/.test(parts[1] || "")) {
    const repo = Object.keys(context.publicRepos || {}).find(name => context.publicRepos[name].id === Number(parts[1]));
    ensure(repo, "GITHUB_NUMERIC_REPO_UNVERIFIED"); assertRepoAttestation(repo, context.publicRepos);
    ensure(/^issues(?:\/\d+(?:\/comments)?)?$/.test(parts.slice(2).join("/")), "GITHUB_NONRESEARCH_PATH_FORBIDDEN");
    return { service: "github_public_repo", actualUrl: url.href, repo };
  }
  ensure(false, "GITHUB_NONRESEARCH_PATH_FORBIDDEN");
}

/** Returns a checked dispatch description; the caller must still DNS-pin, journal, then send it. */
export function publicRequestPolicy(input, context) {
  ensure(Object.hasOwn(FIXTURES, context?.caseId) && context.publicOnly === true && context.ownerId === OWNER && context.objectiveSha256 === sha(objectiveFor(context.caseId)), "FOUR_CASE_PUBLIC_SCOPE_REQUIRED");
  const credentials = context.credentials || {}, url = publicUrl(input.url), method = (input.method || "GET").toUpperCase(), headers = new Headers(input.headers), body = getBody(input.body);
  ensure(!headers.has("cookie") && !headers.has("proxy-authorization") && !headers.has("openai-organization") && !headers.has("openai-project"), "AMBIENT_AUTH_FORBIDDEN");
  ensure(!input.credentials || input.credentials === "omit", "BROWSER_CREDENTIALS_FORBIDDEN");
  const credentialFreeUrl = new URL(url.href);
  if (url.origin === "https://api.stackexchange.com" && credentialFreeUrl.searchParams.get("key") === credentials.STACKEXCHANGE_KEY) credentialFreeUrl.searchParams.delete("key");
  assertSecretsAbsent(credentialFreeUrl.href, credentials);
  let service, allowedBody = [], allowedAuth;
  if (input.role === "model") {
    ensure(url.href === `${TARGET.endpoint}/chat/completions` && method === "POST", "MODEL_TARGET_FORBIDDEN");
    const payload = parsedJson(body); ensure(payload.model === TARGET.model && payload.stream !== true, "MODEL_OR_STREAM_FORBIDDEN");
    service = { service: "model", actualUrl: url.href }; allowedAuth = credentials.gatewayKey;
  } else {
    ensure(!MODEL_HOSTS.has(url.hostname), "MODEL_KEY_OR_ENDPOINT_IN_SOURCE_FORBIDDEN");
    if (url.origin === "https://api.tavily.com" && url.pathname === "/search" && method === "POST") {
      const payload = parsedJson(body); ensure(payload.api_key === credentials.TAVILY_API_KEY && typeof payload.query === "string", "TAVILY_REGISTERED_SEARCH_REQUIRED");
      assertSecretsAbsent(JSON.stringify({ ...payload, api_key: undefined }), credentials);
      service = { service: "tavily_search", actualUrl: url.href }; allowedBody = ["TAVILY_API_KEY"];
    } else if (url.origin === "https://api.firecrawl.dev" && url.pathname === "/v1/scrape" && method === "POST") {
      const payload = parsedJson(body); ensure(Object.keys(payload).every(k => ["url", "formats", "onlyMainContent"].includes(k)), "FIRECRAWL_ACTION_OR_SESSION_FORBIDDEN");
      const target = publicUrl(payload.url); ensure(!MODEL_HOSTS.has(target.hostname), "FIRECRAWL_MODEL_TARGET_FORBIDDEN");
      assertSecretsAbsent(target.href, credentials);
      publicRequestPolicy({ url: target.href }, context); // Apply signed URL / credential / GitHub scope checks to the delegated target too.
      service = { service: "firecrawl_public_scrape", actualUrl: url.href, nestedPublicUrls: [target.href] }; allowedAuth = credentials.FIRECRAWL_API_KEY;
    } else if (url.origin === "https://api.github.com") {
      service = githubPath(url, { ...input, method, headers }, context); allowedAuth = input.role === "public_metadata" ? undefined : credentials.GITHUB_TOKEN;
    } else if (url.origin === "https://api.stackexchange.com") {
      ensure(["GET", "HEAD"].includes(method) && /^\/2\.3\/(?:search(?:\/advanced)?|questions(?:\/[\d;]+)?(?:\/(?:answers|comments))?|answers\/[\d;]+(?:\/comments)?|comments\/[\d;]+)$/.test(url.pathname), "STACKEXCHANGE_READ_PATH_REQUIRED");
      if (url.searchParams.has("key")) ensure(url.searchParams.get("key") === credentials.STACKEXCHANGE_KEY, "STACKEXCHANGE_KEY_MISMATCH");
      service = { service: "stackexchange_public", actualUrl: url.href };
    } else if (url.origin === "https://play.google.com" && url.pathname === "/_/PlayStoreUi/data/batchexecute" && method === "POST") {
      const form = new URLSearchParams(body); ensure([...form.keys()].every(k => k === "f.req") && form.getAll("f.req").length === 1, "GOOGLE_PLAY_PUBLIC_FORM_REQUIRED");
      const calls = JSON.parse(form.get("f.req")); ensure(Array.isArray(calls) && calls.length === 1 && Array.isArray(calls[0]) && calls[0].length > 0 && calls[0].every(row => Array.isArray(row) && row[0] === "UsvDTd" && typeof row[1] === "string" && row[2] === null && row[3] === "generic"), "GOOGLE_PLAY_UNREVIEWED_RPC_FORBIDDEN");
      service = { service: "googleplay_public_reviews", actualUrl: url.href, actualLocale: { language: url.searchParams.get("hl"), region: url.searchParams.get("gl") }, localeEdited: false };
    } else {
      ensure(!["api.tavily.com", "api.firecrawl.dev", "oauth.reddit.com", "accounts.google.com"].includes(url.hostname), "UNREGISTERED_AUTH_SERVICE_FORBIDDEN");
      ensure(["GET", "HEAD"].includes(method), "ARBITRARY_POST_OR_WRITE_FORBIDDEN");
      service = { service: "public_web", actualUrl: url.href };
    }
  }
  if (["GET", "HEAD"].includes(method)) ensure(!body, "READ_REQUEST_BODY_FORBIDDEN");
  for (const [name, value] of headers) {
    if (name === "authorization") { ensure(allowedAuth && value === `Bearer ${allowedAuth}`, "AUTHORIZATION_WRONG_SERVICE_FORBIDDEN"); assertSecretsAbsent(value, credentials, [service.service === "model" ? "gatewayKey" : service.service === "firecrawl_public_scrape" ? "FIRECRAWL_API_KEY" : "GITHUB_TOKEN"]); }
    else assertSecretsAbsent(value, credentials);
  }
  if (service.service === "model" || service.service === "firecrawl_public_scrape") ensure(headers.get("authorization") === `Bearer ${allowedAuth}` && allowedAuth, "SERVICE_AUTH_REQUIRED");
  for (const [name] of url.searchParams) if (SECRET_PARAMETER.test(name)) ensure(service.service === "stackexchange_public" && name === "key", "SIGNED_OR_SECRET_URL_FORBIDDEN");
  assertSecretsAbsent(body, credentials, allowedBody);
  return { ...service, method, policy: TRANSPORT_POLICY, caseId: context.caseId, requiresPinnedPublicDns: true, responseIsNotQualityAcceptance: true, mustNotJournalRequestHeadersOrCredentials: true };
}

export function assertRedirectAllowed(original, destination, context) {
  const from = publicUrl(original.url), next = publicUrl(new URL(destination, from).href), headers = new Headers(original.headers);
  ensure((original.method || "GET").toUpperCase() === "GET" || (original.method || "GET").toUpperCase() === "HEAD", "SERVICE_POST_REDIRECT_FORBIDDEN");
  ensure(from.protocol !== "https:" || next.protocol === "https:", "REDIRECT_DOWNGRADE_FORBIDDEN");
  ensure(from.origin === next.origin || !headers.has("authorization"), "CROSS_ORIGIN_AUTH_REDIRECT_FORBIDDEN");
  return publicRequestPolicy({ ...original, url: next.href }, context);
}

export function assertGithubResponsePublic(description, data, publicRepos = {}) {
  ensure(description.service.startsWith("github"), "GITHUB_RESPONSE_SCOPE_REQUIRED");
  const publicRow = row => row?.private === false && row.visibility === "public" && Number.isSafeInteger(row.id) && row.id > 0 && typeof row.full_name === "string";
  if (description.service === "github_metadata") ensure(publicRow(data) && data.full_name.toLowerCase() === description.repo.toLowerCase(), "GITHUB_METADATA_NOT_PUBLIC");
  if (description.service === "github_search") {
    ensure(Array.isArray(data?.items), "GITHUB_SEARCH_RESPONSE_INVALID");
    const pathname = new URL(description.actualUrl).pathname;
    if (pathname === "/search/repositories") ensure(data.items.every(publicRow), "GITHUB_SEARCH_NONPUBLIC_RESULT");
    else for (const item of data.items) { const u = publicUrl(item.repository_url); ensure(u.origin === "https://api.github.com" && /^\/repos\/[^/]+\/[^/]+$/.test(u.pathname), "GITHUB_ISSUE_REPOSITORY_INVALID"); assertRepoAttestation(u.pathname.slice(7), publicRepos); }
  }
  return true;
}

export function secretSafePublicSummary(description) {
  const u = new URL(description.actualUrl);
  return { policy: description.policy, caseId: description.caseId, service: description.service, method: description.method, origin: u.origin, path: u.pathname, scopeFenceApplied: description.scopeFenceApplied || false, actualLocale: description.actualLocale, queryAndCredentialsOmitted: true };
}
