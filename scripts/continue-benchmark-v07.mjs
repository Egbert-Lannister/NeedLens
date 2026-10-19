/** Explicit provider-change recovery. No dotenv loading, no automatic retry of an old batch. */
import { DatabaseSync } from "node:sqlite";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { root, home, owner, sha, fileHash, sourceDigest, writeNew, batchPath } from "./replay-evaluation-v07.mjs";
export { root, home, owner, sha, fileHash, sourceDigest };
export const SOURCE_BATCH = "repair-v3-20260929-r4";
export const FROZEN_ROOT = path.join(home, "v3-repair-freeze-20260929-r4", "current-source");
export const FROZEN_SHA = "52fed00035b4e18849eb96fc1088f7a6583343cb230ed64bd252886578ee718d";
export const SOURCES = {
  consumer: { hash: "9139b3c36a699af0a0c94daed61a53c40af685e3313e9aef28daa8bd1612c3b9", stage: "evaluating", failure: "model_protocol_citation_hypothesis", objectiveHash: "d924655bf022cace31d14b195acd1fe8a3708bdf7cbd1230e625c134d62f8fc7" },
  developer: { hash: "8d6a0f3986ac1c0f56611fd17031f49a4f7f95653cd97c1a1dfbb47ce75620f8", stage: "analyzing", failure: "model_http_402", objectiveHash: "9a9335d6de15b963847f1201f16f705cc349a886df9e8fa9c76b830f982d7db4" },
  specific: { hash: "6a655242caef0ea4f94f0b210e272ed8ded5bca0d8534d7f3efa3987955ce870", stage: "evaluating", failure: "model_protocol_gap_reference", objectiveHash: "fc60be567d2b201984d41413f454da1e2089d74e8c851498478f3ff67f2edf83" },
  sparse: { hash: "d4be7e5132ddc5cadc1a635a5b1cfad1534a32a59a223e1732b260b55aa91315", stage: "analyzing", failure: "model_http_402", objectiveHash: "296bb5bf1cde54a5a9a27785bfaf0873cc5bb962be4ad94c5e0dc6214757db2c" },
};
export function targetConfig(endpoint, model) {
  if (endpoint !== "https://sytokens.cn/v1") throw Error("Explicit approved endpoint is required; fallback is forbidden");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/.test(model || "")) throw Error("Explicit gateway-declared model is required");
  return { endpoint, gatewayDeclaredModel: model, adapter: "openai_compatible", adapterModelLabel: `openai/${model}`, underlyingModelIdentity: "gateway_declaration_not_independently_verified", selectionAuthority: "assistant_default_with_user_provider_authorization", userSelectedModel: false };
}
export function assertClientTarget(config, target) {
  if (!config.client || config.provider !== "openai" || config.model !== target.gatewayDeclaredModel || config.label !== target.adapterModelLabel || config.client.baseURL.replace(/\/$/, "") !== target.endpoint) throw Error("CONTINUATION_PROVIDER_GUARD_REJECTED");
}
const STANDARD_MODEL_HEADERS = new Set(["authorization", "content-type", "content-length", "host", "connection", "keep-alive", "transfer-encoding", "upgrade", "expect", "user-agent", "accept", "accept-encoding", "accept-language", "openai-organization", "openai-project", "x-stainless-lang", "x-stainless-package-version", "x-stainless-os", "x-stainless-arch", "x-stainless-runtime", "x-stainless-runtime-version", "x-stainless-retry-count", "x-stainless-timeout"]);
/** Diagnostics never return raw messages or unknown header names. */
export function transportErrorMetadata(error) {
  const names = new Set(["Error", "TypeError", "RangeError", "SyntaxError", "AggregateError", "AbortError", "TimeoutError", "APIConnectionError", "FetchError", "UndiciError", "ConnectTimeoutError", "HeadersTimeoutError", "HeadersOverflowError", "BodyTimeoutError", "InvalidArgumentError", "InvalidReturnValueError", "InformationalError", "RequestContentLengthMismatchError", "ResponseContentLengthMismatchError", "ClientDestroyedError", "ClientClosedError", "SocketError", "NotSupportedError", "MissingUpstreamError", "HTTPParserError", "ResponseExceededMaxSizeError", "RequestRetryError", "ResponseError", "SecureProxyConnectionError", "MaxOriginsReachedError", "Socks5ProxyError", "MessageSizeExceededError"]);
  const codes = new Set(["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "EPIPE", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_HEADERS_OVERFLOW", "UND_ERR_BODY_TIMEOUT", "UND_ERR_INVALID_ARG", "UND_ERR_INVALID_RETURN_VALUE", "UND_ERR_ABORT", "UND_ERR_ABORTED", "UND_ERR_INFO", "UND_ERR_REQ_CONTENT_LENGTH_MISMATCH", "UND_ERR_RES_CONTENT_LENGTH_MISMATCH", "UND_ERR_DESTROYED", "UND_ERR_CLOSED", "UND_ERR_SOCKET", "UND_ERR_NOT_SUPPORTED", "UND_ERR_BPL_MISSING_UPSTREAM", "UND_ERR_RES_EXCEEDED_MAX_SIZE", "UND_ERR_REQ_RETRY", "UND_ERR_RESPONSE", "UND_ERR_PRX_TLS", "UND_ERR_MAX_ORIGINS_REACHED", "UND_ERR_SOCKS5", "UND_ERR_WS_MESSAGE_SIZE_EXCEEDED", "ERR_INVALID_ARG_TYPE", "ERR_INVALID_ARG_VALUE", "ERR_INVALID_URL", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "GATEWAY_URL_MISMATCH", "GATEWAY_MODEL_MISMATCH", "SECRET_IN_MODEL_CONTEXT", "GATEWAY_NETWORK_ERROR"]);
  const categories = [[/bad port/i, "bad_port"], [/content.?length.*(?:match|mismatch)|body length.*match/i, "content_length_mismatch"], [/^invalid headersTimeout$/i, "invalid_headers_timeout"], [/^invalid header key$/i, "invalid_header_key"], [/(?:invalid|unsupported).*header/i, "invalid_header"], [/(?:invalid|unsupported).*(?:dispatcher|handler)/i, "invalid_dispatcher"], [/redirect/i, "redirect_rejected"], [/signal.*(?:AbortSignal|instance)|AbortSignal.*signal|Expected signal/i, "invalid_abort_signal"], [/agent.*(?:Agent|like|type|instance)|Agent.*agent/i, "invalid_agent"], [/is not a function/i, "non_callable"], [/duplex/i, "duplex_required"]];
  const chain = [], seen = new Set();
  function visit(current, depth = 0) {
    if (!current || seen.has(current) || depth > 4 || chain.length >= 12) return;
    seen.add(current);
    const category = typeof current.message === "string" ? categories.find(([pattern]) => pattern.test(current.message))?.[1] : undefined;
    const rawHeader = typeof current.message === "string" ? current.message.match(/^(?:invalid|duplicate) ([a-z0-9-]+) header$/i)?.[1]?.toLowerCase() : undefined;
    const headerName = rawHeader ? STANDARD_MODEL_HEADERS.has(rawHeader) ? rawHeader : "unclassified" : undefined;
    chain.push({ name: names.has(current.name) ? current.name : "unclassified", code: codes.has(current.code) ? current.code : "unclassified", ...(category ? { category } : {}), ...(headerName ? { headerName } : {}) });
    visit(current.cause, depth + 1);
    if (Array.isArray(current.errors)) for (const child of current.errors.slice(0, 5)) visit(child, depth + 1);
  }
  visit(error);
  return chain;
}
export function safeTransportEnvironment(env) {
  return { node: process.version, nodeUseEnvProxy: env.NODE_USE_ENV_PROXY === "1", proxies: Object.fromEntries(["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"].map(key => {
    const value = env[key]; let host = null;
    if (value) try { host = new URL(value).hostname; } catch { host = "invalid_url"; }
    return [key, { configured: Boolean(value), host }];
  })) };
}
export function safeHeaderMetadata(headers) {
  const entries = [...new Headers(headers).entries()];
  return { standard: entries.filter(([name]) => STANDARD_MODEL_HEADERS.has(name)).map(([name, value]) => ({ name, invalidControl: /[\x00-\x08\x0a-\x1f\x7f]/.test(value), nonLatin1: /[^\x00-\xff]/.test(value) })), unknownHeaderCount: entries.filter(([name]) => !STANDARD_MODEL_HEADERS.has(name)).length };
}
export function bindClientTransport(config, target, transport, onHttpFailure = () => {}, secrets = [], onDiagnostic = () => {}) {
  assertClientTarget(config, target);
  // Preserve the provider's installed SDK transport unless an offline test supplies one.
  const send = transport || config.client.fetch;
  config.client.fetch = async (input, init) => {
    let phase = "validation";
    onDiagnostic({ phase: "entry", inputType: typeof input, bodyType: typeof init?.body });
    try {
    assertClientTarget(config, target);
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.href !== `${target.endpoint}/chat/completions`) throw Object.assign(Error("Gateway URL rejected"), { code: "GATEWAY_URL_MISMATCH" });
    const payload = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    if (payload?.model !== target.gatewayDeclaredModel) throw Object.assign(Error("Gateway model rejected"), { code: "GATEWAY_MODEL_MISMATCH" });
    if (secrets.some(secret => typeof secret === "string" && secret.length >= 8 && (init.body.includes(secret) || init.body.includes(JSON.stringify(secret).slice(1, -1))))) throw Object.assign(Error("Sensitive value in model context rejected"), { code: "SECRET_IN_MODEL_CONTEXT" });
    let response;
    phase = "native_fetch";
    const contentLength = new Headers(init.headers).get("content-length"), bodyBytes = Buffer.byteLength(init.body, "utf8");
    // Node's built-in fetch plus Undici 7.29's dispatcher rejects the duplicate
    // content-length generated when the SDK supplies one. The exact body is unchanged;
    // let fetch compute its single transport-owned length header from those bytes.
    const outgoingHeaders = new Headers(init.headers); outgoingHeaders.delete("content-length");
    onDiagnostic({ phase: "validated", bodyCharacters: init.body.length, bodyBytes, declaredContentLength: contentLength !== null && /^\d+$/.test(contentLength) ? Number(contentLength) : null, contentLengthMatches: contentLength === null ? null : Number(contentLength) === bodyBytes, headers: safeHeaderMetadata(init.headers), lengthHeaderPolicy: "fetch_computes_from_unchanged_body" });
    try { response = await send(input, { ...init, headers: outgoingHeaders, redirect: "error" }); }
    catch (error) { onDiagnostic({ phase, outcome: "failed", causes: transportErrorMetadata(error) }); throw Object.assign(Error("Gateway network failure"), { name: "APIConnectionError", code: "GATEWAY_NETWORK_ERROR" }); }
    phase = "response";
    onDiagnostic({ phase, httpStatus: response.status });
    if (!response.ok) {
      onHttpFailure(response.status);
      if (typeof response.body?.cancel === "function") await response.body.cancel();
      else if (typeof response.body?.destroy === "function") response.body.destroy();
      return new Response(JSON.stringify({ error: { message: "Gateway request failed; raw response omitted", code: "GATEWAY_HTTP_ERROR" } }), { status: response.status, headers: { "content-type": "application/json" } });
    }
    return response;
    } catch (error) { if (phase !== "native_fetch") onDiagnostic({ phase, outcome: "failed", causes: transportErrorMetadata(error) }); throw error; }
  };
  return config;
}
export function safeFailure(error) {
  // Never persist arbitrary SDK messages, response bodies, headers, stacks, or environment.
  const status = Number(error?.status);
  const code = typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{0,79}$/.test(error.code) ? error.code : "CONTINUATION_FAILED";
  return { code, ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { httpStatus: status } : {}) };
}
export function childEnvironment(env, target) {
  if (!env.N2C_CONTINUATION_API_KEY) throw Error("Root-process N2C_CONTINUATION_API_KEY is required");
  if (env.WEB_SEARCH_PROVIDER !== "tavily") throw Error("Original Tavily source configuration must be explicit");
  for (const key of ["TAVILY_API_KEY", "FIRECRAWL_API_KEY", "GITHUB_TOKEN", "STACKEXCHANGE_KEY"]) if (!env[key]) throw Error(`Original source credential missing: ${key}`);
  const out = { ...env, AI_PROVIDER: "openai", OPENAI_BASE_URL: target.endpoint, OPENAI_MODEL: target.gatewayDeclaredModel, OPENAI_API_KEY: env.N2C_CONTINUATION_API_KEY, RESEARCH_MODEL_PRICES_JSON: "{}", DEBUG: "false" };
  for (const key of Object.keys(out)) if (/^DEEPSEEK_/i.test(key) || ["N2C_CONTINUATION_API_KEY", "OPENAI_LOG"].includes(key)) delete out[key];
  return out;
}
const TABLES = ["ResearchPlan", "ResearchTask", "ResearchEvidence", "ResearchClaimV3", "ResearchProcessedEvidenceV3", "ResearchUsage", "ResearchSnapshot", "ResearchEvaluation"];
export function inspectDatabase(database) {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    db.exec("BEGIN");
    const runs = db.prepare("SELECT r.*, p.userId FROM ValidationRun r JOIN Project p ON p.id=r.projectId").all();
    if (runs.length !== 1 || runs[0].userId !== owner || db.prepare("SELECT COUNT(*) n FROM User").get().n !== 1 || db.prepare("SELECT COUNT(*) n FROM Project").get().n !== 1) throw Error("Isolated owner/project/run required");
    const credentialCount = db.prepare("SELECT COUNT(*) n FROM User WHERE llmProvider IS NOT NULL OR llmApiKey IS NOT NULL OR llmBaseUrl IS NOT NULL OR llmModel IS NOT NULL OR tavilyApiKey IS NOT NULL OR firecrawlApiKey IS NOT NULL OR githubToken IS NOT NULL").get().n;
    if (credentialCount) throw Error("Stored credentials/configuration must not be copied");
    const run = runs[0], state = JSON.parse(run.researchState);
    const rows = Object.fromEntries(TABLES.map(table => [table, db.prepare(`SELECT * FROM ${table} WHERE runId=? ORDER BY id`).all(run.id)]));
    const hashes = Object.fromEntries(TABLES.map(table => [table, rows[table].map(row => ({ id: row.id, hash: sha(JSON.stringify(row)) }))]));
    return { run: { id: run.id, projectId: run.projectId, status: run.status, stage: run.currentStage, engineVersion: run.engineVersion, serverAdvance: run.serverAdvance, leaseToken: run.leaseToken, leaseUntil: run.leaseUntil, objectiveHash: sha(run.objective), stateHash: sha(run.researchState), revision: state.revision, round: state.round, purged: state.purged === true }, hashes,
      counts: Object.fromEntries(TABLES.map(t => [t, rows[t].length])), taskStatuses: rows.ResearchTask.reduce((a, t) => ({ ...a, [t.status]: (a[t.status] || 0) + 1 }), {}), approvedPlans: rows.ResearchPlan.filter(p => p.approvedAt !== null).length,
      retainedReviews: rows.ResearchClaimV3.flatMap(row => { const c = JSON.parse(row.data); return (c.semanticReview?.citations || []).map(review => ({ claimId: row.id, citationIndex: review.citationIndex, hash: sha(JSON.stringify(review)), model: review.model })); }),
      usage: rows.ResearchUsage };
  } finally { db.close(); }
}
export function assertSourceCheckpoint(snapshot, expected) {
  const r = snapshot.run;
  if (r.status !== "failed" || r.stage !== expected.stage || r.engineVersion !== 3 || r.serverAdvance !== 0 || r.leaseToken !== null || r.leaseUntil !== null || r.revision !== 1 || r.purged || r.objectiveHash !== expected.objectiveHash || !snapshot.approvedPlans || snapshot.taskStatuses.pending || snapshot.taskStatuses.running) throw Error("Original failed checkpoint is not safely resumable");
}
export function assertRetained(before, after, immediate = false) {
  const tables = immediate ? TABLES : ["ResearchUsage", "ResearchPlan", "ResearchProcessedEvidenceV3", "ResearchSnapshot"];
  for (const table of tables) {
    const current = new Map(after.hashes[table].map(row => [row.id, row.hash]));
    if (before.hashes[table].some(row => current.get(row.id) !== row.hash)) throw Error(`Retained records changed: ${table}`);
  }
  const reviews = new Map(after.retainedReviews.map(r => [`${r.claimId}:${r.citationIndex}`, r.hash]));
  if (before.retainedReviews.some(r => reviews.get(`${r.claimId}:${r.citationIndex}`) !== r.hash)) throw Error("Historical semantic reviews changed");
  if (immediate && (before.run.stage !== after.run.stage || before.run.revision !== after.run.revision || before.run.stateHash !== after.run.stateHash || JSON.stringify(before.taskStatuses) !== JSON.stringify(after.taskStatuses))) throw Error("Resume changed research/checkpoint scope");
}
export async function verifyOriginal(caseId) {
  const source = path.join(home, SOURCE_BATCH, `${caseId}-engine3`, "research.db"), expected = SOURCES[caseId];
  if (!expected) throw Error("Unknown continuation case");
  for (const suffix of ["-wal", "-journal"]) if (await stat(source + suffix).then(s => s.size > 0).catch(() => false)) throw Error("Source has an active SQLite journal");
  if (await fileHash(source) !== expected.hash) throw Error("Original database hash changed");
  const checkpoint = inspectDatabase(source); assertSourceCheckpoint(checkpoint, expected);
  return { source, checkpoint };
}
export async function main(args = process.argv.slice(2)) {
  const value = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const target = targetConfig(value("endpoint"), value("model"));
  const batch = value("batch"), output = batchPath(batch);
  if (args.includes("--prepare") === args.includes("--run")) throw Error("Choose exactly one of --prepare or --run");
  if (await sourceDigest(FROZEN_ROOT) !== FROZEN_SHA) throw Error("Frozen runtime changed");
  if (args.includes("--prepare")) {
    const cases = (value("cases") || "sparse,consumer,developer,specific").split(",");
    if (new Set(cases).size !== cases.length || cases.some(c => !SOURCES[c])) throw Error("Duplicate or invalid case");
    const inputs = await Promise.all(cases.map(async caseId => ({ caseId, ...await verifyOriginal(caseId) })));
    await mkdir(output); // Exclusive: old or partly prepared batches are never overwritten.
    const arms = [];
    for (const { caseId, source, checkpoint } of inputs) {
      const arm = path.join(output, `${caseId}-engine3`); await mkdir(arm);
      await copyFile(source, path.join(arm, "research.db"), constants.COPYFILE_EXCL);
      if (await fileHash(path.join(arm, "research.db")) !== SOURCES[caseId].hash) throw Error("Database copy mismatch");
      await verifyOriginal(caseId);
      await writeNew(path.join(arm, "original-checkpoint.json"), checkpoint);
      arms.push({ caseId, directory: `${caseId}-engine3`, sourceDatabaseSha256: SOURCES[caseId].hash, originalFailure: SOURCES[caseId].failure, runId: checkpoint.run.id, stage: checkpoint.run.stage });
    }
    const manifest = { batch, kind: "provider_changed_continuation", preparedAt: new Date().toISOString(), sourceBatch: SOURCE_BATCH, frozenRoot: FROZEN_ROOT, frozenSourceSha256: FROZEN_SHA, workspaceSourceSha256AtPrepare: await sourceDigest(root), target, historicalModel: "deepseek/deepseek-chat", originalSourceConfiguration: "same Tavily and source credentials supplied in process; no dotenv load", costs: "new gateway prices unknown; no inherited price table", transportCompatibility: "native fetch computes content-length from unchanged body; avoids Node embedded/external Undici duplicate length rejection", retryFailedTasks: false, resumeBody: {}, fairSameConfigurationComparison: false, arms };
    await writeNew(path.join(output, "manifest.json"), manifest);
    console.log(JSON.stringify({ status: "prepared_no_api_calls", batch, cases, frozenSourceSha256: FROZEN_SHA }));
    return;
  }
  const manifest = JSON.parse(await readFile(path.join(output, "manifest.json"), "utf8"));
  if (JSON.stringify(manifest.target) !== JSON.stringify(target) || manifest.frozenSourceSha256 !== FROZEN_SHA) throw Error("Prepared provider/runtime mismatch");
  const env = childEnvironment(process.env, target);
  await writeNew(path.join(output, "execution-exclusive.json"), { startedAt: new Date().toISOString(), pid: process.pid, workspaceSourceSha256: await sourceDigest(root) });
  const results = [];
  for (const arm of manifest.arms) {
    await verifyOriginal(arm.caseId);
    const armDir = path.join(output, arm.directory);
    if (await fileHash(path.join(armDir, "research.db")) !== arm.sourceDatabaseSha256) throw Error("Prepared clone was modified before execution");
    const childEnv = { ...env, NEED2CODE_PROVIDER_CONTINUATION: "1", N2C_CONTINUATION_OUTPUT: armDir, N2C_CONTINUATION_ROOT: FROZEN_ROOT };
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(FROZEN_ROOT, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(root, "scripts/continue-benchmark-v07.config.ts")], { cwd: root, env: childEnv, windowsHide: true, stdio: "inherit" });
      child.on("error", reject); child.on("close", code => resolve(code));
    });
    await verifyOriginal(arm.caseId);
    results.push({ caseId: arm.caseId, exitCode });
    await writeFile(path.join(output, "child-results.json"), JSON.stringify({ kind: manifest.kind, results, parentExitZeroIsNotAcceptance: true }, null, 2));
    // A 402 is a shared credential/balance stop, not permission to charge every remaining arm.
    const metrics = await readFile(path.join(armDir, "metrics.json"), "utf8").then(JSON.parse).catch(() => null);
    if (metrics?.failure?.httpStatus === 402) break;
  }
  if (await sourceDigest(FROZEN_ROOT) !== FROZEN_SHA) throw Error("Frozen runtime changed during execution");
  console.log(JSON.stringify({ status: "children_closed_not_quality_acceptance", results }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
