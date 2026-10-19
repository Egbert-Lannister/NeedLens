/** Explicit operator semantic-scope review. Reads a closed v2/v3 arm; never rewrites its plan/database. */
import { readFile, mkdir, stat, realpath } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, OWNER, FIXTURES, SOURCES, objectiveFor, sha, fileHash, ensure, writeNew, safeFailure } from "./current-agent-acceptance-v07.mjs";
import { verifyComparisonArm } from "./baseline-arm-runner-v07.mjs";
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const json = async file => JSON.parse(await readFile(file, "utf8"));
const exists = async file => stat(file).then(() => true).catch(e => { if (e.code === "ENOENT") return false; throw e; });
const alive = pid => { ensure(Number.isSafeInteger(pid) && pid > 0, "PLAN_REVIEW_REGISTERED_PID_REQUIRED"); try { process.kill(pid, 0); return true; } catch (e) { return e.code !== "ESRCH"; } };
export const REVIEW_KIND = "fixed_four_case_native_plan_scope_review_v1";
export function assertUnexpandedPlan(plan) {
  ensure(plan && typeof plan.objective === "string" && plan.objective.trim() && typeof plan.targetUsers === "string" && plan.targetUsers.trim(), "PLAN_REVIEW_TEXT_REQUIRED");
  ensure(Array.isArray(plan.markets) && plan.markets.length === 2 && ["zh", "en"].every(language => plan.markets.some(m => m.language === language && m.priority === 1 && !m.region)), "PLAN_REVIEW_MARKET_EXPANSION_FORBIDDEN");
  ensure(Array.isArray(plan.sourceIds) && plan.sourceIds.length > 0 && new Set(plan.sourceIds).size === plan.sourceIds.length && plan.sourceIds.every(s => SOURCES.includes(s)), "PLAN_REVIEW_SOURCE_EXPANSION_FORBIDDEN");
  ensure(Array.isArray(plan.tasks) && plan.tasks.every(t => !t.sourceId || plan.sourceIds.includes(t.sourceId)), "PLAN_REVIEW_TASK_SOURCE_EXPANSION_FORBIDDEN");
}
export function assertScopeAuthorization(review, current) {
  ensure(review?.kind === REVIEW_KIND && [2, 3].includes(review.engine) && review.actor === "root_engineering_operator" && review.confirmedSemanticallySameScope === true && review.noTargetMarketSourceExpansion === true && review.humanQualityAcceptance === false && typeof review.rationale === "string" && review.rationale.trim().length >= 20, "EXPLICIT_PLAN_SEMANTIC_REVIEW_REQUIRED");
  for (const field of ["caseId", "engine", "runId", "projectId", "armManifestSha256", "databaseSha256", "runFileSha256", "planDataSha256", "planId", "planVersion", "revision", "sourceExecution", "sourceMetricsSha256", "sourceResultSha256"]) ensure(review[field] === current[field], "PLAN_REVIEW_BOUND_CHECKPOINT_CHANGED");
  ensure(review.owner === OWNER && review.fixtureObjectiveSha256 === sha(objectiveFor(current.caseId)), "PLAN_REVIEW_OBJECTIVE_BOUNDARY_CHANGED");
  assertUnexpandedPlan(current.plan);
  ensure(Date.parse(review.reviewedAt) >= Date.parse(current.closedAt), "PLAN_REVIEW_MUST_FOLLOW_PROCESS_EXIT");
}
export async function inspectReviewCheckpoint(arm, manifest, expected = {}) {
  await verifyComparisonArm(manifest, arm);
  ensure([2, 3].includes(manifest.engine) && !await exists(path.join(arm, ".active-execution")), "PLAN_REVIEW_ONLY_CLOSED_NATIVE_ARM");
  const sourceExecution = expected.sourceExecution || "execution";
  ensure(sourceExecution === "execution" || /^resume-plan-[\w-]+$/.test(sourceExecution), "PLAN_REVIEW_EXECUTION_PATH_INVALID");
  const output = path.join(arm, sourceExecution), metricsFile = path.join(output, "metrics.json"), runFile = path.join(output, "run.json"), resultFile = path.join(output, "process-result.json"), database = path.join(arm, "research.db");
  ensure((await realpath(database)).toLowerCase() === database.toLowerCase() && (await stat(database)).nlink === 1, "PLAN_REVIEW_DATABASE_ALIAS");
  for (const suffix of ["-wal", "-shm", "-journal"]) ensure(!await exists(database + suffix), "PLAN_REVIEW_DATABASE_NOT_CLOSED");
  const metrics = await json(metricsFile), saved = await json(runFile), result = await json(resultFile), owner = await json(path.join(output, "released-executor-lock/owner.json")), child = await json(path.join(output, "released-executor-lock/child.json"));
  ensure(!alive(owner.pid) && !alive(child.pid) && owner.caseId === manifest.caseId && owner.engine === manifest.engine && owner.execution === sourceExecution, "PLAN_REVIEW_EXECUTOR_ALIVE_OR_UNBOUND");
  ensure(result.exitCode === 1 && result.signal === null && !result.spawnFailure && Number.isFinite(Date.parse(result.closedAt)), "PLAN_REVIEW_NATURAL_CLOSED_RESULT_REQUIRED");
  ensure(metrics.caseId === manifest.caseId && metrics.engine === manifest.engine && metrics.status === "needs_operator_scope_review_not_native_failure" && metrics.failure === "BASELINE_PLAN_REQUIRES_OPERATOR_SCOPE_REVIEW" && metrics.sourceAndDependenciesUnchanged === true && metrics.terminalDiagnostics?.length === 0, "PLAN_REVIEW_SCOPE_ONLY_STOP_REQUIRED");
  const databaseSha256 = await fileHash(database);
  ensure(databaseSha256 === metrics.databaseSha256 && owner.armManifestSha256 === await fileHash(path.join(arm, "arm-manifest.json")), "PLAN_REVIEW_DATABASE_CHANGED_AFTER_STOP");
  const db = new DatabaseSync(database, { readOnly: true }); let current;
  try {
    ensure(db.prepare("PRAGMA quick_check").get().quick_check === "ok", "PLAN_REVIEW_DATABASE_INTEGRITY");
    const records = db.prepare("SELECT r.*,p.userId,p.ideaDescription,p.targetUsers FROM ValidationRun r JOIN Project p ON p.id=r.projectId").all();
    ensure(records.length === 1, "PLAN_REVIEW_ISOLATED_RUN_REQUIRED"); const run = records[0], state = JSON.parse(run.researchState);
    ensure(run.userId === OWNER && run.objective === objectiveFor(manifest.caseId) && run.ideaDescription === run.objective && run.targetUsers === FIXTURES[manifest.caseId].audience && run.engineVersion === manifest.engine && run.status === "awaiting_plan" && !run.serverAdvance && !run.leaseToken && !run.leaseUntil, "PLAN_REVIEW_RUN_SCOPE_CHANGED");
    const row = db.prepare("SELECT * FROM ResearchPlan WHERE runId=? AND revision=? AND version=?").get(run.id, state.revision, state.planVersion);
    ensure(row && !row.approvedAt, "PLAN_REVIEW_UNAPPROVED_NATIVE_PLAN_REQUIRED");
    const plan = JSON.parse(row.data); assertUnexpandedPlan(plan);
    ensure(saved.run?.id === run.id && saved.run.project_id === run.projectId && saved.run.status === "awaiting_plan" && JSON.stringify(saved.run.research.plan) === JSON.stringify(plan), "PLAN_REVIEW_SAVED_RUN_PLAN_CHANGED");
    current = { caseId: manifest.caseId, engine: manifest.engine, owner: OWNER, runId: run.id, projectId: run.projectId, sourceExecution, closedAt: result.closedAt, armManifestSha256: await fileHash(path.join(arm, "arm-manifest.json")), databaseSha256, runFileSha256: await fileHash(runFile), sourceMetricsSha256: await fileHash(metricsFile), sourceResultSha256: await fileHash(resultFile), planId: row.id, planVersion: row.version, revision: row.revision, planDataSha256: sha(row.data), plan, fixtureObjectiveSha256: sha(run.objective) };
  } finally { db.close(); }
  ensure(await fileHash(database) === databaseSha256, "PLAN_REVIEW_CHANGED_DURING_READ");
  for (const field of ["armManifestSha256", "databaseSha256", "runFileSha256", "planDataSha256"]) if (expected[field]) ensure(expected[field] === current[field], "PLAN_REVIEW_EXPLICIT_PIN_CHANGED");
  return current;
}
export function planReviewArguments(args) {
  const values = {}, flags = new Set();
  for (const arg of args) { const m = /^--([a-z0-9-]+)(?:=(.*))?$/.exec(arg); ensure(m && !flags.has(m[1]), "PLAN_REVIEW_ARGUMENT_INVALID"); flags.add(m[1]); if (["inspect-plan-review", "record-plan-review", "approve-same-scope"].includes(m[1])) ensure(m[2] === undefined, "PLAN_REVIEW_FLAG_VALUE"); else { ensure(["batch", "case", "engine", "expected-arm-sha256", "expected-db-sha256", "expected-run-sha256", "expected-plan-sha256", "source-execution", "reason"].includes(m[1]) && m[2], "PLAN_REVIEW_UNKNOWN_ARGUMENT"); values[m[1]] = m[2]; } }
  ensure(["inspect-plan-review", "record-plan-review"].filter(f => flags.has(f)).length === 1 && /^fresh-comparison-\d{8}-r[1-9]\d*$/.test(values.batch || "") && Object.hasOwn(FIXTURES, values.case) && hash(values["expected-arm-sha256"]), "EXPLICIT_PLAN_REVIEW_PINS_AND_RATIONALE_REQUIRED");
  const mode = flags.has("inspect-plan-review") ? "inspect" : "record";
  ensure(mode === "inspect" ? !flags.has("approve-same-scope") && !values.reason && ["db", "run", "plan"].every(k => !values["expected-" + k + "-sha256"]) : flags.has("approve-same-scope") && ["expected-db-sha256", "expected-run-sha256", "expected-plan-sha256"].every(k => hash(values[k])) && typeof values.reason === "string" && values.reason.trim().length >= 20 && values.reason.length <= 4000, "EXPLICIT_PLAN_REVIEW_PINS_AND_RATIONALE_REQUIRED");
  ensure(["2", "3"].includes(values.engine || "2"), "PLAN_REVIEW_NATIVE_ENGINE_REQUIRED");
  return { mode, batch: values.batch, caseId: values.case, engine: Number(values.engine || "2"), sourceExecution: values["source-execution"] || "execution", armManifestSha256: values["expected-arm-sha256"], databaseSha256: values["expected-db-sha256"], runFileSha256: values["expected-run-sha256"], planDataSha256: values["expected-plan-sha256"], rationale: values.reason };
}
export async function inspectPlanReview(options) {
  const arm = path.join(ROOT, "prisma/backups/verification/bench-v07", options.batch, options.caseId + "-engine" + options.engine), manifest = await json(path.join(arm, "arm-manifest.json"));
  return { ...await inspectReviewCheckpoint(arm, manifest, options), databaseWrites: 0, networkCalls: 0, requiresOperatorSemanticReview: true };
}
export async function recordPlanReview(options) {
  ensure(options.mode === "record", "PLAN_REVIEW_WRITE_MODE_REQUIRED");
  const arm = path.join(ROOT, "prisma/backups/verification/bench-v07", options.batch, options.caseId + "-engine" + options.engine), manifest = await json(path.join(arm, "arm-manifest.json"));
  const current = await inspectReviewCheckpoint(arm, manifest, options), review = { ...current, plan: undefined, kind: REVIEW_KIND, actor: "root_engineering_operator", confirmedSemanticallySameScope: true, noTargetMarketSourceExpansion: true, humanQualityAcceptance: false, rationale: options.rationale, reviewedAt: new Date().toISOString(), databaseWrites: 0, modelCalls: 0, originalPlanEdited: false };
  assertScopeAuthorization(review, current);
  const directory = path.join(arm, "operator-reviews"); await mkdir(directory, { recursive: true });
  const filename = "review-" + new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8) + ".json";
  await writeNew(path.join(directory, filename), review);
  return { review: "operator-reviews/" + filename, sha256: await fileHash(path.join(directory, filename)), databaseWrites: 0, networkCalls: 0 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = planReviewArguments(process.argv.slice(2));
  (options.mode === "inspect" ? inspectPlanReview(options) : recordPlanReview(options)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(JSON.stringify(safeFailure(e))); process.exitCode = 1; });
}
