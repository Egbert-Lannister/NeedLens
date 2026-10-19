/** Read-only fresh-v3-only parent adapter. Never weakens the current-parent contract. */
import { readFile, realpath, lstat } from "node:fs/promises";
import { isDeepStrictEqual as same } from "node:util";
import path from "node:path";
import { ROOT, OWNER, ensure, fileHash, treeDigest } from "./current-agent-acceptance-v07.mjs";
import { inspectCompletedDatabase } from "./correction-phase2-acceptance-v07.mjs";
import { readTerminal } from "./fresh-matrix-terminal-summary-v07.mjs";
import { inspectFreshReview } from "./fresh-matrix-semantic-review-v07.mjs";
import { verifyV3Arm, verifyV3Runtime } from "./comparison-v3-runtime-v07.mjs";
import { FAILURE_LINEAGE_PROTOCOL, SECOND_FAILURE_LINEAGE_PROTOCOL } from "./fresh-matrix-failure-lineage-v07.mjs";

const HOME = "prisma/backups/verification/bench-v07";
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const keys = ["schemaVersion", "kind", "batch", "caseId", "engine", "execution", "armSha256", "terminalSha256", "databaseSha256", "sourceSha256", "runtimeManifestSha256", "verificationSealSha256", "baseRevision", "baseSnapshotId"];
const FAILURE_PARENT = "fresh_v3_sparse_failure_continued_experiment_parent_v1";
const SECOND_FAILURE_PARENT = "fresh_v3_sparse_second_failure_continued_experiment_parent_v1";
const failureKeys = ["protocol", "sourceExecution", "originalTerminalSha256", "reviewSha256", "checkpointSha256"];
const secondFailureKeys = [...failureKeys, "continuationDepth", "parentFailureReviewSha256", "rootTerminalSha256"];
const failureExecution = value => /^resume-failure-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}$/.test(value || "");
export function validateFreshExperimentParent(value) {
  const secondFailure = value?.kind === SECOND_FAILURE_PARENT, continuedFailure = secondFailure || value?.kind === FAILURE_PARENT;
  ensure(value && same(Object.keys(value).sort(), [...keys, ...(continuedFailure ? ["failureRecovery"] : [])].sort()) && value.schemaVersion === (secondFailure ? 3 : continuedFailure ? 2 : 1) && (continuedFailure || value.kind === "fresh_v3_sparse_completed_experiment_parent_v1") && value.caseId === "sparse" && value.engine === 3 && /^fresh-comparison-\d{8}-r[1-9]\d*$/.test(value.batch || ""), "EXPERIMENT_FRESH_SPARSE_V3_PARENT_REQUIRED");
  if (continuedFailure) {
    const recovery = value.failureRecovery;
    ensure(value.batch === "fresh-comparison-20261004-r2" && failureExecution(value.execution) && value.baseRevision === 1 && recovery && same(Object.keys(recovery).sort(), [...(secondFailure ? secondFailureKeys : failureKeys)].sort()) && recovery.protocol === (secondFailure ? SECOND_FAILURE_LINEAGE_PROTOCOL : FAILURE_LINEAGE_PROTOCOL) && ["originalTerminalSha256", "reviewSha256", "checkpointSha256"].every(k => hash(recovery[k])), "EXPERIMENT_FRESH_FAILURE_LINEAGE_PINS_REQUIRED");
    if (secondFailure) ensure(failureExecution(recovery.sourceExecution) && recovery.sourceExecution !== value.execution && recovery.continuationDepth === 2 && hash(recovery.parentFailureReviewSha256) && hash(recovery.rootTerminalSha256), "EXPERIMENT_FRESH_SECOND_FAILURE_PINS_REQUIRED");
    else ensure(recovery.sourceExecution === "execution", "EXPERIMENT_FRESH_FAILURE_LINEAGE_PINS_REQUIRED");
  } else {
    ensure(/^(?:execution|resume-plan-[\w-]+)$/.test(value.execution || ""), "EXPERIMENT_FRESH_SPARSE_V3_PARENT_REQUIRED");
  }
  ensure(["armSha256", "terminalSha256", "databaseSha256", "sourceSha256", "runtimeManifestSha256", "verificationSealSha256"].every(k => hash(value[k])) && Number.isSafeInteger(value.baseRevision) && value.baseRevision > 0 && typeof value.baseSnapshotId === "string" && value.baseSnapshotId.trim(), "EXPERIMENT_FRESH_PARENT_PINS_REQUIRED");
  return value;
}
export function assertFreshExperimentBinding(contract, snapshot, source, databaseSha256) {
  validateFreshExperimentParent(contract);
  if ([FAILURE_PARENT, SECOND_FAILURE_PARENT].includes(contract.kind)) {
    const history = snapshot.failureHistory;
    const secondFailure = contract.kind === SECOND_FAILURE_PARENT;
    ensure(snapshot.execution?.mode === "same_fresh_arm_natural_failure_continuation" && history && same(Object.fromEntries((secondFailure ? secondFailureKeys : failureKeys).map(k => [k, history[k]])), contract.failureRecovery) && history.originalTerminalOutcome === "naturally_failed_model_transport" && history.resumedHistory === true && history.freshIndependentArm === false && history.usageNotAddedToThisExecution === true && snapshot.failureOriginal?.result.exitCode === 1 && snapshot.failureOriginal?.saved.run?.status === "failed", "EXPERIMENT_FRESH_FAILURE_LINEAGE_BINDING_CHANGED");
    if (secondFailure) {
      const prior = history.priorFailureHistory;
      ensure(snapshot.execution.continuationDepth === 2 && !history.lateRetryProof && prior?.protocol === FAILURE_LINEAGE_PROTOCOL && prior.sourceExecution === "execution" && prior.originalTerminalSha256 === history.rootTerminalSha256 && prior.reviewSha256 === history.parentFailureReviewSha256 && prior.resumedHistory === true && prior.freshIndependentArm === false && prior.usageNotAddedToThisExecution === true && !prior.continuationDepth && !prior.priorFailureHistory && same(snapshot.failureOriginal.failureHistory, prior), "EXPERIMENT_FRESH_SECOND_FAILURE_ANCESTRY_CHANGED");
    }
  } else {
    ensure(!snapshot.failureHistory && snapshot.execution?.mode !== "same_fresh_arm_natural_failure_continuation", "EXPERIMENT_FRESH_FAILURE_REQUIRES_EXPLICIT_PARENT_CONTRACT");
  }
  ensure(snapshot.result.exitCode === 0 && snapshot.metrics.status === "completed_pending_independent_review" && snapshot.saved.run?.status === "completed" && snapshot.saved.run?.engine_version === 3 && snapshot.manifest.owner === OWNER && snapshot.manifest.caseId === "sparse" && snapshot.manifest.engine === 3, "EXPERIMENT_FRESH_NATURAL_COMPLETION_REQUIRED");
  ensure(snapshot.manifest.sourceSha256 === contract.sourceSha256 && snapshot.manifest.runtimeManifestSha256 === contract.runtimeManifestSha256 && snapshot.manifest.verificationSealSha256 === contract.verificationSealSha256 && snapshot.metrics.databaseSha256 === databaseSha256 && contract.databaseSha256 === databaseSha256 && contract.baseRevision === source.revision && contract.baseSnapshotId === source.snapshotId, "EXPERIMENT_FRESH_RUNTIME_OR_DATABASE_PIN_MISMATCH");
  const run = snapshot.saved.run;
  ensure(run.id === source.runId && run.project_id === source.projectId && run.research.revision === source.revision && run.research.snapshotId === source.snapshotId && same(run.research.plan, source.plan) && run.research.evidence.length === source.evidence.length && source.evidence.every(row => { const e = run.research.evidence.find(e => e.id === row.id), data = JSON.parse(row.data); return e && e.sourceId === row.sourceId && e.url === row.url && e.contentHash === row.contentHash && e.text === data.text && same(e.hypothesisIds, row.hypothesisIds); }), "EXPERIMENT_FRESH_DATABASE_DIFFERS_FROM_TERMINAL");
}
export async function sealedFreshExperimentParent(contract, { root = ROOT } = {}) {
  validateFreshExperimentParent(contract);
  const options = { mode: "summarize", batch: contract.batch, caseId: "sparse", engine: 3, execution: contract.execution, armSha256: contract.armSha256, terminalSha256: contract.terminalSha256 };
  const snapshot = await readTerminal(options, { root });
  ensure(snapshot.result.exitCode === 0 && snapshot.saved.run?.status === "completed", "EXPERIMENT_FRESH_NATURAL_COMPLETION_REQUIRED");
  const publicProof = await inspectFreshReview(options, { root });
  const folder = path.join(root, HOME, contract.batch), arm = path.join(folder, "sparse-engine3"), database = path.join(arm, "research.db"), runtimePath = path.join(folder, "v3-runtime");
  await verifyV3Arm(snapshot.manifest, arm);
  const runtime = await verifyV3Runtime(runtimePath, contract.runtimeManifestSha256, contract.verificationSealSha256);
  const info = await lstat(database); ensure(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && (await realpath(database)).toLowerCase() === database.toLowerCase(), "EXPERIMENT_FRESH_DATABASE_ALIAS_FORBIDDEN");
  for (const suffix of ["-wal", "-shm", "-journal"]) { const present = await lstat(database + suffix).then(() => true, e => { if (e.code === "ENOENT") return false; throw e; }); ensure(!present, "EXPERIMENT_FRESH_CLOSED_DATABASE_REQUIRED"); }
  const bytes = await readFile(database); ensure(bytes[18] === 1 && bytes[19] === 1, "EXPERIMENT_FRESH_ROLLBACK_DATABASE_REQUIRED");
  const source = inspectCompletedDatabase(database, "sparse"), databaseSha256 = await fileHash(database);
  assertFreshExperimentBinding(contract, snapshot, source, databaseSha256);
  ensure(runtime.source === snapshot.manifest.baselinePath && runtime.manifest.sourceSha256 === contract.sourceSha256, "EXPERIMENT_FRESH_SOURCE_RUNTIME_MISMATCH");
  const parentArmTreeSha256 = await treeDigest(folder, "sparse-engine3");
  await readTerminal(options, { root }); ensure(await fileHash(database) === databaseSha256, "EXPERIMENT_FRESH_PARENT_CHANGED_DURING_READ");
  return { folder, arm, database, databaseSha256, source, runtimeRoot: runtime.source, runtimeManifest: runtime.manifest, publicProof, parentArmTreeSha256, manifest: snapshot.manifest, identity: { caseId: "sparse", runId: source.runId, projectId: source.projectId, sourceSha256: contract.sourceSha256 } };
}
