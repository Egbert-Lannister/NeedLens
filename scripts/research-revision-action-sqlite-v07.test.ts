/** Isolated synthetic SQLite/formal-controller integration. Zero real model calls. */
import {beforeEach,afterAll,expect,it,vi} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {PrismaClient} from '@prisma/client';
const fixture=vi.hoisted(()=>({db:null as unknown as PrismaClient,model:vi.fn(),calls:[] as string[]}));
vi.mock('@/lib/db',()=>({get prisma(){return fixture.db;}}));
vi.mock('@/lib/research/model',async original=>({...await original<typeof import('@/lib/research/model')>(),researchJson:fixture.model}));
import * as controller from '@/lib/research/v3/controller';
import * as request from '@/lib/research/v3/request';
import * as revisions from '@/lib/research/v3/revisions';
import {prepareBoundEvaluation,nextBoundEvaluation} from '@/lib/research/v3/bound-evaluation';
import {evidenceIdentity,readEvidence} from '@/lib/research/evidence';
import {initialGaps} from '@/lib/research/v3/planning';
import {generateResearchArtifacts} from '@/lib/research/v3/artifacts';
import {nextRevisionAction,readRevisionSteps} from './research-revision-action-driver-v07.mjs';
import {REVISION_ACTION_PROTOCOL,REQUIRED_POLICIES,syntheticMaterial,readRevisionHistory,assertRevisionEvidence,assertHistoryPreserved} from './research-revision-action-v07.mjs';
import {assertRevisionConclusion,verifyRevisionCompletedArtifacts,claimRevisionExecutor,claimRevisionWorker,inspectRevisionTerminal,ACTION_EXECUTION} from './research-revision-runtime-v07.mjs';
import {COMPLETED_TABLES} from './research-acceptance-runtime-execution-v07.mjs';
import {buildResultReviewUnits} from './research-result-semantic-contract-v07.mjs';
import {REVISION_UNIT_PROTOCOL} from './research-revision-result-contract-v07.mjs';
import {OWNER,TARGET,FIXTURES,SOURCES,objectiveFor,sha} from './current-agent-acceptance-v07.mjs';
import {inspectCompletedDatabase} from './correction-phase2-acceptance-v07.mjs';
const hash=(v:unknown)=>sha(JSON.stringify(v)),pin=sha('synthetic-not-a-real-pin'),home=mkdtempSync(path.join(os.tmpdir(),'need2code-native-revision-'));
const usage={purpose:'offline',model:'synthetic-not-real-verification',inputTokens:0,outputTokens:0,totalTokens:0,durationMs:0,estimatedCostUsd:null,status:'success',createdAt:new Date(0).toISOString()};
const plan={objective:objectiveFor('sparse'),targetUsers:FIXTURES.sparse.audience,hypotheses:[{id:'h1',question:'What does the synthetic text say without proving real demand?',importance:'core',requiresDirectFeedback:false}],markets:[{language:'en',priority:1},{language:'zh',priority:1}],sourceIds:SOURCES,tasks:[],assumptions:[]};
function answer(purpose:string,p:any){
  if(purpose==='research_claims')return {claims:p.passages.slice(0,1).map((q:any)=>({hypothesisId:q.allowedHypothesisIds[0],semanticKey:'synthetic-'+hash(q.quote).slice(0,16),statement:'Synthetic engineering material only; no real demand or payment observation.',stance:'context',passageRefs:[q.ref],limitations:[],relation:'new'}))};
  if(purpose==='research_v3_semantic_review')return {reviews:p.units.map((u:any)=>({unitRef:u.unitRef,audienceFit:'match',grounding:'qualified',role:'context',groundedStatement:u.originalUnverifiedStatement,reason:'Synthetic fixture only',limitations:[]}))};
  if(purpose==='research_v3_quote_fidelity')return {checks:p.units.map((u:any)=>({unitRef:u.unitRef,candidateRelation:'preserved',fields:u.fields.map((f:any)=>({fieldRef:f.fieldRef,assertions:[{fragment:f.text,assessment:'interpretive',quoteSnippets:[]}]})),applicability:{audienceFit:'match',hypothesisFit:'contextual',proposedRole:'context',reason:'Synthetic fixture only',quoteSnippets:[p.exactQuote]}}))};
  if(purpose==='research_v3_bound_statements')return {statements:p.selections.map((s:any)=>({kind:'fact',role:s.role,text:s.quote,selectionRefs:[s.ref]}))};
  if(purpose==='research_v3_bound_statement_review')return {checks:p.units.map((u:any)=>({statementRef:u.statementRef,atomic:true,assertions:u.fragments.map((f:any)=>({fragmentRef:f.fragmentRef,assessment:'supported',quoteRefs:u.originals.flatMap((o:any)=>o.quotes.map((q:any)=>q.quoteRef))})),applicability:{hypothesisFit:'contextual',audienceFit:'match',actor:'preserved',market:'preserved',role:'preserved',modality:'preserved',counterevidence:'not_applicable'},reason:'Synthetic fixture only',limitations:[]}))};
  if(purpose==='research_v3_bound_aggregate')return {sufficiency:'insufficient',opportunity:'uncertain',statementIds:p.statements.map((s:any)=>s.id)};
  if(purpose==='research_experiment_design'){const material=syntheticMaterial({caseId:'sparse',runId:'fixture',projectId:'fixture',revision:1,snapshotId:'fixture',plan},'h1');return {experiments:['interview','prototype','concierge_trial','behavior_payment'].map(template=>({...material.cardReady,template}))};}
  throw Error('UNREGISTERED_OFFLINE_PURPOSE:'+purpose);
}
beforeEach(async()=>{if(fixture.db)await fixture.db.$disconnect();fixture.calls=[];fixture.model.mockReset();fixture.model.mockImplementation(async(_u,purpose,_s,p,schema)=>{fixture.calls.push(purpose);return {data:schema.parse(answer(purpose,p)),usage};});vi.stubGlobal('fetch',()=>{throw Error('OFFLINE_REVISION_NETWORK_FORBIDDEN');});});
afterAll(async()=>{await fixture.db?.$disconnect();vi.unstubAllGlobals();});
async function prepared(kind:'correction'|'experiment_result'){
  const folder=mkdtempSync(path.join(home,kind+'-')),database=path.join(folder,'research.db');mkdirSync(path.join(folder,'steps'));mkdirSync(path.join(folder,'executions'));const native=new DatabaseSync(database);for(const name of readdirSync(path.resolve('prisma/migrations')).filter(n=>/^\d/.test(n)).sort())native.exec(readFileSync(path.resolve('prisma/migrations',name,'migration.sql'),'utf8'));native.close();fixture.db=new PrismaClient({datasourceUrl:'file:'+database.replaceAll('\\','/')});
  await fixture.db.user.create({data:{id:OWNER,email:'offline@example.invalid',passwordHash:'not-a-login'}});const project=await fixture.db.project.create({data:{userId:OWNER,title:'Synthetic isolated revision',ideaDescription:plan.objective,targetUsers:plan.targetUsers}}),run=await fixture.db.validationRun.create({data:{projectId:project.id,objective:plan.objective,status:'completed',currentStage:'complete',engineVersion:3,serverAdvance:false,researchState:'{}'}});
  const data={sourceId:'github',url:'https://github.com/example/synthetic/issues/1',text:'Synthetic engineering material only; no real participant or payment exists.',kind:'discussion' as const,language:'en',method:'synthetic_offline',completeness:'full' as const,retrievedAt:new Date(0).toISOString()};
  await fixture.db.researchEvidence.create({data:{runId:run.id,revision:1,...evidenceIdentity(data),sourceId:data.sourceId,kind:data.kind,url:data.url,data:JSON.stringify(data),hypothesisIds:JSON.stringify(['h1'])}});const evidence=readEvidence(await fixture.db.researchEvidence.findMany({where:{runId:run.id}}));
  const input:any={userId:OWNER,reviewScope:{runId:run.id,revision:1},plan,evidence,claims:[],gaps:initialGaps(plan as any),sourceStatuses:[],processedKeys:[],reviewProtocol:'locator-v2',scopeReusePolicy:REQUIRED_POLICIES.scopeReusePolicy,textPolicy:REQUIRED_POLICIES.textPolicy,sufficiencyPolicy:REQUIRED_POLICIES.sufficiencyPolicy,reviewFailurePolicy:REQUIRED_POLICIES.reviewFailurePolicy,citationRolePolicy:REQUIRED_POLICIES.citationRolePolicy};let work=prepareBoundEvaluation(input),evaluation:any,gaps:any;for(let i=0;i<30;i++){const next=await nextBoundEvaluation(input,work);work=next.work;if(next.evaluation){evaluation=next.evaluation;gaps=next.gaps;break;}}expect(evaluation).toBeDefined();
  const artifacts=await generateResearchArtifacts({userId:OWNER,plan:plan as any,evidence,evaluation,mode:'report'});await fixture.db.researchPlan.create({data:{runId:run.id,revision:1,version:1,data:JSON.stringify(plan),approvedAt:new Date()}});await fixture.db.researchEvaluation.create({data:{runId:run.id,revision:1,round:1,data:JSON.stringify(evaluation),newEvidenceCount:1}});for(const g of gaps)await fixture.db.researchGapV3.create({data:{runId:run.id,revision:1,gapKey:g.id,hypothesisId:g.hypothesisId,kind:g.kind,language:g.language,status:g.status,data:JSON.stringify(g)}});
  await fixture.db.researchSnapshot.create({data:{runId:run.id,revision:1,plan:JSON.stringify(plan),evidence:JSON.stringify(evidence),evaluation:JSON.stringify(evaluation),report:artifacts.report,approvedAt:new Date(),artifacts:JSON.stringify({...artifacts,mode:'report'})}});
  await fixture.db.validationRun.update({where:{id:run.id},data:{researchState:JSON.stringify({...REQUIRED_POLICIES,revision:1,inputKind:'question',markets:plan.markets,sourceIds:plan.sourceIds,answers:{},messages:[],questions:[],planVersion:1,round:1,noProgressRounds:0,lastEvidenceCount:1,stopReason:'user_evidence_required',sourceStatuses:[]})}});
  // These tables have no revision column. Preserve actual nonempty parent rows,
  // not merely an empty-table promise, while allowing future audit appends.
  await fixture.db.agentStep.create({data:{id:'parent-step',runId:run.id,sequence:1,stage:'complete',tool:'synthetic-parent-step',status:'completed',input:'{"synthetic":true}',output:'{"preserved":true}',startedAt:new Date(0),completedAt:new Date(1)}});
  await fixture.db.agentDecision.create({data:{id:'parent-decision',runId:run.id,decision:'synthetic-parent-decision',rationale:'Synthetic parent audit; not a real study.',evidenceIds:JSON.stringify([evidence[0].id]),requiresApproval:false}});
  const sourceState=inspectCompletedDatabase(database,'sparse');sourceState.history=readRevisionHistory(database,sourceState);
  const actionInput=kind==='experiment_result'?syntheticMaterial(sourceState,'h1'):{schemaVersion:1,caseId:'sparse',runId:run.id,projectId:project.id,expectedRevision:1,sourceSnapshotId:sourceState.snapshotId,provenance:{kind:'engineering_ai_review_not_user_testimony',originalContextReviewed:true,containsPrivateMaterial:false,reviewer:'offline fixture',basis:'synthetic engineering check',observedAt:new Date().toISOString()},items:[{kind:'interpretation',hypothesisId:'h1',evidenceId:evidence[0].id,reason:'Synthetic clarification, not a new fact'}]};
  const manifest:any={protocol:REVISION_ACTION_PROTOCOL,batch:'revision-action-synthetic-'+kind,folder,runtime:{sourceSha256:pin,dependencyFilesSha256:pin},parent:{sourceState},parentContractSha256:pin,action:{kind,input:actionInput},actionSha256:hash({kind,input:actionInput}),inputSha256:hash(actionInput),sourceEgressAllowed:false};const checked={manifest,manifestSha256:pin,folder};
  const common={authorized:true,authority:{kind:'direct_human_user_approval',reference:'offline-synthetic-contract-only'},grantedAt:new Date().toISOString(),batch:manifest.batch,manifestSha256:pin,parentContractSha256:pin,target:TARGET,sourceEgressAllowed:false};
  const authorization=kind==='correction'?{...common,protocol:REVISION_ACTION_PROTOCOL,actionSha256:manifest.actionSha256,privateMaterials:false}:{...common,schemaVersion:1,protocol:'synthetic_experiment_result_revision_v1',inputSha256:manifest.inputSha256,retryScope:'unchanged_production_bounded_per_call_retries_and_explicit_resume_same_material',allowedPrivateMaterial:'exact_registered_synthetic_result_only',artifactMode:'experiment'};
  return {checked,authorization,sourceState};
}
/** Synthetic process receipts test the reader only. No child/model was run;
 * the real native formal mutations above supplied all DB state and snapshots. */
