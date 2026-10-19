/** Read-only terminal accounting. No database, credentials, network, engine or model calls. */
import { readFile, readdir, realpath, lstat } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFailureLineage } from "./fresh-matrix-failure-lineage-v07.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOME = "prisma/backups/verification/bench-v07";
const SOURCES = ["zhihu", "xiaohongshu", "reddit", "appstore", "googleplay", "github", "v2ex", "stackoverflow", "hackernews"];
const CASES = ["consumer", "developer", "specific", "sparse"];
const SERVICES = ["model", "tavily_search", "firecrawl_public_scrape", "github_search", "github_metadata", "github_public_repo", "stackexchange_public", "googleplay_public_reviews", "public_web"];
const STATES = ["available", "needs_configuration", "needs_login", "access_denied", "rate_limited", "blocked", "partial", "empty", "unsupported", "failed", "unverified"];
const CATEGORIES = ["attempted", "blocked", "denied", "rate_limit", "empty", "unattempted_or_unknown"];
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export const digest = value => createHash("sha256").update(value).digest("hex");
const ensure = (condition, code) => { if (!condition) throw Error(code); };
const timestamp = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const safeCode = value => typeof value === "string" && /^[A-Z][A-Z0-9_]+$/.test(value) ? value : null;
const processAlive = pid => { ensure(Number.isSafeInteger(pid) && pid > 0, "TERMINAL_PID_REQUIRED"); try { process.kill(pid, 0); return true; } catch (e) { return e.code !== "ESRCH"; } };
const executionName = value => value === "execution" || /^resume-(?:plan|interruption|failure)-[\w-]+$/.test(value);

export function summaryArguments(args) {
  const values = {}, flags = new Set();
  for (const arg of args) {
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    ensure(match && !flags.has(match[1]), "TERMINAL_ARGUMENT_INVALID"); flags.add(match[1]);
    if (["inspect-terminal", "summarize-terminal"].includes(match[1])) ensure(match[2] === undefined, "TERMINAL_FLAG_VALUE");
    else { ensure(["batch", "case", "engine", "execution", "expected-arm-sha", "expected-terminal-sha"].includes(match[1]) && match[2], "TERMINAL_UNKNOWN_ARGUMENT"); values[match[1]] = match[2]; }
  }
  ensure(["inspect-terminal", "summarize-terminal"].filter(f => flags.has(f)).length === 1, "TERMINAL_ONE_MODE_REQUIRED");
  const mode = flags.has("inspect-terminal") ? "inspect" : "summarize";
  ensure(/^fresh-comparison-\d{8}-r[1-9]\d*$/.test(values.batch || "") && CASES.includes(values.case) && ["1", "2", "3"].includes(values.engine) && executionName(values.execution || "") && hash(values["expected-arm-sha"]), "TERMINAL_EXPLICIT_IDENTITY_REQUIRED");
  ensure(mode === "summarize" ? hash(values["expected-terminal-sha"]) : !values["expected-terminal-sha"], "TERMINAL_EXPLICIT_SNAPSHOT_PIN_REQUIRED");
  return { mode, batch: values.batch, caseId: values.case, engine: Number(values.engine), execution: values.execution, armSha256: values["expected-arm-sha"], terminalSha256: values["expected-terminal-sha"] };
}

async function absent(file) { try { await lstat(file); return false; } catch (e) { if (e.code === "ENOENT") return true; throw e; } }
async function exact(file) { const s = await lstat(file); ensure(!s.isSymbolicLink() && (await realpath(file)).toLowerCase() === path.resolve(file).toLowerCase(), "TERMINAL_PATH_ALIAS"); return s; }

