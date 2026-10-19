/** Fresh execution and closed-terminal contract shared by every versioned batch.
 * There is deliberately no resume path here: classification is not retry authority. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdir,readFile,readdir,writeFile,rename,lstat,open} from 'node:fs/promises';
import path from 'node:path';
import {claimArm,objectiveFor,safeFailure} from './current-agent-acceptance-v07.mjs';
import {inspectClosedProcess} from './research-sealed-process-v07.mjs';
import {RUNTIME_KIND,CASES,OWNER,inspectRuntime,regular,fileHash,json,exact,sha} from './research-acceptance-runtime-contract-v07.mjs';
export const EXECUTION_PROTOCOL='versioned_acceptance_fresh_execution_v1';
export const TERMINAL_PROTOCOL='versioned_acceptance_closed_terminal_v1';
export const COMPLETED_TABLES=Object.freeze(['ValidationRun','ResearchPlan','ResearchTask','ResearchEvidence','ResearchClaimV3','ResearchProcessedEvidenceV3','ResearchUsage','ResearchSnapshot','ResearchEvaluation','CollectionCheckpointV3']);
const save=(file,value)=>writeFile(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const present=file=>lstat(file).then(()=>true).catch(e=>{if(e.code==='ENOENT')return false;throw e;});
const identity=(folder,caseId,execution)=>{assert(CASES.includes(caseId)&&/^[\w-]+$/.test(execution));const arm=path.join(folder,caseId+'-engine3');return {arm,dir:path.join(arm,execution),lock:path.join(arm,'.active-execution')};};
export async function claimRuntimeWorker({folder,caseId,execution,pid=process.pid,ppid=process.ppid}){
  const {lock}=identity(folder,caseId,execution),owner=await json(path.join(lock,'owner.json')),child=await json(path.join(lock,'child.json'));
  assert(owner.execution===execution&&Number.isSafeInteger(owner.pid)&&owner.pid>0&&child.pid===ppid&&Number.isSafeInteger(pid)&&pid>0,'RUNTIME_WORKER_PARENT_CLAIM_REQUIRED');const worker={execution,caseId,pid,ppid,ownerPid:owner.pid};await save(path.join(lock,'worker.json'),worker);await verifyRuntimeWorker(folder,worker);return worker;
}
export async function verifyRuntimeWorker(folder,worker){const {lock}=identity(folder,worker.caseId,worker.execution),owner=await json(path.join(lock,'owner.json')),child=await json(path.join(lock,'child.json')),registered=await json(path.join(lock,'worker.json'));assert(exact(worker,registered)&&owner.pid===worker.ownerPid&&owner.execution===worker.execution&&child.pid===worker.ppid,'RUNTIME_WORKER_LEASE_LOST');}
export async function terminalInventory(dir){
  const pins={};for(const item of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){const f=path.join(dir,item.name);await regular(f);
    if(item.isDirectory()){assert(['calls','checkpoints','vite-cache','released-executor-lock'].includes(item.name),'RUNTIME_UNREGISTERED_ARTIFACT_DIRECTORY');if(['vite-cache','released-executor-lock'].includes(item.name))continue;for(const child of (await readdir(f,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){assert(child.isFile()&&/^[\w.-]+\.json$/.test(child.name),'RUNTIME_UNREGISTERED_LEDGER_FILE');await regular(path.join(f,child.name));pins[item.name+'/'+child.name]=await fileHash(path.join(f,child.name));}}
    else {assert(item.isFile()&&/^(execution\.json|source-configuration\.json|metrics\.json|run\.json|report\.md|blind-[a-f0-9]+\.json|database-[A-Za-z0-9]+\.json|runtime-integrity\.final\.json|process-result\.json|terminal\.json)$/.test(item.name),'RUNTIME_UNREGISTERED_ARTIFACT_FILE');if(!['process-result.json','terminal.json'].includes(item.name))pins[item.name]=await fileHash(f);}
  }return pins;
}
export async function requestClosure(dir){
  const folder=path.join(dir,'calls');if(!await present(folder))return {requests:0,unknownUsageRequests:0,closed:true};const files=await readdir(folder),starts=files.filter(f=>/^\d{6}\.started\.json$/.test(f)).sort(),calls=[];
  for(const [index,name]of starts.entries()){const stem=name.slice(0,6);assert(Number(stem)===index+1,'RUNTIME_REQUEST_SEQUENCE');assert(files.includes(stem+'.finished.json')&&files.includes(stem+'.request.json'),'RUNTIME_UNKNOWN_INFLIGHT_REQUEST');const a=await json(path.join(folder,name)),b=await json(path.join(folder,stem+'.finished.json'));assert(a.number===index+1&&b.number===a.number&&a.startedAt===b.startedAt&&a.requestSha256===b.requestSha256&&b.endedAt&&b.outcome!=='started','RUNTIME_REQUEST_RECEIPT_MISMATCH');assert.equal(await fileHash(path.join(folder,stem+'.request.json')),a.requestSha256);if(b.responseSha256){assert(files.includes(stem+'.response.raw.json'));assert.equal(await fileHash(path.join(folder,stem+'.response.raw.json')),b.responseSha256);}calls.push(b);}
  assert(files.every(f=>/^\d{6}\.(?:started\.json|finished\.json|request\.json|response\.raw\.json)$/.test(f)&&starts.includes(f.slice(0,6)+'.started.json')),'RUNTIME_ORPHAN_REQUEST_ARTIFACT');return {requests:starts.length,unknownUsageRequests:calls.filter(c=>c.usageKnown!==true).length,closed:true,calls};
}
export function classifyRuntimeTerminal(metrics,run,requests){
  const error=run?.error||'',status=run?.status;let kind='unknown';
  if(metrics?.status==='completed_pending_independent_semantic_review'&&status==='completed')kind='completed';
  else if(status==='cancelled'||metrics?.status==='stopped_by_operator')kind='cancelled';
  else if(metrics?.failure?.httpStatus&&[401,402,403].includes(metrics.failure.httpStatus))kind='configuration_or_policy';
  else if(error==='Request timed out.')kind='timeout';else if(error==='Connection error.')kind='connection';
  else if(/schema|invalid.*(?:model|json)|model.*(?:output|validation)|zod/i.test(error))kind='schema';
  else if(requests?.calls?.length&&requests.calls.every(c=>c.outcome==='transport_failed'&&!c.responseSha256))kind='no_response';
  return {kind,recoverable:false,resumeImplemented:false,costUsd:null,reason:kind==='completed'?'Pending independent semantic acceptance; completion is not quality approval':'No retry authority inferred from cause; no fresh rerun over an existing attempt or database'};
}
async function consistentTerminal(dir,value){const file=path.join(dir,'terminal.json');if(await present(file))assert(exact(await json(file),value),'RUNTIME_SEALED_TERMINAL_CHANGED');return value;}
export function verifyCompletedDatabase(database,rows,runId){
  assert(typeof runId==='string'&&runId&&exact(Object.keys(rows).sort(),[...COMPLETED_TABLES].sort())&&Object.values(rows).every(Array.isArray),'COMPLETED_FIXED_DATABASE_EXPORTS_REQUIRED');
  const db=new DatabaseSync(database,{readOnly:true});
  try{
    assert(Object.values(db.prepare('PRAGMA quick_check(1)').get()).every(value=>value==='ok'),'COMPLETED_SQLITE_INTEGRITY');
    for(const [table,expected]of Object.entries(rows)){
      // Table names come exclusively from the fixed export list below, never input SQL.
      const types=new Map(db.prepare(`PRAGMA table_info(${table})`).all().map(c=>[c.name,c.type.toUpperCase()]));assert(types.size>0,'COMPLETED_SQLITE_TABLE_REQUIRED');
      const actual=db.prepare(`SELECT * FROM ${table} WHERE ${table==='ValidationRun'?'id':'runId'} = ?`).all(runId).map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>{
        if(types.get(key)==='BOOLEAN'&&value!==null){assert(value===0||value===1,'COMPLETED_SQLITE_BOOLEAN');value=value===1;}
        if(types.get(key)==='DATETIME'&&typeof value==='number')value=new Date(value).toISOString();
        if(typeof value==='bigint')value=value.toString();return [key,value];
      })));
      const sort=entries=>[...entries].sort((a,b)=>String(a.id).localeCompare(String(b.id)));assert(exact(sort(actual),sort(expected)),'COMPLETED_SQLITE_EXPORT_MISMATCH:'+table);
    }
  }finally{db.close();}
}
export async function completedArtifacts({arm,dir,run,metrics,requests,checked,caseId}){
  assert(run?.id&&run.project_id&&run.research?.snapshotId&&run.research?.planApproved===true&&run.research?.evaluation&&typeof run.research?.artifacts?.report==='string'&&run.research.artifacts.report.trim(),'COMPLETED_RESEARCH_ARTIFACTS_REQUIRED');
  assert(run.status==='completed'&&run.error===null&&run.server_advance===false,'COMPLETED_RUN_STATE_REQUIRED');assert.equal(await readFile(path.join(dir,'report.md'),'utf8'),run.research.artifacts.report,'COMPLETED_REPORT_MISMATCH');
  const id=await json(path.join(arm,'identity.json'));assert(id.runId===run.id&&id.projectId===run.project_id&&id.caseId===caseId&&id.objectiveSha256===sha(objectiveFor(caseId))&&id.sourceSha256===checked.manifest.sourceSha256,'COMPLETED_IDENTITY_MISMATCH');assert(metrics.runId===run.id&&metrics.projectId===run.project_id&&metrics.physicalRequestsThisExecution===requests.requests&&metrics.unknownUsageRequests===requests.unknownUsageRequests,'COMPLETED_METRICS_MISMATCH');assert(requests.requests>0&&requests.calls.some(c=>c.httpStatus>=200&&c.httpStatus<300&&c.responseSha256)&&requests.calls.every(c=>c.outcome==='transport_failed'||Number.isInteger(c.httpStatus)&&c.responseSha256),'COMPLETED_REAL_RESPONSE_LEDGER_REQUIRED');
  assert(metrics.citationIntegrity?.missingIds===0&&metrics.citationIntegrity?.nonExactQuotes===0&&metrics.citationIntegrity?.missingReportReferences===0,'COMPLETED_CITATION_INTEGRITY_REQUIRED');
  const rows={};for(const table of COMPLETED_TABLES){rows[table]=await json(path.join(dir,'database-'+table+'.json'));assert(Array.isArray(rows[table])&&rows[table].every(r=>(table==='ValidationRun'?r.id:r.runId)===run.id),'COMPLETED_DATABASE_EXPORT_SCOPE');}
  const vr=rows.ValidationRun;assert(vr.length===1&&vr[0].id===run.id&&vr[0].projectId===run.project_id&&vr[0].status==='completed'&&vr[0].engineVersion===3&&vr[0].serverAdvance===false&&vr[0].objective===run.objective,'COMPLETED_RUN_EXPORT_MISMATCH');const state=JSON.parse(vr[0].researchState);assert(state.revision===run.research.revision,'COMPLETED_RESEARCH_REVISION_MISMATCH');
  const byId=items=>{assert(Array.isArray(items)&&items.every(x=>typeof x.id==='string')&&new Set(items.map(x=>x.id)).size===items.length,'COMPLETED_EVIDENCE_IDENTITY');return [...items].sort((a,b)=>a.id.localeCompare(b.id));};
  const snapshot=rows.ResearchSnapshot.find(s=>s.id===run.research.snapshotId);assert(snapshot&&snapshot.runId===run.id&&snapshot.revision===run.research.revision&&snapshot.approvedAt&&snapshot.report===run.research.artifacts.report&&exact(JSON.parse(snapshot.artifacts),run.research.artifacts)&&exact(JSON.parse(snapshot.plan),run.research.plan)&&exact(JSON.parse(snapshot.evaluation),run.research.evaluation)&&exact(byId(JSON.parse(snapshot.evidence)),byId(run.research.evidence)),'COMPLETED_SNAPSHOT_MISMATCH');
  assert(rows.ResearchPlan.some(p=>p.revision===run.research.revision&&p.approvedAt&&exact(JSON.parse(p.data),run.research.plan))&&rows.ResearchEvaluation.some(e=>e.revision===run.research.revision&&exact(JSON.parse(e.data),run.research.evaluation)),'COMPLETED_PLAN_EVALUATION_EXPORT_REQUIRED');
  const database=path.join(arm,'research.db');assert(await present(database)&&(await regular(database)).size>=100,'COMPLETED_DATABASE_REQUIRED');assert(!await present(database+'-journal')&&!await present(database+'-wal')&&!await present(database+'-shm'),'COMPLETED_DATABASE_NOT_QUIESCENT');const file=await open(database,'r');try{const header=Buffer.alloc(16);assert.equal((await file.read(header,0,16,0)).bytesRead,16);assert.equal(header.toString(),'SQLite format 3\0','COMPLETED_SQLITE_HEADER_REQUIRED');}finally{await file.close();}
  verifyCompletedDatabase(database,rows,run.id);
  return {identitySha256:await fileHash(path.join(arm,'identity.json')),confirmedSnapshotId:snapshot.id,reportSha256:await fileHash(path.join(dir,'report.md')),databaseExports:10};
}
export async function inspectClosedRuntime({folder,manifestSha256,caseId,execution},{processProof=inspectClosedProcess,verify=inspectRuntime}={}){
  const checked=await verify(folder,{expectedManifestSha256:manifestSha256}),{arm,dir,lock}=identity(folder,caseId,execution),record=await json(path.join(dir,'execution.json')),closed=await json(path.join(dir,'process-result.json'));
  assert(record.protocol===EXECUTION_PROTOCOL&&record.caseId===caseId&&record.execution===execution&&record.manifestSha256===manifestSha256&&record.owner===OWNER&&record.generation===0,'RUNTIME_EXECUTION_IDENTITY');assert(closed.protocol===EXECUTION_PROTOCOL&&closed.execution===execution&&closed.closedAt&&closed.signal===null&&Number.isInteger(closed.exitCode),'RUNTIME_UNKNOWN_PROCESS_OUTCOME');
  const released=path.join(dir,'released-executor-lock'),claim=await present(released)?released:lock,owner=await json(path.join(claim,'owner.json'));assert(owner.pid===record.ownerPid&&owner.execution===execution,'RUNTIME_OWNER_CLAIM_CHANGED');if(owner.pid!==process.pid)await processProof(owner.pid,closed.closedAt);
  if(closed.childStarted===false){assert(closed.provenNotStarted===true&&!closed.childPid&&closed.exitCode===1,'RUNTIME_UNKNOWN_LAUNCH_OUTCOME');const pins=await terminalInventory(dir);assert(Object.keys(pins).every(p=>['execution.json','source-configuration.json'].includes(p))&&!await present(path.join(arm,'research.db')),'NOT_STARTED_HAS_RESEARCH_SIDE_EFFECTS');return consistentTerminal(dir,{protocol:TERMINAL_PROTOCOL,caseId,execution,status:'proven_not_started',classification:{kind:'configuration',recoverable:false},manifestSha256,processResultSha256:await fileHash(path.join(dir,'process-result.json')),artifactPins:pins,requests:0,qualityAcceptance:false});}
  assert(closed.childStarted===true&&closed.childPid&&!closed.provenNotStarted&&!closed.spawnFailure,'RUNTIME_UNKNOWN_LAUNCH_OUTCOME');const child=await json(path.join(claim,'child.json')),worker=await json(path.join(claim,'worker.json'));assert(child.pid===closed.childPid&&worker.ppid===child.pid&&worker.ownerPid===owner.pid&&worker.execution===execution&&worker.caseId===caseId,'RUNTIME_WORKER_CLAIM_CHANGED');
  await processProof(child.pid,closed.closedAt);await processProof(worker.pid,closed.closedAt);
  const final=await json(path.join(dir,'runtime-integrity.final.json'));assert(final.kind==='versioned_acceptance_runtime_integrity_v1'&&final.manifestSha256===manifestSha256&&final.sourceSha256===checked.manifest.sourceSha256&&final.dependencyFilesSha256===checked.manifest.dependencies.filesSha256&&final.fullFinalInspection===true,'RUNTIME_FINAL_INTEGRITY_REQUIRED');
  const metrics=await json(path.join(dir,'metrics.json')),run=await json(path.join(dir,'run.json'));assert(metrics.kind===RUNTIME_KIND&&metrics.caseId===caseId&&metrics.sourceSha256===checked.manifest.sourceSha256,'RUNTIME_METRICS_IDENTITY');if(run){assert(run.objective===objectiveFor(caseId)&&run.engine_version===3,'RUNTIME_RUN_SCOPE_CHANGED');assert(run.server_advance===false,'RUNTIME_BACKGROUND_ADVANCE_FORBIDDEN');}
  const requests=await requestClosure(dir),classification=classifyRuntimeTerminal(metrics,run,requests);assert(closed.exitCode===(classification.kind==='completed'?0:1),'RUNTIME_EXIT_AND_TERMINAL_DISAGREE');const completed=classification.kind==='completed'?await completedArtifacts({arm,dir,run,metrics,requests,checked,caseId}):null;const artifactPins=await terminalInventory(dir),databasePins={};for(const name of ['research.db','research.db-wal','research.db-shm'])if(await present(path.join(arm,name))){await regular(path.join(arm,name));databasePins[name]=await fileHash(path.join(arm,name));}for(const [name,pin]of Object.entries(databasePins))assert.equal(await fileHash(path.join(arm,name)),pin,'RUNTIME_DATABASE_FILES_CHANGED');
  return consistentTerminal(dir,{protocol:TERMINAL_PROTOCOL,caseId,execution,generation:0,status:'natural_closed',classification,manifestSha256,processResultSha256:await fileHash(path.join(dir,'process-result.json')),sourceSha256:checked.manifest.sourceSha256,artifactPins,databasePins,completed,requests:requests.requests,unknownUsageRequests:requests.unknownUsageRequests,costUsd:null,qualityAcceptance:false,humanAcceptance:false});
}
/** Returns only after a natural close or explicit proven-no-child failure.
 * Missing worker/final/request proof retains the claim and cannot be replayed. */