async function sealOfflineAttempt(checked:any,authorization:any,outcome:any,execution:string){
  const dir=path.join(checked.folder,'executions',execution);mkdirSync(dir);mkdirSync(path.join(dir,'calls'));
  const save=(name:string,value:unknown)=>writeFileSync(path.join(dir,name),JSON.stringify(value,(_k,v)=>typeof v==='bigint'?v.toString():v),{flag:'wx'});
  const lock=await claimRevisionExecutor(checked.folder,execution);await lock.child(91234);await claimRevisionWorker(checked,execution,{pid:91235,ppid:91234});
  save('authorization.json',authorization);save('execution.json',{protocol:ACTION_EXECUTION,execution,owner:OWNER,ownerPid:process.pid,manifestSha256:pin,authorizationSha256:hash(authorization)});save('process-result.json',{protocol:ACTION_EXECUTION,execution,closedAt:new Date().toISOString(),exitCode:0,signal:null,childStarted:true,childPid:91234});
  const steps=await readRevisionSteps(checked.folder);save('run.json',outcome.view);save('outcome.json',{...outcome,view:undefined,execution,stepsSha256:hash(steps),physicalRequests:0,sourceEgressAllowed:false,binding:steps.at(-1)?.finished.binding||null});save('integrity.final.json',{manifestSha256:pin,fullFinalInspection:true,sourceSha256:pin,dependencyFilesSha256:pin});
  if(outcome.view.status==='completed'){
    writeFileSync(path.join(dir,'report.md'),outcome.view.research.artifacts.report,{flag:'wx'});
    for(const table of COMPLETED_TABLES)save('database-'+table+'.json',await fixture.db.$queryRawUnsafe(`SELECT * FROM "${table}" WHERE ${table==='ValidationRun'?'id':'runId'} = ?`,outcome.view.id));
  }
  const readerOptions={verify:async()=>checked,processProof:async()=>{}},terminal=await inspectRevisionTerminal(checked,execution,readerOptions);save('terminal.json',terminal);await lock.release(path.join(dir,'released-executor-lock'));
  expect(await inspectRevisionTerminal(checked,execution,readerOptions)).toEqual(terminal);expect(terminal.qualityAcceptance).toBe(false);expect(terminal.humanAcceptance).toBe(false);
  return terminal;
}
it.each(['correction','experiment_result'] as const)('runs native %s through new revision, explicit approval and completed artifacts without altering parent',async kind=>{
  const {checked,authorization,sourceState}=await prepared(kind),before=readRevisionHistory(path.join(checked.folder,'research.db'),sourceState);let approval:any,result:any,boundaries=0;
  for(let i=0;i<80;i++){const steps=await readRevisionSteps(checked.folder);result=await nextRevisionAction({checked,authorization,modules:{controller,request,revisions},db:fixture.db,boundary:async()=>{boundaries++;},approval,expectedStepsSha256:hash(steps)});
    expect(result.status).not.toBe('operator_attention');expect(result.status).not.toBe('limited_delivery');
    if(result.status==='awaiting_explicit_conclusion_approval'){expect(approval).toBeUndefined();const terminal=await sealOfflineAttempt(checked,authorization,result,'offline-awaiting-approval');expect(terminal.resumable).toBe(true);expect(terminal.completed).toBeNull();approval={snapshotId:result.snapshotId,revision:2,approved:true,actor:'isolated_engineering_test_operator'};}
    if(result.status==='completed_pending_independent_review')break;
  }
  expect(result.status).toBe('completed_pending_independent_review');const ledger=await readRevisionSteps(checked.folder),binding=ledger.at(-1)?.finished.binding;assertRevisionConclusion(result.view,checked.manifest,binding);expect(boundaries).toBeGreaterThan(10);expect(result.view.research.revision).toBe(2);
  const after=readRevisionHistory(path.join(checked.folder,'research.db'),sourceState);assertHistoryPreserved(before,after);
  // Drafts/results append audit rows in the approved base revision. Every old
  // row remains byte-identical; append-only history is not array equality.
  for(const [table,rows]of Object.entries(before))for(const row of rows as Array<{id:string;sha256:string}>)expect(after[table].find((next:{id:string})=>next.id===row.id)).toEqual(row);
  if(kind==='experiment_result'){
    const material=assertRevisionEvidence(result.view,checked.manifest,binding);expect(material.private).toBe(true);
    for(const field of ['prd','prompt']){
      expect(result.view.research.artifacts[field]).toMatch(/UNVALIDATED|未验证/);
      const bad=structuredClone(result.view);bad.research.artifacts[field]='A purported validated MVP handoff without the required marker.';
      expect(()=>assertRevisionConclusion(bad,checked.manifest,binding)).toThrow('EXPERIMENT_UNVALIDATED_HANDOFF_REQUIRED');
    }
    const promoted=structuredClone(result.view);promoted.research.evaluation.hypotheses[0].supportingEvidenceIds.push(material.evidenceId);
    expect(()=>assertRevisionConclusion(promoted,checked.manifest,binding)).toThrow('EXPERIMENT_SYNTHETIC_NOT_REAL_SUPPORT_OR_OPPOSITION');
    expect(ledger.filter(s=>s.started.action==='submitExperimentResult')).toHaveLength(1);
  }else expect(ledger.filter(s=>s.started.action==='applyCorrections')).toHaveLength(1);
  expect(fixture.calls).toContain('research_claims');
  const completed=await sealOfflineAttempt(checked,authorization,result,'offline-completed');expect(completed.resumable).toBe(false);expect(completed.completed.confirmedSnapshotId).toBe(result.view.research.snapshotId);
  // Actual formal producer -> read-only semantic packet contract. Keep every
  // original field and artifact; do not fake a real parent/manifest lifecycle.
  const packet={caseId:'sparse',objective:result.view.objective,audience:FIXTURES.sparse.audience,plan:result.view.research.plan,evidence:result.view.research.evidence,evaluation:result.view.research.evaluation,report:result.view.research.artifacts.report,artifacts:result.view.research.artifacts};
  const revisionContract={protocol:REVISION_UNIT_PROTOCOL,actionKind:kind,sourceState:Object.fromEntries(['caseId','runId','projectId','revision','snapshotId','plan'].map(k=>[k,sourceState[k]])),input:checked.manifest.action.input,inputSha256:checked.manifest.inputSha256,binding:binding??null,authorization,authorizationPins:{batch:checked.manifest.batch,manifestSha256:checked.manifestSha256,parentContractSha256:checked.manifest.parentContractSha256,inputSha256:checked.manifest.inputSha256}};
  writeFileSync(path.join(checked.folder,'synthetic-producer-review-input.json'),JSON.stringify({kind:'formal_producer_synthetic_offline_only',packet,revisionContract},null,2)+'\n',{flag:'wx'});
  const originalPacket=JSON.stringify(packet),built=buildResultReviewUnits(packet,{revisionContract});
  expect(JSON.stringify(packet)).toBe(originalPacket);expect(built.manifest.sourceOriginalCount).toBe(packet.evidence.length);expect(built.manifest.artifacts.sha256).toBe(hash(packet.artifacts));
  if(kind==='experiment_result'){
    const material=assertRevisionEvidence(result.view,checked.manifest,binding);
    const originals=built.units.flatMap((u:any)=>Object.values(u.registry)).filter((p:any)=>p.evidenceId===material.evidenceId);
    expect(originals.length).toBeGreaterThan(0);for(const p of originals as Array<{revisionProvenance:{private:boolean;synthetic:boolean}}>)expect(p.revisionProvenance).toMatchObject({private:true,synthetic:true});
  }
  const dir=path.join(checked.folder,'offline-artifacts');mkdirSync(dir);
  for(const table of COMPLETED_TABLES){const rows=await fixture.db.$queryRawUnsafe(`SELECT * FROM "${table}" WHERE ${table==='ValidationRun'?'id':'runId'} = ?`,sourceState.runId);writeFileSync(path.join(dir,'database-'+table+'.json'),JSON.stringify(rows,(_k,v)=>typeof v==='bigint'?v.toString():v));}
  writeFileSync(path.join(dir,'report.md'),result.view.research.artifacts.report);
  const args={dir,database:path.join(checked.folder,'research.db'),view:result.view,manifest:checked.manifest,binding};
  expect((await verifyRevisionCompletedArtifacts(args)).databaseExports).toBe(10);
  await expect(verifyRevisionCompletedArtifacts({...args,view:{...result.view,status:'failed'}})).rejects.toThrow();
  await expect(verifyRevisionCompletedArtifacts({...args,view:{...result.view,research:{...result.view.research,evidence:result.view.research.evidence.slice(1)}}})).rejects.toThrow();
  writeFileSync(path.join(dir,'report.md'),'Status alone is not a completed report');await expect(verifyRevisionCompletedArtifacts(args)).rejects.toThrow('REVISION_REPORT_MISMATCH');
});

