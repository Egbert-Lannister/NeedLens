/** Read-only proof of the exact R7 sparse failure before formal pause. No credentials/network. */
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual as same } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, OWNER, ensure, fileHash, verifyPrepared } from "./current-agent-acceptance-v07.mjs";

export const PROTECTED_TABLES = Object.freeze(["ResearchPlan", "ResearchTask", "ResearchEvidence", "ResearchEvaluation", "ResearchSnapshot", "ResearchUsage", "ResearchClaimV3", "ResearchProcessedEvidenceV3", "ResearchGapV3", "CollectionCheckpointV3", "ResearchCorrectionV3", "ResearchExperimentV3", "ResearchExperimentResultV3", "ResearchRevisionV3", "ResearchDocument", "ResearchDocumentVersion", "ResearchEvidenceLink", "AgentStep"]);

export const PIN = Object.freeze({
  batch: "current-production-20261004-r7", caseId: "sparse",
  sourceSha256: "2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7",
  manifestSha256: "b81e011a87956119b5d8289a8bcdf421571d120c1c4e345a933e8ce3f394cb7c",
  identitySha256: "229611d0116ebf9905a74fff9abfe74c91fa894d19b1eb7db9f58becdc3b4622",
  execution: "2026-10-04T17-14-35-267Z-e01a9f8a",
  executionSha256: "ea35c4ccaf522bde33de6c0df98e747f85cad09402277125edbb5b3b1747a621",
  beforeDatabaseSha256: "b0ccfdf16688167c4b21f78d7e876c00b5eec598806a7f92a253eb808ef2d87a",
  metricsSha256: "759ada6a54f9d337fc36bfb396b9a4da0977bef3e38eea9d2d44dfc9bd128910",
  runSha256: "f36918ced424a6ea6817c5e85518c3f57bc34e8976107984bf47e8a56304e924",
  processResultSha256: "fad5696e83e1cfdb9f5cbb231ee5703a9cf023534ff495e05c68b92b384a60d6",
  ownerSha256: "e48dd5ab145ab01908e17cbc565141515b852fb4e439213f4933da7847765a0f",
  childSha256: "620fd8f4cd20dd275a12c15b21006ab2eb83fae77d96b09d4e3a8712c46ec4a1",
  calls: Object.freeze([
    Object.freeze({ number: 1, startedSha256: "960302fce472b3b72dee3a99babdf8391c5d7daf59e239b2d8c746aa3d0a97cb", finishedSha256: "5940657255be3cfdc086a30a6e1d8fea20f805edd5acc7c765e32c068cd979a9", requestSha256: "3d8757f1e0b8f02a316fb9679bef4384ea25b5d3f5a68d7c837e2045074dd595", responseSha256: "e6d507053322389c8eaa23af49ef87a3830aeb98dc8b7c6831b7d37b6f3b816f", outputTokens: 1679, outputCharacters: 6264 }),
    Object.freeze({ number: 2, startedSha256: "2f74cb48102540abf876bb09b764ef5ac1eef6f2714ad4885f6c8c551401f14b", finishedSha256: "233ebbfce9b153d92c682e309be0f4eacb5734984cb42a5625a970035a2fc274", requestSha256: "ce446cc208b4a6a455dead7eee0f38d4eea4739889a022b26565d4ca43db51fb", responseSha256: "4268b764cf5d2a8edd29cec57e6852c73ecc28518ef37fb40a082d3177bc27ef", outputTokens: 2209, outputCharacters: 6625 }),
  ]),
});
const exists = async file => stat(file).then(() => true).catch(error => { if (error.code === "ENOENT") return false; throw error; });
const json = async file => JSON.parse(await readFile(file, "utf8"));
const alive = pid => { ensure(Number.isSafeInteger(pid) && pid > 0, "R7_EXECUTOR_PID_REQUIRED"); try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };

