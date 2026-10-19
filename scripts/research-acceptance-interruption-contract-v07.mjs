/** Explicit environment-interruption continuation. No natural-close synthesis,
 * original writes, credentials, network, model replacement or implicit retry. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify,isDeepStrictEqual} from 'node:util';
import {DatabaseSync,backup} from 'node:sqlite';
import {mkdir,readFile,readdir,writeFile,lstat,mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createRecoveryDAG} from './research-recovery-dag-v07.mjs';
import {inspectRuntime,regular,sha,fileHash,json,exact,OWNER,CASES,TARGET,PARAMETERS} from './research-acceptance-runtime-contract-v07.mjs';
import {objectiveFor,assertNoSecrets} from './current-agent-acceptance-v07.mjs';
export const INTERRUPTION_PROTOCOL='versioned_acceptance_environment_interruption_v1';
export const INTERRUPTION_EXECUTION='versioned_acceptance_interruption_execution_v1';
export const INTERRUPTION_TERMINAL='versioned_acceptance_interruption_terminal_v1';
export const HASH=/^[a-f0-9]{64}$/;
/** The SDK serializes the HTTP body separately from model.ts's logical request
 * fingerprint. Preserve observed wire bytes, then compare the WHOLE parsed
 * request. Never compare a compact-object hash directly to an HTTP-body hash. */