export async function executeFreshRuntime(checked,{caseId,executeAuthorized=false},{readCredentials,buildDescriptor,spawnImpl=spawn,processProof=inspectClosedProcess,verify=inspectRuntime,claim=claimArm}={}){
  assert(executeAuthorized===true&&CASES.includes(caseId),'EXPLICIT_FIXED_CASE_EXECUTION_REQUIRED');assert(typeof readCredentials==='function'&&typeof buildDescriptor==='function');const folder=checked.folder,manifestSha256=checked.manifestSha256,arm=path.join(folder,caseId+'-engine3');await regular(arm);assert((await readdir(arm)).length===0,'FRESH_EMPTY_ARM_REQUIRED_NO_IMPLICIT_RESUME');
  const execution=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8),dir=path.join(arm,execution);const lock=await claim(arm,execution,false);
  if(!exact((await readdir(arm)).sort(),['.active-execution'])){const owned=await json(path.join(arm,'.active-execution/owner.json'));assert(owned.pid===process.pid&&owned.execution===execution,'RUNTIME_OWNER_CLAIM_CHANGED');await rename(path.join(arm,'.active-execution'),path.join(arm,'rejected-unused-claim-'+execution));throw Error('FRESH_ARM_CHANGED_AFTER_CLAIM');}
  await mkdir(dir);let result,spawnAttempted=false,childStarted=false,childPid=null,provenNotStarted=true;
  await save(path.join(dir,'execution.json'),{protocol:EXECUTION_PROTOCOL,execution,caseId,mode:'fresh',generation:0,owner:OWNER,ownerPid:process.pid,manifestSha256,sourceSha256:checked.manifest.sourceSha256,startedAt:new Date().toISOString(),executeAuthorized:true});
  try{
    const credentials=await readCredentials();const descriptor=await buildDescriptor({...credentials,execution,caseId});await verify(folder,{expectedManifestSha256:manifestSha256});await save(path.join(dir,'source-configuration.json'),descriptor.publicState);
    result=await new Promise((resolve,reject)=>{let child;spawnAttempted=true;provenNotStarted=false;try{child=spawnImpl(descriptor.command,descriptor.args,{cwd:descriptor.cwd,env:descriptor.env,windowsHide:true,stdio:'inherit'});}catch(error){provenNotStarted=true;reject(error);return;}childStarted=Number.isSafeInteger(child.pid)&&child.pid>0;childPid=childStarted?child.pid:null;let spawnFailure;const marker=childStarted?lock.child(child.pid).catch(error=>{spawnFailure=safeFailure(error);child.kill();}):Promise.resolve();child.on('error',error=>{spawnFailure=safeFailure(error);if(!childStarted)provenNotStarted=true;});child.on('close',async(exitCode,signal)=>{try{await marker;resolve({exitCode,signal,spawnFailure});}catch(error){reject(error);}});});
  }catch(error){if(provenNotStarted)result={exitCode:1,signal:null,setupFailure:safeFailure(error)};else throw error;}
  assert(result&&(!spawnAttempted||childStarted||provenNotStarted),'RUNTIME_UNKNOWN_LAUNCH_OUTCOME');await save(path.join(dir,'process-result.json'),{protocol:EXECUTION_PROTOCOL,execution,closedAt:new Date().toISOString(),...result,spawnAttempted,childStarted,childPid,provenNotStarted:!childStarted&&provenNotStarted});
  const terminal=await inspectClosedRuntime({folder,manifestSha256,caseId,execution},{processProof,verify});await save(path.join(dir,'terminal.json'),terminal);await lock.release(path.join(dir,'released-executor-lock'));return terminal;
}