export function assertR7FailureEvidence({ metrics, run, result, calls, owner, child, ownerAlive, childAlive, activeLock }) {
  ensure(!activeLock && owner?.execution === PIN.execution && owner.pid === 20136 && child?.pid === 36756 && !ownerAlive && !childAlive, "R7_EXECUTOR_NOT_PROVEN_CLOSED");
  ensure(result.caseId === "sparse" && result.execution === PIN.execution && result.exitCode === 1 && result.signal === null && !result.spawnFailure && result.closedAt === "2026-10-04T17:17:05.998Z", "R7_NATURAL_FAILURE_EXIT_REQUIRED");
  ensure(metrics.caseId === "sparse" && metrics.sourceSha256 === PIN.sourceSha256 && metrics.sourceSnapshotUnchanged === true && metrics.status === "failed_not_accepted" && metrics.failure?.code === "RESEARCH_STAGE_FAILED" && metrics.qualityAcceptance === false && metrics.humanReview === "not_performed" && metrics.physicalRequestsThisExecution === 2 && metrics.unknownUsageRequests === 0, "R7_FAILED_METRICS_REQUIRED");
  ensure(run.status === "failed" && run.current_stage === "analyzing" && run.id === metrics.runId && run.project_id === metrics.projectId && typeof run.error === "string" && run.error.startsWith("Model returned an invalid structured result after one repair attempt. Diagnostics: "), "R7_FAILED_RUN_REQUIRED");
  ensure(Array.isArray(calls) && calls.length === 2, "R7_TWO_REAL_RESPONSES_REQUIRED");
  const diagnostics = JSON.parse(run.error.slice(run.error.indexOf("Diagnostics: ") + 13));
  ensure(diagnostics.attempts?.length === 2, "R7_EXACT_SCHEMA_FAILURE_REQUIRED");
  for (const [index, call] of calls.entries()) {
    const pin = PIN.calls[index], { finished, candidate, content } = call, attempt = diagnostics.attempts[index];
    ensure(finished.number === pin.number && finished.purpose === "research_v3_quote_fidelity" && finished.httpStatus === 200 && finished.usageKnown === true && finished.reportedModel === "gpt-6-luna" && finished.requestSha256 === pin.requestSha256 && finished.responseSha256 === pin.responseSha256 && finished.reportedUsage?.completion_tokens === pin.outputTokens, "R7_REAL_MODEL_RESPONSE_REQUIRED");
    ensure(typeof content === "string" && content.length === pin.outputCharacters && same(JSON.parse(content), candidate) && candidate.checks?.length === 2 && candidate.checks.every((check, i) => check.unitRef === `u${i}` && check.candidateRelation === "preserved"), "R7_FIDELITY_CANDIDATE_CHANGED");
    // The frozen engine recorded only this generic custom issue; do not invent a more specific runtime diagnostic.
    ensure(attempt.finishReason === "stop" && attempt.outputTokens === pin.outputTokens && attempt.outputCharacters === pin.outputCharacters && attempt.failureKind === "schema" && same(attempt.issues, [{ code: "custom", path: ["checks", 0] }]), "R7_EXACT_SCHEMA_FAILURE_REQUIRED");
  }
}

export function pinnedTranscriptFiles(folder) {
  const arm = path.join(folder, "sparse-engine3"), output = path.join(arm, PIN.execution);
  return [[path.join(folder, "manifest.json"), PIN.manifestSha256], [path.join(arm, "identity.json"), PIN.identitySha256], [path.join(output, "metrics.json"), PIN.metricsSha256], [path.join(output, "run.json"), PIN.runSha256], [path.join(output, "process-result.json"), PIN.processResultSha256], [path.join(output, "execution.json"), PIN.executionSha256], [path.join(output, "released-executor-lock/owner.json"), PIN.ownerSha256], [path.join(output, "released-executor-lock/child.json"), PIN.childSha256], ...PIN.calls.flatMap(pin => {
    const base = path.join(output, "calls", String(pin.number).padStart(6, "0"));
    return [[`${base}.started.json`, pin.startedSha256], [`${base}.finished.json`, pin.finishedSha256], [`${base}.request.json`, pin.requestSha256], [`${base}.response.raw.json`, pin.responseSha256]];
  })];
}

