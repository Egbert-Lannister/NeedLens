/** Read-only terminal accounting. No database, credentials, network, engine or model calls. */
import { readFile, readdir, realpath, lstat } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFailureLineage } from "./fresh-matrix-timeout-lineage-v07.mjs";
import { readTerminal as readPreviousTerminal, summarizeTerminal } from "./fresh-matrix-terminal-summary-v07.mjs";
import { TIMEOUT_KIND } from "./fresh-matrix-timeout-policy-v07.mjs";
export { summarizeTerminal };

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
  const launchFile=path.join(output,"execution.json"),launchInfo=await exact(launchFile);
  ensure(launchInfo.isFile()&&launchInfo.nlink===1&&launchInfo.size<=64*1024*1024,"TERMINAL_JSON_FILE_LIMIT");
  const launch=JSON.parse(await readFile(launchFile,"utf8"));
  if(launch.failureProtocol!==TIMEOUT_KIND)return readPreviousTerminal(options,{root,alive,ancestry});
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
  ensure(failureContinuation&&!interruption,"TERMINAL_TIMEOUT_EXECUTION_KIND");
  const interruptionHistory=undefined;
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

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try { const options=summaryArguments(process.argv.slice(2)),snapshot=await readTerminal(options),summary=summarizeTerminal(snapshot);console.log(JSON.stringify(options.mode==="inspect"?{kind:"timeout_terminal_inventory_not_acceptance",identity:summary.identity,inputs:summary.inputs,databaseRead:false,networkCalls:0,fileWrites:0}:summary,null,2)); }
  catch(error){console.error(JSON.stringify({error:safeCode(error?.message)||"TIMEOUT_TERMINAL_FAILED"}));process.exitCode=1;}
}