export function verifyPriorRequestProjection(bytes,expectedWireSha256,reconstructed){
  assert(Buffer.isBuffer(bytes)&&HASH.test(expectedWireSha256),'INTERRUPTION_REQUEST_PROJECTION_INPUT');
  assert.equal(sha(bytes),expectedWireSha256,'INTERRUPTION_OLD_WIRE_BYTES_CHANGED');
  const parsed=JSON.parse(bytes.toString('utf8'));
  // Preserve complete deep-strict equality without putting request bodies in
  // AssertionError.actual/expected and generic test/failure logs.
  assert(isDeepStrictEqual(reconstructed,parsed),'INTERRUPTION_FROZEN_REQUEST_RECONSTRUCTION_MISMATCH');
  return {wireRequestSha256:expectedWireSha256,wireBytes:bytes.length,storedObjectSha256:sha(JSON.stringify(parsed)),logicalRequestSha256:sha(JSON.stringify(reconstructed)),completeRequestObjectEqual:true,hashProtocol:'wire-bytes-and-model-json-stringify-v1'};
}
export const exists=file=>lstat(file).then(()=>true).catch(e=>{if(e.code==='ENOENT')return false;throw e;});
export const scoped=(root,file)=>{const r=path.relative(path.resolve(root),path.resolve(file));assert(r!==''&&!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep),'INTERRUPTION_PATH_OUTSIDE_SCOPE');return path.resolve(file);};
const alive=pid=>{try{process.kill(pid,0);return true;}catch(e){if(e.code==='ESRCH')return false;throw e;}};
const exec=promisify(execFile);
async function processBirth(pid){
  const command=`$ErrorActionPreference = 'Stop'; $items = @(Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}' -ErrorAction Stop); if ($items.Count -gt 1) { throw 'AMBIGUOUS_PROCESS_ID' }; if ($items.Count -eq 0) { 'null' } else { $p = $items[0]; [pscustomobject]@{ pid = [int]$p.ProcessId; startedAt = $p.CreationDate.ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress }`;
  const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:10000,maxBuffer:4096});
  const value=JSON.parse(stdout.trim());if(value===null)return null;assert(value.pid===pid&&Number.isFinite(Date.parse(value.startedAt)),'INTERRUPTION_PROCESS_BIRTH_UNPROVEN');return value.startedAt;
}
/** lastObservedAt is evidence the old process existed, NOT its death/exit time. */
export async function inspectInterruptedProcess(pid,lastObservedAt,{isAlive=alive,birth=processBirth,platform=process.platform}={}){
  assert(Number.isSafeInteger(pid)&&pid>0&&Number.isFinite(Date.parse(lastObservedAt)),'INTERRUPTION_PROCESS_IDENTITY');
  // Sandbox process.kill(pid,0) may hide a process. On Windows only a successful
  // authoritative numeric-PID CIM query can establish absence. Failure is not absence.
  if(platform!=='win32'){assert(!isAlive(pid),'INTERRUPTION_PROCESS_STILL_ALIVE_OR_UNKNOWN');return {pid,status:'not_running',basis:'process_signal_probe_non_windows',observedAt:new Date().toISOString(),naturalCloseProven:false};}
  const startedAt=await birth(pid);
  if(startedAt===null)return {pid,status:'not_running',basis:'authoritative_windows_cim',observedAt:new Date().toISOString(),naturalCloseProven:false};
  assert(Date.parse(startedAt)>Date.parse(lastObservedAt),'INTERRUPTION_PROCESS_STILL_ALIVE_OR_UNKNOWN');
  return {pid,status:'pid_reused_after_original_last_observation',currentProcessStartedAt:startedAt,lastObservedAt,naturalCloseProven:false};
}
export function publicMaterialChain(row,link,version,document,{ownerId,projectId,tasks=[],sourceConfiguration}){
  assert(link&&version&&document&&link.evidenceId===row.id&&link.projectId===projectId&&link.versionId===version.id&&version.documentId===document.id,'INTERRUPTION_PUBLIC_LINK_REQUIRED');
  assert(document.userId===ownerId&&document.originProjectId===projectId&&document.visibility==='public'&&document.kind==='evidence'&&!document.deletedAt,'INTERRUPTION_PUBLIC_DOCUMENT_AUTHORITY');
  const e=JSON.parse(row.data),v=JSON.parse(version.data);
  // Public search snippets are not authenticated platform content. Prove their
  // exact origin against a completed discovery task instead of banning a site
  // name, or trusting a freely asserted `public` / method field by itself.
  const discoveryProof=x=>{
    if(x.kind!=='search_snippet'||x.completeness!=='snippet'||x.method!=='site_search:tavily'||sourceConfiguration?.browserSessions!==false||sourceConfiguration?.privateMaterials!==false)return null;
    for(const task of tasks){
      if(task.runId!==row.runId||task.revision!==row.revision||task.status!=='completed'||!task.completedAt)continue;
      const spec=JSON.parse(task.spec),result=JSON.parse(task.result||'null');
      if(spec.kind!=='discover'||spec.sourceId!==x.sourceId||!['available','partial'].includes(result?.status))continue;
      const candidate=result.candidates?.find(c=>c.sourceId===x.sourceId&&c.url===x.url&&c.title===x.title&&c.snippet===x.text&&c.discoveryMethod===x.method);
      if(candidate)return {taskId:task.id,taskResultSha256:sha(task.result),method:x.method};
    }return null;
  };
  const proofs=[];
  const publicInput=x=>{
    if(['manual','survey','interview','experiment_result'].includes(x.kind)||x.sourceId==='manual'||x.visibility==='private'||x.metadata?.private===true||x.metadata?.visibility==='private'||x.metadata?.requiresPrivateAuthorization||x.metadata?.synthetic||x.metadata?.memory?.versionId||/browser|cookie|session|authenticated/i.test(x.method||''))return false;
    try{
      const urls=[x.url,x.canonicalUrl].filter(Boolean).map(u=>new URL(u));if(!urls.length||urls.some(u=>!['https:','http:'].includes(u.protocol)))return false;
      const authenticatedPlatform=['xiaohongshu','xhs'].includes(x.sourceId)||urls.some(u=>/(^|\.)(xiaohongshu\.com|xhslink\.com)$/.test(u.hostname));
      if(authenticatedPlatform||x.method==='site_search:tavily'){const proof=discoveryProof(x);if(!proof)return false;proofs.push(proof);}
      return true;
    }catch{return false;}
  };
  assert(publicInput(e)&&publicInput(v),'INTERRUPTION_PRIVATE_EVIDENCE_FORBIDDEN');
  // Same formal content identity as memory/policy.ts, including author/parent,
  // publication time, translation and deleted state; analysis metadata is not content.
  const content=x=>sha(JSON.stringify({text:x.text,title:x.title,author:x.author,parentId:x.parentId,publishedAt:x.publishedAt,translation:x.translation,deleted:x.metadata?.deleted===true}));
  assert(content(e)===content(v)&&content(v)===version.contentHash&&e.sourceId===v.sourceId&&e.url===v.url&&e.kind===v.kind,'INTERRUPTION_PUBLIC_VERSION_CONTENT_CHANGED');
  assertNoSecrets(Buffer.from(row.data),[]);return {evidenceId:row.id,documentId:document.id,versionId:version.id,versionContentSha256:version.contentHash,...(proofs.length?{publicDiscovery:proofs[0]}:{})};
}
export function assertInterruptedRun({run,project,user,identity,plan,evidence,counts,publicLinks},caseId,sourceSha256,now=Date.now()){
  assert(CASES.includes(caseId)&&run&&project&&user&&identity,'INTERRUPTION_DATABASE_SCOPE');
  assert(user.id===OWNER&&project.userId===OWNER&&run.projectId===project.id&&identity.runId===run.id&&identity.projectId===project.id&&identity.caseId===caseId&&identity.sourceSha256===sourceSha256&&identity.objectiveSha256===sha(objectiveFor(caseId)),'INTERRUPTION_DATABASE_IDENTITY');
  assert(run.engineVersion===3&&(run.serverAdvance===0||run.serverAdvance===false)&&run.objective===objectiveFor(caseId)&&project.ideaDescription===objectiveFor(caseId),'INTERRUPTION_NATIVE_SCOPE_CHANGED');
  assert(counts.User===1&&counts.Project===1&&counts.ValidationRun===1,'INTERRUPTION_DATABASE_NOT_ISOLATED');
  assert(['llmApiKey','tavilyApiKey','firecrawlApiKey','githubToken'].every(k=>!user[k]),'INTERRUPTION_STORED_CREDENTIALS_FORBIDDEN');
  assert(run.status==='running'&&['analyzing','evaluating','executing'].includes(run.currentStage)&&!run.error,'INTERRUPTION_ONLY_RUNNING_CHECKPOINT');
  const state=JSON.parse(run.researchState);assert(Number.isInteger(state.revision)&&state.revision>0&&!state.contentBlock&&state.evaluationWork?.status!=='blocked','INTERRUPTION_CONTENT_BLOCK_NOT_RECOVERABLE');
  const lease=run.leaseUntil===null?null:typeof run.leaseUntil==='number'?run.leaseUntil:Date.parse(run.leaseUntil);
  assert(lease===null||Number.isFinite(lease)&&lease<=now,'INTERRUPTION_LEASE_NOT_EXPIRED');
  assert(plan&&plan.runId===run.id&&plan.revision===state.revision&&plan.approvedAt,'INTERRUPTION_APPROVED_PLAN_REQUIRED');
  const p=JSON.parse(plan.data);assert(p.objective===run.objective&&Array.isArray(p.markets)&&p.markets.length===2&&p.markets.every(m=>['zh','en'].includes(m.language)&&!m.region&&m.priority===1),'INTERRUPTION_APPROVED_PLAN_SCOPE');
  assert(Array.isArray(publicLinks)&&publicLinks.length===evidence.length&&evidence.every(row=>row.runId===run.id&&publicLinks.some(p=>p.evidenceId===row.id)),'INTERRUPTION_EVIDENCE_PUBLIC_CHAIN_INCOMPLETE');
  return {runId:run.id,projectId:project.id,revision:state.revision,status:run.status,stage:run.currentStage,objectiveSha256:sha(run.objective),nativeStateSha256:sha(run.researchState),planSha256:sha(plan.data),updatedAt:run.updatedAt,leaseUntil:run.leaseUntil,leaseTokenSha256:run.leaseToken?sha(run.leaseToken):null,counts,publicLinks,approvedPlanPreserved:true,privateMaterials:false};
}
export function readInterruptedDatabase(file,{caseId,sourceSha256,identity,sourceConfiguration,now=Date.now()}){
  const db=new DatabaseSync(file,{readOnly:true});try{
    assert(Object.values(db.prepare('PRAGMA quick_check(1)').get()).every(x=>x==='ok'),'INTERRUPTION_SQLITE_INTEGRITY');
    const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(x=>x.name);assert(tables.every(x=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(x)),'INTERRUPTION_SQLITE_TABLE_NAME');
    const counts=Object.fromEntries(tables.map(t=>[t,db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n]));
    const rows=t=>db.prepare(`SELECT * FROM "${t}"`).all();const run=rows('ValidationRun')[0],project=rows('Project')[0],user=rows('User')[0];
    const state=JSON.parse(run.researchState),plan=db.prepare('SELECT * FROM ResearchPlan WHERE runId=? AND revision=? ORDER BY version DESC LIMIT 1').get(run.id,state.revision),evidence=rows('ResearchEvidence');
    const links=rows('ResearchEvidenceLink'),versions=rows('ResearchDocumentVersion'),documents=rows('ResearchDocument'),tasks=rows('ResearchTask');
    const publicLinks=evidence.map(row=>{const link=links.find(x=>x.evidenceId===row.id),version=versions.find(x=>x.id===link?.versionId),document=documents.find(x=>x.id===version?.documentId);return publicMaterialChain(row,link,version,document,{ownerId:OWNER,projectId:project.id,tasks,sourceConfiguration});});
    const stateProof=assertInterruptedRun({run,project,user,identity,plan,evidence,counts,publicLinks},caseId,sourceSha256,now);
    const incompleteSteps=tables.includes('AgentStep')?rows('AgentStep').filter(s=>s.runId===run.id&&['running','pending'].includes(s.status)).map(s=>({id:s.id,sequence:s.sequence,stage:s.stage,tool:s.tool,status:s.status,inputSha256:sha(s.input||''),outputSha256:sha(s.output||''),startedAt:s.startedAt,completedAt:s.completedAt})):[];
    const rowHashes={};for(const table of tables){const entries=rows(table).map(row=>sha(JSON.stringify(row))).sort();rowHashes[table]={count:entries.length,sha256:sha(JSON.stringify(entries))};}
    return {...stateProof,incompleteSteps,rowHashes,allRowsSha256:sha(JSON.stringify(rowHashes))};
  }finally{db.close();}
}
/** Read a pinned copy only: WAL replay / SQLite recovery may write the copy,
 * never the old database. Original DB/WAL/SHM bytes are rehashed by the DAG. */
