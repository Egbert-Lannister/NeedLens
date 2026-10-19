/** Explicit metadata-only audit of already collected r4 repositories. Never collects issues or resumes research. */
import { mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, OWNER, verifyPrepared, safeFolder, fileHash, sha, writeNew, ensure, safeFailure, assertNoSecrets } from "./current-agent-acceptance-v07.mjs";
import { BATCH, SOURCE_SHA256, assertPauseManifest } from "./pause-current-agent-r4.mjs";
import { inspectCheckpoint, migrationContract } from "./prepare-current-agent-continuation-v07.mjs";

const CASES = ["consumer", "developer", "specific", "sparse"];
const exists = file => stat(file).then(() => true).catch(error => { if (error.code === "ENOENT") return false; throw error; });
const json = async file => JSON.parse(await readFile(file, "utf8"));
const now = () => new Date().toISOString();
function alive(pid) { ensure(Number.isSafeInteger(pid) && pid > 0, "AUDIT_PARENT_PID_MISSING"); try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } }
export function auditArguments(args) {
  ensure(Array.isArray(args) && new Set(args).size === args.length, "AUDIT_DUPLICATE_ARGUMENT");
  ensure(args.every(a => ["--audit-public-visibility", "--execute-authorized", `--batch=${BATCH}`].includes(a) || /^--output=[a-zA-Z0-9_-]+$/.test(a)), "AUDIT_UNKNOWN_ARGUMENT");
  ensure(["--audit-public-visibility", "--execute-authorized", `--batch=${BATCH}`].every(a => args.includes(a)), "EXPLICIT_METADATA_AUDIT_AUTHORIZATION_REQUIRED");
  const output = args.filter(a => a.startsWith("--output=")); ensure(output.length === 1, "AUDIT_EXPLICIT_NEW_OUTPUT_REQUIRED");
  return { output: output[0].slice(9) };
}
export function metadataUrl(repo) {
  const parts = typeof repo === "string" ? repo.split("/") : [];
  ensure(parts.length === 2 && /^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/.test(parts[0]) && /^[A-Za-z0-9_.-]{1,100}$/.test(parts[1]) && ![".", ".."].includes(parts[1]), "AUDIT_REPOSITORY_IDENTITY_INVALID");
  return `https://api.github.com/repos/${repo}`;
}
async function limitedBody(response) {
  const max = 2 * 1024 * 1024;
  ensure(Number(response.headers.get("content-length") || "0") <= max, "AUDIT_RESPONSE_TOO_LARGE");
  const reader = response.body?.getReader(); ensure(reader, "AUDIT_EMPTY_RESPONSE");
  const chunks = []; let size = 0;
  try { while (true) { const next = await reader.read(); if (next.done) break; size += next.value.byteLength; ensure(size <= max, "AUDIT_RESPONSE_TOO_LARGE"); chunks.push(Buffer.from(next.value)); } }
  finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}
