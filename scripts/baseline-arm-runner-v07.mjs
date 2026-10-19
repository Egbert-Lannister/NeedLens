/** Fresh baseline 1/2 only. Offline prepare and separately authorized execution; never resumes history. */
import { copyFile, mkdir, readFile, realpath, rename, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, OWNER, FIXTURES, TARGET, SOURCES, objectiveFor, sha, fileHash, ensure, writeNew, safeFailure } from "./current-agent-acceptance-v07.mjs";
import { parseCredentials } from "./gateway-report-review-v07.mjs";
import { ACCESS_PROFILE, BASELINE_COMMIT, PLAN_KIND, verifyBaseline, inspectBaselineDependencies } from "./prepare-baseline-comparison-v07.mjs";
import { buildBaselineEnvironment } from "./baseline-public-transport-v07.mjs";
import { inspectReviewCheckpoint, assertScopeAuthorization } from "./baseline-plan-review-v07.mjs";
export const RUNNER_KIND = "fresh_fixed_1008d3a_baseline_arm_v1";
export const RUNNER_FILES = ["baseline-arm-runner-v07.mjs", "baseline-arm-runner-v07.config.mjs", "baseline-arm-runner-v07.worker.test.ts", "baseline-public-fetch-v07.mjs", "baseline-public-transport-v07.mjs", "prepare-baseline-comparison-v07.mjs", "current-agent-acceptance-v07.mjs", "gateway-report-review-v07.mjs", "comparison-terminal-v07.mjs", "baseline-plan-review-v07.mjs", "comparison-v3-runtime-v07.mjs", "comparison-v3-arm-v07.mjs"];
const hash = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const json = async f => JSON.parse(await readFile(f, "utf8"));
const exists = async f => stat(f).then(() => true).catch(e => { if (e.code === "ENOENT") return false; throw e; });
const exact = async f => { ensure((await realpath(f)).toLowerCase() === path.resolve(f).toLowerCase(), "BASELINE_RUN_PATH_ALIAS"); return f; };
export function baselineArmArguments(args) {
  const out = {}, seen = new Set();
  for (const arg of args) {
    const m = /^--([a-z0-9-]+)(?:=(.*))?$/.exec(arg); ensure(m && !seen.has(m[1]), "BASELINE_RUN_ARGUMENT_INVALID"); seen.add(m[1]);
    if (["prepare-arm", "execute-arm", "resume-reviewed-plan", "execute-authorized"].includes(m[1])) ensure(m[2] === undefined, "BASELINE_RUN_FLAG_VALUE");
    else { ensure(["batch", "case", "engine", "expected-plan-sha256", "expected-arm-sha256", "review", "expected-review-sha256"].includes(m[1]) && m[2], "BASELINE_RUN_UNKNOWN_ARGUMENT"); out[m[1]] = m[2]; }
  }
  ensure(["prepare-arm", "execute-arm", "resume-reviewed-plan"].filter(f => seen.has(f)).length === 1 && /^fresh-comparison-\d{8}-r[1-9]\d*$/.test(out.batch || "") && Object.hasOwn(FIXTURES, out.case) && ["1", "2"].includes(out.engine), "FRESH_BASELINE_ARM_REQUIRED");
  const mode = seen.has("prepare-arm") ? "prepare" : seen.has("resume-reviewed-plan") ? "resume_plan" : "execute";
  ensure(mode === "prepare" ? !seen.has("execute-authorized") && hash(out["expected-plan-sha256"]) && !out["expected-arm-sha256"] : seen.has("execute-authorized") && hash(out["expected-arm-sha256"]) && !out["expected-plan-sha256"], "EXPLICIT_BASELINE_PHASE_PIN_REQUIRED");
  ensure(mode === "resume_plan" ? out.engine === "2" && /^operator-reviews\/review-[\w-]+\.json$/.test(out.review || "") && hash(out["expected-review-sha256"]) : !out.review && !out["expected-review-sha256"], "PLAN_REVIEW_RESUME_EXPLICIT_BINDING_REQUIRED");
  return { mode, batch: out.batch, caseId: out.case, engine: Number(out.engine), expectedHash: out[mode === "prepare" ? "expected-plan-sha256" : "expected-arm-sha256"], review: out.review, reviewSha256: out["expected-review-sha256"] };
}
export function assertComparisonPlan(plan, options) {
  ensure(plan.kind === PLAN_KIND && plan.batch === options.batch && plan.baseline.commit === BASELINE_COMMIT && plan.fairness?.completedArms === 0 && plan.fairness.priorR5R6Included === false && plan.accessProfileSha256 === sha(JSON.stringify(ACCESS_PROFILE)) && JSON.stringify(plan.accessProfile) === JSON.stringify(ACCESS_PROFILE), "BASELINE_PLAN_SCOPE_MISMATCH");
  const arm = plan.arms.find(a => a.caseId === options.caseId && a.engine === options.engine);
  ensure(arm && arm.directory === options.caseId + "-engine" + options.engine && arm.objective === objectiveFor(options.caseId) && arm.objectiveSha256 === sha(objectiveFor(options.caseId)) && arm.initialState === "fresh_empty_database" && !arm.archivedEvidenceAllowed && !arm.resumedHistoryAllowed && arm.implementation === BASELINE_COMMIT, "BASELINE_FRESH_INPUT_REQUIRED");
  return arm;
}
export async function verifyBaselineArm(manifest, armPath) {
  const root = await exact(manifest.workspaceRoot);
  ensure(manifest.kind === RUNNER_KIND && /^fresh-comparison-\d{8}-r[1-9]\d*$/.test(manifest.batch) && manifest.sourceCommit === BASELINE_COMMIT && manifest.owner === OWNER && Object.hasOwn(FIXTURES, manifest.caseId) && [1, 2].includes(manifest.engine) && manifest.objective === objectiveFor(manifest.caseId) && manifest.audience === FIXTURES[manifest.caseId].audience && manifest.accessProfileSha256 === sha(JSON.stringify(ACCESS_PROFILE)), "BASELINE_ARM_MANIFEST_INVALID");
  ensure(path.resolve(armPath) === path.join(root, "prisma/backups/verification/bench-v07", manifest.batch, manifest.caseId + "-engine" + manifest.engine), "BASELINE_ARM_PATH_INVALID");
  const baseline = await verifyBaseline(root), dependencies = await inspectBaselineDependencies(baseline.path, root);
  ensure(baseline.path === manifest.baselinePath && baseline.sourceSha256 === manifest.sourceSha256 && sha(JSON.stringify(baseline)) === manifest.baselineIdentitySha256 && sha(JSON.stringify(dependencies)) === manifest.dependenciesIdentitySha256, "BASELINE_SOURCE_OR_DEPENDENCIES_CHANGED");
  for (const file of RUNNER_FILES) ensure(await fileHash(await exact(path.join(armPath, "harness", file))) === manifest.helperHashes[file], "BASELINE_FROZEN_HELPER_CHANGED");
  const planFile = path.join(path.dirname(armPath), "comparison-plan.json"); ensure(await fileHash(planFile) === manifest.planSha256, "BASELINE_PLAN_CHANGED");
  assertComparisonPlan(await json(planFile), manifest);
  return { baseline, dependencies };
}
export async function prepareBaselineArm(options) {
  ensure(options.mode === "prepare", "BASELINE_PREPARE_MODE_REQUIRED");
  const folder = await exact(path.join(ROOT, "prisma/backups/verification/bench-v07", options.batch));
  const planFile = await exact(path.join(folder, "comparison-plan.json")); ensure(await fileHash(planFile) === options.expectedHash, "BASELINE_REVIEWED_PLAN_CHANGED");
  const plan = await json(planFile), arm = assertComparisonPlan(plan, options);
  const baseline = await verifyBaseline(), dependencies = await inspectBaselineDependencies(baseline.path);
  ensure(sha(JSON.stringify(baseline)) === sha(JSON.stringify(plan.baseline)) && sha(JSON.stringify(dependencies)) === sha(JSON.stringify(plan.baselineDependencies)), "BASELINE_CHANGED_AFTER_PLAN_REVIEW");
  const target = path.join(folder, arm.directory); await mkdir(target); await mkdir(path.join(target, "harness"));
  const helperHashes = {};
  for (const file of RUNNER_FILES) { await copyFile(path.join(ROOT, "scripts", file), path.join(target, "harness", file), 1); helperHashes[file] = await fileHash(path.join(target, "harness", file)); ensure(helperHashes[file] === await fileHash(path.join(ROOT, "scripts", file)), "BASELINE_HELPER_CHANGED_DURING_COPY"); }
  const manifest = { kind: RUNNER_KIND, workspaceRoot: ROOT, batch: options.batch, caseId: options.caseId, engine: options.engine, owner: OWNER, sourceCommit: BASELINE_COMMIT, baselinePath: baseline.path, sourceSha256: baseline.sourceSha256, baselineIdentitySha256: sha(JSON.stringify(baseline)), dependenciesIdentitySha256: sha(JSON.stringify(dependencies)), helperHashes, planSha256: options.expectedHash, objective: arm.objective, audience: arm.audience, sourceIds: SOURCES, accessProfileSha256: plan.accessProfileSha256, preparedAt: new Date().toISOString(), freshResearch: true, initialDatabase: "not_created", automaticResume: false, status: "prepared_no_network_no_database", qualityAcceptance: false, humanReview: "not_performed", model: TARGET, sdkTransportConfiguration: "Original SDK official web shim, native parser/retry/timeout/request payload retained", safetyDifferences: ["GitHub public scope and anonymous metadata", "Public IPv4, redirect/credential fences", "8 MiB request/response limit", "Firecrawl nested DNS preflight only; provider owns remote resolution"], limitations: options.engine === 1 ? "No initial plan approval or equivalent structured citation/report support; native workflow caps unchanged" : "Native v0.6 planner/collector/evaluator/stopping behavior unchanged" };
  await verifyBaselineArm(manifest, target); await writeNew(path.join(target, "arm-manifest.json"), manifest);
  return { status: manifest.status, arm: arm.directory, armManifestSha256: await fileHash(path.join(target, "arm-manifest.json")), databaseWrites: 0, networkCalls: 0 };
}
export async function verifyComparisonArm(manifest, arm) {
  return manifest.engine === 3 ? (await import("./comparison-v3-runtime-v07.mjs")).verifyV3Arm(manifest, arm) : verifyBaselineArm(manifest, arm);
}
export async function executeBaselineArm(options) {
  ensure(["execute", "resume_plan"].includes(options.mode), "BASELINE_EXECUTE_MODE_REQUIRED");
  const arm = await exact(path.join(ROOT, "prisma/backups/verification/bench-v07", options.batch, options.caseId + "-engine" + options.engine));
  const manifestFile = await exact(path.join(arm, "arm-manifest.json")); ensure(await fileHash(manifestFile) === options.expectedHash, "BASELINE_REVIEWED_ARM_CHANGED");
  const manifest = await json(manifestFile); ensure(manifest.caseId === options.caseId && manifest.engine === options.engine, "BASELINE_ARM_SELECTION_CHANGED");
  await verifyComparisonArm(manifest, arm);
  let review;
  if (options.mode === "resume_plan") {
    const file = await exact(path.join(arm, options.review)); ensure(await fileHash(file) === options.reviewSha256, "PLAN_REVIEW_RECORD_CHANGED");
    review = await json(file); assertScopeAuthorization(review, await inspectReviewCheckpoint(arm, manifest, review));
  } else ensure(!await exists(path.join(arm, "research.db")) && !await exists(path.join(arm, "execution")), "BASELINE_FRESH_RUN_ONLY_INTERRUPTION_REQUIRES_REVIEW");
  const parsed = parseCredentials(await readFile(path.join(ROOT, ".env.research-resume.local"))), source = parseEnv(await readFile(path.join(ROOT, ".env"), "utf8"));
  const env = buildBaselineEnvironment(process.env, source, { gatewayKey: parsed.apiKey, baseUrl: parsed.baseUrl, model: TARGET.model }, options);
  const execution = review ? "resume-plan-" + new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8) : "execution";
  const lock = path.join(arm, ".active-execution"); await mkdir(lock); const output = path.join(arm, execution); await mkdir(output);
  await writeNew(path.join(lock, "owner.json"), { pid: process.pid, execution, acquiredAt: new Date().toISOString(), caseId: options.caseId, engine: options.engine, armManifestSha256: options.expectedHash });
  await writeNew(path.join(output, "execution.json"), { startedAt: new Date().toISOString(), mode: review ? "same_fresh_arm_reviewed_plan_continuation" : "fresh", owner: OWNER, armManifestSha256: options.expectedHash, sourceSha256: manifest.sourceSha256, sourceCredentialPresence: Object.fromEntries(ACCESS_PROFILE.requiredSourceCredentials.map(k => [k, Boolean(env[k])])), accessProfile: ACCESS_PROFILE, credentialPresenceNotEligibilityProof: true, reviewSha256: options.reviewSha256, sourceExecution: review?.sourceExecution, humanReview: "not_performed" });
  const childEnv = { ...env, NODE_ENV: "test", DATABASE_URL: "file:" + path.join(arm, "research.db").replaceAll("\\", "/"), N2C_BASELINE_AUTHORIZED: "1", N2C_BASELINE_ARM: arm, N2C_BASELINE_OUTPUT: output, N2C_BASELINE_MANIFEST_SHA256: options.expectedHash, N2C_BASELINE_SOURCE: manifest.baselinePath, ...(review ? { N2C_BASELINE_REVIEW: path.join(arm, options.review), N2C_BASELINE_REVIEW_SHA256: options.reviewSha256 } : {}) };
  const result = await new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(manifest.baselinePath, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(arm, "harness/baseline-arm-runner-v07.config.mjs")], { cwd: arm, env: childEnv, windowsHide: true, stdio: "inherit" });
    let failure; const registration = child.pid ? writeNew(path.join(lock, "child.json"), { pid: child.pid }) : Promise.resolve();
    child.on("error", e => { failure = safeFailure(e); });
    child.on("close", async (exitCode, signal) => { await registration; resolve({ exitCode, signal, closedAt: new Date().toISOString(), ...(failure ? { spawnFailure: failure } : {}) }); });
  });
  await writeNew(path.join(output, "process-result.json"), result); await rename(lock, path.join(output, "released-executor-lock"));
  await verifyComparisonArm(manifest, arm);
  if (result.exitCode !== 0) process.exitCode = 1;
  return { ...result, arm: options.caseId + "-engine" + options.engine, qualityAcceptance: false };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = baselineArmArguments(process.argv.slice(2));
  (options.mode === "prepare" ? prepareBaselineArm(options) : executeBaselineArm(options)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(JSON.stringify(safeFailure(e))); process.exitCode = 1; });
}