/** Only the named JSON files are read; research.db is deliberately never opened or hashed. */
export async function readTerminal(options, { root = ROOT, alive = processAlive, ancestry = [] } = {}) {
  ensure(Array.isArray(ancestry) && !ancestry.includes(options.execution), "TERMINAL_FAILURE_ANCESTRY_CYCLE");
  const arm = path.join(root, HOME, options.batch, `${options.caseId}-engine${options.engine}`), output = path.join(arm, options.execution);
  ensure(executionName(options.execution) && CASES.includes(options.caseId) && [1, 2, 3].includes(options.engine) && /^fresh-comparison-\d{8}-r[1-9]\d*$/.test(options.batch), "TERMINAL_SCOPE_REQUIRED");
  await exact(arm); await exact(output); ensure(await absent(path.join(arm, ".active-execution")), "TERMINAL_EXECUTION_STILL_ACTIVE");
  const files = [];
  async function read(relative, absolute = path.join(arm, relative), parseJson = true) {
    const s = await exact(absolute); ensure(s.isFile() && s.size <= 64 * 1024 * 1024, "TERMINAL_JSON_FILE_LIMIT");
    const bytes = await readFile(absolute), entry = { file: relative, sha256: digest(bytes), bytes: bytes.length };
    const prior = files.find(item => item.file === relative);
    ensure(!prior || same(prior,entry), "TERMINAL_INPUT_CHANGED_DURING_READ");
    if (!prior) files.push(entry);
    return parseJson ? JSON.parse(bytes.toString("utf8")) : undefined;
  }
  const manifest = await read("arm-manifest.json"); ensure(files[0].sha256 === options.armSha256, "TERMINAL_ARM_PIN_CHANGED");
  const plan = await read("../comparison-plan.json", path.join(path.dirname(arm), "comparison-plan.json"));
  ensure(files[1].sha256 === manifest.planSha256 && plan.batch === options.batch && plan.kind === "offline_fresh_three_engine_comparison_plan_v1", "TERMINAL_PLAN_BINDING_CHANGED");
  const intended = plan.arms?.find(a => a.caseId === options.caseId && a.engine === options.engine);
  ensure(intended && intended.objectiveSha256 === digest(intended.objective) && intended.objective === manifest.objective && intended.audience === manifest.audience && intended.initialState === "fresh_empty_database" && !intended.archivedEvidenceAllowed && !intended.resumedHistoryAllowed, "TERMINAL_FRESH_INPUT_CHANGED");
  ensure(manifest.caseId === options.caseId && manifest.engine === options.engine && manifest.batch === options.batch && manifest.owner === "benchmark-v07-isolated-owner" && manifest.freshResearch === true && hash(manifest.sourceSha256), "TERMINAL_ARM_IDENTITY_CHANGED");
  ensure(manifest.kind === (options.engine === 3 ? "fresh_comparison_independent_v3_arm_v1" : "fresh_fixed_1008d3a_baseline_arm_v1"), "TERMINAL_ENGINE_KIND_CHANGED");
  const readOutput = name => read(`${options.execution}/${name}`);
  const execution = await readOutput("execution.json"), metrics = await readOutput("metrics.json"), saved = await readOutput("run.json"), result = await readOutput("process-result.json");
  if(options.failureParentOnly) ensure(execution.failureProtocol === "fresh_r2_v3_natural_transport_failure_continuation_v1", "TERMINAL_FAILURE_FIRST_PARENT_REQUIRED");
  const owner = await readOutput("released-executor-lock/owner.json"), child = await readOutput("released-executor-lock/child.json");
  ensure(!alive(owner.pid) && !alive(child.pid), "TERMINAL_EXECUTOR_ALIVE_OR_UNKNOWN");
  ensure(owner.caseId === options.caseId && owner.engine === options.engine && owner.execution === options.execution && owner.armManifestSha256 === options.armSha256 && execution.owner === manifest.owner && execution.armManifestSha256 === options.armSha256 && execution.sourceSha256 === manifest.sourceSha256, "TERMINAL_CLOSED_IDENTITY_CHANGED");
  ensure([0, 1].includes(result.exitCode) && result.signal === null && !result.spawnFailure && timestamp(result.closedAt) && timestamp(execution.startedAt) && timestamp(metrics.startedAt) && timestamp(metrics.endedAt) && Date.parse(result.closedAt) >= Date.parse(metrics.endedAt) && Date.parse(metrics.endedAt) >= Date.parse(metrics.startedAt) && Date.parse(metrics.startedAt) >= Date.parse(execution.startedAt), "TERMINAL_NATURAL_CLOSURE_REQUIRED");
  ensure(metrics.caseId === options.caseId && metrics.engine === options.engine && metrics.execution === options.execution && metrics.sourceSha256 === manifest.sourceSha256 && metrics.freshResearch === true && metrics.qualityAcceptance === false && metrics.humanReview === "not_performed", "TERMINAL_METRICS_IDENTITY_CHANGED");
  const interruption = options.execution.startsWith("resume-interruption-"), failureContinuation = options.execution.startsWith("resume-failure-");
  ensure((result.exitCode === 0) === (metrics.status === "completed_pending_independent_review") && metrics.continuation === (options.execution !== "execution") && execution.mode === (failureContinuation ? "same_fresh_arm_natural_failure_continuation" : interruption ? "same_fresh_arm_interruption_continuation" : metrics.continuation ? "same_fresh_arm_reviewed_plan_continuation" : "fresh") && same(execution.reviewSha256, metrics.reviewSha256) && same(execution.sourceExecution, metrics.sourceExecution), "TERMINAL_NATIVE_OUTCOME_BINDING_CHANGED");
  let interruptionHistory;
  if (interruption) {
    const protocol = "fresh_consumer_interruption_recovery_v1";
    ensure(options.batch === "fresh-comparison-20261004-r2" && options.caseId === "consumer" && [1, 3].includes(options.engine) && execution.interruptionProtocol === protocol && metrics.interruptionProtocol === protocol && execution.sourceExecution === "execution" && hash(execution.interruptionReviewSha256) && metrics.interruptionReviewSha256 === execution.interruptionReviewSha256 && !execution.reviewSha256 && !metrics.reviewSha256, "TERMINAL_INTERRUPTION_BINDING_INVALID");
    ensure(/^interruption-reviews\/recovery-[\w-]+\/review\.json$/.test(execution.interruptionReview || ""), "TERMINAL_INTERRUPTION_REVIEW_PATH");
    const review = await read(execution.interruptionReview), directory = path.posix.dirname(execution.interruptionReview);
    ensure(files.at(-1).sha256 === execution.interruptionReviewSha256 && review.kind === protocol && review.batch === options.batch && review.caseId === options.caseId && review.engine === options.engine && review.armManifestSha256 === options.armSha256 && review.owner === manifest.owner && review.sourceSha256 === manifest.sourceSha256 && review.sourceExecution === "execution" && review.originalTerminalOutcome === "unknown_process_interruption_no_terminal_receipt" && execution.originalTerminalOutcome === review.originalTerminalOutcome && metrics.originalTerminalOutcome === review.originalTerminalOutcome, "TERMINAL_INTERRUPTION_REVIEW_CHANGED");
    ensure(Array.isArray(review.originals?.execution) && Array.isArray(review.originals?.executorLock) && review.originals.executorLock.length === 2 && Array.isArray(review.registeredPids) && review.registeredPids.length === 2 && review.registeredPids.every(pid => !alive(pid)), "TERMINAL_INTERRUPTION_OLD_PID_OR_INVENTORY_INVALID");
    const oldFiles = [];
    for (const name of await readdir(path.join(arm, "execution"))) {
      const stat = await exact(path.join(arm, "execution", name));
      if (stat.isDirectory()) {
        ensure(name === "calls", "TERMINAL_INTERRUPTION_UNEXPECTED_OLD_DIRECTORY");
        for (const childName of await readdir(path.join(arm, "execution/calls"))) {
          ensure((await exact(path.join(arm, "execution/calls", childName))).isFile(), "TERMINAL_INTERRUPTION_OLD_CALL_TYPE");
          oldFiles.push("calls/" + childName);
        }
      } else oldFiles.push(name);
    }
    ensure(same(oldFiles.sort(), review.originals.execution.map(item => item.file).sort()), "TERMINAL_INTERRUPTION_OLD_INVENTORY_CHANGED");
    for (const item of review.originals.execution) {
      ensure(/^(?:execution\.json|step-\d+\.json|command-\d+\.json|calls\/\d{6,}\.(?:started|finished|failed)\.json)$/.test(item.file) && hash(item.sha256), "TERMINAL_INTERRUPTION_OLD_PATH_INVALID");
      await read("execution/" + item.file); ensure(files.at(-1).sha256 === item.sha256 && files.at(-1).bytes === item.bytes, "TERMINAL_INTERRUPTION_OLD_RECORD_CHANGED");
    }
    for (const item of review.originals.executorLock) {
      ensure(["owner.json", "child.json"].includes(item.file) && hash(item.sha256), "TERMINAL_INTERRUPTION_OLD_LOCK_PATH");
      await read(directory + "/abandoned-executor-lock/" + item.file); ensure(files.at(-1).sha256 === item.sha256 && files.at(-1).bytes === item.bytes, "TERMINAL_INTERRUPTION_OLD_LOCK_CHANGED");
    }
    for (const name of ["metrics.json", "run.json", "process-result.json", "released-executor-lock"]) ensure(await absent(path.join(arm, "execution", name)), "TERMINAL_INTERRUPTION_ORIGINAL_TERMINAL_FABRICATED");
    const observation = await read(directory + "/interruption-observed.json");
    ensure(observation.reviewSha256 === execution.interruptionReviewSha256 && observation.checkpointSha256 === review.checkpointSha256 && observation.processExitCode === null && observation.processExitSignal === null && observation.priorRequestsMayHaveIncurredUnknownCost === true, "TERMINAL_INTERRUPTION_OBSERVATION_INVALID");
    interruptionHistory = { sourceExecution: "execution", sourceTerminalOutcome: review.originalTerminalOutcome, originalRequestStarts: review.physicalRequestStarts, originalFinishedReceipts: review.finishedReceipts, originalFailedReceipts: review.failedReceipts, originalUnknownStartedRequestFiles: review.unknownStartedRequestFiles, originalCostUsd: null, usageNotAddedToThisExecution: true, checkpointSha256: review.checkpointSha256, reviewSha256: execution.interruptionReviewSha256, backupHashRecordedNotRehashed: review.databaseSha256 };
  }
  const failureLineage = failureContinuation ? await readFailureLineage({ options, manifest, execution, metrics, saved, owner, arm, read, exact, inventory: files, readOriginal: original => readTerminal(original,{root,alive,ancestry:[...ancestry,options.execution]}), summarizeOriginal: summarizeTerminal }) : undefined;
  ensure(same(execution.accessProfile, plan.accessProfile) && manifest.accessProfileSha256 === digest(JSON.stringify(plan.accessProfile)) && execution.credentialPresenceNotEligibilityProof === true, "TERMINAL_ACCESS_PROFILE_CHANGED");
  ensure(execution.sourceCredentialPresence && Object.entries(execution.sourceCredentialPresence).every(([key, value]) => /^[A-Z][A-Z0-9_]+$/.test(key) && typeof value === "boolean"), "TERMINAL_CREDENTIAL_VALUES_FORBIDDEN");
  ensure(metrics.sourceAndDependenciesUnchanged === true && Array.isArray(metrics.terminalDiagnostics) && metrics.terminalDiagnostics.length === 0 && hash(metrics.databaseSha256), "TERMINAL_CAPTURE_NOT_INTACT");
  if (saved.run) ensure((saved.run.engine_version ?? saved.run.engineVersion) === options.engine && saved.run.objective === manifest.objective, "TERMINAL_RUN_IDENTITY_CHANGED");
  const callsDir = path.join(output, "calls"); await exact(callsDir);
  const names = (await readdir(callsDir)).sort();
  ensure(names.every(n => /^\d{6,}\.(started|finished|failed)\.json$/.test(n)), "TERMINAL_UNKNOWN_CALL_FILE");
  const calls = [];
  for (const name of names) { const data = await readOutput(`calls/${name}`); ensure(Number(name.split(".")[0]) === data.number && name.split(".")[1] === data.type, "TERMINAL_CALL_FILENAME_MISMATCH"); calls.push({ ...data, record: files.at(-1) }); }
  const inventory = files.sort((a, b) => a.file.localeCompare(b.file)), terminalSha256 = digest(JSON.stringify(inventory));
  if (options.terminalSha256) ensure(terminalSha256 === options.terminalSha256, "TERMINAL_SNAPSHOT_CHANGED");
  // A read racing with resumed work or an edited file must not produce a valid snapshot.
  ensure(await absent(path.join(arm, ".active-execution")) && same(names, (await readdir(callsDir)).sort()), "TERMINAL_CHANGED_DURING_READ");
  for (const item of inventory) { const file = path.join(arm, item.file); await exact(file); ensure(digest(await readFile(file)) === item.sha256, "TERMINAL_CHANGED_DURING_READ"); }
  return { options, manifest, plan, execution, metrics, saved, result, calls, inventory, terminalSha256, interruptionHistory, failureHistory: failureLineage?.history, failureOriginal: failureLineage?.original, failureHelpers: failureLineage?.helpers };
}

