/** Generic source-transition continuation for a versioned acceptance runtime.
 * Preparation is offline. Launch is explicit and never rewrites the parent.
 * Production controlResearch/model-recovery own state, retries and permissions. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,copyFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {inspectInterruption,inspectInterruptedProcess,INTERRUPTION_EXECUTION,INTERRUPTION_TERMINAL,HASH,exists,scoped} from './research-acceptance-interruption-contract-v07.mjs';
import {prepareRuntime,readRuntimeCredentials,launchDescriptor} from './research-acceptance-runtime-v07.mjs';
import {inspectRuntime,inventory,fileHash,sha,json,exact,regular,HARNESS_FILES,OWNER,CASES,TARGET,WORKER,PRELOAD,TRANSPORT_ADAPTER} from './research-acceptance-runtime-contract-v07.mjs';
import {completedArtifacts,requestClosure,classifyRuntimeTerminal,terminalInventory} from './research-acceptance-runtime-execution-v07.mjs';
import {claimArm,safeFailure} from './current-agent-acceptance-v07.mjs';
export const SOURCE_TRANSITION_PROTOCOL='versioned_acceptance_source_transition_v2';
export function assertExactInterruptionProjection(projection){
  assert(projection.protocol==='reviewed-source-transition-v2'&&projection.exactPriorWork===true&&projection.registration?.protocol==='exact-inflight-work-v1'&&projection.registration?.status==='ready'&&projection.registrationReplayIdempotent===true&&projection.resumePreservesExactRequest===true,'INTERRUPTION_EXACT_WORK_PROTOCOL_REQUIRED');
  assert(Array.isArray(projection.sourceTaskKeys)&&projection.sourceTaskKeys.length>0&&new Set(projection.sourceTaskKeys).size===projection.sourceTaskKeys.length&&exact(projection.sourceTaskKeys,projection.successorTaskKeys)&&exact(projection.sourceTaskKeys,projection.registration.taskKeys),'INTERRUPTION_EXACT_OLD_WORK_REQUIRED');
  assert(projection.registration.logicalTaskKey===projection.logicalTaskKey&&projection.registration.requestSha256===projection.targetRequestSha256&&projection.registration.mappingSha256===projection.mappingSha256,'INTERRUPTION_EXACT_QUOTA_MAPPING_REQUIRED');
}
export function assertInflightRecoveryProbe(probe,projection,caseId){
  assert(probe.protocol==='exact-inflight-recovery-probe-v1'&&probe.caseId===caseId&&probe.preparedDatabaseSha256===projection.databasePreparedSha256&&exact(probe.sourceTaskKeys,projection.sourceTaskKeys),'INTERRUPTION_CONTROLLER_PROBE_IDENTITY');
  assert(probe.priorPhysicalAttempts===projection.priorPhysicalAttempts&&probe.initialUsedSlots===projection.priorPhysicalAttempts&&probe.syntheticKnownRetrySetup===false&&probe.simulatedReservations===3-projection.priorPhysicalAttempts,'INTERRUPTION_CONTROLLER_PROBE_BUDGET');
  for(const key of ['interruptionRetainsRegistration','duplicateRegistrationIdempotent','repeatResumePreservesBudget','staleExecutorRejected','pauseRejectsBusinessCommit','leaseTakeoverRejectsBusinessCommit','unapprovedUnknownRejected','unrelatedQuotaRejected','actualControllerRequestMatchesProjection','exactBusinessCommit','registrationClearedInBusinessCommit','businessFailureRollsBackWorkAndRegistration','controllerReplaysResponseAfterCommitFailure','nextAdvanceUsesNewWork','priorUnknownBytesPreserved','completedResponseReplayNoNewAttempt'])assert(probe[key]===true,'INTERRUPTION_CONTROLLER_PROBE_INCOMPLETE');
  assert(probe.networkCalls===0&&probe.actualModelCalls===0&&probe.credentialsRead===false&&probe.preparedDatabaseWrites===0&&probe.qualityAcceptance===false,'INTERRUPTION_CONTROLLER_PROBE_BOUNDARY');
}
export const INTERRUPTION_HELPERS=Object.freeze([...new Set([...HARNESS_FILES,
  'research-acceptance-interruption-v07.mjs','research-acceptance-interruption-contract-v07.mjs',
  'research-acceptance-interruption-projection-v07.config.mts','research-acceptance-interruption-projection-v07.worker.test.ts',
  'research-acceptance-inflight-probe-v07.worker.test.ts',
  'research-recovery-dag-v07.mjs','xhs-offline-no-env-v07.cjs'])].sort());
const save=(file,value)=>writeFile(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const hashInventory=async folder=>Object.fromEntries(await Promise.all(INTERRUPTION_HELPERS.map(async name=>{await regular(path.join(folder,name));return [name,await fileHash(path.join(folder,name))];})));
export async function freezeInterruptionHelpers(workspaceRoot,helperFolder,expected){
  await mkdir(helperFolder);
  for(const name of INTERRUPTION_HELPERS)await copyFile(path.join(workspaceRoot,'scripts',name),path.join(helperFolder,name),1);
  assert(exact(expected,await hashInventory(helperFolder))&&exact(expected,await hashInventory(path.join(workspaceRoot,'scripts'))),'INTERRUPTION_HELPER_CHANGED_DURING_PREPARATION');
}
const systemEnvironment=env=>Object.fromEntries(Object.entries(env).filter(([key])=>/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(key)));
/** A permanent, cross-batch parent claim. A crash is not permission to delete it. */
export async function claimInterruptedParent({workspaceRoot,parent,childFolder,caseId,execution,manifestSha256}){
  assert(HASH.test(parent.manifestSha256)&&HASH.test(manifestSha256)&&CASES.includes(caseId)&&parent.caseId===caseId&&/^[\w-]+$/.test(parent.execution)&&/^[\w-]+$/.test(execution),'INTERRUPTION_PARENT_CLAIM_SCOPE');
  const boundary=path.join(workspaceRoot,'prisma/backups/verification/bench-v07');scoped(boundary,childFolder);scoped(boundary,parent.folder);
  const claims=path.join(boundary,'.interruption-parent-claims');await mkdir(claims,{recursive:true});await regular(claims);
  const parentKey=sha(JSON.stringify([parent.manifestSha256,caseId,parent.execution])),folder=path.join(claims,parentKey);
  try{await mkdir(folder);}catch(e){if(e.code==='EEXIST')throw Error('INTERRUPTION_PARENT_ALREADY_CLAIMED');throw e;}
  const value={protocol:'interruption_parent_claim_v1',parentKey,parentManifestSha256:parent.manifestSha256,parentExecution:parent.execution,caseId,childFolder,childExecution:execution,childManifestSha256:manifestSha256,ownerPid:process.pid,claimedAt:new Date().toISOString()};
  await save(path.join(folder,'claim.json'),value);return {file:path.join(folder,'claim.json'),sha256:await fileHash(path.join(folder,'claim.json')),value};
}
export function projectionEnvironment({specFile,helperFolder,systemEnv=process.env}){
  return {...systemEnvironment(systemEnv),TEMP:path.dirname(specFile),TMP:path.dirname(specFile),NODE_ENV:'test',CI:'1',NEXT_TELEMETRY_DISABLED:'1',CHECKPOINT_DISABLE:'1',PRISMA_HIDE_UPDATE_MESSAGE:'1',N2C_INTERRUPTION_PROJECTION:'1',N2C_INTERRUPTION_PROJECTION_SPEC:specFile,NODE_OPTIONS:'--require='+JSON.stringify(path.join(helperFolder,'xhs-offline-no-env-v07.cjs'))};
}
export async function sealAllBeforeProjecting(caseIds,seal,project){
  for(const caseId of caseIds)await seal(caseId);
  for(const caseId of caseIds)await project(caseId);
}
export async function prepareInterruptionRuntime({workspaceRoot,batch,sourceSha256,parentFolder,parentManifestSha256,executions,onProgress=()=>{}},{inspect=inspectInterruption,prepare=prepareRuntime,spawnImpl=spawn}={}){
  assert(HASH.test(sourceSha256)&&HASH.test(parentManifestSha256)&&exact(Object.keys(executions).sort(),[...CASES].sort()),'INTERRUPTION_FOUR_PARENT_EXECUTIONS_REQUIRED');
  const parent=await inspectRuntime(parentFolder,{expectedManifestSha256:parentManifestSha256,onProgress});assert(sourceSha256!==parent.manifest.sourceSha256,'INTERRUPTION_SOURCE_TRANSITION_REQUIRED');
  const proofs={};for(const caseId of CASES){onProgress({phase:'parent_interruption',caseId,status:'started'});proofs[caseId]=await inspect({folder:parent.folder,manifestSha256:parentManifestSha256,caseId,execution:executions[caseId]},{verify:async()=>parent});assert(proofs[caseId].eligible,'INTERRUPTION_RETRY_BUDGET_EXHAUSTED');}
  const helpers=await hashInventory(path.join(workspaceRoot,'scripts'));
  const continuation={protocol:SOURCE_TRANSITION_PROTOCOL,parentFolder:parent.folder,parentManifestSha256,parentSourceSha256:parent.manifest.sourceSha256,originalNaturalClosure:false,originalFilesModified:false,privateMaterials:false,helpers,cases:Object.fromEntries(CASES.map(id=>[id,{execution:executions[id],checkpointSha256:proofs[id].checkpointSha256}]))};
  const checked=await prepare({workspaceRoot,batch,registration:parent.manifest.sourceConfiguration,sourceSha256,continuation,onProgress});
  for(const name of [WORKER,PRELOAD,TRANSPORT_ADAPTER])assert.equal(checked.manifest.harness.files[name],parent.manifest.harness.files[name],'INTERRUPTION_ORIGINAL_WORKER_OR_TRANSPORT_CHANGED');
  const helperFolder=path.join(checked.folder,'interruption-helper');await freezeInterruptionHelpers(workspaceRoot,helperFolder,helpers);
  const proofFolder=path.join(checked.folder,'continuations');await mkdir(proofFolder);const prepared={};
  await sealAllBeforeProjecting(CASES,async caseId=>{
    const proof=proofs[caseId],arm=path.join(checked.folder,caseId+'-engine3'),dir=path.join(proofFolder,caseId);await mkdir(dir);
    await save(path.join(dir,'parent-proof.json'),{checkpoint:proof.checkpoint,checkpointSha256:proof.checkpointSha256,processProof:proof.processProof,consistentDatabaseSha256:proof.consistentDatabaseSha256});
    const backup=path.join(dir,'parent-backup.db'),database=path.join(arm,'research.db');await copyFile(proof.consistentDatabase,backup,1);await copyFile(backup,database,1);
    assert.equal(await fileHash(backup),proof.consistentDatabaseSha256);assert.equal(await fileHash(database),proof.consistentDatabaseSha256);
    const state=proof.checkpoint.databaseState,ledger=proof.checkpoint.requestLedger,output=path.join(dir,'projection.json');
    const oldRequestFile=path.join(parent.folder,caseId+'-engine3',executions[caseId],'calls',String(ledger.last.number).padStart(6,'0')+'.request.json');
    const spec={kind:'interruption_source_projection_v1',workspaceRoot,owner:OWNER,privateMaterials:false,database,databaseBeforeSha256:proof.consistentDatabaseSha256,oldSource:parent.snapshot,newSource:checked.snapshot,runId:state.runId,projectId:state.projectId,caseId,target:TARGET,oldRequestSha256:ledger.last.requestSha256,oldRequestFile,oldPurpose:ledger.last.purpose,sourceManifestSha256:parentManifestSha256,sourceExecution:executions[caseId],oldSourceSha256:parent.manifest.sourceSha256,newSourceSha256:sourceSha256,sourceCallNumber:ledger.last.number,priorPhysicalAttempts:ledger.priorPhysicalAttempts,lastObservedAt:ledger.last.startedAt,output};
    const specFile=path.join(dir,'projection-input.json');await save(specFile,spec);
  },async caseId=>{
  // Seal each already-verified parent checkpoint and its pinned copy before
  // attempting any successor projection. A first-case failure must not discard
  // the other completed read-only checks or leave them only in process memory.
    const proof=proofs[caseId],arm=path.join(checked.folder,caseId+'-engine3'),dir=path.join(proofFolder,caseId),backup=path.join(dir,'parent-backup.db'),database=path.join(arm,'research.db'),output=path.join(dir,'projection.json'),specFile=path.join(dir,'projection-input.json'),ledger=proof.checkpoint.requestLedger;
    onProgress({phase:'offline_native_projection',caseId,status:'started'});
    const result=await new Promise((resolve,reject)=>{const child=spawnImpl(process.execPath,[path.join(workspaceRoot,'node_modules/vitest/vitest.mjs'),'run','--config',path.join(helperFolder,'research-acceptance-interruption-projection-v07.config.mts'),'--reporter=json','--outputFile='+path.join(dir,'projection-tests.json')],{cwd:workspaceRoot,env:projectionEnvironment({specFile,helperFolder}),windowsHide:true,stdio:'inherit'});child.on('error',reject);child.on('close',(exitCode,signal)=>resolve({exitCode,signal,pid:child.pid||null}));});
    await save(path.join(dir,'projection-process.json'),{...result,closedAt:new Date().toISOString(),networkPolicy:'denied',credentialsRead:false});assert(result.exitCode===0&&result.signal===null,'INTERRUPTION_OFFLINE_PROJECTION_FAILED');
    const projection=await json(output);assertExactInterruptionProjection(projection);assert(projection.sourceRequestSha256===ledger.last.requestSha256&&projection.sourceCodeSha256===parent.manifest.sourceSha256&&projection.targetCodeSha256===sourceSha256&&projection.oldPayloadExactlyReconstructed&&projection.allPriorWorkCovered&&projection.responseReused===false&&projection.networkCalls===0&&projection.oldDatabaseWrites===0,'INTERRUPTION_PROJECTION_INCOMPLETE');assert.equal(await fileHash(database),projection.databasePreparedSha256,'INTERRUPTION_PREPARED_DATABASE_CHANGED');
    const probeDb=path.join(dir,'controller-probe.db'),probeOutput=path.join(dir,'controller-probe.json'),probeSpecFile=path.join(dir,'controller-probe-input.json');await copyFile(database,probeDb,1);
    const probeSpec={...await json(specFile),safetyProbe:true,preparedDatabase:database,preparedDatabaseSha256:projection.databasePreparedSha256,projectionFile:output,database:probeDb,output:probeOutput};await save(probeSpecFile,probeSpec);
    const probeResult=await new Promise((resolve,reject)=>{const child=spawnImpl(process.execPath,[path.join(workspaceRoot,'node_modules/vitest/vitest.mjs'),'run','--config',path.join(helperFolder,'research-acceptance-interruption-projection-v07.config.mts'),'--reporter=json','--outputFile='+path.join(dir,'controller-probe-tests.json')],{cwd:workspaceRoot,env:projectionEnvironment({specFile:probeSpecFile,helperFolder}),windowsHide:true,stdio:'inherit'});child.on('error',reject);child.on('close',(exitCode,signal)=>resolve({exitCode,signal,pid:child.pid||null}));});
    await save(path.join(dir,'controller-probe-process.json'),{...probeResult,closedAt:new Date().toISOString(),networkPolicy:'denied',credentialsRead:false,syntheticEngineeringOnly:true});assert(probeResult.exitCode===0&&probeResult.signal===null,'INTERRUPTION_CONTROLLER_PROBE_FAILED');
    assertInflightRecoveryProbe(await json(probeOutput),projection,caseId);assert.equal(await fileHash(database),projection.databasePreparedSha256,'INTERRUPTION_PREPARED_DATABASE_CHANGED');
    await save(path.join(arm,'identity.json'),{...proof.checkpoint.identity,sourceSha256});
    prepared[caseId]={checkpointSha256:proof.checkpointSha256,parentProofSha256:await fileHash(path.join(dir,'parent-proof.json')),projectionSha256:await fileHash(output),projectionInputSha256:await fileHash(specFile),controllerProbeSha256:await fileHash(probeOutput),controllerProbeInputSha256:await fileHash(probeSpecFile),backupSha256:await fileHash(backup),databasePreparedSha256:projection.databasePreparedSha256,identitySha256:await fileHash(path.join(arm,'identity.json')),unknownExternalRequestsPreserved:1};
  });
  // A complete source/dependency check and repeat old DAG proof precede sealing.
  await inspectRuntime(parent.folder,{expectedManifestSha256:parentManifestSha256,onProgress});
  for(const caseId of CASES){const after=await inspect({folder:parent.folder,manifestSha256:parentManifestSha256,caseId,execution:executions[caseId]},{verify:async()=>parent});assert.equal(after.checkpointSha256,proofs[caseId].checkpointSha256,'INTERRUPTION_PARENT_CHANGED_DURING_PREPARATION');}
  await inspectRuntime(checked.folder,{expectedManifestSha256:checked.manifestSha256,onProgress});assert(exact(helpers,await hashInventory(helperFolder)),'INTERRUPTION_HELPERS_CHANGED');
  const ready={protocol:SOURCE_TRANSITION_PROTOCOL,inflightWorkProtocol:'exact-inflight-work-v1',manifestSha256:checked.manifestSha256,sourceSha256,parentManifestSha256,cases:prepared,preparedAt:new Date().toISOString(),originalFilesModified:false,credentialsRead:false,modelResponsesGenerated:0,networkCalls:0};await save(path.join(checked.folder,'continuation-ready.json'),ready);
  return {folder:checked.folder,manifestSha256:checked.manifestSha256,readySha256:await fileHash(path.join(checked.folder,'continuation-ready.json')),sourceSha256,credentialsRead:false,networkCalls:0};
}
export async function inspectPreparedInterruption({folder,manifestSha256,readySha256,caseId},{checkParent=true}={}){
  assert(HASH.test(readySha256)&&CASES.includes(caseId),'INTERRUPTION_PREPARED_SCOPE');const checked=await inspectRuntime(folder,{expectedManifestSha256:manifestSha256}),m=checked.manifest,c=m.continuation;
  assert(c?.protocol===SOURCE_TRANSITION_PROTOCOL&&c.originalFilesModified===false&&c.originalNaturalClosure===false,'INTERRUPTION_SOURCE_TRANSITION_MANIFEST');
  assert.equal(await fileHash(path.join(folder,'continuation-ready.json')),readySha256);const ready=await json(path.join(folder,'continuation-ready.json'));
  assert(ready.manifestSha256===manifestSha256&&ready.sourceSha256===m.sourceSha256&&ready.parentManifestSha256===c.parentManifestSha256,'INTERRUPTION_READY_IDENTITY');
  assert(ready.protocol===SOURCE_TRANSITION_PROTOCOL&&ready.inflightWorkProtocol==='exact-inflight-work-v1','INTERRUPTION_EXACT_WORK_READY_REQUIRED');
  assert(exact(await inventory(path.join(folder,'interruption-helper')),c.helpers)&&exact(await hashInventory(path.join(m.workspaceRoot,'scripts')),c.helpers),'INTERRUPTION_ACTUAL_HELPER_CLOSURE_CHANGED');
  const dir=path.join(folder,'continuations',caseId),entry=ready.cases[caseId];
  for(const [name,pin]of [['parent-proof.json',entry.parentProofSha256],['projection.json',entry.projectionSha256],['projection-input.json',entry.projectionInputSha256],['controller-probe.json',entry.controllerProbeSha256],['controller-probe-input.json',entry.controllerProbeInputSha256],['parent-backup.db',entry.backupSha256]])assert.equal(await fileHash(path.join(dir,name)),pin,'INTERRUPTION_PREPARATION_FILE_CHANGED');
  const proof=await json(path.join(dir,'parent-proof.json'));assert(proof.checkpointSha256===c.cases[caseId].checkpointSha256&&proof.checkpointSha256===entry.checkpointSha256&&sha(JSON.stringify(proof.checkpoint))===proof.checkpointSha256,'INTERRUPTION_CHECKPOINT_IDENTITY');
  if(checkParent){const old=await inspectInterruption({folder:c.parentFolder,manifestSha256:c.parentManifestSha256,caseId,execution:c.cases[caseId].execution});assert.equal(old.checkpointSha256,entry.checkpointSha256,'INTERRUPTION_PARENT_CHANGED');}
  const projection=await json(path.join(dir,'projection.json'));assertExactInterruptionProjection(projection);
  assertInflightRecoveryProbe(await json(path.join(dir,'controller-probe.json')),projection,caseId);
  return {...checked,ready,readySha256,entry,proof:proof.checkpoint,projection};
}
export async function inspectInterruptionTerminal({folder,manifestSha256,readySha256,caseId,execution},{processProof=inspectInterruptedProcess}={}){
  const checked=await inspectPreparedInterruption({folder,manifestSha256,readySha256,caseId}),arm=path.join(folder,caseId+'-engine3'),dir=path.join(arm,execution),record=await json(path.join(dir,'execution.json')),closed=await json(path.join(dir,'process-result.json'));
  assert(record.protocol===INTERRUPTION_EXECUTION&&record.mode==='source_transition_resume'&&record.generation===1&&record.execution===execution&&record.caseId===caseId&&record.manifestSha256===manifestSha256&&record.readySha256===readySha256&&record.parentCheckpointSha256===checked.entry.checkpointSha256,'INTERRUPTION_EXECUTION_IDENTITY');
  assert(closed.protocol===INTERRUPTION_EXECUTION&&closed.execution===execution&&Number.isInteger(closed.exitCode)&&closed.signal===null&&closed.childStarted===true&&!closed.spawnFailure&&Number.isFinite(Date.parse(closed.closedAt)),'INTERRUPTION_NATURAL_CLOSE_NOT_PROVEN');
  const lock=await exists(path.join(dir,'released-executor-lock'))?path.join(dir,'released-executor-lock'):path.join(arm,'.active-execution');const owner=await json(path.join(lock,'owner.json')),child=await json(path.join(lock,'child.json')),worker=await json(path.join(lock,'worker.json'));
  assert(owner.pid===record.ownerPid&&owner.execution===execution&&child.pid===closed.childPid&&worker.ppid===child.pid&&worker.ownerPid===owner.pid&&worker.execution===execution&&worker.caseId===caseId,'INTERRUPTION_WORKER_LEASE_CHANGED');
  if(owner.pid!==process.pid)await processProof(owner.pid,closed.closedAt);await processProof(child.pid,closed.closedAt);await processProof(worker.pid,closed.closedAt);
  const parentKey=sha(JSON.stringify([checked.proof.parent.manifestSha256,caseId,checked.proof.parent.execution])),claimFile=path.join(checked.manifest.workspaceRoot,'prisma/backups/verification/bench-v07/.interruption-parent-claims',parentKey,'claim.json');
  assert(record.parentClaim.file===claimFile&&HASH.test(record.parentClaim.sha256),'INTERRUPTION_PARENT_CLAIM_PATH');assert.equal(await fileHash(claimFile),record.parentClaim.sha256,'INTERRUPTION_PARENT_CLAIM_CHANGED');
  const parentClaim=await json(claimFile);assert(parentClaim.parentKey===parentKey&&parentClaim.parentManifestSha256===checked.proof.parent.manifestSha256&&parentClaim.parentExecution===checked.proof.parent.execution&&parentClaim.caseId===caseId&&parentClaim.childFolder===folder&&parentClaim.childExecution===execution&&parentClaim.childManifestSha256===manifestSha256&&parentClaim.ownerPid===owner.pid,'INTERRUPTION_PARENT_CLAIM_IDENTITY');
  const final=await json(path.join(dir,'runtime-integrity.final.json'));assert(final.kind==='versioned_acceptance_runtime_integrity_v1'&&final.manifestSha256===manifestSha256&&final.sourceSha256===checked.manifest.sourceSha256&&final.dependencyFilesSha256===checked.manifest.dependencies.filesSha256&&final.fullFinalInspection,'INTERRUPTION_FINAL_INTEGRITY_REQUIRED');
  const metrics=await json(path.join(dir,'metrics.json')),run=await json(path.join(dir,'run.json')),requests=await requestClosure(dir),classification=classifyRuntimeTerminal(metrics,run,requests);
  assert(run?.id===checked.proof.databaseState.runId&&run.project_id===checked.proof.databaseState.projectId&&run.engine_version===3&&run.server_advance===false&&sha(run.objective)===checked.proof.databaseState.objectiveSha256,'INTERRUPTION_SUCCESSOR_RUN_SCOPE_CHANGED');
  assert(metrics.caseId===caseId&&metrics.sourceSha256===checked.manifest.sourceSha256&&metrics.freshResearch===false&&metrics.resumedExistingResearch===true,'INTERRUPTION_RESUME_METRICS_IDENTITY');assert(closed.exitCode===(classification.kind==='completed'?0:1),'INTERRUPTION_EXIT_AND_RESULT_DISAGREE');
  const completed=classification.kind==='completed'?await completedArtifacts({arm,dir,run,metrics,requests,checked,caseId}):null;
  const value={protocol:INTERRUPTION_TERMINAL,caseId,execution,generation:1,status:'successor_natural_closed',classification,manifestSha256,readySha256,parentCheckpointSha256:checked.entry.checkpointSha256,parentUnknownRequests:1,parentOutcome:'unknown_external_interruption',parentNaturalClosure:false,processResultSha256:await fileHash(path.join(dir,'process-result.json')),artifactPins:await terminalInventory(dir),databaseSha256:await fileHash(path.join(arm,'research.db')),completed,requests:requests.requests,unknownUsageRequests:requests.unknownUsageRequests+1,costUsd:null,qualityAcceptance:false,humanAcceptance:false};
  if(await exists(path.join(dir,'terminal.json')))assert(exact(await json(path.join(dir,'terminal.json')),value),'INTERRUPTION_TERMINAL_CHANGED');return value;
}
export async function runPreparedInterruption(input,{readCredentials=readRuntimeCredentials,buildDescriptor=launchDescriptor,spawnImpl=spawn}={}){
  assert(input.executeAuthorized===true,'INTERRUPTION_EXPLICIT_EXECUTION_REQUIRED');const checked=await inspectPreparedInterruption(input),{folder,manifestSha256,readySha256,caseId}=input,arm=path.join(folder,caseId+'-engine3');
  assert(exact((await readdir(arm)).sort(),['identity.json','research.db']),'INTERRUPTION_PREPARED_ARM_ALREADY_USED');assert.equal(await fileHash(path.join(arm,'research.db')),checked.entry.databasePreparedSha256,'INTERRUPTION_PREPARED_DATABASE_CHANGED');assert.equal(await fileHash(path.join(arm,'identity.json')),checked.entry.identitySha256);
  const execution=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8),dir=path.join(arm,execution),parentClaim=await claimInterruptedParent({workspaceRoot:checked.manifest.workspaceRoot,parent:checked.proof.parent,childFolder:folder,caseId,execution,manifestSha256}),lock=await claimArm(arm,execution,false);await mkdir(dir);
  await save(path.join(dir,'execution.json'),{protocol:INTERRUPTION_EXECUTION,mode:'source_transition_resume',generation:1,execution,caseId,owner:OWNER,ownerPid:process.pid,manifestSha256,readySha256,sourceSha256:checked.manifest.sourceSha256,parentCheckpointSha256:checked.entry.checkpointSha256,parentClaim:{file:parentClaim.file,sha256:parentClaim.sha256},startedAt:new Date().toISOString()});
  // Once claimed, all ambiguous outcomes remain claimed; no inferred retry.
  const credentialValues=await readCredentials(checked.manifest),descriptor=await buildDescriptor(folder,{manifestSha256,caseId,execution,...credentialValues,systemEnv:process.env,resume:true});await save(path.join(dir,'source-configuration.json'),descriptor.publicState);
  const result=await new Promise((resolve,reject)=>{let child;try{child=spawnImpl(descriptor.command,descriptor.args,{cwd:descriptor.cwd,env:descriptor.env,windowsHide:true,stdio:'inherit'});}catch(e){reject(e);return;}assert(Number.isSafeInteger(child.pid)&&child.pid>0,'INTERRUPTION_CHILD_START_UNKNOWN');let spawnFailure;const marker=lock.child(child.pid).catch(e=>{spawnFailure=safeFailure(e);child.kill();});child.on('error',e=>{spawnFailure=safeFailure(e);});child.on('close',async(exitCode,signal)=>{await marker;resolve({exitCode,signal,childPid:child.pid,childStarted:true,...(spawnFailure?{spawnFailure}:{})});});});
  await save(path.join(dir,'process-result.json'),{protocol:INTERRUPTION_EXECUTION,execution,...result,closedAt:new Date().toISOString()});
  const terminal=await inspectInterruptionTerminal({...input,execution});await save(path.join(dir,'terminal.json'),terminal);await lock.release(path.join(dir,'released-executor-lock'));return terminal;
}
// Deliberately explicit JSON registration; no defaults to a particular batch.
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const [mode,file]=process.argv.slice(2);assert(['prepare','inspect','run','terminal'].includes(mode)&&file&&process.argv.length===4,'INTERRUPTION_ARGUMENTS');const input=await json(path.resolve(file));let result;
    if(mode==='prepare')result=await prepareInterruptionRuntime({...input,onProgress:e=>console.error(JSON.stringify(e))});else if(mode==='inspect'){const r=await inspectPreparedInterruption(input);result={folder:r.folder,manifestSha256:r.manifestSha256,caseId:input.caseId,readySha256:r.readySha256,credentialsRead:false,networkCalls:0};}else if(mode==='run')result=await runPreparedInterruption(input);else result=await inspectInterruptionTerminal(input);console.log(JSON.stringify(result));
  }catch(error){console.error(JSON.stringify({error:'INTERRUPTION_FAILURE',invariant:/^[A-Z][A-Z0-9_]+$/.test(String(error.message))?error.message:undefined,detailsOmitted:true}));process.exitCode=1;}
}
