/** Unified terminal registry. Old lineage validators stay frozen; all adapters share one checked blob DAG. */
import {lstat,readdir} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readFailureLineage as legacyLineage,FAILURE_LINEAGE_PROTOCOL,SECOND_FAILURE_LINEAGE_PROTOCOL,FOLLOWUP_FAILURE_LINEAGE_PROTOCOL} from "./fresh-matrix-failure-lineage-v07.mjs";
import {readFailureLineage as timeoutLineage} from "./fresh-matrix-timeout-lineage-v07.mjs";
import {TIMEOUT_KIND} from "./fresh-matrix-timeout-policy-v07.mjs";
import {summarizeTerminal} from "./fresh-matrix-terminal-summary-v07.mjs";
import {createRecoveryDAG,digest} from "./research-recovery-dag-v07.mjs";
import {RECOVERY_PROTOCOL,TERMINAL_PROTOCOL,EVIDENCE_PROTOCOL,assertRecoveryEnvelope,classifyRecoveryFailure} from "./research-recovery-contract-v07.mjs";
import {verifyPublicProvenance} from "./fresh-matrix-semantic-review-v07.mjs";
import {publicMetadata,publicUrl} from "./fresh-matrix-semantic-contract-v07.mjs";
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),HOME="prisma/backups/verification/bench-v07",CASES=["consumer","developer","specific","sparse"];
const hash=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s),ensure=(ok,code)=>{if(!ok)throw Error(code);},same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),timestamp=s=>typeof s==="string"&&Number.isFinite(Date.parse(s));
const processAlive=pid=>{ensure(Number.isSafeInteger(pid)&&pid>0,"RECOVERY_PID_REQUIRED");try{process.kill(pid,0);return true;}catch(e){return e.code!=="ESRCH";}};
const executionName=s=>s==="execution"||/^resume-(?:plan|interruption|failure)-[\w-]+$/.test(s||"");
const absent=async file=>lstat(file).then(()=>false,e=>{if(e.code==="ENOENT")return true;throw e;});
const adapters=new Map([[FAILURE_LINEAGE_PROTOCOL,{id:"legacy_first",readLineage:legacyLineage}],[SECOND_FAILURE_LINEAGE_PROTOCOL,{id:"legacy_second",readLineage:legacyLineage}],[FOLLOWUP_FAILURE_LINEAGE_PROTOCOL,{id:"legacy_followup",readLineage:legacyLineage}],[TIMEOUT_KIND,{id:"legacy_timeout",readLineage:timeoutLineage}],[RECOVERY_PROTOCOL,{id:"recovery_envelope",readLineage:readEnvelopeLineage}]]);
export const adapterRegistry=Object.freeze([...adapters].map(([protocol,{id}])=>Object.freeze({protocol,id,readOnly:true})));
function adapterFor(protocol){const adapter=adapters.get(protocol);ensure(adapter,"RECOVERY_UNREGISTERED_PROTOCOL");return adapter;}
async function readCached(options,context){const arm=path.join(context.root,HOME,options.batch,`${options.caseId}-engine${options.engine}`);ensure(!context.ancestry?.includes(options.execution),"RECOVERY_ANCESTRY_CYCLE");const snapshot=await context.dag.node(arm+"/"+options.execution,()=>readNode(options,context));ensure(snapshot.options.armSha256===options.armSha256&&(!options.terminalSha256||snapshot.terminalSha256===options.terminalSha256),"RECOVERY_CACHED_IDENTITY_MISMATCH");return snapshot;}
async function readNode(options,{root,alive,dag,ancestry=[]}) {
  const exact=dag.exact;
  ensure(Array.isArray(ancestry) && !ancestry.includes(options.execution), "TERMINAL_FAILURE_ANCESTRY_CYCLE");
  const arm = path.join(root, HOME, options.batch, `${options.caseId}-engine${options.engine}`), output = path.join(arm, options.execution);
  ensure(executionName(options.execution) && CASES.includes(options.caseId) && [1, 2, 3].includes(options.engine) && /^fresh-comparison-\d{8}-r[1-9]\d*$/.test(options.batch), "TERMINAL_SCOPE_REQUIRED");
  await exact(arm); await exact(output); ensure(await absent(path.join(arm, ".active-execution")), "TERMINAL_EXECUTION_STILL_ACTIVE");
  const files = [];
  async function read(relative, absolute = path.join(arm, relative), parseJson = true, raw = false) {
    const s = await exact(absolute); ensure(s.isFile() && s.size <= 64 * 1024 * 1024, "TERMINAL_JSON_FILE_LIMIT");
    const captured=await dag.blob(absolute),bytes=captured.bytes,entry={file:relative,sha256:captured.sha256,bytes:bytes.length};
    const prior = files.find(item => item.file === relative);
    ensure(!prior || same(prior,entry), "TERMINAL_INPUT_CHANGED_DURING_READ");
    if (!prior) files.push(entry);
    return parseJson ? JSON.parse(bytes.toString("utf8")) : raw ? bytes : undefined;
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
  let interruptionHistory;const interruptionCalls=[];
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
      const value=await read("execution/" + item.file); ensure(files.at(-1).sha256 === item.sha256 && files.at(-1).bytes === item.bytes, "TERMINAL_INTERRUPTION_OLD_RECORD_CHANGED");
      if(/^calls\//.test(item.file))interruptionCalls.push({...value,receiptExecution:"execution"});
    }
    for (const item of review.originals.executorLock) {
      ensure(["owner.json", "child.json"].includes(item.file) && hash(item.sha256), "TERMINAL_INTERRUPTION_OLD_LOCK_PATH");
      await read(directory + "/abandoned-executor-lock/" + item.file); ensure(files.at(-1).sha256 === item.sha256 && files.at(-1).bytes === item.bytes, "TERMINAL_INTERRUPTION_OLD_LOCK_CHANGED");
    }
    for (const name of ["metrics.json", "run.json", "process-result.json", "released-executor-lock"]) ensure(await absent(path.join(arm, "execution", name)), "TERMINAL_INTERRUPTION_ORIGINAL_TERMINAL_FABRICATED");
    const observation = await read(directory + "/interruption-observed.json");
    ensure(observation.reviewSha256 === execution.interruptionReviewSha256 && observation.checkpointSha256 === review.checkpointSha256 && observation.processExitCode === null && observation.processExitSignal === null && observation.priorRequestsMayHaveIncurredUnknownCost === true, "TERMINAL_INTERRUPTION_OBSERVATION_INVALID");
    interruptionHistory = { sourceExecution: "execution", sourceTerminalOutcome: review.originalTerminalOutcome, originalRequestStarts: review.physicalRequestStarts, originalFinishedReceipts: review.finishedReceipts, originalFailedReceipts: review.failedReceipts, originalUnknownStartedRequestFiles: review.unknownStartedRequestFiles, originalCostUsd: null, usageNotAddedToThisExecution: true, checkpointSha256: review.checkpointSha256, reviewSha256: execution.interruptionReviewSha256, backupHashRecordedNotRehashed: review.databaseSha256 };
    const starts=interruptionCalls.filter(c=>c.type==="started").sort((a,b)=>a.number-b.number);
    ensure(starts.length===review.physicalRequestStarts&&interruptionCalls.filter(c=>c.type==="finished").length===review.finishedReceipts&&interruptionCalls.filter(c=>c.type==="failed").length===review.failedReceipts,"RECOVERY_INTERRUPTED_RECEIPT_COUNTS");
    for(const [i,start]of starts.entries()){
      const ends=interruptionCalls.filter(c=>c.number===start.number&&c.type!=="started");ensure(start.number===i+1&&timestamp(start.startedAt)&&ends.length<=1,"RECOVERY_INTERRUPTED_RECEIPT_IDENTITY");
      for(const end of ends){ensure(["service","origin","path","method","startedAt"].every(k=>same(end[k],start[k]))&&timestamp(end.endedAt)&&Date.parse(end.endedAt)>=Date.parse(start.startedAt),"RECOVERY_INTERRUPTED_RECEIPT_PAIR");if(end.type==="finished"){const bytes=end.rawResponseEncoding==="utf8"&&typeof end.rawResponse==="string"?Buffer.from(end.rawResponse):end.rawResponseEncoding==="base64"&&typeof end.rawResponseBase64==="string"?Buffer.from(end.rawResponseBase64,"base64"):null;ensure(bytes&&bytes.length===end.responseBytes&&digest(bytes)===end.responseSha256&&Number.isInteger(end.httpStatus)&&end.httpStatus>=100&&end.httpStatus<=599,"RECOVERY_INTERRUPTED_RESPONSE_HASH");}}
    }
    ensure(interruptionCalls.every(c=>starts.some(s=>s.number===c.number)),"RECOVERY_INTERRUPTED_ORPHAN_RESPONSE");
  }
  const failureLineage = failureContinuation ? await adapterFor(execution.failureProtocol).readLineage({ options, manifest, execution, metrics, saved, owner, arm, read, exact, inventory: files, readOriginal: original => readCached(original,{root,alive,dag,ancestry:[...ancestry,options.execution]}), summarizeOriginal: summarizeTerminal }) : undefined;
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
  dag.assertAtSeal(async()=>{ensure(await absent(path.join(arm,".active-execution"))&&!alive(owner.pid)&&!alive(child.pid),"RECOVERY_EXECUTOR_CHANGED_DURING_READ");});
  return { options, manifest, plan, execution, metrics, saved, result, calls, inventory, terminalSha256, interruptionHistory, interruptionCalls, failureHistory: failureLineage?.history, failureOriginal: failureLineage?.original, failureHelpers: failureLineage?.helpers };
}