export function sourceForUrl(raw) {
  let host; try { host = new URL(raw).hostname.toLowerCase(); } catch { return "unattributed"; }
  const roots = { zhihu: ["zhihu.com"], xiaohongshu: ["xiaohongshu.com", "xhslink.com"], reddit: ["reddit.com", "redd.it"], appstore: ["apps.apple.com", "itunes.apple.com"], googleplay: ["play.google.com"], github: ["github.com", "githubusercontent.com"], v2ex: ["v2ex.com"], stackoverflow: ["stackexchange.com", "stackoverflow.com"], hackernews: ["news.ycombinator.com", "hn.algolia.com", "hacker-news.firebaseio.com"] };
  return Object.entries(roots).find(([, domains]) => domains.some(domain => host === domain || host.endsWith("." + domain)))?.[0] || "public_web_or_service";
}
function location(raw) {
  try { const u = new URL(raw); return { urlWithoutQuery: u.origin + u.pathname, source: sourceForUrl(raw), requestedLocale: Object.fromEntries(["hl", "gl", "lang", "language", "country", "region", "cc"].filter(k => u.searchParams.has(k)).map(k => [k, u.searchParams.get(k)])) }; } catch { return { source: "unattributed" }; }
}
const nativeCategory = state => ({ access_denied: "denied", rate_limited: "rate_limit", blocked: "blocked", empty: "empty", available: "attempted", partial: "attempted" })[state] || "unattempted_or_unknown";
const BLOCKED_CODES = new Set(["GITHUB_METADATA_NOT_PUBLIC", "GITHUB_SEARCH_NONPUBLIC_RESULT", "GITHUB_PUBLIC_METADATA_REQUIRED", "FIRECRAWL_CROSS_ORIGIN_RESULT_REQUIRES_REVIEW", "PRIVATE_OR_UNVERIFIED_DNS_RESULT", "PUBLIC_REDIRECT_LIMIT", "CROSS_ORIGIN_AUTH_REDIRECT_FORBIDDEN", "REDIRECT_DOWNGRADE_FORBIDDEN", "PUBLIC_REDIRECT_DISALLOWED_BY_CALLER", "RESPONSE_CREDENTIAL_REFLECTION_FORBIDDEN"]);
function bodyOf(row) {
  const bytes = row.rawResponseEncoding === "utf8" && typeof row.rawResponse === "string" ? Buffer.from(row.rawResponse) : row.rawResponseEncoding === "base64" && typeof row.rawResponseBase64 === "string" ? Buffer.from(row.rawResponseBase64, "base64") : null;
  ensure(bytes && bytes.length === row.responseBytes && digest(bytes) === row.responseSha256, "TERMINAL_RAW_RESPONSE_HASH_MISMATCH");
  try { return JSON.parse(bytes.toString("utf8")); } catch { return null; }
}
function explicitEmpty(service, response, pathname) {
  if (["tavily_search", "github_search", "stackexchange_public"].includes(service)) { const list = response?.[service === "tavily_search" ? "results" : "items"]; return Array.isArray(list) && list.length === 0 && !response.error && !response.error_id; }
  return service === "github_public_repo" && /\/issues(?:\/\d+\/comments)?$/.test(pathname) && Array.isArray(response) && response.length === 0;
}

