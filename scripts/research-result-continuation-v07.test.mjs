/** Offline, synthetic engineering contracts, NOT real research or model results.
 * The positive path uses the actual runtime/interruption inspectors, real SQLite
 * snapshots/exports and actual OS process-absence probes. No inspector is mocked,
 * no worker/model/source network request is made, and no real batch is touched. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,copyFile,rm} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {FIXTURES,OWNER,TARGET,objectiveFor,treeDigest} from './current-agent-acceptance-v07.mjs';
import {prepareRuntime} from './research-acceptance-runtime-v07.mjs';
import {fileHash,sha,inventory,CASES,PARAMETERS,RUNTIME_KIND} from './research-acceptance-runtime-contract-v07.mjs';
import {inspectInterruption,INTERRUPTION_EXECUTION} from './research-acceptance-interruption-contract-v07.mjs';
import {inspectInterruptionTerminal,claimInterruptedParent,INTERRUPTION_HELPERS,SOURCE_TRANSITION_PROTOCOL} from './research-acceptance-interruption-v07.mjs';
import {COMPLETED_TABLES} from './research-acceptance-runtime-execution-v07.mjs';
import {validateResultSource,readSealedResult,RESULT_HOME} from './research-result-reader-v07.mjs';
import {inspectRevisionParent,REQUIRED_POLICIES,HISTORY_TABLES} from './research-revision-action-v07.mjs';

const workspace=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const bytes=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const save=async(file,value)=>{await mkdir(path.dirname(file),{recursive:true});const data=Buffer.isBuffer(value)?value:typeof value==='string'?Buffer.from(value):bytes(value);await writeFile(file,data);return sha(data);};
const registration={kind:'explicit_public_source_configuration_v1',searchProvider:'tavily',scrapeProvider:'auto',services:[{id:'tavily',credentialRef:'TAVILY_API_KEY',endpoint:'https://api.tavily.com',qualification:'operator_declared_public_api_access_not_network_verified'}]};
const caseId='sparse',runId='synthetic-run',projectId='synthetic-project',startedAt='2026-01-01T00:00:00.000Z';
const oldExecution='synthetic-interrupted',newExecution='synthetic-completed';
// These are only fixture identities. Their absence is checked by the real OS
// probe, not evidence that a real research process previously ran or exited.
const pids=[2147483601,2147483602,2147483603];
const selector=()=>({kind:'acceptance-runtime-continuation',batch:'acceptance-runtime-synthetic-successor',caseId,execution:newExecution,manifestSha256:'a'.repeat(64),readySha256:'b'.repeat(64),processSha256:'c'.repeat(64),terminalSha256:'d'.repeat(64)});

function packet(){const objective=objectiveFor(caseId);return {caseId,objective,audience:FIXTURES[caseId].audience,plan:{objective,targetUsers:FIXTURES[caseId].audience,sourceIds:['github'],markets:[{language:'zh',priority:1},{language:'en',priority:1}],hypotheses:[{id:'h1',question:'What remains unknown?',importance:'core'}]},evidence:[{id:'e1',sourceId:'github',url:'https://github.com/example/repo/issues/1',text:'Public example does not establish payment.',kind:'discussion',method:'official_api',hypothesisIds:['h1'],language:'en'}],evaluation:{hypotheses:[{hypothesisId:'h1',status:'insufficient',rationale:'Public example only',supportingEvidenceIds:[],opposingEvidenceIds:[],citations:[],contextCitations:[{evidenceId:'e1',quote:'Public example'}]}],sufficiency:'insufficient',opportunity:'uncertain',summary:'Payment unknown',marketFindings:[],conflicts:[],unknowns:['Payment unknown'],nextActions:['Validate with people']},report:'# Synthetic report\n\nPublic example [evidence:e1]. Payment remains unknown.'};}
function databaseRows(p,completed){
  const artifacts={report:p.report,actionPlan:'Synthetic engineering fixture only',mode:'report'};
  const run={id:runId,projectId,status:completed?'completed':'running',currentStage:completed?'completed':'analyzing',error:null,engineVersion:3,serverAdvance:false,objective:p.objective,researchState:JSON.stringify({revision:1,...REQUIRED_POLICIES}),updatedAt:startedAt,leaseUntil:null,leaseToken:null};
  const rows={
    User:[{id:OWNER,llmApiKey:null,tavilyApiKey:null,firecrawlApiKey:null,githubToken:null}],
    Project:[{id:projectId,userId:OWNER,ideaDescription:p.objective,targetUsers:p.audience}],
    ValidationRun:[run],
    ResearchPlan:[{id:'plan',runId,revision:1,version:1,approvedAt:startedAt,data:JSON.stringify(p.plan)}],
    ResearchEvidence:completed?[{id:'e1',runId,revision:1,sourceId:'github',kind:'discussion',hypothesisIds:'["h1"]',data:JSON.stringify(p.evidence[0]),dedupeKey:'synthetic-e1',contentHash:sha(p.evidence[0].text)}]:[],
    ResearchEvaluation:completed?[{id:'evaluation',runId,revision:1,data:JSON.stringify(p.evaluation)}]:[],
    ResearchSnapshot:completed?[{id:'snapshot',runId,revision:1,approvedAt:startedAt,report:p.report,artifacts:JSON.stringify(artifacts),plan:JSON.stringify(p.plan),evaluation:JSON.stringify(p.evaluation),evidence:JSON.stringify(p.evidence)}]:[],
  };
  for(const table of [...COMPLETED_TABLES,...HISTORY_TABLES,'ResearchEvidenceLink','ResearchDocumentVersion','ResearchDocument','Survey','ImportedResponseFile','ResearchGroupMembership','ResearchMemoryGrant','ResearchMemoryUsage'])rows[table]??=[];
  return {rows,artifacts};
}
async function writeDatabase(file,rows,schemaRows){
  const db=new DatabaseSync(file);try{
    for(const [table,entries]of Object.entries(rows)){
      const example=schemaRows[table]?.[0]||entries[0]||{id:'',runId:'',revision:1},columns=Object.keys(example);
      db.exec(`CREATE TABLE "${table}" (${columns.map(k=>`"${k}" ${typeof example[k]==='boolean'?'BOOLEAN':typeof example[k]==='number'?'INTEGER':'TEXT'}`).join(',')})`);
      for(const row of entries)db.prepare(`INSERT INTO "${table}" VALUES (${columns.map(()=>'?').join(',')})`).run(...columns.map(k=>typeof row[k]==='boolean'?Number(row[k]):row[k]??null));
    }
  }finally{db.close();}
}
async function fixture(){
  const home=tmpdir(),root=await mkdtemp(path.join(home,'n2c-result-continuation-')),oldTemp=process.env.TEMP,oldTmp=process.env.TMP;
  // Inspectors' SQLite backups are confined to this test's disposable root.
  await mkdir(path.join(root,'scratch'));process.env.TEMP=path.join(root,'scratch');process.env.TMP=path.join(root,'scratch');
  const cleanup=async()=>{if(oldTemp===undefined)delete process.env.TEMP;else process.env.TEMP=oldTemp;if(oldTmp===undefined)delete process.env.TMP;else process.env.TMP=oldTmp;assert.equal(path.dirname(path.resolve(root)),path.resolve(home));assert(path.basename(root).startsWith('n2c-result-continuation-'));await rm(root,{recursive:true,force:true});};
  try{
    for(const name of ['package.json','package-lock.json','tsconfig.json'])await save(path.join(root,name),'{}');
    await save(path.join(root,'src/synthetic.ts'),'export const generation = 0;');await save(path.join(root,'prisma/schema.prisma'),'// Synthetic contract schema; no real app database');await save(path.join(root,'prisma/migrations/fixture/migration.sql'),'-- Synthetic, not executed');await mkdir(path.join(root,RESULT_HOME),{recursive:true});
    for(const name of INTERRUPTION_HELPERS)await save(path.join(root,'scripts',name),await readFile(path.join(workspace,'scripts',name)));
    for(const name of ['vitest/vitest.mjs','prisma/build/index.js','@prisma/client/default.js','.prisma/client/index.js','.prisma/client/schema.prisma','@prisma/client/runtime/library.js','openai/package.json','typescript/lib/typescript.js','.package-lock.json'])await save(path.join(root,'node_modules',name),'/* synthetic dependency bytes; never executed */');
    const parent=await prepareRuntime({workspaceRoot:root,batch:'acceptance-runtime-synthetic-parent',registration,sourceSha256:await treeDigest(root)}),parentArm=path.join(parent.folder,caseId+'-engine3'),parentDir=path.join(parentArm,oldExecution),p=packet(),completed=databaseRows(p,true),unfinished=databaseRows(p,false);
    await writeDatabase(path.join(parentArm,'research.db'),unfinished.rows,completed.rows);
    const id={runId,projectId,caseId,objectiveSha256:sha(p.objective),sourceSha256:parent.manifest.sourceSha256};await save(path.join(parentArm,'identity.json'),id);
    await save(path.join(parentDir,'execution.json'),{protocol:'versioned_acceptance_fresh_execution_v1',generation:0,mode:'fresh',caseId,execution:oldExecution,manifestSha256:parent.manifestSha256,owner:OWNER,ownerPid:pids[0],sourceSha256:parent.manifest.sourceSha256});
    const lock=path.join(parentArm,'.active-execution');await save(path.join(lock,'owner.json'),{pid:pids[0],execution:oldExecution});await save(path.join(lock,'child.json'),{pid:pids[1]});await save(path.join(lock,'worker.json'),{pid:pids[2],ppid:pids[1],ownerPid:pids[0],execution:oldExecution,caseId});
    const request=bytes({synthetic:true,model:TARGET.model}),receipt={number:1,purpose:'synthetic-offline',outcome:'started',startedAt,requestSha256:sha(request)};
    await save(path.join(parentDir,'calls/000001.request.json'),request);await save(path.join(parentDir,'calls/000001.started.json'),receipt);
    await save(path.join(parentDir,'source-configuration.json'),{manifestSha256:parent.manifestSha256,caseId,execution:oldExecution,gateway:TARGET,browserSessions:false,privateMaterials:false,modelTimeoutMs:PARAMETERS.modelTimeoutMs,sourceCapabilities:registration.services});
    const interrupted=await inspectInterruption({folder:parent.folder,manifestSha256:parent.manifestSha256,caseId,execution:oldExecution});
    assert.equal(interrupted.checkpoint.requestLedger.unknownRequests,1);
    const helpers=await inventory(path.join(root,'scripts'));await save(path.join(root,'src/synthetic.ts'),'export const generation = 1;');
    const continuation={protocol:SOURCE_TRANSITION_PROTOCOL,parentFolder:parent.folder,parentManifestSha256:parent.manifestSha256,parentSourceSha256:parent.manifest.sourceSha256,originalNaturalClosure:false,originalFilesModified:false,privateMaterials:false,helpers,cases:Object.fromEntries(CASES.map(id=>[id,{execution:oldExecution,checkpointSha256:interrupted.checkpointSha256}]))};
    const child=await prepareRuntime({workspaceRoot:root,batch:selector().batch,registration,sourceSha256:await treeDigest(root),continuation}),arm=path.join(child.folder,caseId+'-engine3'),dir=path.join(arm,newExecution),proofDir=path.join(child.folder,'continuations',caseId);
    for(const name of INTERRUPTION_HELPERS)await save(path.join(child.folder,'interruption-helper',name),await readFile(path.join(root,'scripts',name)));
    const parentProofSha256=await save(path.join(proofDir,'parent-proof.json'),{checkpoint:interrupted.checkpoint,checkpointSha256:interrupted.checkpointSha256,processProof:interrupted.processProof,consistentDatabaseSha256:interrupted.consistentDatabaseSha256});
    await copyFile(interrupted.consistentDatabase,path.join(proofDir,'parent-backup.db'));
    await save(path.join(arm,'identity.json'),{...id,sourceSha256:child.manifest.sourceSha256});await writeDatabase(path.join(arm,'research.db'),completed.rows,completed.rows);
    // These explicit synthetic receipts exercise the sealed-result consumer's
    // current contract. They do not claim this fixture ran a production probe;
    // the native controller probe has its own offline execution tests.
    const databasePreparedSha256=await fileHash(path.join(arm,'research.db')),taskKeys=['synthetic-exact-old-work'],logicalTaskKey=sha(JSON.stringify(taskKeys));
    const projectionBody={protocol:'reviewed-source-transition-v2',syntheticOfflineFixture:true,caseId,runId,projectId,revision:1,sourceManifestSha256:parent.manifestSha256,sourceExecution:oldExecution,sourceCodeSha256:parent.manifest.sourceSha256,targetCodeSha256:child.manifest.sourceSha256,sourceRequestSha256:receipt.requestSha256,targetRequestSha256:receipt.requestSha256,sourceCallNumber:1,priorPhysicalAttempts:1,lastObservedAt:startedAt,sourceTaskKeys:taskKeys,successorTaskKeys:taskKeys,kind:'analysis',purpose:receipt.purpose,logicalTaskKey,oldPayloadExactlyReconstructed:true,allPriorWorkCovered:true,responseReused:false,originalOutcome:'unknown',newTaskPhysicalLimit:2};
    const mappingSha256=sha(JSON.stringify(projectionBody)),projection={...projectionBody,mappingSha256,exactPriorWork:true,registrationReplayIdempotent:true,resumePreservesExactRequest:true,databasePreparedSha256,registration:{protocol:'exact-inflight-work-v1',ownerId:OWNER,runId,revision:1,kind:'analysis',status:'ready',taskKeys,logicalTaskKey,requestSha256:receipt.requestSha256,mappingSha256},modelResponsesGenerated:0,networkCalls:0,oldDatabaseWrites:0};
    const probe={protocol:'exact-inflight-recovery-probe-v1',syntheticOfflineFixture:true,caseId,preparedDatabaseSha256:databasePreparedSha256,sourceTaskKeys:taskKeys,priorPhysicalAttempts:1,initialUsedSlots:1,syntheticKnownRetrySetup:false,simulatedReservations:2,
      interruptionRetainsRegistration:true,duplicateRegistrationIdempotent:true,repeatResumePreservesBudget:true,staleExecutorRejected:true,pauseRejectsBusinessCommit:true,leaseTakeoverRejectsBusinessCommit:true,unapprovedUnknownRejected:true,unrelatedQuotaRejected:true,actualControllerRequestMatchesProjection:true,exactBusinessCommit:true,registrationClearedInBusinessCommit:true,businessFailureRollsBackWorkAndRegistration:true,controllerReplaysResponseAfterCommitFailure:true,nextAdvanceUsesNewWork:true,priorUnknownBytesPreserved:true,completedResponseReplayNoNewAttempt:true,
      networkCalls:0,actualModelCalls:0,credentialsRead:false,preparedDatabaseWrites:0,qualityAcceptance:false};
    const projectionSha256=await save(path.join(proofDir,'projection.json'),projection),projectionInputSha256=await save(path.join(proofDir,'projection-input.json'),{syntheticOfflineFixture:true});
    const controllerProbeSha256=await save(path.join(proofDir,'controller-probe.json'),probe),controllerProbeInputSha256=await save(path.join(proofDir,'controller-probe-input.json'),{syntheticOfflineFixture:true});
    const entry={checkpointSha256:interrupted.checkpointSha256,parentProofSha256,projectionSha256,projectionInputSha256,controllerProbeSha256,controllerProbeInputSha256,backupSha256:await fileHash(path.join(proofDir,'parent-backup.db')),databasePreparedSha256,identitySha256:await fileHash(path.join(arm,'identity.json')),unknownExternalRequestsPreserved:1};
    const readySha256=await save(path.join(child.folder,'continuation-ready.json'),{protocol:SOURCE_TRANSITION_PROTOCOL,inflightWorkProtocol:'exact-inflight-work-v1',manifestSha256:child.manifestSha256,sourceSha256:child.manifest.sourceSha256,parentManifestSha256:parent.manifestSha256,cases:{[caseId]:entry},originalFilesModified:false,credentialsRead:false,modelResponsesGenerated:0,networkCalls:0});
    const parentClaim=await claimInterruptedParent({workspaceRoot:root,parent:interrupted.checkpoint.parent,childFolder:child.folder,caseId,execution:newExecution,manifestSha256:child.manifestSha256});
    await save(path.join(dir,'execution.json'),{protocol:INTERRUPTION_EXECUTION,mode:'source_transition_resume',generation:1,execution:newExecution,caseId,manifestSha256:child.manifestSha256,readySha256,parentCheckpointSha256:interrupted.checkpointSha256,ownerPid:process.pid,parentClaim:{file:parentClaim.file,sha256:parentClaim.sha256}});
    await save(path.join(dir,'released-executor-lock/owner.json'),{pid:process.pid,execution:newExecution});await save(path.join(dir,'released-executor-lock/child.json'),{pid:pids[1]});await save(path.join(dir,'released-executor-lock/worker.json'),{pid:pids[2],ppid:pids[1],ownerPid:process.pid,execution:newExecution,caseId});
    const processSha256=await save(path.join(dir,'process-result.json'),{protocol:INTERRUPTION_EXECUTION,execution:newExecution,exitCode:0,signal:null,childStarted:true,childPid:pids[1],closedAt:startedAt});
    await save(path.join(dir,'runtime-integrity.final.json'),{kind:'versioned_acceptance_runtime_integrity_v1',manifestSha256:child.manifestSha256,sourceSha256:child.manifest.sourceSha256,dependencyFilesSha256:child.manifest.dependencies.filesSha256,fullFinalInspection:true});
    await save(path.join(dir,'calls/000001.request.json'),request);await save(path.join(dir,'calls/000001.started.json'),receipt);
    const response=bytes({syntheticOfflineFixture:true});await save(path.join(dir,'calls/000001.response.raw.json'),response);await save(path.join(dir,'calls/000001.finished.json'),{...receipt,endedAt:'2026-01-01T00:00:01.000Z',outcome:'returned',httpStatus:200,responseSha256:sha(response),usageKnown:true});
    const run={id:runId,project_id:projectId,objective:p.objective,engine_version:3,server_advance:false,status:'completed',error:null,research:{revision:1,snapshotId:'snapshot',planApproved:true,plan:p.plan,evidence:p.evidence,evaluation:p.evaluation,artifacts:completed.artifacts}};
    await save(path.join(dir,'run.json'),run);await save(path.join(dir,'report.md'),p.report);await save(path.join(dir,'metrics.json'),{kind:RUNTIME_KIND,caseId,sourceSha256:child.manifest.sourceSha256,freshResearch:false,resumedExistingResearch:true,status:'completed_pending_independent_semantic_review',runId,projectId,physicalRequestsThisExecution:1,unknownUsageRequests:0,citationIntegrity:{missingIds:0,nonExactQuotes:0,missingReportReferences:0}});
    for(const table of COMPLETED_TABLES)await save(path.join(dir,'database-'+table+'.json'),completed.rows[table]);
    const s={...selector(),manifestSha256:child.manifestSha256,readySha256,processSha256};
    const terminal=await inspectInterruptionTerminal({folder:child.folder,...s});s.terminalSha256=await save(path.join(dir,'terminal.json'),terminal);
    return {root,parent,child,parentDir,parentArm,dir,proofDir,s,p,terminal,cleanup};
  }catch(error){await cleanup();throw error;}
}