export async function inspectPinnedR7Failure() {
  const folder = path.join(ROOT, "prisma/backups/verification/bench-v07", PIN.batch), arm = path.join(folder, "sparse-engine3"), output = path.join(arm, PIN.execution), database = path.join(arm, "research.db");
  for (const file of [folder, arm, output, database]) ensure((await realpath(file)).toLowerCase() === file.toLowerCase(), "R7_PATH_ALIAS_FORBIDDEN");
  ensure((await stat(database)).nlink === 1, "R7_DATABASE_HARDLINK_FORBIDDEN");
  for (const suffix of ["-wal", "-shm", "-journal"]) ensure(!await exists(database + suffix), "R7_DATABASE_SIDECAR_PRESENT");
  const hashes = [...pinnedTranscriptFiles(folder), [database, PIN.beforeDatabaseSha256]];
  for (const [file, expected] of hashes) { ensure((await realpath(file)).toLowerCase() === file.toLowerCase(), "R7_PATH_ALIAS_FORBIDDEN"); ensure(await fileHash(file) === expected, "R7_IMMUTABLE_FAILURE_HASH_CHANGED"); }
  const manifest = await json(path.join(folder, "manifest.json")); await verifyPrepared(manifest);
  ensure(manifest.batch === PIN.batch && manifest.sourceSha256 === PIN.sourceSha256 && manifest.arms.length === 1 && manifest.arms[0].caseId === "sparse", "R7_PINNED_MANIFEST_REQUIRED");
  const metrics = await json(path.join(output, "metrics.json")), run = await json(path.join(output, "run.json")), result = await json(path.join(output, "process-result.json"));
  const owner = await json(path.join(output, "released-executor-lock/owner.json")), child = await json(path.join(output, "released-executor-lock/child.json"));
  const callFolder = path.join(output, "calls"), expectedNames = PIN.calls.flatMap(pin => ["finished.json", "request.json", "response.raw.json", "started.json"].map(suffix => `${String(pin.number).padStart(6, "0")}.${suffix}`)).sort();
  ensure(same((await readdir(callFolder)).sort(), expectedNames), "R7_TWO_COMPLETE_REQUESTS_REQUIRED");
  const calls = await Promise.all(PIN.calls.map(async pin => {
    const base = path.join(callFolder, String(pin.number).padStart(6, "0")), finished = await json(`${base}.finished.json`), response = await json(`${base}.response.raw.json`), content = response.choices[0].message.content;
    return { finished, content, candidate: JSON.parse(content) };
  }));
  assertR7FailureEvidence({ metrics, run, result, calls, owner, child, ownerAlive: alive(owner.pid), childAlive: alive(child.pid), activeLock: await exists(path.join(arm, ".active-execution")) });
  const db = new DatabaseSync(database, { readOnly: true });
  let failedSteps, counts;
  try {
    ensure(db.prepare("PRAGMA quick_check").get().quick_check === "ok", "R7_DATABASE_INTEGRITY_FAILURE");
    ensure(db.prepare("SELECT count(*) n FROM ValidationRun").get().n === 1 && db.prepare("SELECT count(*) n FROM Project").get().n === 1 && db.prepare("SELECT count(*) n FROM User").get().n === 1, "R7_ISOLATED_FIXTURE_REQUIRED");
    const record = db.prepare("SELECT r.*,p.userId FROM ValidationRun r JOIN Project p ON p.id=r.projectId").get();
    ensure(record && record.userId === OWNER && record.id === run.id && record.projectId === run.project_id && record.status === "failed" && record.currentStage === "analyzing" && record.error === run.error && record.leaseToken === null && record.leaseUntil === null && record.engineVersion === 3 && record.serverAdvance === 0, "R7_DATABASE_FAILED_STATE_MISMATCH");
    ensure(JSON.parse(record.researchState).revision === 1, "R7_REVISION_CHANGED");
    ensure(db.prepare("SELECT count(*) n FROM AgentStep WHERE status='running'").get().n === 0, "R7_RUNNING_STEP_REQUIRES_SEPARATE_REVIEW");
    failedSteps = db.prepare("SELECT sequence,error FROM AgentStep WHERE status='failed' ORDER BY sequence").all();
    ensure(same(failedSteps.map(step => step.sequence), [261, 262, 264]) && failedSteps.at(-1).error === run.error, "R7_FAILED_STEP_NOT_PRESERVED");
    counts = { evidence: db.prepare("SELECT count(*) n FROM ResearchEvidence").get().n, evaluations: db.prepare("SELECT count(*) n FROM ResearchEvaluation").get().n, snapshots: db.prepare("SELECT count(*) n FROM ResearchSnapshot").get().n };
    ensure(counts.evidence === 78 && counts.evaluations === 0 && counts.snapshots === 0, "R7_UNEXPECTED_RESEARCH_OUTPUT");
  } finally { db.close(); }
  for (const [file, expected] of hashes) ensure(await fileHash(file) === expected, "R7_CHANGED_DURING_READ_ONLY_INSPECTION");
  return { status: "verified_real_failed_not_paused", inspectedAt: new Date().toISOString(), ...PIN, registeredOwner: owner, registeredChild: child, activeLock: false, naturalExitCode: 1, closedAt: result.closedAt, failedSteps: failedSteps.length, counts, physicalRequestsThisExecution: 2, reportedUsage: calls.map(call => call.finished.reportedUsage), failure: "Two quote-fidelity schema rejections at checks[0]; raw outputs preserved without reinterpretation", costUsd: null, writeOperations: 0, networkCalls: 0 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensure(process.argv.length === 2, "READ_ONLY_INSPECTION_ACCEPTS_NO_ARGUMENTS");
  console.log(JSON.stringify(await inspectPinnedR7Failure(), null, 2));
}
