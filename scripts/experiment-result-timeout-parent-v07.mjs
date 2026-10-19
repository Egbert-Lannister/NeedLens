/** Separate schema-5 parent for completed timeout continuations. Schemas 1-4 remain byte-identical. */
import { createHash } from "node:crypto";
import { TIMEOUT_KIND,timeoutRetryProof } from "./fresh-matrix-timeout-policy-v07.mjs";
import { readFile, realpath, lstat } from "node:fs/promises";
import { isDeepStrictEqual as same } from "node:util";
import path from "node:path";
import { ROOT, OWNER, ensure, fileHash, treeDigest, objectiveFor } from "./current-agent-acceptance-v07.mjs";
import { inspectCompletedDatabase } from "./correction-phase2-acceptance-v07.mjs";
import { readTerminal } from "./fresh-matrix-timeout-terminal-v07.mjs";
import { inspectFreshReview } from "./fresh-matrix-timeout-semantic-review-v07.mjs";
import { verifyV3Arm, verifyV3Runtime } from "./comparison-v3-runtime-v07.mjs";
import { FAILURE_LINEAGE_PROTOCOL, SECOND_FAILURE_LINEAGE_PROTOCOL, FOLLOWUP_FAILURE_LINEAGE_PROTOCOL, failureAncestry, ancestryDigest } from "./fresh-matrix-failure-lineage-v07.mjs";

export const TIMEOUT_EXPERIMENT_PARENT_KIND = "fresh_v3_sparse_explicit_timeout_experiment_parent_v1";
const HOME = "prisma/backups/verification/bench-v07", BATCH = "fresh-comparison-20261004-r2";
const ARM = "d8eff6b5522e5f7886f1ef7b1346583254f0708de1beee01578cd1efa8cc3709";
const SOURCE = "cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18";
const ROOT_TERMINAL = "f0593b2e10de054eff5adbe1a4868fdf0ec28f71c5ff64e88631a4ce5e092dd2";
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const executionName = value => /^resume-failure-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}$/.test(value || "");
const exactKeys = (value, keys) => value && same(Object.keys(value).sort(), [...keys].sort());
const parentKeys = ["schemaVersion","kind","batch","caseId","engine","execution","armSha256","terminalSha256","databaseSha256","sourceSha256","runtimeManifestSha256","verificationSealSha256","baseRevision","baseSnapshotId","failureRecovery"];
const recoveryKeys = ["protocol","sourceExecution","originalTerminalSha256","reviewSha256","checkpointSha256","continuationDepth","parentFailureReviewSha256","rootTerminalSha256","ancestry","ancestrySha256","timeoutProofSha256"];
const ancestryKeys = ["execution","terminalSha256","protocol","continuationDepth","reviewSha256"];
const protocolAllowed=(depth,protocol)=>depth===1?protocol===FAILURE_LINEAGE_PROTOCOL:depth===2?protocol===SECOND_FAILURE_LINEAGE_PROTOCOL:depth===3?protocol===FOLLOWUP_FAILURE_LINEAGE_PROTOCOL:[FOLLOWUP_FAILURE_LINEAGE_PROTOCOL,TIMEOUT_KIND].includes(protocol);
const proofHash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function validateTimeoutExperimentParent(value) {
  ensure(exactKeys(value,parentKeys) && value.schemaVersion === 5 && value.kind === TIMEOUT_EXPERIMENT_PARENT_KIND && value.batch === BATCH && value.caseId === "sparse" && value.engine === 3 && executionName(value.execution) && value.baseRevision === 1 && typeof value.baseSnapshotId === "string" && value.baseSnapshotId.trim(), "EXPERIMENT_TIMEOUT_EXPLICIT_PARENT_REQUIRED");
  ensure(["armSha256","terminalSha256","databaseSha256","sourceSha256","runtimeManifestSha256","verificationSealSha256"].every(k=>hash(value[k])) && value.armSha256 === ARM && value.sourceSha256 === SOURCE, "EXPERIMENT_TIMEOUT_FIXED_RUNTIME_PINS_REQUIRED");
  const recovery=value.failureRecovery, depth=recovery?.continuationDepth;
  ensure(exactKeys(recovery,recoveryKeys) && recovery.protocol === TIMEOUT_KIND && Number.isSafeInteger(depth) && depth >= 4 && ["originalTerminalSha256","reviewSha256","checkpointSha256","parentFailureReviewSha256","rootTerminalSha256","ancestrySha256","timeoutProofSha256"].every(k=>hash(recovery[k])) && recovery.rootTerminalSha256 === ROOT_TERMINAL && Array.isArray(recovery.ancestry) && recovery.ancestry.length === depth, "EXPERIMENT_TIMEOUT_LINEAGE_PINS_REQUIRED");
  const seen=new Set([value.execution]);
  for(const [index,row] of recovery.ancestry.entries()){
    const expectedDepth=depth-index-1;
    ensure(exactKeys(row,ancestryKeys) && typeof row.execution === "string" && !seen.has(row.execution) && hash(row.terminalSha256) && row.continuationDepth === expectedDepth, "EXPERIMENT_TIMEOUT_CYCLE_OR_DEPTH");
    seen.add(row.execution);
    if(expectedDepth===0)ensure(row.execution==="execution" && row.terminalSha256===ROOT_TERMINAL && row.protocol===null && row.reviewSha256===null,"EXPERIMENT_TIMEOUT_ROOT_CHANGED");
    else ensure(executionName(row.execution) && protocolAllowed(expectedDepth,row.protocol) && hash(row.reviewSha256),"EXPERIMENT_TIMEOUT_ANCESTOR_PROTOCOL_CHANGED");
  }
  const immediate=recovery.ancestry[0];
  ensure(recovery.sourceExecution===immediate.execution && recovery.originalTerminalSha256===immediate.terminalSha256 && recovery.parentFailureReviewSha256===immediate.reviewSha256 && recovery.ancestrySha256===ancestryDigest(recovery.ancestry),"EXPERIMENT_TIMEOUT_ANCESTRY_PIN_MISMATCH");
  return value;
}

