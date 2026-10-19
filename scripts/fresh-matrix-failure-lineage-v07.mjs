/** Read-only lineage contract. No database, credential, network or executable imports. */
import { readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { isAuditedLateParent, lateResponseRetryProof } from "./fresh-matrix-late-response-v07.mjs";

export const FAILURE_LINEAGE_PROTOCOL = "fresh_r2_v3_natural_transport_failure_continuation_v1";
export const SECOND_FAILURE_LINEAGE_PROTOCOL = "fresh_r2_v3_second_natural_transport_failure_continuation_v1";
export const FOLLOWUP_FAILURE_LINEAGE_PROTOCOL = "fresh_r2_v3_explicit_followup_transport_failure_continuation_v1";
const ensure = (condition, code) => { if (!condition) throw Error(code); };
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const instant = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const safeRelative = value => typeof value === "string" && value.length > 0 && !path.isAbsolute(value) && !value.includes("\\") && !value.split("/").some(part => !part || [".",".."].includes(part));
/** Ordered immediate-parent-to-root ledger. A repeated execution is never ancestry. */
export function failureAncestry(snapshot) {
  const rows = [], seen = new Set();
  let current = snapshot;
  while (current) {
    const history = current.failureHistory;
    const row = { execution: current.options.execution, terminalSha256: current.terminalSha256, protocol: history?.protocol || null, continuationDepth: history ? history.continuationDepth || 1 : 0, reviewSha256: history?.reviewSha256 || null };
    ensure(!seen.has(row.execution) && hash(row.terminalSha256), "TERMINAL_FAILURE_ANCESTRY_CYCLE");
    seen.add(row.execution); rows.push(row);
    if (!history) break;
    ensure(current.failureOriginal && current.failureOriginal.options.execution === history.sourceExecution && current.failureOriginal.terminalSha256 === history.originalTerminalSha256, "TERMINAL_FAILURE_ANCESTRY_LINK_CHANGED");
    current = current.failureOriginal;
  }
  return rows;
}
export const ancestryDigest = rows => createHash("sha256").update(JSON.stringify(rows)).digest("hex");
export function assertFollowupTransportRetries(snapshot) {
  const starts = snapshot.calls.filter(row => row.type === "started").sort((a,b) => a.number-b.number).slice(-3);
  ensure(starts.length === 3 && starts.every(row => row.service === "model" && row.origin === "https://sytokens.cn" && row.path === "/v1/chat/completions" && row.modelRequest?.model === "gpt-6-luna" && typeof row.publicRequest?.body === "string" && hash(row.requestBodySha256) && row.requestBodySha256 === createHash("sha256").update(row.publicRequest.body).digest("hex") && row.requestBodySha256 === starts[0].requestBodySha256), "TERMINAL_FAILURE_FOLLOWUP_RETRY_REQUEST_CHANGED");
}
async function names(directory, exact, prefix = "") {
  await exact(directory); const result = [];
  for (const name of (await readdir(directory)).sort()) {
    const file = path.join(directory,name), info = await exact(file);
    if (info.isDirectory()) result.push(...await names(file,exact,prefix+name+"/"));
    else { ensure(info.isFile() && info.nlink === 1,"TERMINAL_FAILURE_RECORD_ALIAS"); result.push(prefix+name); }
  }
  return result;
}
/** Dependencies are the existing reader's checked file recorder and original-only reader. */
export async function readFailureLineage({ options, manifest, execution, metrics, saved, owner, arm, read, exact, inventory, readOriginal, summarizeOriginal }) {
  const second = execution.failureProtocol === SECOND_FAILURE_LINEAGE_PROTOCOL, followup = execution.failureProtocol === FOLLOWUP_FAILURE_LINEAGE_PROTOCOL, chained = second || followup;
  const protocol = followup ? FOLLOWUP_FAILURE_LINEAGE_PROTOCOL : second ? SECOND_FAILURE_LINEAGE_PROTOCOL : FAILURE_LINEAGE_PROTOCOL, rootName = options.caseId === "consumer" ? "resume-interruption-2026-10-05T01-46-39-609Z-763cf559" : "execution";
  const originalName = chained ? execution.sourceExecution : rootName;
  ensure(chained ? /^resume-failure-[\w-]+$/.test(originalName||"") && originalName !== options.execution && (followup ? Number.isSafeInteger(execution.continuationDepth) && execution.continuationDepth >= 3 : execution.continuationDepth === 2) && metrics.continuationDepth === execution.continuationDepth && hash(execution.parentFailureReviewSha256) && metrics.parentFailureReviewSha256 === execution.parentFailureReviewSha256 : !execution.continuationDepth && !metrics.continuationDepth && !execution.parentFailureReviewSha256 && !metrics.parentFailureReviewSha256, "TERMINAL_FAILURE_DEPTH_INVALID");
  ensure(options.batch === "fresh-comparison-20261004-r2" && options.engine === 3 && ["consumer","developer","specific","sparse"].includes(options.caseId) && execution.failureProtocol === protocol && metrics.failureProtocol === protocol && execution.sourceExecution === originalName && metrics.sourceExecution === originalName && hash(execution.failureReviewSha256) && metrics.failureReviewSha256 === execution.failureReviewSha256 && metrics.researchOrigin === "same_fresh_arm_natural_failure_continuation" && metrics.resumedHistory === true && execution.retryFailedSources === false && !execution.reviewSha256 && !metrics.reviewSha256 && !execution.interruptionProtocol, "TERMINAL_FAILURE_BINDING_INVALID");
  const relative = execution.failureReview;
  ensure(/^failure-reviews\/recovery-[\w-]+\/review\.json$/.test(relative || ""),"TERMINAL_FAILURE_REVIEW_PATH");
  const review = await read(relative), directory = path.posix.dirname(relative);
  ensure(inventory.find(i=>i.file===relative)?.sha256 === execution.failureReviewSha256 && review.kind === protocol && review.batch === options.batch && review.caseId === options.caseId && review.engine === 3 && review.owner === manifest.owner && review.armManifestSha256 === options.armSha256 && review.sourceSha256 === manifest.sourceSha256 && review.sourceExecution === originalName && review.terminalSha256 === execution.originalTerminalSha256 && hash(review.terminalSha256) && hash(review.databaseSha256) && hash(review.checkpointSha256) && review.revision === 1 && review.stage === "analyzing" && review.originalFailure === "Connection error." && review.originalTerminalOutcome === "naturally_failed_model_transport" && execution.originalTerminalOutcome === review.originalTerminalOutcome && metrics.originalTerminalOutcome === review.originalTerminalOutcome && same(review.resumeBody,{}) && review.retryFailedSources === false && review.databaseBackup === "database-before-resume.db" && review.freshResearch === false && review.freshOriginRetained === true && review.qualityAcceptance === false && review.humanAcceptance === false,"TERMINAL_FAILURE_REVIEW_CHANGED");
  const claim = await read(directory+"/execution-claimed.json"), recoveryOwner = await read(options.execution+"/released-recovery-lock/owner.json");
  ensure(claim.execution === options.execution && claim.reviewSha256 === execution.failureReviewSha256 && claim.originalFailurePreserved === true && instant(claim.at) && instant(review.preparedAt) && Date.parse(claim.at) >= Date.parse(review.preparedAt) && Date.parse(claim.at) <= Date.parse(execution.startedAt) && recoveryOwner.pid === owner.pid && recoveryOwner.reviewSha256 === execution.failureReviewSha256 && instant(recoveryOwner.acquiredAt) && Date.parse(recoveryOwner.acquiredAt) >= Date.parse(review.preparedAt) && Date.parse(recoveryOwner.acquiredAt) <= Date.parse(claim.at),"TERMINAL_FAILURE_CLAIM_OR_LOCK_CHANGED");
  const original = await readOriginal({ ...options, execution: originalName, terminalSha256: review.terminalSha256, failureParentOnly: second });
  if(second) ensure(original.failureHistory?.protocol === FAILURE_LINEAGE_PROTOCOL && original.failureHistory.sourceExecution === rootName && review.continuationDepth === 2 && review.parentFailureReviewSha256 === execution.parentFailureReviewSha256 && review.parentFailureReviewSha256 === original.failureHistory.reviewSha256 && review.rootTerminalSha256 === original.failureHistory.originalTerminalSha256, "TERMINAL_FAILURE_FIRST_PARENT_REQUIRED");
  else if (followup) {
    const parent = original.failureHistory, depth = execution.continuationDepth;
    ensure(parent?.protocol === (depth === 3 ? SECOND_FAILURE_LINEAGE_PROTOCOL : FOLLOWUP_FAILURE_LINEAGE_PROTOCOL) && parent.continuationDepth === depth - 1 && review.continuationDepth === depth && review.parentFailureReviewSha256 === execution.parentFailureReviewSha256 && review.parentFailureReviewSha256 === parent.reviewSha256 && review.rootTerminalSha256 === parent.rootTerminalSha256 && same(review.ancestry, failureAncestry(original)), "TERMINAL_FAILURE_FOLLOWUP_PARENT_REQUIRED");
    ensure(!review.ancestry.some(item => item.execution === options.execution) && execution.ancestrySha256 === review.ancestrySha256 && metrics.ancestrySha256 === review.ancestrySha256 && review.ancestrySha256 === ancestryDigest(review.ancestry), "TERMINAL_FAILURE_FOLLOWUP_ANCESTRY_CHANGED");
  } else ensure(!review.continuationDepth && !review.parentFailureReviewSha256 && !review.rootTerminalSha256 && !review.ancestorTrees, "TERMINAL_FAILURE_UNEXPECTED_CHAIN_METADATA");
  const prior = summarizeOriginal(original), old = original.saved.run;
  if (followup) assertFollowupTransportRetries(original);
  ensure(original.result.exitCode === 1 && original.metrics.status === "failed_not_accepted" && original.metrics.failure === "BASELINE_TERMINAL_OR_OPERATOR_ATTENTION" && old?.status === "failed" && old.current_stage === "analyzing" && old.error === "Connection error." && old.research?.revision === 1 && !old.research.evaluation && !old.research.snapshotId && !Object.values(old.research.artifacts || {}).some(Boolean) && review.originalClosedAt === original.result.closedAt && Date.parse(review.preparedAt) >= Date.parse(original.result.closedAt) && review.databaseSha256 === original.metrics.databaseSha256 && review.runId === old.id && review.projectId === old.project_id && review.updatedAt === old.updated_at && same(review.priorUsage,prior.usage),"TERMINAL_FAILURE_ORIGINAL_NOT_AUDITED_FAILURE");
  ensure(saved.run?.id === review.runId && saved.run.project_id === review.projectId && saved.run.engine_version === 3 && saved.run.objective === old.objective && saved.run.research?.revision === review.revision, "TERMINAL_FAILURE_RESULT_SCOPE_CHANGED");
  const starts = original.calls.filter(c=>c.type==="started").sort((a,b)=>a.number-b.number), last = starts.slice(-3);
  if(second&&isAuditedLateParent(original)) ensure(review.lateRetryProof&&same(review.lateRetryProof,lateResponseRetryProof(original,review.lateRetryProof.nativeUsageRows)),"TERMINAL_FAILURE_LATE_RETRY_PROOF_CHANGED");
  else ensure(!review.lateRetryProof&&last.length===3 && last.every(s=>s.service==="model" && original.calls.some(c=>c.number===s.number && c.type==="failed" && c.failure==="PUBLIC_TRANSPORT_FAILED" && c.receivedResponse===false) && !original.calls.some(c=>c.number===s.number && c.type==="finished")) && starts.every(s=>original.calls.filter(c=>c.number===s.number && c.type!=="started").length===1),"TERMINAL_FAILURE_ORIGINAL_TRANSPORT_RETRIES_CHANGED");
  const oldOwner=await read(originalName+"/released-executor-lock/owner.json"),oldChild=await read(originalName+"/released-executor-lock/child.json");
  ensure(same(review.registeredPids,[oldOwner.pid,oldChild.pid]),"TERMINAL_FAILURE_OLD_PID_BINDING_CHANGED");
  ensure(Array.isArray(review.terminalInputs) && same(review.terminalInputs,original.inventory),"TERMINAL_FAILURE_ORIGINAL_INVENTORY_CHANGED");
  for(const item of original.inventory){await read(item.file,path.resolve(arm,item.file),false);const bound=inventory.find(i=>i.file===item.file);ensure(bound?.sha256===item.sha256&&bound?.bytes===item.bytes,"TERMINAL_FAILURE_ANCESTRY_CHANGED");}
  const bindTree = async (relativeRoot, entries) => {
    ensure(Array.isArray(entries) && entries.length>0 && entries.every(i=>safeRelative(i.file)&&hash(i.sha256)&&Number.isSafeInteger(i.bytes)&&i.bytes>=0),"TERMINAL_FAILURE_HISTORY_SCHEMA");
    ensure(same((await names(path.join(arm,relativeRoot),exact)).sort(),entries.map(i=>i.file).sort()),"TERMINAL_FAILURE_HISTORY_FILES_CHANGED");
    for(const item of entries){const name=relativeRoot+"/"+item.file;await read(name,path.join(arm,name),false);const bound=inventory.find(i=>i.file===name);ensure(bound?.sha256===item.sha256&&bound?.bytes===item.bytes,"TERMINAL_FAILURE_HISTORY_BYTES_CHANGED");}
  };
  await bindTree(originalName,review.originals);
  if(chained){
    const expected=followup ? [...review.ancestry.slice(1).map(item=>item.execution),...(options.caseId==="consumer"?["execution"]:[])] : [rootName,...(options.caseId==="consumer"?["execution"]:[])];
    ensure(review.ancestorOriginals===null&&Array.isArray(review.ancestorTrees)&&same(review.ancestorTrees.map(t=>t.execution),expected),"TERMINAL_FAILURE_CHAIN_ANCESTOR_SCOPE");
    for(const tree of review.ancestorTrees)await bindTree(tree.execution,tree.files);
  } else if(options.caseId==="consumer") await bindTree("execution",review.ancestorOriginals); else ensure(review.ancestorOriginals===null,"TERMINAL_FAILURE_UNEXPECTED_ANCESTOR");
  const entries=Object.entries(review.recoveryHarnessHashes||{}), required=[...Object.keys(manifest.helperHashes||{}),"failed-arm-v07.worker.test.ts","failed-arm-v07.config.mjs","fresh-matrix-failure-resume-v07.mjs","fresh-matrix-terminal-summary-v07.mjs","fresh-matrix-interruption-v07.mjs",...(chained?["fresh-matrix-failure-chain-v07.mjs","fresh-matrix-failure-lineage-v07.mjs","fresh-matrix-late-response-v07.mjs"]:[]),...(followup?["fresh-matrix-failure-followup-v07.mjs"]:[])];
  ensure(required.length===new Set(required).size&&entries.length===required.length&&required.every(name=>entries.some(([n])=>n===name)),"TERMINAL_FAILURE_HELPERS_INCOMPLETE");
  ensure(review.workerDelta?.nativeSourceChanged===false&&review.workerDelta.originalSha256===manifest.helperHashes["baseline-arm-runner-v07.worker.test.ts"]&&review.workerDelta.derivedSha256===review.recoveryHarnessHashes["failed-arm-v07.worker.test.ts"]&&Array.isArray(review.workerDelta.substitutions)&&review.workerDelta.substitutions.length===(chained?13:11),"TERMINAL_FAILURE_DERIVATION_CHANGED");
  if(chained)ensure(review.recoveryHarnessHashes["fresh-matrix-failure-resume-v07.mjs"]==="ad138cc8ab104493ff531a3b8bf9ed87eb6a282bbf3ca8aae2db7d64e9b51fd8","TERMINAL_FAILURE_ORIGINAL_GUARD_CHANGED");
  if(followup)ensure(review.recoveryHarnessHashes["fresh-matrix-failure-chain-v07.mjs"]==="a15050a48aec66cf8e0c5c8a84e258f0ff126d660570d98516924151764d6374","TERMINAL_FAILURE_SECOND_GUARD_CHANGED");
  const helpers=[];
  for(const[name,digest]of entries){
    ensure(/^[\w.-]+$/.test(name)&&!name.includes("..")&&hash(digest),"TERMINAL_FAILURE_HELPER_PATH");
    if(Object.hasOwn(manifest.helperHashes,name))ensure(manifest.helperHashes[name]===digest,"TERMINAL_FAILURE_FROZEN_HELPER_CHANGED");
    const relativeFile=directory+"/harness/"+name;ensure((await exact(path.join(arm,relativeFile))).nlink===1,"TERMINAL_FAILURE_HELPER_ALIAS");await read(relativeFile,path.join(arm,relativeFile),false);ensure(inventory.find(i=>i.file===relativeFile)?.sha256===digest,"TERMINAL_FAILURE_HELPER_CHANGED");
    helpers.push({name,sha256:digest,scope:"natural_failure_continuation"});
  }
  return { original, helpers, history: { protocol, sourceExecution: originalName, ...(chained?{continuationDepth:execution.continuationDepth,parentFailureReviewSha256:review.parentFailureReviewSha256,rootTerminalSha256:review.rootTerminalSha256,priorFailureHistory:original.failureHistory}:{}), ...(followup?{ancestry:review.ancestry,ancestrySha256:review.ancestrySha256}:{}), ...(review.lateRetryProof?{lateRetryProof:review.lateRetryProof,nativeUsageProofBasis:"Hash-pinned closed-checkpoint inspection recorded in review; this reader does not reopen the database or backup."}:{}), originalTerminalOutcome: review.originalTerminalOutcome, originalTerminalSha256: review.terminalSha256, originalClosedAt: original.result.closedAt, reviewSha256: execution.failureReviewSha256, checkpointSha256: review.checkpointSha256, backupHashRecordedNotRehashed: review.databaseSha256, originalUsage: prior.usage, originalInterruptionHistory: original.interruptionHistory || null, originalCostUsd: null, usageNotAddedToThisExecution: true, resumedHistory: true, freshIndependentArm: false, originalEvidenceSnapshotNotReinterpreted: true } };
}