async function readEnvelopeLineage({options,manifest,execution,metrics,saved,owner,arm,read,exact,inventory,readOriginal,summarizeOriginal}){
  ensure(execution.failureProtocol===RECOVERY_PROTOCOL&&metrics.failureProtocol===RECOVERY_PROTOCOL&&metrics.sourceExecution===execution.sourceExecution&&metrics.failureReviewSha256===execution.failureReviewSha256&&hash(execution.failureReviewSha256)&&metrics.continuationDepth===execution.continuationDepth&&Number.isSafeInteger(execution.continuationDepth)&&execution.continuationDepth>0&&metrics.resumedHistory===true&&metrics.researchOrigin==="same_fresh_arm_natural_failure_continuation"&&execution.retryFailedSources===false,"RECOVERY_EXECUTION_BINDING");
  const relative=execution.failureReview;ensure(/^failure-reviews\/recovery-[\w-]+\/review\.json$/.test(relative||""),"RECOVERY_REVIEW_PATH");const review=await read(relative),directory=path.posix.dirname(relative),e=assertRecoveryEnvelope(review.envelope);
  ensure(inventory.find(i=>i.file===relative)?.sha256===execution.failureReviewSha256&&review.kind===RECOVERY_PROTOCOL&&review.scopeSha256===digest(JSON.stringify(e.scope))&&review.sourceExecution===e.parent.execution&&execution.sourceExecution===e.parent.execution&&execution.originalTerminalSha256===e.parent.terminalSha256&&review.generation===e.generation&&execution.continuationDepth===e.generation&&execution.ancestrySha256===e.ancestrySha256&&metrics.ancestrySha256===e.ancestrySha256&&e.scope.batch===options.batch&&e.scope.caseId===options.caseId&&e.scope.engine===options.engine&&e.scope.armSha256===options.armSha256&&e.scope.sourceSha256===manifest.sourceSha256&&e.scope.owner===manifest.owner&&review.databaseSha256===e.databaseSha256&&review.originalTerminalOutcome==="naturally_failed_native_transport"&&execution.originalTerminalOutcome===review.originalTerminalOutcome&&metrics.originalTerminalOutcome===review.originalTerminalOutcome,"RECOVERY_REVIEW_BINDING");
  const claim=await read(directory+"/execution-claimed.json"),lock=await read(options.execution+"/released-recovery-lock/owner.json");ensure(claim.execution===options.execution&&claim.reviewSha256===execution.failureReviewSha256&&claim.originalFailurePreserved===true&&lock.pid===owner.pid&&lock.reviewSha256===execution.failureReviewSha256&&timestamp(review.preparedAt)&&timestamp(claim.at)&&timestamp(lock.acquiredAt)&&Date.parse(lock.acquiredAt)>=Date.parse(review.preparedAt)&&Date.parse(claim.at)>=Date.parse(lock.acquiredAt)&&Date.parse(execution.startedAt)>=Date.parse(claim.at),"RECOVERY_CLAIM_BINDING");
  const original=await readOriginal({...options,execution:e.parent.execution,terminalSha256:e.parent.terminalSha256}),ancestry=terminalAncestry(original),classification=classifyRecoveryFailure(original,e.failure.nativeUsageRows);
  ensure(same(ancestry,e.ancestry)&&same(classification,e.failure)&&e.publicEvidenceManifestSha256===digest(JSON.stringify(publicEvidenceManifest(original)))&&original.metrics.databaseSha256===e.databaseSha256&&same(review.priorUsage,summarizeOriginal(original).usage)&&review.originalClosedAt===original.result.closedAt&&Date.parse(review.preparedAt)>=Date.parse(original.result.closedAt),"RECOVERY_PARENT_PROOF_CHANGED");
  const old=original.saved.run;ensure(old.id===e.scope.runId&&old.project_id===e.scope.projectId&&old.research.revision===e.scope.revision&&digest(old.objective)===e.scope.objectiveSha256&&digest(JSON.stringify(old.research.plan))===e.scope.planSha256&&digest(JSON.stringify(original.execution.accessProfile))===e.scope.accessProfileSha256&&saved.run?.id===old.id&&saved.run.project_id===old.project_id&&saved.run.objective===old.objective&&saved.run.engine_version===3&&saved.run.research?.revision===1,"RECOVERY_RESULT_SCOPE_CHANGED");
  ensure(same(review.terminalInputs,original.inventory),"RECOVERY_PARENT_INVENTORY_CHANGED");for(const item of original.inventory){await read(item.file,path.resolve(arm,item.file),false);const bound=inventory.find(i=>i.file===item.file);ensure(bound?.sha256===item.sha256&&bound.bytes===item.bytes,"RECOVERY_PARENT_BYTES_CHANGED");}
  const expected=[...ancestry.map(r=>r.execution),...(options.caseId==="consumer"?["execution"]:[])];ensure(Array.isArray(review.originalTrees)&&same(review.originalTrees.map(t=>t.execution),[...new Set(expected)]),"RECOVERY_ORIGINAL_TREE_SCOPE");
  const list=async(folder,prefix="")=>{await exact(folder);const rows=[];for(const name of (await readdir(folder)).sort()){const file=path.join(folder,name),s=await exact(file);if(s.isDirectory())rows.push(...await list(file,prefix+name+"/"));else rows.push(prefix+name);}return rows;};
  for(const tree of review.originalTrees){ensure(Array.isArray(tree.files)&&same(await list(path.join(arm,tree.execution)),tree.files.map(i=>i.file)),"RECOVERY_ORIGINAL_FILES_CHANGED");for(const item of tree.files){ensure(typeof item.file==="string"&&!path.isAbsolute(item.file)&&!item.file.includes("\\")&&!item.file.split("/").some(s=>!s||s===".."||s===".")&&hash(item.sha256),"RECOVERY_ORIGINAL_FILE_PATH");const name=tree.execution+"/"+item.file;await read(name,path.join(arm,name),false);const found=inventory.find(i=>i.file===name);ensure(found?.sha256===item.sha256&&found.bytes===item.bytes,"RECOVERY_ORIGINAL_BYTES_CHANGED");}}
  const helpers=[];ensure(review.workerDelta?.nativeSourceChanged===false&&review.workerDelta.originalSha256===manifest.helperHashes["baseline-arm-runner-v07.worker.test.ts"]&&review.workerDelta.derivedSha256===review.recoveryHarnessHashes?.["recovery-arm-v07.worker.test.ts"]&&review.workerDelta.substitutions?.length===13,"RECOVERY_WORKER_DELTA_CHANGED");
  for(const [name,sha256]of Object.entries(review.recoveryHarnessHashes||{})){ensure(/^[\w.-]+$/.test(name)&&!name.includes("..")&&hash(sha256),"RECOVERY_HARNESS_PATH");if(Object.hasOwn(manifest.helperHashes,name))ensure(manifest.helperHashes[name]===sha256,"RECOVERY_BASELINE_HELPER_CHANGED");const file=directory+"/harness/"+name;await read(file,path.join(arm,file),false);ensure(inventory.find(i=>i.file===file)?.sha256===sha256,"RECOVERY_HARNESS_CHANGED");helpers.push({name,sha256,scope:"unified_recovery"});}
  ensure([...Object.keys(manifest.helperHashes),"recovery-arm-v07.worker.test.ts","recovery-arm-v07.config.mjs","research-recovery-v07.mjs","research-recovery-contract-v07.mjs","research-recovery-dag-v07.mjs","research-recovery-terminal-v07.mjs"].every(name=>helpers.some(h=>h.name===name)),"RECOVERY_SUPPORT_MISSING");
  const visited=new Set();async function closure(name){if(visited.has(name))return;visited.add(name);ensure(helpers.some(h=>h.name===name),"RECOVERY_IMPORT_CLOSURE_MISSING");const file=directory+"/harness/"+name,text=(await read(file,path.join(arm,file),false,true)).toString();for(const m of text.matchAll(/(?:from\s*|import\s*)["']\.\/([^"']+\.mjs)["']/g)){ensure(/^[\w.-]+\.mjs$/.test(m[1])&&!m[1].includes(".."),"RECOVERY_IMPORT_CLOSURE_PATH");await closure(m[1]);}}await closure("research-recovery-v07.mjs");
  return {original,helpers,history:{protocol:RECOVERY_PROTOCOL,sourceExecution:e.parent.execution,originalTerminalSha256:e.parent.terminalSha256,originalTerminalOutcome:review.originalTerminalOutcome,originalClosedAt:original.result.closedAt,reviewSha256:execution.failureReviewSha256,checkpointSha256:review.checkpointSha256,continuationDepth:e.generation,parentFailureReviewSha256:original.failureHistory?.reviewSha256||null,rootTerminalSha256:ancestry.at(-1).terminalSha256,priorFailureHistory:original.failureHistory||null,ancestry:e.ancestry,ancestrySha256:e.ancestrySha256,classification:e.failure,originalUsage:review.priorUsage,originalCostUsd:null,usageNotAddedToThisExecution:true,resumedHistory:true,freshIndependentArm:false,originalEvidenceSnapshotNotReinterpreted:true}};
}