it.each([
  ['AgentStep','update'],['AgentStep','delete'],
  ['AgentDecision','update'],['AgentDecision','delete'],
] as const)('preserves nonempty %s parent rows against %s while permitting audit appends',async(table,mutation)=>{
  const {checked,sourceState}=await prepared('correction'),database=path.join(checked.folder,'research.db'),before=readRevisionHistory(database,sourceState);
  expect(before.AgentStep).toHaveLength(1);expect(before.AgentDecision).toHaveLength(1);
  await fixture.db.agentStep.create({data:{id:'appended-step',runId:sourceState.runId,sequence:2,stage:'revision',tool:'synthetic-new-step',status:'completed'}});
  await fixture.db.agentDecision.create({data:{id:'appended-decision',runId:sourceState.runId,decision:'synthetic-new-decision',rationale:'Synthetic append, not a replacement.'}});
  const appended=readRevisionHistory(database,sourceState);expect(appended.AgentStep).toHaveLength(2);expect(appended.AgentDecision).toHaveLength(2);assertHistoryPreserved(before,appended);
  const native=new DatabaseSync(database);
  try{
    const id=table==='AgentStep'?'parent-step':'parent-decision';
    if(mutation==='delete')native.prepare(`DELETE FROM "${table}" WHERE id=?`).run(id);
    else native.prepare(`UPDATE "${table}" SET ${table==='AgentStep'?'output':'rationale'}=? WHERE id=?`).run('tampered old audit',id);
  }finally{native.close();}
  expect(()=>assertHistoryPreserved(before,readRevisionHistory(database,sourceState))).toThrow('CORRECTION_HISTORY_CHANGED_'+table.toUpperCase());
});
