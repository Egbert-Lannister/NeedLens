/** Fresh production-engine acceptance, not a replay of a previously selected corpus. */
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCredentials } from "./gateway-report-review-v07.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const HOME = path.join(ROOT, "prisma/backups/verification/bench-v07");
export const OWNER = "benchmark-v07-isolated-owner";
export const TARGET = { endpoint: "https://sytokens.cn/v1", model: "gpt-6-luna" };
export const ACCEPTANCE_EXECUTION_PROFILE = "sol-transaction-timing-v1";
const SOL_TARGET = Object.freeze({ endpoint: "https://sytokens.cn/v1", model: "gpt-5.6-sol" });
/** A fixed, explicitly registered rerun profile. No ambient model/host override. */
export function acceptanceExecutionProfile(profile) {
  if (profile !== undefined && profile !== ACCEPTANCE_EXECUTION_PROFILE) throw Object.assign(Error("ACCEPTANCE_EXECUTION_PROFILE_INVALID"), { code: "ACCEPTANCE_EXECUTION_PROFILE_INVALID" });
  return profile === ACCEPTANCE_EXECUTION_PROFILE ? { target: SOL_TARGET, transactionTiming: true } : { target: TARGET, transactionTiming: false };
}
export const KIND = "fresh_current_production_agent_acceptance_v1";
export const SOURCES = ["zhihu", "xiaohongshu", "reddit", "appstore", "googleplay", "github", "v2ex", "stackoverflow", "hackernews"];
export const FIXTURES = {
  consumer: { title: "Saved content into review and action", audience: "Adults who save articles, videos or notes but rarely revisit or act on them", question: "Validate whether a tool that turns saved content into a review/action routine solves a recurrent painful problem. Identify concrete use cases, why existing alternatives are insufficient, counterexamples, switching costs, and which willingness-to-pay questions remain unproven." },
  developer: { title: "GitHub issue deduplication and triage assistant", audience: "Maintainers of small software teams and open-source projects", question: "Validate whether a GitHub issue deduplication and triage assistant meaningfully reduces maintenance workload. Find real duplicate/triage pain, existing approaches, false-merge risks, failed attempts and alternative explanations. Do not assume maintainers will pay or delegate decisions." },
  specific: { title: "Postman Bruno Insomnia selection and migration", audience: "Independent developers choosing API development/testing tools", question: "Research why independent developers select or migrate among Postman, Bruno and Insomnia, including triggering problems, switching costs, counterexamples, alternatives and migration failures. This is a question, not a predetermined product proposal." },
  sparse: { title: "Weekend market stall inventory planning", audience: "Individual vendors operating weekend market stalls", question: "Evaluate what publicly available evidence can and cannot establish about a stock-preparation recommendation tool for weekend market stall vendors. There are no supplied interviews, surveys, sales records or payment observations. Preserve unknowns and design practical first-hand follow-up; never invent behavior or payment evidence." },
};
export const MARKET_INSTRUCTION = "Investigate Chinese-language and English-language markets separately with equal priority; language does not imply a geographic region. Focus where relevant on Zhihu, Xiaohongshu, Reddit, App Store, Google Play, GitHub, V2EX, Stack Exchange and Hacker News, and retain explicitly labeled public web background if the engine naturally gathers it. Actively seek opposing evidence. This is an isolated benchmark; do not contact people, publish, purchase, or execute code. Report insufficiency honestly; no interview/payment material is supplied.";
export const objectiveFor = caseId => `${FIXTURES[caseId].question}\n\nAudience: ${FIXTURES[caseId].audience}\n\n${MARKET_INSTRUCTION}`;
export const sha = value => createHash("sha256").update(value).digest("hex");
export const fileHash = async file => sha(await readFile(file));
export const writeNew = (file, value) => writeFile(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
export const ensure = (value, code) => { if (!value) throw Object.assign(Error(code), { code }); };
const json = async file => JSON.parse(await readFile(file, "utf8"));
const HARNESS = ["current-agent-acceptance-v07.mjs", "current-agent-acceptance-v07.config.ts", "current-agent-acceptance-v07.worker.test.ts", "gateway-report-review-v07.mjs", "continue-benchmark-v07.mjs", "replay-evaluation-v07.mjs"];
const SOURCE_SETTINGS = ["WEB_SEARCH_PROVIDER", "WEB_SCRAPE_PROVIDER", "TAVILY_API_KEY", "FIRECRAWL_API_KEY", "GITHUB_TOKEN", "STACKEXCHANGE_KEY", "V2EX_TOKEN", "REDDIT_ACCESS_TOKEN", "REDDIT_API_ACCESS_APPROVED", "REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET", "REDDIT_USER_AGENT", "YOUTUBE_API_KEY", "BROWSER_SIDECAR_URL", "BROWSER_SIDECAR_TOKEN"];
export function argumentsFor(args) {
  ensure(Array.isArray(args) && new Set(args).size === args.length, "DUPLICATE_ARGUMENT");
  ensure(args.every(a => /^(--prepare|--run|--resume|--check|--preflight|--execute-authorized|--batch=[\w-]+|--cases=[a-z,]+|--search-provider=(?:tavily|auto))$/.test(a)), "UNKNOWN_ARGUMENT");
  const modes = ["prepare", "run", "resume", "check", "preflight"].filter(mode => args.includes(`--${mode}`));
  ensure(modes.length === 1, "ONE_MODE_REQUIRED");
  const named = name => args.filter(a => a.startsWith(`--${name}=`));
  ensure(named("batch").length === 1 && named("cases").length <= 1 && named("search-provider").length <= 1, "ONE_BATCH_REQUIRED");
  const mode = modes[0], batch = named("batch")[0].slice(8);
  const cases = (named("cases")[0]?.slice(8) || Object.keys(FIXTURES).join(",")).split(",");
  ensure(cases.length > 0 && new Set(cases).size === cases.length && cases.every(c => Object.hasOwn(FIXTURES, c)), "UNKNOWN_OR_DUPLICATE_CASE");
  ensure(args.includes("--execute-authorized") === ["run", "resume"].includes(mode), "EXPLICIT_EXECUTION_AUTHORIZATION_REQUIRED");
  ensure(!named("search-provider").length || mode === "prepare", "SOURCE_PROVIDER_MUST_BE_FROZEN_AT_PREPARE");
  return { mode, batch, cases, casesSpecified: named("cases").length > 0, searchProvider: named("search-provider")[0]?.slice(18) || "auto" };
}
export async function safeFolder(batch) {
  ensure(/^[\w-]+$/.test(batch), "INVALID_BATCH");
  ensure((await realpath(HOME)).toLowerCase() === path.resolve(HOME).toLowerCase(), "BENCH_PATH_ALIAS_FORBIDDEN");
  const folder = path.join(HOME, batch);
  try { ensure((await realpath(folder)).toLowerCase() === folder.toLowerCase(), "BATCH_PATH_ALIAS_FORBIDDEN"); } catch (error) { if (error.code !== "ENOENT") throw error; }
  return folder;
}
const processAlive = pid => {
  ensure(Number.isSafeInteger(pid) && pid > 0, "INVALID_EXECUTOR_PID");
  try { process.kill(pid, 0); return true; } catch (error) { if (error.code === "ESRCH") return false; return true; }
};
/** Per-arm atomic lock. Completed/stale markers are archived, never erased. */
export async function claimArm(arm, execution, resume, { alive = processAlive } = {}) {
  ensure((await realpath(arm)).toLowerCase() === path.resolve(arm).toLowerCase(), "ARM_PATH_ALIAS_FORBIDDEN");
  const lock = path.join(arm, ".active-execution");
  try { await mkdir(lock); }
  catch (error) {
    if (error.code !== "EEXIST" || !resume) throw Object.assign(Error("ARM_EXECUTOR_LOCKED"), { code: "ARM_EXECUTOR_LOCKED" });
    const previous = await json(path.join(lock, "owner.json"));
    const child = await json(path.join(lock, "child.json")).catch(() => null);
    // Missing child identity after a crash is ambiguous; never guess the process stopped.
    ensure(child && !alive(previous.pid) && !alive(child.pid), "ARM_EXECUTOR_STILL_ACTIVE_OR_UNVERIFIED");
    await rename(lock, path.join(arm, `recovered-lock-${randomUUID()}`));
    await mkdir(lock); // A concurrent resume can win; only one caller continues.
  }
  await writeNew(path.join(lock, "owner.json"), { pid: process.pid, execution, acquiredAt: new Date().toISOString() });
  return {
    child: pid => writeNew(path.join(lock, "child.json"), { pid }),
    release: async destination => {
      const current = await json(path.join(lock, "owner.json"));
      ensure(current.pid === process.pid && current.execution === execution, "ARM_LOCK_OWNERSHIP_CHANGED");
      ensure(path.dirname(destination) === path.join(arm, execution), "ARM_LOCK_RELEASE_OUTSIDE_EXECUTION");
      await rename(lock, destination);
    },
  };
}
export async function treeDigest(root, relative = "src") {
  const files = [];
  async function walk(folder) {
    for (const item of await readdir(path.join(root, folder), { withFileTypes: true })) {
      ensure(!item.isSymbolicLink(), "SNAPSHOT_LINK_FORBIDDEN");
      const file = path.join(folder, item.name);
      if (item.isDirectory()) await walk(file);
      else files.push([file.replaceAll("\\", "/"), await fileHash(path.join(root, file))]);
    }
  }
  await walk(relative);
  return sha(JSON.stringify(files.sort((a, b) => a[0].localeCompare(b[0]))));
}
export async function dependencies() {
  const files = ["package.json", "package-lock.json", "node_modules/.package-lock.json", "node_modules/@prisma/client/package.json", "node_modules/.prisma/client/schema.prisma", "node_modules/openai/package.json", "node_modules/vitest/package.json"];
  return { independentInstall: false, rationale: "Current installed production dependencies, fingerprinted; no baseline comparison or npm install", node: process.version, files: Object.fromEntries(await Promise.all(files.map(async file => [file, await fileHash(path.join(ROOT, file))]))) };
}
export async function verifyPrepared(manifest) {
  ensure(manifest.kind === KIND && JSON.stringify(manifest.target) === JSON.stringify(TARGET), "WRONG_PREPARED_TARGET");
  ensure(["tavily", "auto"].includes(manifest.sourceConfiguration?.searchProvider), "FROZEN_SOURCE_CONFIGURATION_REQUIRED");
  const folder = await safeFolder(manifest.batch), snapshot = path.join(folder, "current-source");
  ensure(await treeDigest(snapshot) === manifest.sourceSha256, "FROZEN_SOURCE_CHANGED");
  ensure(await treeDigest(snapshot, "prisma/migrations") === manifest.migrationsSha256, "FROZEN_MIGRATIONS_CHANGED");
  for (const [file, hash] of Object.entries(manifest.snapshotFiles)) ensure(await fileHash(path.join(snapshot, file)) === hash, "FROZEN_CONFIG_CHANGED");
  ensure(JSON.stringify(await dependencies()) === JSON.stringify(manifest.dependencies), "INSTALLED_DEPENDENCIES_CHANGED");
  for (const [file, hash] of Object.entries(manifest.harness)) ensure(await fileHash(path.join(ROOT, "scripts", file)) === hash, "PREPARED_HARNESS_CHANGED");
  for (const arm of manifest.arms) ensure(Object.hasOwn(FIXTURES, arm.caseId) && arm.directory === `${arm.caseId}-engine3` && arm.objectiveSha256 === sha(objectiveFor(arm.caseId)), "FIXTURE_SCOPE_CHANGED");
  return { folder, snapshot };
}
/** The only retained .env fields are source-provider configuration, never DB/auth/model settings. */
export function executionEnvironment(systemEnv, sourceEnv, credentials, sourceConfiguration, executionProfile) {
  const { target, transactionTiming } = acceptanceExecutionProfile(executionProfile);
  ensure(credentials.baseUrl === target.endpoint && typeof credentials.apiKey === "string" && credentials.apiKey.length >= 8, "EXACT_GATEWAY_CREDENTIAL_REQUIRED");
  const out = Object.fromEntries(Object.entries(systemEnv).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|CI)$/i.test(key)));
  for (const key of SOURCE_SETTINGS) if (sourceEnv[key]) out[key] = sourceEnv[key];
  if (sourceConfiguration) {
    ensure(["tavily", "auto"].includes(sourceConfiguration.searchProvider), "INVALID_FROZEN_SEARCH_PROVIDER");
    out.WEB_SEARCH_PROVIDER = sourceConfiguration.searchProvider;
    if (sourceConfiguration.searchProvider === "tavily") ensure(Boolean(out.TAVILY_API_KEY?.trim()), "FROZEN_TAVILY_CREDENTIAL_REQUIRED");
  }
  return { ...out, AI_PROVIDER: "openai", OPENAI_BASE_URL: target.endpoint, OPENAI_MODEL: target.model, OPENAI_API_KEY: credentials.apiKey, RESEARCH_AGENT_ENGINE: "v3", RESEARCH_MODEL_TIMEOUT_MS: "300000", RESEARCH_MODEL_PRICES_JSON: "{}", DEBUG: "false", NEED2CODE_CURRENT_ACCEPTANCE: "1", ...(transactionTiming ? { RESEARCH_TRANSACTION_TIMING: "1" } : {}) };
}
export function assertNoSecrets(bytes, secrets) {
  const text = bytes.toString("utf8");
  const variants = secrets.filter(s => typeof s === "string" && s.length >= 8).flatMap(s => [s, JSON.stringify(s).slice(1, -1), encodeURIComponent(s), Buffer.from(s).toString("base64")]);
  ensure(!variants.some(s => text.includes(s)) && !/\bsk-[A-Za-z0-9_-]{16,}\b/.test(text), "SECRET_IN_RESEARCH_ARTIFACT");
}
export function assertPlanScope(plan) {
  ensure(plan && plan.markets?.length === 2 && plan.markets.every(m => ["zh", "en"].includes(m.language) && !m.region && m.priority === 1) && new Set(plan.markets.map(m => m.language)).size === 2, "PLAN_MARKET_SCOPE_REQUIRES_USER_CONFIRMATION");
  ensure(Array.isArray(plan.sourceIds) && plan.sourceIds.every(id => SOURCES.includes(id)), "PLAN_SOURCE_SCOPE_REQUIRES_USER_CONFIRMATION");
}
export function safeFailure(error) {
  const code = typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{0,99}$/.test(error.code) ? error.code : "CURRENT_ACCEPTANCE_FAILED";
  const status = Number(error?.status);
  return { code, ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { httpStatus: status } : {}) };
}
export async function credentialPreflight(sourceConfiguration) {
  const credentials = parseCredentials(await readFile(path.join(ROOT, ".env.research-resume.local")));
  const sourceEnv = parseEnv(await readFile(path.join(ROOT, ".env"), "utf8"));
  const env = executionEnvironment(process.env, sourceEnv, credentials, sourceConfiguration);
  const publicState = { status: "configuration_presence_only_no_network_calls", gateway: TARGET, gatewayKeyPresent: true, sourceKeyPresence: Object.fromEntries(SOURCE_SETTINGS.filter(k => /KEY|TOKEN|SECRET/.test(k)).map(k => [k, Boolean(env[k])])), searchProvider: env.WEB_SEARCH_PROVIDER || "auto", scrapeProvider: env.WEB_SCRAPE_PROVIDER || "auto", redditQualificationConfigured: env.REDDIT_API_ACCESS_APPROVED === "true", browserServiceConfigured: Boolean(env.BROWSER_SIDECAR_URL && env.BROWSER_SIDECAR_TOKEN), limitations: "Presence is not valid credential, login, API qualification or target accessibility. No browser profile is copied." };
  return { env, publicState };
}
export async function prepare({ batch, cases, searchProvider = "auto" }) {
  ensure(["tavily", "auto"].includes(searchProvider), "INVALID_FROZEN_SEARCH_PROVIDER");
  const folder = await safeFolder(batch), sourceBefore = await treeDigest(ROOT);
  await mkdir(folder); // Exclusive: never overwrite an old or partially prepared batch.
  const snapshot = path.join(folder, "current-source");
  await mkdir(path.join(snapshot, "prisma"), { recursive: true });
  await cp(path.join(ROOT, "src"), path.join(snapshot, "src"), { recursive: true, errorOnExist: true, force: false });
  await cp(path.join(ROOT, "prisma/migrations"), path.join(snapshot, "prisma/migrations"), { recursive: true, errorOnExist: true, force: false });
  const snapshotFiles = {};
  for (const file of ["package.json", "package-lock.json", "tsconfig.json", "prisma/schema.prisma"]) { await cp(path.join(ROOT, file), path.join(snapshot, file), { errorOnExist: true, force: false }); snapshotFiles[file] = await fileHash(path.join(snapshot, file)); }
  ensure(sourceBefore === await treeDigest(ROOT) && sourceBefore === await treeDigest(snapshot), "SOURCE_CHANGED_DURING_FREEZE");
  const manifest = { kind: KIND, batch, preparedAt: new Date().toISOString(), target: TARGET, sourceConfiguration: { searchProvider, authority: "Prepare-time explicit source configuration; immutable for this batch, not inherited from later process overrides", autoBehavior: "Production auto uses SearXNG if configured, otherwise DuckDuckGo; it does not choose Tavily based on key presence", fairOldBaselineConfiguration: false }, underlyingModelIdentity: "gateway_self_report_not_independently_certified", sourceSha256: sourceBefore, migrationsSha256: await treeDigest(snapshot, "prisma/migrations"), snapshotFiles, dependencies: await dependencies(), harness: Object.fromEntries(await Promise.all(HARNESS.map(async file => [file, await fileHash(path.join(ROOT, "scripts", file))]))), arms: cases.map(caseId => ({ caseId, directory: `${caseId}-engine3`, objectiveSha256: sha(objectiveFor(caseId)) })), scope: "Fresh isolated project/DB per case; actual production dispatch/controller/tools/models; no archived evidence, private imports, browser session copy, mock model/source, server scheduler or manual model-output editing. This does not test HTTP authentication or browser UI.", approvalPolicy: "Test operator may answer only fixture-scoped clarification, confirm unchanged fixture market/source scope, and persist report only; not human quality acceptance or investment approval.", externalScope: "Fixture idea/question, public materials freshly collected by registered source tools, server prompts and model-generated research are sent to the explicit gateway. Source services receive registered discovery/extraction requests. Credentials are used only for their configured service, never model prompt content.", retryPolicy: "Unmodified production model/source per-call retries; no hidden runner retries. Failed stages require explicit --resume. No whole-research duration, fee or round cap.", qualityAcceptance: false, humanReview: "not_performed", fairThreeEngineComparison: false };
  await writeNew(path.join(folder, "manifest.json"), manifest);
  for (const arm of manifest.arms) await mkdir(path.join(folder, arm.directory));
  console.log(JSON.stringify({ status: "prepared_no_network_calls", batch, cases, sourceSha256: sourceBefore }));
  return manifest;
}
export async function main(args = process.argv.slice(2)) {
  const options = argumentsFor(args);
  if (options.mode === "preflight") { console.log(JSON.stringify((await credentialPreflight()).publicState)); return; }
  if (options.mode === "prepare") return prepare(options);
  const folder = await safeFolder(options.batch), manifest = await json(path.join(folder, "manifest.json"));
  const { snapshot } = await verifyPrepared(manifest);
  const cases = options.casesSpecified ? options.cases : manifest.arms.map(a => a.caseId);
  ensure(cases.every(c => manifest.arms.some(a => a.caseId === c)), "CASE_NOT_PREPARED");
  if (options.mode === "check") { console.log(JSON.stringify({ status: "verified_no_network_calls", batch: options.batch, sourceSha256: manifest.sourceSha256, cases })); return; }
  const { env } = await credentialPreflight(manifest.sourceConfiguration);
  const results = [];
  for (const caseId of cases) {
    const arm = path.join(folder, `${caseId}-engine3`), database = path.join(arm, "research.db");
    const execution = new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8);
    const executionDir = path.join(arm, execution); await mkdir(executionDir);
    const lock = await claimArm(arm, execution, options.mode === "resume");
    try {
    const hasDatabase = await stat(database).then(s => s.size > 0).catch(() => false);
    ensure(options.mode === "resume" ? hasDatabase : !hasDatabase, "USE_EXPLICIT_RUN_OR_RESUME_FOR_DATABASE_STATE");
    await writeNew(path.join(executionDir, "execution.json"), { startedAt: new Date().toISOString(), mode: options.mode, sourceSha256: manifest.sourceSha256, sourceConfiguration: manifest.sourceConfiguration, sourceCredentialPresence: Object.fromEntries(SOURCE_SETTINGS.filter(k => /KEY|TOKEN|SECRET/.test(k)).map(k => [k, Boolean(env[k])])), auth: "explicit --execute-authorized operator assertion; not inferred from local credentials" });
    const childEnv = { ...env, N2C_CURRENT_BATCH: options.batch, N2C_CURRENT_CASE: caseId, N2C_CURRENT_SNAPSHOT: snapshot, N2C_CURRENT_EXECUTION: execution, N2C_CURRENT_RESUME: options.mode === "resume" ? "1" : "0" };
    const result = await new Promise(resolve => {
      const child = spawn(process.execPath, [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(ROOT, "scripts/current-agent-acceptance-v07.config.ts")], { cwd: ROOT, env: childEnv, stdio: "inherit", windowsHide: true });
      let spawnFailure;
      const childMarker = child.pid ? lock.child(child.pid).catch(error => { spawnFailure = safeFailure(error); child.kill(); }) : Promise.resolve();
      child.on("error", error => { spawnFailure = safeFailure(error); });
      child.on("close", async (exitCode, signal) => { await childMarker; resolve({ caseId, execution, exitCode, signal, ...(spawnFailure ? { spawnFailure } : {}) }); });
    });
    await verifyPrepared(manifest);
    await writeNew(path.join(executionDir, "process-result.json"), { ...result, closedAt: new Date().toISOString(), processExitIsNotQualityAcceptance: true });
    results.push(result);
    const metrics = await json(path.join(executionDir, "metrics.json")).catch(() => null);
    if ([401, 402, 403].includes(metrics?.failure?.httpStatus)) break; // Shared access failure: do not charge the remaining cases.
    } finally { await lock.release(path.join(executionDir, "released-executor-lock")); }
  }
  console.log(JSON.stringify({ status: "execution_finished_not_quality_acceptance", batch: options.batch, results }));
  if (results.some(r => r.exitCode !== 0)) process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
