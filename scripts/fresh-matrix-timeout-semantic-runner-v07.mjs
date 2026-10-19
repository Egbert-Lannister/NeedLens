/** Separate timeout-history all-unit review protocol. Existing runner remains unchanged; no DB/report writes. */
import { mkdir, readFile, readdir, realpath, lstat, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { inspectArguments, inspectFreshReview } from "./fresh-matrix-timeout-semantic-review-v07.mjs";
import { readTerminal } from "./fresh-matrix-timeout-terminal-v07.mjs";
import { nativePacket, buildFreshReviewUnits, validateFreshReview, digest } from "./fresh-matrix-semantic-contract-v07.mjs";
import { BASE_URL, MODEL, parseCredentials, assertNoSecret } from "./gateway-report-review-v07.mjs";
import { executeUnit, summarizeUsage } from "./gateway-chunked-review-v07.mjs";
import { independentGatewayRequest, INDEPENDENT_RETRY_POLICY, semanticSummary, reviewExitCode } from "./current-agent-semantic-review-v07.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), HOME = "prisma/backups/verification/bench-v07";
export const PROTOCOL = "fresh-timeout-native-semantic-runner-v1";
const ensure = (ok, code) => { if (!ok) throw Object.assign(Error(code), { code }); };
const bytes = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const writeNew = (file, value) => writeFile(file, bytes(value), { flag: "wx" });
const json = async file => JSON.parse(await readFile(file, "utf8"));
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const exists = async file => lstat(file).then(() => true).catch(e => { if (e.code === "ENOENT") return false; throw e; });
const alive = pid => { ensure(Number.isSafeInteger(pid) && pid > 0, "FRESH_REVIEW_PID_REQUIRED"); try { process.kill(pid, 0); return true; } catch (e) { return e.code !== "ESRCH"; } };
/** Same unique-key boundary as production, kept runtime-independent for frozen
 * legacy comparison. Never merge ambiguous model JSON or expose its key names. */
export function parseUniqueReviewJson(raw) {
  let value; try { value = JSON.parse(raw); } catch { ensure(false, "FRESH_REVIEW_INVALID_JSON"); }
  const stack = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '"') {
      const start = i++;
      while (i < raw.length && raw[i] !== '"') { if (raw[i] === "\\") i++; i++; }
      const top = stack.at(-1);
      if (top?.object && top.expectKey) { const key = JSON.parse(raw.slice(start, i + 1)); ensure(!top.keys.has(key), "FRESH_REVIEW_DUPLICATE_JSON_KEYS"); top.keys.add(key); top.expectKey = false; }
    } else if (c === "{" || c === "[") { stack.push({ object: c === "{", expectKey: c === "{", keys: new Set() }); ensure(stack.length <= 128, "FRESH_REVIEW_JSON_NESTING_LIMIT"); }
    else if (c === "}" || c === "]") stack.pop();
    else if (c === "," && stack.at(-1)?.object) stack.at(-1).expectKey = true;
  }
  return value;
}
function validateResponseJson(raw) {
  const envelope = parseUniqueReviewJson(raw.toString("utf8"));
  if (typeof envelope?.choices?.[0]?.message?.content === "string") parseUniqueReviewJson(envelope.choices[0].message.content);
}
async function exact(file) { ensure(!(await lstat(file)).isSymbolicLink() && (await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase(), "FRESH_REVIEW_PATH_ALIAS"); return file; }
async function destinationFor(root, batch) {
  ensure(/^fresh-semantic-[a-z0-9][a-z0-9-]{0,79}$/.test(batch), "FRESH_REVIEW_BATCH_INVALID");
  const home = await exact(path.join(root, HOME)), destination = path.join(home, batch);
  if (await exists(destination)) await exact(destination);
  return destination;
}
/** Pin the actual relative-import closure, including reused transport/decoder. */
export async function reviewDependencyPins(root) {
  const pins = new Map();
  async function visit(name) {
    ensure(/^[\w.-]+\.mjs$/.test(name) && !name.includes(".."), "FRESH_REVIEW_DEPENDENCY_PATH_INVALID");
    if (pins.has(name)) return;
    const data = await readFile(await exact(path.join(root, "scripts", name))); pins.set(name, digest(data));
    for (const match of data.toString("utf8").matchAll(/(?:from\s*|import\s*)["']\.\/([^"']+\.mjs)["']/g)) await visit(match[1]);
  }
  await visit("fresh-matrix-timeout-semantic-runner-v07.mjs");
  return Object.fromEntries([...pins].sort(([a], [b]) => a.localeCompare(b)));
}
async function inputFor(source, root, processAlive) {
  const inspection = await inspectFreshReview(source, { root, ...(processAlive ? { alive: processAlive } : {}) });
  const snapshot = await readTerminal(source, { root, ...(processAlive ? { alive: processAlive } : {}) });
  const packet = nativePacket(snapshot), built = buildFreshReviewUnits(packet);
  ensure(isDeepStrictEqual(built.manifest, inspection.unitManifest), "FRESH_REVIEW_INSPECTION_CHANGED");
  return { inspection, packet, ...built };
}
function selectedUnits(units, unitIds) {
  ensure(unitIds===undefined,"TIMEOUT_REVIEW_ALL_UNITS_REQUIRED");
  ensure(unitIds === undefined || Array.isArray(unitIds) && unitIds.length > 0 && new Set(unitIds).size === unitIds.length && unitIds.every(id => units.some(u => u.id === id)), "FRESH_REVIEW_SELECTION_INVALID");
  const selected = unitIds ? units.filter(u => unitIds.includes(u.id)) : units;
  return { selected, selection: { mode: unitIds ? "explicit" : "all", totalUnits: units.length, selectedUnitIds: selected.map(u => u.id), omittedUnitIds: units.filter(u => !selected.includes(u)).map(u => u.id) } };
}
export async function prepareFreshReview({ source, batch, unitIds, root = ROOT, processAlive } = {}) {
  const input = await inputFor(source, root, processAlive), destination = await destinationFor(root, batch), chosen = selectedUnits(input.units, unitIds);
  const manifest = { protocol: PROTOCOL, batch, source, preparedAt: new Date().toISOString(), endpoint: `${BASE_URL}/chat/completions`, model: MODEL, node: process.version,
    dependencies: await reviewDependencyPins(root), retryPolicy: INDEPENDENT_RETRY_POLICY, inspection: input.inspection, selection: chosen.selection,
    units: chosen.selected.map(u => ({ id: u.id, bytes: u.bytes.length, sha256: u.sha256 })),
    scope: "Exact fixed public case, native artifacts and all appendix bytes. Label-blinded all-unit independent model review; no research, database access, report writeback or cross-unit synthesis.", qualityAcceptance: false, humanReview: "not_performed", price: null };
  await mkdir(destination); // Existing/partial batches are never overwritten.
  for (const unit of chosen.selected) { const dir = path.join(destination, unit.id); await mkdir(dir); await writeFile(path.join(dir, "request.json"), unit.bytes, { flag: "wx" }); }
  await writeNew(path.join(destination, "manifest.json"), manifest);
  return { status: "prepared_no_network_no_credentials_no_database", destination, manifestSha256: digest(bytes(manifest)), manifest };
}
export async function verifyFreshReview({ batch, expectedManifestSha256, root = ROOT, processAlive } = {}) {
  ensure(hash(expectedManifestSha256), "FRESH_REVIEW_MANIFEST_PIN_REQUIRED");
  const destination = await destinationFor(root, batch), raw = await readFile(await exact(path.join(destination, "manifest.json")));
  ensure(digest(raw) === expectedManifestSha256, "FRESH_REVIEW_MANIFEST_CHANGED");
  const manifest = JSON.parse(raw);
  ensure(manifest.protocol === PROTOCOL && manifest.batch === batch && manifest.endpoint === `${BASE_URL}/chat/completions` && manifest.model === MODEL && manifest.node === process.version && manifest.qualityAcceptance === false && manifest.humanReview === "not_performed", "FRESH_REVIEW_TARGET_OR_PROTOCOL_CHANGED");
  ensure(isDeepStrictEqual(manifest.dependencies, await reviewDependencyPins(root)) && isDeepStrictEqual(manifest.retryPolicy, INDEPENDENT_RETRY_POLICY), "FRESH_REVIEW_DEPENDENCIES_CHANGED");
  const input = await inputFor(manifest.source, root, processAlive);
  ensure(isDeepStrictEqual(input.inspection, manifest.inspection), "FRESH_REVIEW_SOURCE_CHANGED");
  ensure(["all", "explicit"].includes(manifest.selection?.mode), "FRESH_REVIEW_SELECTION_INVALID");
  const chosen = selectedUnits(input.units, manifest.selection.mode === "explicit" ? manifest.selection.selectedUnitIds : undefined);
  ensure(isDeepStrictEqual(chosen.selection, manifest.selection) && isDeepStrictEqual(manifest.units, chosen.selected.map(u => ({ id: u.id, bytes: u.bytes.length, sha256: u.sha256 }))), "FRESH_REVIEW_UNITS_CHANGED");
  for (const unit of chosen.selected) { await exact(path.join(destination, unit.id)); ensure((await readFile(await exact(path.join(destination, unit.id, "request.json")))).equals(unit.bytes), "FRESH_REVIEW_REQUEST_CHANGED"); }
  return { ...input, units: chosen.selected, destination, manifest, manifestSha256: digest(raw) };
}
async function claim(destination, resume, processAlive = alive) {
  const lock = path.join(destination, ".active-review"), id = randomUUID();
  try { await mkdir(lock); }
  catch (e) {
    if (e.code !== "EEXIST") throw e;
    ensure(resume, "FRESH_REVIEW_ALREADY_LOCKED"); await exact(lock);
    const previous = await json(path.join(lock, "owner.json")); ensure(!processAlive(previous.pid), "FRESH_REVIEW_EXECUTOR_ALIVE");
    await rename(lock, path.join(destination, `recovered-lock-${randomUUID()}`)); await mkdir(lock);
  }
  await writeNew(path.join(lock, "owner.json"), { id, pid: process.pid, startedAt: new Date().toISOString() });
  return async () => { const current = await json(path.join(lock, "owner.json")); ensure(current.id === id && current.pid === process.pid, "FRESH_REVIEW_LOCK_CHANGED"); await rename(lock, path.join(destination, `released-lock-${id}`)); };
}
export function renderFreshSummary(result) {
  const escape = value => String(value ?? "").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  let out = `# 三引擎原生产物分批语义复核\n\n案例：${escape(result.caseId)}；结果：${escape(result.semanticOutcome)}。\n\n已完成 ${result.units.filter(u => u.status === "validated").length}/${result.expectedUnits} 个所选单元；另有 ${result.selection.omittedUnitIds.length} 个未选单元。模型复核不是人工或整个 v0.7 验收；未做跨单元综合，原研究报告未改写。\n\n实际请求 ${result.usage.physicalCalls}；已知 token 小计 ${result.usage.knownReportedTokens.totalTokens}；用量未知 ${result.usage.unknownUsageCalls} 次；费用未知。\n\n`;
  for (const u of result.units) {
    out += `## ${escape(u.unit)} · ${escape(u.output?.status || u.code || u.status)}\n\n${escape(u.output?.summary || "未得到有效复核")}\n\n`;
    for (const f of u.output?.findings || []) { out += `${escape(f.kind)}：${escape(f.explanation)}\n\n`; for (const q of f.quotations || []) out += `${escape(q.ref)} (${escape(q.originalId || q.artifactId || q.kind)})\n\n${escape(q.text).split(/\r?\n/).map(line => "> " + line).join("\n")}\n\n`; }
    for (const limitation of u.output?.coverage?.limitations || []) out += `限制：${escape(limitation)}\n\n`;
  }
  return out;
}
export async function runFreshReview({ batch, expectedManifestSha256, root = ROOT, executeAuthorized = false, resume = false, credentialReader, processAlive, request = independentGatewayRequest, sleep, random, emit = value => console.log(JSON.stringify(value)) } = {}) {
  ensure(executeAuthorized === true, "FRESH_REVIEW_EXPLICIT_AUTHORIZATION_REQUIRED");
  const args = { batch, expectedManifestSha256, root, processAlive }, frozen = await verifyFreshReview(args), release = await claim(frozen.destination, resume, processAlive);
  try {
    const credentials = parseCredentials(await (credentialReader ? credentialReader() : readFile(path.join(root, ".env.research-resume.local"))));
    assertNoSecret(bytes(frozen.packet), credentials.apiKey);
    const verifyIntegrity = async () => { await verifyFreshReview(args); }, units = [];
    const checkedRequest = async input => {
      const response = await request(input);
      if (response.ok && response.bytes) { try { validateResponseJson(response.bytes); } catch (error) { return { ...response, ok: false, code: error.code || "FRESH_REVIEW_INVALID_JSON" }; } }
      return response;
    };
    for (const unit of frozen.units) {
      const dir = path.join(frozen.destination, unit.id);
      // Replay validates raw keys too, not JSON.parse's last-key-wins value.
      for (const name of await readdir(dir)) if (/^attempt-[1-3]\.result\.json$/.test(name)) { const result = await json(path.join(dir, name)); if (result.status === "validated") validateResponseJson(await readFile(path.join(dir, `attempt-${result.attempt}.response.json`))); }
      const result = await executeUnit({ dir, unit, credentials, verifyIntegrity, emit, request: checkedRequest, validator: value => validateFreshReview(value, unit), ...(sleep ? { sleep } : {}), ...(random ? { random } : {}) }); units.push(result);
      if (!result.inputsUnchanged || [400, 401, 402, 403, 404].includes(result.httpStatus) || ["RESPONSE_POLICY_ERROR", "RESPONSE_SECRET_DETECTED", "RESPONSE_MODEL_MISMATCH", "GATEWAY_RETRY_DECLINED", "GATEWAY_RETRY_AFTER_INVALID", "GATEWAY_RETRY_DEFERRED"].includes(result.code)) break;
    }
    await verifyIntegrity(); const attempts = [];
    for (const unit of frozen.units) for (const name of await readdir(path.join(frozen.destination, unit.id))) if (/^attempt-[1-3]\.result\.json$/.test(name)) attempts.push(await json(path.join(frozen.destination, unit.id, name)));
    const result = { protocol: PROTOCOL, batch, caseId: frozen.packet.localIdentity.caseId, finishedAt: new Date().toISOString(), manifestSha256: frozen.manifestSha256, expectedUnits: frozen.units.length, selection: frozen.manifest.selection, units, ...semanticSummary(units, frozen.units.length), usage: summarizeUsage(attempts), qualityAcceptance: false, fullAgentAcceptance: false, humanReview: "not_performed", coverageIsModelSelfReport: true, crossUnitSynthesis: "not_performed", reportWriteback: false, model: MODEL, gateway: BASE_URL };
    const suffix = new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8), report = renderFreshSummary(result);
    assertNoSecret(bytes(result), credentials.apiKey); assertNoSecret(Buffer.from(report), credentials.apiKey);
    await writeNew(path.join(frozen.destination, `summary-${suffix}.json`), result); await writeFile(path.join(frozen.destination, `summary-${suffix}.md`), report, { flag: "wx" });
    emit({ batch, semanticOutcome: result.semanticOutcome, semanticCounts: result.semanticCounts, usage: result.usage, qualityAcceptance: false }); return result;
  } finally { await release(); }
}
export function runnerArguments(args) {
  ensure(Array.isArray(args) && new Set(args).size === args.length, "FRESH_REVIEW_DUPLICATE_ARGUMENT");
  const mode = ["prepare-review", "check-review", "run-review", "resume-review"].filter(m => args.includes(`--${m}`)); ensure(mode.length === 1, "FRESH_REVIEW_ONE_MODE_REQUIRED");
  const named = key => args.filter(a => a.startsWith(`--${key}=`));
  ensure(named("review-batch").length === 1, "FRESH_REVIEW_BATCH_REQUIRED");
  const batch = named("review-batch")[0].slice(15), prepare = mode[0] === "prepare-review";
  ensure(args.includes("--execute-authorized") === ["run-review", "resume-review"].includes(mode[0]), "FRESH_REVIEW_EXPLICIT_AUTHORIZATION_REQUIRED");
  const remaining = args.filter(a => a !== `--${mode[0]}` && !a.startsWith("--review-batch=") && a !== "--execute-authorized");
  if (prepare) {
    ensure(named("units").length === 0, "TIMEOUT_REVIEW_ALL_UNITS_REQUIRED");
    const source = inspectArguments(["--inspect-review", ...remaining.filter(a => !a.startsWith("--units="))]);
    return { mode: mode[0], batch, source, ...(named("units").length ? { unitIds: named("units")[0].slice(8).split(",") } : {}) };
  }
  ensure(remaining.length === 1 && /^--expected-review-sha=[a-f0-9]{64}$/.test(remaining[0]), "FRESH_REVIEW_MANIFEST_PIN_REQUIRED");
  return { mode: mode[0], batch, expectedManifestSha256: remaining[0].slice(22) };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = runnerArguments(process.argv.slice(2));
    if (options.mode === "prepare-review") { const result = await prepareFreshReview(options); console.log(JSON.stringify({ status: result.status, batch: options.batch, manifestSha256: result.manifestSha256, units: result.manifest.units.length })); }
    else if (options.mode === "check-review") { const result = await verifyFreshReview(options); console.log(JSON.stringify({ status: "verified_no_network_no_credentials_no_database", manifestSha256: result.manifestSha256, units: result.units.length })); }
    else { const result = await runFreshReview({ ...options, executeAuthorized: true, resume: options.mode === "resume-review" }); process.exitCode = reviewExitCode(result); }
  } catch (e) { console.error(JSON.stringify({ error: /^[A-Z][A-Z0-9_]+$/.test(e.code || e.message || "") ? e.code || e.message : "FRESH_REVIEW_LOCAL_FAILURE" })); process.exitCode = 1; }
}