export function terminalAncestry(snapshot){const rows=[],seen=new Set();let current=snapshot;while(current){ensure(!seen.has(current.options.execution),"RECOVERY_ANCESTRY_CYCLE");seen.add(current.options.execution);const h=current.failureHistory;rows.push({execution:current.options.execution,terminalSha256:current.terminalSha256,generation:h?(h.continuationDepth||1):0,protocol:h?.protocol||null,reviewSha256:h?.reviewSha256||null});if(!h)break;ensure(current.failureOriginal&&current.failureOriginal.terminalSha256===h.originalTerminalSha256&&current.failureOriginal.options.execution===h.sourceExecution,"RECOVERY_ANCESTRY_LINK_CHANGED");current=current.failureOriginal;}return rows;}
export function publicEvidenceManifest(snapshot){
  const material=(snapshot.saved.run?.research?.evidence||[]).map(e=>{const metadata=typeof e.metadata==="string"?JSON.parse(e.metadata):e.metadata;ensure(publicMetadata(metadata)&&publicUrl(e.url)&&!["manual","survey","interview","private_import"].includes(e.kind)&&!/private|interview|upload|manual/i.test(e.method||""),"RECOVERY_PRIVATE_EVIDENCE_REFUSED");return {id:e.id,url:e.url,textSha256:digest(e.text||""),sourceId:e.sourceId,language:e.language||null,market:e.market||null};});
  const inherited=[];let current=snapshot.failureOriginal;while(current){inherited.unshift(...current.calls.map(c=>({...c,receiptExecution:current.options.execution})));current=current.failureOriginal;}
  // Consumer's very first process interruption predates a natural-close node.
  let base=snapshot;while(base.failureOriginal)base=base.failureOriginal;
  if(base.interruptionHistory)for(const c of base.interruptionCalls||[])inherited.unshift(c);
  const proof=verifyPublicProvenance(snapshot,{materials:material},inherited);
  return {protocol:EVIDENCE_PROTOCOL,identity:{batch:snapshot.options.batch,caseId:snapshot.options.caseId,engine:snapshot.options.engine,execution:snapshot.options.execution,terminalSha256:snapshot.terminalSha256},materials:material,provenance:proof,qualityAcceptance:false,sourceAuthenticity:"not_inferred_from_transport",costUsd:null};
}
export async function readSealedTerminal(options,{root=ROOT,alive=processAlive,dag,seal=true}={}){
  const boundary=path.join(root,HOME,options.batch),context=dag||createRecoveryDAG({boundary});
  const snapshot=await readCached(options,{root,alive,dag:context,ancestry:[]}),summary=summarizeTerminal(snapshot),ancestry=terminalAncestry(snapshot),evidence=publicEvidenceManifest(snapshot);
  const diagnostics=seal?await context.seal():null;
  return {protocol:TERMINAL_PROTOCOL,snapshot,summary,ancestry,publicEvidenceManifest:evidence,publicEvidenceManifestSha256:digest(JSON.stringify(evidence)),diagnostics,readOnly:true,databaseRead:false,networkCalls:0};
}