export function summarizeTerminal(snapshot) {
  const { options, manifest, execution, metrics, saved, calls } = snapshot, grouped = new Map();
  for (const row of calls) {
    ensure(Number.isSafeInteger(row.number) && row.number > 0 && ["started", "finished", "failed"].includes(row.type) && SERVICES.includes(row.service) && row.caseId === options.caseId && timestamp(row.startedAt), "TERMINAL_CALL_SCHEMA_INVALID");
    const unit = grouped.get(row.number) || {}; ensure(!unit[row.type], "TERMINAL_DUPLICATE_CALL_EVENT"); unit[row.type] = row; grouped.set(row.number, unit);
  }
  const requests = [], tokens = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }, tokenKnown = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  for (const [number, unit] of [...grouped.entries()].sort((a, b) => a[0] - b[0])) {
    const start = unit.started, end = unit.finished, failed = unit.failed; ensure(start && number === requests.length + 1, "TERMINAL_MISSING_OR_GAPPED_START");
    ensure(!(end && failed), "TERMINAL_AMBIGUOUS_CALL_OUTCOME");
    for (const row of [end, failed].filter(Boolean)) ensure(["service", "origin", "path", "method", "startedAt"].every(key => same(row[key], start[key])) && timestamp(row.endedAt) && Date.parse(row.endedAt) >= Date.parse(start.startedAt) && Date.parse(row.endedAt) <= Date.parse(metrics.endedAt), "TERMINAL_CALL_PAIR_MISMATCH");
    ensure(Date.parse(start.startedAt) >= Date.parse(metrics.startedAt) && Date.parse(start.startedAt) <= Date.parse(metrics.endedAt), "TERMINAL_CALL_TIME_OUTSIDE_EXECUTION");
    const direct = location(start.publicRequest?.url); ensure(direct.urlWithoutQuery === start.origin + start.path && start.publicRequest?.method === start.method, "TERMINAL_REQUEST_URL_MISMATCH");
    let delegated;
    if (start.service === "firecrawl_public_scrape") { try { delegated = location(JSON.parse(start.publicRequest.body).url); } catch { ensure(false, "TERMINAL_DELEGATED_URL_INVALID"); } }
    const raw = end ? bodyOf(end) : null;
    if (end) ensure(Number.isInteger(end.httpStatus) && end.httpStatus >= 200 && end.httpStatus <= 599, "TERMINAL_HTTP_STATUS_INVALID");
    let category = end?.httpStatus === 429 ? "rate_limit" : [401, 403].includes(end?.httpStatus) ? "denied" : end && end.httpStatus >= 200 && end.httpStatus < 300 && explicitEmpty(start.service, raw, start.path) ? "empty" : "attempted";
    if (failed && BLOCKED_CODES.has(failed.failure)) category = "blocked";
    const usage = start.service === "model" && end?.usageKnown === true && raw?.usage && typeof raw.usage === "object" ? raw.usage : null;
    if (start.service === "model" && end) ensure(end.usageKnown === Boolean(raw?.usage && typeof raw.usage === "object"), "TERMINAL_USAGE_RECEIPT_FLAG_MISMATCH");
    if (usage) { ensure(same(usage, end.usage), "TERMINAL_MODEL_USAGE_MISMATCH"); for (const key of Object.keys(tokens)) if (Number.isSafeInteger(usage[key]) && usage[key] >= 0) { tokens[key] += usage[key]; tokenKnown[key]++; } }
    requests.push({ number, service: start.service, method: start.method, ...direct, source: start.service === "model" ? "model" : delegated?.source || direct.source, delegatedTarget: delegated, startedAt: start.startedAt, endedAt: failed?.endedAt || end?.endedAt || null, category, httpStatus: end?.httpStatus ?? null, failureCode: safeCode(failed?.failure), outcome: failed ? "transport_failed" : end ? "http_response_recorded" : "unknown_after_started", usageKnown: Boolean(usage), recordedUsage: usage ? Object.fromEntries(Object.keys(tokens).map(k => [k, Number.isSafeInteger(usage[k]) && usage[k] >= 0 ? usage[k] : null])) : null, modelIdentity: start.service === "model" ? { requested: start.modelRequest?.model || null, reported: typeof raw?.model === "string" ? raw.model : null, independentlyVerified: false } : undefined, costUsd: null, records: [start, end, failed].filter(Boolean).map(r => r.record), interpretation: "Attempt/response only; never collection success, eligibility or semantic acceptance" });
  }
  ensure(metrics.physicalRequests === requests.length && metrics.modelRequests === requests.filter(r => r.service === "model").length && metrics.unknownOutcomeRequests === [...grouped.values()].filter(r => !r.finished).length, "TERMINAL_COUNTER_MISMATCH");
  const modelRequests = requests.filter(r => r.service === "model"), run = saved.run, research = options.engine === 1 ? null : run?.research;
  const nativeTasks = (research?.tasks || []).map(t => ({ id: t.id, kind: t.kind, sourceId: t.sourceId, taskStatus: t.status, attempts: t.attempts, language: t.language, region: t.region || null, resultStatus: STATES.includes(t.result?.status) ? t.result.status : null, category: t.attempts > 0 && STATES.includes(t.result?.status) ? nativeCategory(t.result.status) : "unattempted_or_unknown", repliesCoverage: t.result?.coverage?.replies || null, provenance: `${options.execution}/run.json`, note: "Native final task report, not independently verified; not joined to HTTP requests by guessed timing" }));
  const nativeStatuses = (research?.sourceStatuses || []).map(s => ({ sourceId: s.sourceId, status: STATES.includes(s.status) ? s.status : "unverified", discovery: STATES.includes(s.discovery) ? s.discovery : null, detail: STATES.includes(s.detail) ? s.detail : null, replies: STATES.includes(s.replies) ? s.replies : null, checkedAt: timestamp(s.checkedAt) ? s.checkedAt : null, nativeVerifiedFlag: s.verified === true, interpretation: "Native latest state may include readiness/configuration. Not independent access or collection proof" }));
  const sources = SOURCES.map(sourceId => { const matched = requests.filter(r => r.source === sourceId), tasks = nativeTasks.filter(t => t.sourceId === sourceId); return { sourceId, requestNumbers: matched.map(r => r.number), categories: [...new Set([...matched.map(r => r.category), ...tasks.map(t => t.category)])].sort(), requestCounts: Object.fromEntries(CATEGORIES.map(c => [c, matched.filter(r => r.category === c).length])), nativeStatuses: nativeStatuses.filter(s => s.sourceId === sourceId), tasks, accessResult: matched.length || tasks.some(t => t.attempts > 0) ? "see_explicit_observations_not_pass" : "unattempted_or_unknown" }; });
  const nativeLegacySteps = options.engine === 1 ? (run?.steps || []).map(s => ({ id: s.id, stage: s.stage, tool: s.tool, nativeStatus: s.status, failureCode: safeCode(s.error), startedAt: timestamp(s.startedAt) ? s.startedAt : null, completedAt: timestamp(s.completedAt) ? s.completedAt : null, provenance: `${options.execution}/run.json`, interpretation: "Legacy stage status, not mapped to platform access or v2/v3 task semantics" })) : [];
  return {
    kind: "fresh_matrix_read_only_terminal_summary_v1",
    identity: { batch: options.batch, caseId: options.caseId, engine: options.engine, execution: options.execution, sourceSha256: manifest.sourceSha256, armSha256: options.armSha256, terminalSha256: snapshot.terminalSha256 },
    period: { startedAt: metrics.startedAt, endedAt: metrics.endedAt, processClosedAt: snapshot.result.closedAt },
    nativeOutcome: { status: metrics.status, failureCode: safeCode(metrics.failure), processExitCode: snapshot.result.exitCode, runStatus: run?.status || null, phase: run?.current_stage || run?.currentStage || null, phaseComparability: options.engine === 1 ? "Legacy fixed stage workflow; no native v2/v3 structured source-state equivalence" : `Native engine ${options.engine} plan/task/evaluation phases, not normalized to other engines` },
    access: { intendedProfile: execution.accessProfile, credentialPresence: execution.sourceCredentialPresence, credentialPresenceIsEligibilityProof: false, endCredentialOrEligibilityProbePerformed: false, environmentNote: "Same injected child environment; no claim that provider eligibility remained unchanged", sources },
    usage: { physicalRequestStarts: requests.length, modelRequestStarts: modelRequests.length, unknownOutcomeStarts: requests.filter(r => r.outcome === "unknown_after_started").length, requestsWithoutFinishedReceipt: metrics.unknownOutcomeRequests, modelUsageReceipts: modelRequests.filter(r => r.usageKnown).length, recordedTokenSubtotals: Object.fromEntries(Object.keys(tokens).map(k => [k, tokenKnown[k] ? tokens[k] : null])), tokenReceiptCounts: tokenKnown, totalCostUsd: null, pricing: "No independently known prices or invoices; missing receipts/costs are unknown, not zero", nativeUsageNotComparableToPhysicalRequests: true },
    requests, nativeStatuses, nativeLegacySteps, inputs: snapshot.inventory, databaseHashFromMetricsOnly: metrics.databaseSha256, interruptionHistory: snapshot.interruptionHistory, failureHistory: snapshot.failureHistory,
    databaseRead: false, networkCalls: 0, fileWrites: 0, qualityAcceptance: false, humanAcceptance: false,
    limitations: [
      "Hashes bind captured files, not authenticity of platform content or judgment quality; runtime verification is the executor's recorded result, not rerun here.",
      "HTTP 200, empty provider arrays, native verified flags and process exit do not prove collection completeness or semantic correctness.",
      "Policy/DNS refusals before started journaling are not physical request receipts; native errors may retain them, otherwise unknown.",
      "Tavily discovery is not access to linked platforms. Firecrawl targets are delegated, not a directly pinned target socket.",
      "No inferred join between model purposes, native tasks and physical requests. Calls cover this execution only; run task/status fields may be cumulative after reviewed-plan continuation.",
      "Compare actual access restrictions, requested locale, dates and live-web differences before asserting same-permission superiority. Legacy locale fallback and v3 security dependency delta remain native/configuration differences.",
      "Partial token subtotals exclude missing receipts. Transport success never authorizes outreach, purchases or code execution.",
    ],
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const options = summaryArguments(process.argv.slice(2)), snapshot = await readTerminal(options); const summary = summarizeTerminal(snapshot); console.log(JSON.stringify(options.mode === "inspect" ? { kind: "terminal_inventory_not_acceptance", identity: summary.identity, period: summary.period, inputs: summary.inputs, naturalClosureChecked: true, databaseRead: false, networkCalls: 0, fileWrites: 0, nextStep: "Review this identity/inventory then pass expected-terminal-sha to summarize-terminal" } : summary, null, 2)); }
  catch (error) { console.error(JSON.stringify({ error: safeCode(error?.message) || "TERMINAL_SUMMARY_FAILED" })); process.exitCode = 1; }
}