/** Raw bytes are handed to storage ONLY after publicness, exact identity and secret checks. */
export async function auditRepository(repo, token, { fetchImpl = fetch, savePublicRaw, timestamp = now } = {}) {
  const url = metadataUrl(repo), startedAt = timestamp(); let http = null;
  try {
    const response = await fetchImpl(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(15_000), headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Need2Code-public-repository-metadata-audit", Authorization: `Bearer ${token}` } });
    http = response.status;
    if (response.redirected || (response.url && response.url !== url)) { await response.body?.cancel(); throw Object.assign(Error("AUDIT_REDIRECT_OR_IDENTITY_CHANGED"), { code: "AUDIT_REDIRECT_OR_IDENTITY_CHANGED" }); }
    if (http !== 200) { await response.body?.cancel(); return { repo, http, private: null, visibility: null, startedAt, checkedAt: timestamp(), status: "unverified", code: "HTTP_NOT_PUBLICLY_VERIFIED", stopFurtherRequests: [401, 403, 429].includes(http), rawStored: false }; }
    const raw = await limitedBody(response); assertNoSecrets(raw, [token]);
    const data = JSON.parse(raw.toString("utf8"));
    const identity = data && typeof data === "object" && !Array.isArray(data) && Number.isSafeInteger(data.id) && data.id > 0 && typeof data.full_name === "string" && data.full_name.toLowerCase() === repo.toLowerCase() && typeof data.url === "string" && data.url.toLowerCase() === url.toLowerCase() && typeof data.html_url === "string" && data.html_url.toLowerCase() === `https://github.com/${repo}`.toLowerCase();
    if (!identity || data.private !== false || data.visibility !== "public") return { repo, http, private: identity && typeof data.private === "boolean" ? data.private : null, visibility: identity && ["public", "private", "internal"].includes(data.visibility) ? data.visibility : null, startedAt, checkedAt: timestamp(), status: identity && data.private === true ? "private" : "unverified", code: identity ? "REPOSITORY_NOT_PUBLIC" : "REPOSITORY_IDENTITY_MISMATCH", rawStored: false };
    const checkedAt = timestamp(), rawSha256 = sha(raw), rawFile = `raw/repository-${sha(repo.toLowerCase()).slice(0, 16)}.json`;
    ensure(typeof savePublicRaw === "function", "AUDIT_RAW_STORAGE_REQUIRED"); await savePublicRaw(rawFile, raw);
    return { repo, http, private: false, visibility: "public", startedAt, checkedAt, checkedAtPrecision: "per_repository_response", repositoryId: String(data.id), status: "public", rawStored: true, rawFile, rawSha256, rawBytes: raw.length };
  } catch (error) { return { repo, http, private: null, visibility: null, startedAt, checkedAt: timestamp(), status: "unverified", code: error?.name === "TimeoutError" || error?.name === "AbortError" ? "METADATA_REQUEST_TIMEOUT" : safeFailure(error).code, rawStored: false }; }
}
export async function auditInventory(inventory, token, options = {}) {
  const groups = new Map();
  for (const row of inventory) { metadataUrl(row.repo); const key = row.repo.toLowerCase(); if (!groups.has(key)) groups.set(key, { repo: row.repo, evidence: [] }); groups.get(key).evidence.push({ caseId: row.caseId, evidenceId: row.evidenceId, runId: row.runId }); }
  const jobs = [...groups.values()].sort((a, b) => a.repo.localeCompare(b.repo)), results = new Array(jobs.length); let next = 0, stopped = false;
  await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, async () => {
    while (!stopped && next < jobs.length) { const index = next++, job = jobs[index], result = await auditRepository(job.repo, token, options); if (result.stopFurtherRequests) stopped = true; results[index] = { ...result, evidence: job.evidence }; }
  }));
  for (let index = 0; index < jobs.length; index++) if (!results[index]) results[index] = { repo: jobs[index].repo, http: null, private: null, visibility: null, status: "unverified", code: "NOT_REQUESTED_AFTER_AUTH_OR_RATE_STOP", checkedAt: null, rawStored: false, evidence: jobs[index].evidence };
  return results;
}
export function buildAudit(inventory, repositories, checkWindow, parentProof) {
  const publicConfirmed = repositories.filter(r => r.status === "public").length, privateConfirmed = repositories.filter(r => r.status === "private").length;
  return { schemaVersion: 1, kind: "operator_github_public_visibility_metadata_audit", classification: "engineering_ai_check_not_human_acceptance", batch: BATCH, sourceSha256: SOURCE_SHA256, checkedAt: checkWindow.completedAt, checkWindow, resultBasis: "Fresh official GitHub GET /repos/{owner}/{repo} metadata requests for repositories present in the formally paused r4 isolated databases. Per-repository checkedAt records the actual response-verification time. Every verified-public response is retained byte-for-byte under raw/ with its SHA-256; private, unknown, error and secret-containing bodies are not stored. No inherited r3 verdict was renamed or reused.", method: { endpoint: "https://api.github.com/repos/{owner}/{repo}", credentials: "Only existing .env GITHUB_TOKEN; value and headers excluded", redirects: "error", timeoutMs: 15000, concurrency: 4, automaticRetries: 0, stopOnHttp: [401, 403, 429], issueBodiesRead: 0, commentsRead: 0, searchesPerformed: 0 }, parentProof, summary: { evidenceCount: inventory.length, caseCounts: Object.fromEntries(CASES.map(c => [c, inventory.filter(r => r.caseId === c).length])), repositoryCount: repositories.length, publicConfirmed, privateConfirmed, unverified: repositories.length - publicConfirmed - privateConfirmed }, inventorySha256: sha(JSON.stringify(inventory)), inventoryHashDefinition: "SHA-256 of JSON.stringify(inventory), sorted by caseId:evidenceId, property order as stored.", inventory, repositories, limitations: ["Point-in-time visibility only; not historical or permanent authorization.", "Engineering metadata audit, not source-content semantic review, human acceptance or quality approval.", "No issue/comment body or research DB row was read from GitHub or modified locally. Public repository metadata JSON can contain public descriptions, but no credentials/headers are saved.", "Already dispatched requests may finish after a concurrent authorization/rate-limit failure; no new request starts once that failure is observed."] };
}
async function inventoryFromPaused(folder, manifest, snapshot) {
  const contract = await migrationContract(snapshot), inventory = [], databases = {};
  for (const caseId of CASES) {
    ensure(manifest.arms.some(a => a.caseId === caseId && a.directory === `${caseId}-engine3`), "AUDIT_CASE_NOT_REGISTERED");
    const arm = path.join(folder, `${caseId}-engine3`); ensure((await realpath(arm)).toLowerCase() === arm.toLowerCase(), "AUDIT_PATH_ALIAS_FORBIDDEN");
    ensure(!await exists(path.join(arm, ".active-execution")), "AUDIT_PARENT_EXECUTOR_ACTIVE");
    const executions = [];
    for (const e of await readdir(arm, { withFileTypes: true })) if (e.isDirectory() && await exists(path.join(arm, e.name, "execution.json"))) executions.push(e.name);
    ensure(executions.length > 0, "AUDIT_PARENT_EXIT_UNVERIFIED");
    for (const name of executions) { const root = path.join(arm, name), metrics = await json(path.join(root, "metrics.json")), result = await json(path.join(root, "process-result.json")), owner = await json(path.join(root, "released-executor-lock/owner.json")), child = await json(path.join(root, "released-executor-lock/child.json")); ensure(metrics.status === "stopped_by_operator" && !metrics.failure && metrics.sourceSha256 === SOURCE_SHA256 && result.caseId === caseId && result.execution === name && result.exitCode === 1 && result.signal === null && !alive(owner.pid) && !alive(child.pid) && owner.execution === name, "AUDIT_PARENT_EXIT_UNVERIFIED"); }
    const identity = await json(path.join(arm, "identity.json")); ensure(identity.caseId === caseId && identity.sourceSha256 === SOURCE_SHA256, "AUDIT_FIXTURE_IDENTITY_MISMATCH");
    const checkpoint = await inspectCheckpoint(path.join(arm, "research.db"), caseId, identity, contract); ensure(checkpoint.owner === OWNER, "AUDIT_OWNER_MISMATCH");
    inventory.push(...checkpoint.githubInventory); databases[caseId] = { databaseSha256: checkpoint.databaseSha256, runId: checkpoint.runId, projectId: checkpoint.projectId };
  }
  inventory.sort((a, b) => `${a.caseId}:${a.evidenceId}`.localeCompare(`${b.caseId}:${b.evidenceId}`)); return { inventory, databases };
}
export async function main(args = process.argv.slice(2)) {
  const { output } = auditArguments(args), folder = await safeFolder(BATCH), manifest = await json(path.join(folder, "manifest.json")); assertPauseManifest(manifest);
  const { snapshot } = await verifyPrepared(manifest), { inventory, databases } = await inventoryFromPaused(folder, manifest, snapshot);
  ensure(inventory.length > 0, "AUDIT_NO_EXISTING_GITHUB_REPOSITORIES");
  const base = path.join(folder, "operator-audits"); await mkdir(base, { recursive: true }); ensure((await realpath(base)).toLowerCase() === base.toLowerCase(), "AUDIT_PATH_ALIAS_FORBIDDEN");
  const destination = path.join(base, output); await mkdir(destination); await mkdir(path.join(destination, "raw"));
  // Credentials are read only after explicit CLI authorization and all parent/DB checks.
  const token = parseEnv(await readFile(path.join(ROOT, ".env"), "utf8")).GITHUB_TOKEN?.trim(); ensure(token && token.length >= 8 && !/[\r\n]/.test(token), "AUDIT_GITHUB_TOKEN_REQUIRED");
  const startedAt = now(), repositories = await auditInventory(inventory, token, { savePublicRaw: async (relative, bytes) => { ensure(/^raw\/repository-[a-f0-9]{16}\.json$/.test(relative), "AUDIT_RAW_PATH_INVALID"); assertNoSecrets(bytes, [token]); await writeFile(path.join(destination, relative), bytes, { flag: "wx" }); } });
  const parentProof = { manifestSha256: await fileHash(path.join(folder, "manifest.json")), databases, sourceSha256: SOURCE_SHA256 };
  for (const [caseId, proof] of Object.entries(databases)) ensure(await fileHash(path.join(folder, `${caseId}-engine3/research.db`)) === proof.databaseSha256, "AUDIT_DATABASE_CHANGED_DURING_CHECK");
  await verifyPrepared(manifest);
  const audit = buildAudit(inventory, repositories, { startedAt, completedAt: now() }, parentProof), bytes = Buffer.from(JSON.stringify(audit)); assertNoSecrets(bytes, [token]);
  await writeNew(path.join(destination, "audit.json"), audit);
  const summary = `# r4 GitHub repository metadata audit\n\nEngineering point-in-time audit; not content or human quality acceptance.\n\nExisting evidence: ${inventory.length}; repositories: ${repositories.length}; public: ${audit.summary.publicConfirmed}; private: ${audit.summary.privateConfirmed}; unverified: ${audit.summary.unverified}.\n\nNo issue/comment/search endpoints, no retries, no DB changes. Verified-public raw metadata is preserved with SHA-256; nonpublic/error bodies are not stored. See audit.json for original identities, timestamps, method, result basis and limitations.\n`;
  await writeFile(path.join(destination, "README.md"), summary, { flag: "wx" });
  console.log(JSON.stringify({ batch: BATCH, auditRelativeToBench: `${BATCH}/operator-audits/${output}/audit.json`, auditSha256: await fileHash(path.join(destination, "audit.json")), summary: audit.summary, status: audit.summary.unverified || audit.summary.privateConfirmed ? "limited_not_all_public_verified" : "all_existing_repositories_public_at_check_time" }));
  if (audit.summary.unverified || audit.summary.privateConfirmed) process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