export async function copyConsistentDatabase({sourceFiles,destination,readSource=readFile}){
  assert(sourceFiles['research.db']&&Object.keys(sourceFiles).every(n=>['research.db','research.db-wal','research.db-shm','research.db-journal'].includes(n)),'INTERRUPTION_DATABASE_FILES');
  assert(!sourceFiles['research.db-journal'],'INTERRUPTION_HOT_ROLLBACK_JOURNAL_REQUIRES_REVIEW');
  assert(!sourceFiles['research.db-shm']||sourceFiles['research.db-wal'],'INTERRUPTION_ORPHAN_SHM');
  await mkdir(destination);const staging=path.join(destination,'raw');await mkdir(staging);
  for(const [name,entry]of Object.entries(sourceFiles)){const bytes=await readSource(entry.file);assert.equal(sha(bytes),entry.sha256,'INTERRUPTION_DATABASE_CHANGED_BEFORE_COPY');await writeFile(path.join(staging,name),bytes,{flag:'wx'});}
  const output=path.join(destination,'consistent.db'),copy=new DatabaseSync(path.join(staging,'research.db'));
  try{assert(Object.values(copy.prepare('PRAGMA quick_check(1)').get()).every(x=>x==='ok'),'INTERRUPTION_COPY_SQLITE_INTEGRITY');await backup(copy,output);}finally{copy.close();}
  const after={};for(const [name,entry]of Object.entries(sourceFiles)){assert.equal(sha(await readSource(entry.file)),entry.sha256,'INTERRUPTION_DATABASE_CHANGED_DURING_COPY');after[name]=entry.sha256;}
  return {database:output,sha256:await fileHash(output),originalFiles:after,method:'pinned_raw_copy_then_sqlite_backup_copy_only',originalDatabaseWrites:0};
}
export async function interruptedRequestLedger(directory,{read=json,hash=fileHash,list=readdir}={}){
  const files=await list(directory),starts=files.filter(f=>/^\d{6}\.started\.json$/.test(f)).sort(),calls=[];
  assert(starts.length>0,'INTERRUPTION_REQUEST_LEDGER_EMPTY');
  for(const [i,name]of starts.entries()){
    const stem=name.slice(0,6);assert(Number(stem)===i+1&&files.includes(stem+'.request.json'),'INTERRUPTION_REQUEST_SEQUENCE');
    const a=await read(path.join(directory,name));assert(a.number===i+1&&a.outcome==='started'&&HASH.test(a.requestSha256)&&Number.isFinite(Date.parse(a.startedAt)),'INTERRUPTION_STARTED_RECEIPT');assert.equal(await hash(path.join(directory,stem+'.request.json')),a.requestSha256,'INTERRUPTION_REQUEST_BYTES_CHANGED');
    const done=files.includes(stem+'.finished.json')?await read(path.join(directory,stem+'.finished.json')):null;
    if(done){assert(done.number===a.number&&done.startedAt===a.startedAt&&done.requestSha256===a.requestSha256&&done.outcome!=='started'&&Number.isFinite(Date.parse(done.endedAt)),'INTERRUPTION_FINISHED_RECEIPT');if(done.responseSha256)assert.equal(await hash(path.join(directory,stem+'.response.raw.json')),done.responseSha256,'INTERRUPTION_RESPONSE_BYTES_CHANGED');}
    else assert(i===starts.length-1,'INTERRUPTION_NONTAIL_UNKNOWN_REQUEST');
    calls.push({...a,closure:done?'closed':'unknown_external_interruption',...(done?{finished:done}:{unknownResponseFilePresent:files.includes(stem+'.response.raw.json')}),costUsd:null});
  }
  assert(files.every(f=>/^\d{6}\.(?:started\.json|finished\.json|request\.json|response\.raw\.json)$/.test(f)&&starts.includes(f.slice(0,6)+'.started.json')),'INTERRUPTION_ORPHAN_REQUEST_FILE');
  const last=calls.at(-1);assert(last.closure==='unknown_external_interruption','INTERRUPTION_LAST_REQUEST_NOT_UNKNOWN');
  // Old journals do not prove logical-call IDs or retain all retry headers.
  // Conservatively count every contiguous identical payload/purpose, including
  // HTTP 408/409/429/5xx responses. Never reset the budget at an HTTP receipt.
  let priorPhysicalAttempts=1;for(let i=calls.length-2;i>=0;i--){const c=calls[i];if(c.requestSha256!==last.requestSha256||c.purpose!==last.purpose)break;priorPhysicalAttempts++;}
  assert(priorPhysicalAttempts<=3,'INTERRUPTION_PREVIOUS_RETRY_BUDGET_INVALID');
  return {requests:calls.length,closedRequests:calls.length-1,unknownRequests:1,knownUsageRequests:calls.filter(c=>c.finished?.usageKnown===true).length,unknownUsageRequests:calls.filter(c=>c.closure!=='closed'||c.finished?.usageKnown!==true).length,last:{number:last.number,purpose:last.purpose,startedAt:last.startedAt,requestSha256:last.requestSha256,responsePresentButUncommitted:last.unknownResponseFilePresent},priorPhysicalAttempts,remainingPhysicalAttempts:3-priorPhysicalAttempts,costUsd:null,naturalClosure:false};
}
async function captureTree(dag,folder,prefix='',exclude=new Set()){
  const out={};await dag.exact(folder);for(const name of (await readdir(folder)).sort()){if(exclude.has(name))continue;const f=path.join(folder,name),s=await dag.exact(f),relative=prefix?prefix+'/'+name:name;if(s.isDirectory())Object.assign(out,await captureTree(dag,f,relative));else{const b=await dag.blob(f);out[relative]={sha256:b.sha256,bytes:b.bytes.length};}}return out;
}
export async function inspectInterruption({folder,manifestSha256,caseId,execution},{verify=inspectRuntime,processProof=inspectInterruptedProcess,now=Date.now(),scratchRoot=tmpdir()}={}){
  assert(HASH.test(manifestSha256)&&CASES.includes(caseId)&&/^[\w-]+$/.test(execution),'INTERRUPTION_EXPLICIT_SCOPE');
  const checked=await verify(folder,{expectedManifestSha256:manifestSha256}),arm=path.join(folder,caseId+'-engine3'),dir=path.join(arm,execution),lock=path.join(arm,'.active-execution'),dag=createRecoveryDAG({boundary:folder});
  const get=async f=>JSON.parse((await dag.blob(f)).bytes),record=await get(path.join(dir,'execution.json')),owner=await get(path.join(lock,'owner.json')),child=await get(path.join(lock,'child.json')),worker=await get(path.join(lock,'worker.json'));
  assert(!await exists(path.join(dir,'process-result.json'))&&!await exists(path.join(dir,'terminal.json')),'INTERRUPTION_NOT_AN_UNCLOSED_EXECUTION');
  assert(record.protocol==='versioned_acceptance_fresh_execution_v1'&&record.generation===0&&record.mode==='fresh'&&record.manifestSha256===manifestSha256&&record.caseId===caseId&&record.execution===execution&&record.owner===OWNER&&record.sourceSha256===checked.manifest.sourceSha256,'INTERRUPTION_PARENT_EXECUTION_SCOPE');
  assert(owner.pid===record.ownerPid&&owner.execution===execution&&child.pid===worker.ppid&&worker.ownerPid===owner.pid&&worker.execution===execution&&worker.caseId===caseId&&new Set([owner.pid,child.pid,worker.pid]).size===3,'INTERRUPTION_PARENT_CLAIM_IDENTITY');
  const ledger=await interruptedRequestLedger(path.join(dir,'calls'),{read:get,hash:async f=>(await dag.blob(f)).sha256});
  const proof=await Promise.all([owner.pid,child.pid,worker.pid].map(pid=>processProof(pid,ledger.last.startedAt)));
  const sourceConfiguration=await get(path.join(dir,'source-configuration.json'));
  assert(sourceConfiguration.manifestSha256===manifestSha256&&sourceConfiguration.caseId===caseId&&sourceConfiguration.execution===execution&&exact(sourceConfiguration.gateway,TARGET)&&sourceConfiguration.browserSessions===false&&sourceConfiguration.privateMaterials===false&&sourceConfiguration.modelTimeoutMs===PARAMETERS.modelTimeoutMs,'INTERRUPTION_SOURCE_CONFIGURATION_IDENTITY');
  assert(exact(sourceConfiguration.sourceCapabilities.map(c=>({id:c.id,credentialRef:c.credentialRef,endpoint:c.endpoint,qualification:c.qualification})),checked.manifest.sourceConfiguration.services.map(c=>({id:c.id,credentialRef:c.credentialRef,endpoint:c.endpoint,qualification:c.qualification}))),'INTERRUPTION_SOURCE_CONFIGURATION_SCOPE');
  const identity=await get(path.join(arm,'identity.json')),artifactPins=await captureTree(dag,dir,'',new Set(['vite-cache'])),lockPins=await captureTree(dag,lock),databaseFiles={};
  for(const name of ['research.db','research.db-wal','research.db-shm','research.db-journal'])if(await exists(path.join(arm,name))){const b=await dag.blob(path.join(arm,name));databaseFiles[name]={file:b.path,sha256:b.sha256,bytes:b.bytes.length};}
  const scratch=await mkdtemp(path.join(scratchRoot,'n2c-interruption-inspect-')),copied=await copyConsistentDatabase({sourceFiles:databaseFiles,destination:path.join(scratch,'snapshot')}),state=readInterruptedDatabase(copied.database,{caseId,sourceSha256:checked.manifest.sourceSha256,identity,sourceConfiguration,now});
  const verifyDead=async()=>{await Promise.all([owner.pid,child.pid,worker.pid].map(pid=>processProof(pid,ledger.last.startedAt)));assert(!await exists(path.join(dir,'process-result.json'))&&!await exists(path.join(dir,'terminal.json')),'INTERRUPTION_PARENT_CLOSED_DURING_READ');};dag.assertAtSeal(verifyDead);const diagnostics=await dag.seal();
  const checkpoint={protocol:INTERRUPTION_PROTOCOL,parent:{folder:checked.folder,batch:checked.manifest.batch,manifestSha256,caseId,execution,sourceSha256:checked.manifest.sourceSha256,dependencyFilesSha256:checked.manifest.dependencies.filesSha256},identity,identitySha256:sha(JSON.stringify(identity)),artifactPins,lockPins,databaseFiles:Object.fromEntries(Object.entries(databaseFiles).map(([n,v])=>[n,{sha256:v.sha256,bytes:v.bytes}])),databaseState:state,sourceConfigurationSha256:sha(JSON.stringify(sourceConfiguration)),requestLedger:ledger,registeredPids:[owner.pid,child.pid,worker.pid],lastObservedAt:ledger.last.startedAt,originalNaturalClosure:false,originalFilesModified:false,knownCostUsd:null};
  return {eligible:ledger.remainingPhysicalAttempts>0,checkpoint,checkpointSha256:sha(JSON.stringify(checkpoint)),processProof:proof,checked,consistentDatabase:copied.database,consistentDatabaseSha256:copied.sha256,scratchDirectory:scratch,diagnostics,originalDatabaseWrites:0,credentialsRead:false,networkCalls:0};
}
/** Cross-process remainder applies until a known response arrives. A changed
 * first prompt is NOT silently treated as another task or a budget reset. */
export function interruptionRetryBudget(ledger){
  assert(ledger.unknownRequests===1&&HASH.test(ledger.last?.requestSha256)&&Number.isInteger(ledger.remainingPhysicalAttempts)&&ledger.remainingPhysicalAttempts>=0&&ledger.remainingPhysicalAttempts<=2,'INTERRUPTION_RETRY_LEDGER');
  let used=0,resolved=false;return {before(body){if(resolved)return {restricted:false};assert.equal(sha(body),ledger.last.requestSha256,'INTERRUPTION_FIRST_PAYLOAD_CHANGED');assert(used<ledger.remainingPhysicalAttempts,'INTERRUPTION_RETRY_BUDGET_EXHAUSTED');used++;return {restricted:true,attempt:used,totalPhysicalAttempts:ledger.priorPhysicalAttempts+used,oldOutcome:'unknown'};},response(response){if(response.status>=200&&response.status<300)resolved=true;},state(){return {used,resolved,originalUnknownPreserved:true};}};
}