export function assertTimeoutExperimentBinding(contract,snapshot,source,databaseSha256) {
  validateTimeoutExperimentParent(contract);
  const recovery=contract.failureRecovery,history=snapshot.failureHistory;
  ensure(history?.timeoutProof&&typeof history.timeoutProof==="object","EXPERIMENT_TIMEOUT_RETRY_PROOF_REQUIRED");
  ensure(snapshot.options?.batch===contract.batch && snapshot.options.caseId==="sparse" && snapshot.options.engine===3 && snapshot.options.execution===contract.execution && snapshot.options.armSha256===contract.armSha256 && snapshot.terminalSha256===contract.terminalSha256,"EXPERIMENT_TIMEOUT_TERMINAL_IDENTITY_CHANGED");
  ensure(snapshot.execution?.mode==="same_fresh_arm_natural_failure_continuation" && snapshot.execution.failureProtocol===TIMEOUT_KIND && snapshot.execution.continuationDepth===recovery.continuationDepth && snapshot.execution.ancestrySha256===recovery.ancestrySha256 && history && same(Object.fromEntries(recoveryKeys.map(k=>[k,k==="timeoutProofSha256"?proofHash(history.timeoutProof):history[k]])),recovery),"EXPERIMENT_TIMEOUT_LINEAGE_BINDING_CHANGED");
  ensure(same(failureAncestry(snapshot.failureOriginal),recovery.ancestry),"EXPERIMENT_TIMEOUT_ANCESTRY_CHANGED");
  let current=snapshot;
  for(let depth=recovery.continuationDepth;depth>0;depth--){
    const h=current.failureHistory,previous=current.failureOriginal;
    ensure(h && protocolAllowed(depth,h.protocol) && (depth===1?!h.continuationDepth:h.continuationDepth===depth) && h.originalTerminalOutcome===(h.protocol===TIMEOUT_KIND?"naturally_failed_model_timeout":"naturally_failed_model_transport") && h.resumedHistory===true && h.freshIndependentArm===false && h.usageNotAddedToThisExecution===true && !h.lateRetryProof && !h.originalInterruptionHistory && !current.interruptionHistory,"EXPERIMENT_TIMEOUT_ANCESTOR_SEMANTICS_CHANGED");
    ensure(previous && previous.options.execution===h.sourceExecution && previous.terminalSha256===h.originalTerminalSha256 && previous.result.exitCode===1 && previous.result.signal===null && !previous.result.spawnFailure && previous.metrics.status==="failed_not_accepted" && previous.metrics.failure==="BASELINE_TERMINAL_OR_OPERATOR_ATTENTION" && previous.saved.run?.status==="failed" && previous.saved.run.current_stage==="analyzing" && previous.saved.run.error===(h.protocol===TIMEOUT_KIND?"Request timed out.":"Connection error.") && previous.saved.run.research?.revision===1 && !previous.saved.run.research.evaluation && !previous.saved.run.research.snapshotId && !Object.values(previous.saved.run.research.artifacts||{}).some(Boolean),"EXPERIMENT_TIMEOUT_ANCESTOR_NOT_NATURAL_TRANSPORT_FAILURE");
    if(h.protocol===TIMEOUT_KIND)ensure(h.timeoutProof && same(h.timeoutProof,timeoutRetryProof(previous,h.timeoutProof.nativeUsageRows)),"EXPERIMENT_TIMEOUT_RETRY_PROOF_CHANGED");
    else ensure(!h.timeoutProof,"EXPERIMENT_TIMEOUT_UNREGISTERED_RETRY_PROOF");
    if(h.protocol===FOLLOWUP_FAILURE_LINEAGE_PROTOCOL)ensure(previous.failureHistory?.protocol===(depth===3?SECOND_FAILURE_LINEAGE_PROTOCOL:FOLLOWUP_FAILURE_LINEAGE_PROTOCOL),"EXPERIMENT_TIMEOUT_OLD_FOLLOWUP_TRANSITION_CHANGED");
    if(depth>1)ensure(same(h.priorFailureHistory,previous.failureHistory) && h.parentFailureReviewSha256===previous.failureHistory?.reviewSha256 && h.rootTerminalSha256===ROOT_TERMINAL,"EXPERIMENT_TIMEOUT_PRIOR_HISTORY_CHANGED");
    else ensure(h.sourceExecution==="execution" && h.originalTerminalSha256===ROOT_TERMINAL && !h.priorFailureHistory && !previous.failureHistory && !previous.interruptionHistory,"EXPERIMENT_TIMEOUT_ROOT_CHANGED");
    current=previous;
  }
  ensure(snapshot.result.exitCode===0 && snapshot.result.signal===null && !snapshot.result.spawnFailure && snapshot.metrics.status==="completed_pending_independent_review" && snapshot.saved.run?.status==="completed" && snapshot.saved.run.engine_version===3 && snapshot.manifest.owner===OWNER && snapshot.manifest.caseId==="sparse" && snapshot.manifest.engine===3 && snapshot.manifest.objective===objectiveFor("sparse"),"EXPERIMENT_TIMEOUT_NATURAL_COMPLETION_REQUIRED");
  ensure(snapshot.manifest.sourceSha256===contract.sourceSha256 && snapshot.manifest.runtimeManifestSha256===contract.runtimeManifestSha256 && snapshot.manifest.verificationSealSha256===contract.verificationSealSha256 && snapshot.metrics.databaseSha256===databaseSha256 && contract.databaseSha256===databaseSha256 && contract.baseRevision===source.revision && contract.baseSnapshotId===source.snapshotId,"EXPERIMENT_TIMEOUT_RUNTIME_OR_DATABASE_PIN_MISMATCH");
  ensure(source.caseId==="sparse" && source.originalSnapshot?.id===source.snapshotId && source.originalSnapshot.revision===source.revision && ["rowSha256","reportSha256","artifactsSha256"].every(k=>hash(source.originalSnapshot[k])),"EXPERIMENT_TIMEOUT_CONFIRMED_SNAPSHOT_BINDING_REQUIRED");
  const run=snapshot.saved.run;
  ensure(run.objective===objectiveFor("sparse") && run.id===source.runId && run.project_id===source.projectId && run.research.revision===source.revision && run.research.snapshotId===source.snapshotId && same(run.research.plan,source.plan) && run.research.evidence.length===source.evidence.length && source.evidence.every(row=>{const e=run.research.evidence.find(e=>e.id===row.id),data=JSON.parse(row.data);return e && e.sourceId===row.sourceId && e.url===row.url && e.contentHash===row.contentHash && e.text===data.text && same(e.hypothesisIds,row.hypothesisIds);}),"EXPERIMENT_TIMEOUT_DATABASE_DIFFERS_FROM_TERMINAL");
}