test('continuation is an explicit eight-field source, never an old fresh selector',()=>{
  assert.equal(validateResultSource(selector()).kind,'acceptance-runtime-continuation');
  for(const mutate of [s=>delete s.readySha256,s=>s.readySha256='latest',s=>s.kind='acceptance-runtime',s=>s.extra=true,s=>s.batch='same-material-bound-x']){const s=selector();mutate(s);assert.throws(()=>validateResultSource(s),/RESULT_/);}
  const old={...selector(),kind:'acceptance-runtime'};delete old.readySha256;assert.equal(validateResultSource(old).kind,'acceptance-runtime');
});

test('real full inspector chain reads only sealed continuation and preserves unknown ancestry',{timeout:240000},async t=>{
  const f=await fixture();try{
    await t.test('positive read retains resumed lane, parent unknown and all source pins',async()=>{
      const result=await readSealedResult(f.s,{workspaceRoot:f.root});assert.deepEqual(result.packet,f.p);assert.equal(result.identity.nativeFreshRun,false);assert.equal(result.identity.resumedExistingResearch,true);assert.equal(result.identity.acceptanceLane,'native_source_transition_continuation');assert.equal(result.proof.continuation.parentUnknownRequests,1);assert.equal(result.proof.continuation.parentNaturalClosure,false);assert.equal(result.proof.continuation.parentOutcome,'unknown_external_interruption');assert.equal(result.proof.continuation.costUsd,null);assert.equal(result.qualityAcceptance,false);assert.equal(result.humanReview,'not_performed');
      for(const ending of ['/continuation-ready.json','/parent-proof.json','/parent-backup.db','/claim.json','/synthetic-interrupted/calls/000001.started.json','/synthetic-interrupted/calls/000001.request.json'])assert(Object.keys(result.sourcePins).some(file=>file.endsWith(ending)),ending);
      assert.equal(Object.keys(result.sourcePins).filter(file=>file.endsWith('/research.db')).length,2);
    });
    await t.test('confirmed successor is a revision parent without claiming fresh research',async()=>{
      const result=await inspectRevisionParent(f.s,{workspaceRoot:f.root});assert.equal(result.sourceState.snapshotId,'snapshot');assert.equal(result.sourceState.revision,1);assert.equal(result.parentIdentity.nativeFreshRun,false);assert.equal(result.continuation.parentUnknownRequests,1);assert.equal(result.continuation.parentNaturalClosure,false);assert.equal(result.qualityAcceptance,false);
    });
    await t.test('old seven-field kind cannot impersonate a successor',async()=>{
      const old={...f.s,kind:'acceptance-runtime'};delete old.readySha256;await assert.rejects(readSealedResult(old,{workspaceRoot:f.root}),/RUNTIME_EXECUTION_IDENTITY/);
    });
    const changedFile=async(file,change,operation)=>{const original=await readFile(file);try{await save(file,change(JSON.parse(original)));await operation();}finally{await writeFile(file,original);}};
    await t.test('changed ready bytes are rejected by the explicit pin',async()=>changedFile(path.join(f.child.folder,'continuation-ready.json'),value=>({...value,parentManifestSha256:'f'.repeat(64)}),()=>assert.rejects(readSealedResult(f.s,{workspaceRoot:f.root}))));
    await t.test('changed parent request cannot be hidden behind the child completed snapshot',async()=>changedFile(path.join(f.parentDir,'calls/000001.request.json'),value=>({...value,changed:true}),()=>assert.rejects(readSealedResult(f.s,{workspaceRoot:f.root}),/REQUEST_BYTES_CHANGED/)));
    await t.test('changed registered parent proof is rejected',async()=>changedFile(path.join(f.proofDir,'parent-proof.json'),value=>({...value,checkpoint:{...value.checkpoint,originalNaturalClosure:true}}),()=>assert.rejects(readSealedResult(f.s,{workspaceRoot:f.root}),/PREPARATION_FILE_CHANGED/)));
    await t.test('rewriting terminal to fake away unknown parent is rejected even with a new selector hash',async()=>changedFile(path.join(f.dir,'terminal.json'),value=>({...value,parentNaturalClosure:true,parentUnknownRequests:0}),async()=>assert.rejects(readSealedResult({...f.s,terminalSha256:await fileHash(path.join(f.dir,'terminal.json'))},{workspaceRoot:f.root}),/TERMINAL_CHANGED/)));
    await t.test('adding a fake parent close cannot retroactively turn interruption into completion',async()=>{
      const file=path.join(f.parentDir,'process-result.json');try{await save(file,{exitCode:0,signal:null});await assert.rejects(readSealedResult(f.s,{workspaceRoot:f.root}),/NOT_AN_UNCLOSED/);}finally{await rm(file);}
    });
  }finally{await f.cleanup();}
});