/** Strict read-only seal; no credentials, dispatch, preparation or database mutation. */
export async function sealedTimeoutExperimentParent(contract,{root=ROOT}={}) {
  validateTimeoutExperimentParent(contract);
  const options={mode:"summarize",batch:contract.batch,caseId:"sparse",engine:3,execution:contract.execution,armSha256:contract.armSha256,terminalSha256:contract.terminalSha256};
  const snapshot=await readTerminal(options,{root});
  ensure(snapshot.result.exitCode===0 && snapshot.saved.run?.status==="completed","EXPERIMENT_TIMEOUT_NATURAL_COMPLETION_REQUIRED");
  const publicProof=await inspectFreshReview(options,{root});
  const folder=path.join(root,HOME,contract.batch),arm=path.join(folder,"sparse-engine3"),database=path.join(arm,"research.db"),runtimePath=path.join(folder,"v3-runtime");
  await verifyV3Arm(snapshot.manifest,arm);
  const runtime=await verifyV3Runtime(runtimePath,contract.runtimeManifestSha256,contract.verificationSealSha256);
  const info=await lstat(database);ensure(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&(await realpath(database)).toLowerCase()===database.toLowerCase(),"EXPERIMENT_TIMEOUT_DATABASE_ALIAS_FORBIDDEN");
  for(const suffix of ["-wal","-shm","-journal"]){const present=await lstat(database+suffix).then(()=>true,e=>{if(e.code==="ENOENT")return false;throw e;});ensure(!present,"EXPERIMENT_TIMEOUT_CLOSED_DATABASE_REQUIRED");}
  const bytes=await readFile(database);ensure(bytes[18]===1&&bytes[19]===1,"EXPERIMENT_TIMEOUT_ROLLBACK_DATABASE_REQUIRED");
  const source=inspectCompletedDatabase(database,"sparse"),databaseSha256=await fileHash(database);
  assertTimeoutExperimentBinding(contract,snapshot,source,databaseSha256);
  ensure(runtime.source===snapshot.manifest.baselinePath&&runtime.manifest.sourceSha256===contract.sourceSha256,"EXPERIMENT_TIMEOUT_SOURCE_RUNTIME_MISMATCH");
  const parentArmTreeSha256=await treeDigest(folder,"sparse-engine3");
  await readTerminal(options,{root});ensure(await fileHash(database)===databaseSha256,"EXPERIMENT_TIMEOUT_PARENT_CHANGED_DURING_READ");
  return {folder,arm,database,databaseSha256,source,runtimeRoot:runtime.source,runtimeManifest:runtime.manifest,publicProof,parentArmTreeSha256,manifest:snapshot.manifest,identity:{caseId:"sparse",runId:source.runId,projectId:source.projectId,sourceSha256:contract.sourceSha256}};
}
