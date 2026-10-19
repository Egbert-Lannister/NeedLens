// Synthetic UI state-transition fixture; never real semantic/model acceptance.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {fixtureEnvironment} from './ui-memory-move-acceptance-v07.mjs';
import {buildIdentity,assertBuildIdentity} from './ui-engine-rollback-acceptance-v07.mjs';

export const BATCH='verification-v07-ui-quote-failure-20261004-r1';
export const OWNER='v07-ui-owner',PROJECT='ui-quote-failure-project',RUN='ui-quote-failure-run',PORT=3069;
export const sha=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
export const paths=root=>{const folder=path.resolve(root,'prisma/backups',BATCH);return {root:path.resolve(root),folder,database:path.join(folder,'ui.db'),manifest:path.join(folder,'fixture.json')};};
export function environment(parent,p){return {...fixtureEnvironment(parent,p),NEXTAUTH_URL:`http://localhost:${PORT}`,NEXT_PUBLIC_APP_URL:`http://localhost:${PORT}`,NEXTAUTH_SECRET:'synthetic-quote-failure-local-only',N2C_FIXTURE_LOOPBACK_ONLY:'1',NODE_OPTIONS:`--require "${path.join(p.root,'scripts/fixture-loopback-only-v07.cjs').replaceAll('\\','/')}"`};}
const save=(p,name,value)=>writeFileSync(path.join(p.folder,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
function checkPaths(p){
  assert.equal(realpathSync(p.root),realpathSync(path.resolve(fileURLToPath(new URL('..',import.meta.url)))));
  assert.equal(path.relative(p.root,p.folder),path.join('prisma','backups',BATCH));
  let cursor=p.root;for(const segment of path.relative(p.root,p.folder).split(path.sep)){cursor=path.join(cursor,segment);if(!existsSync(cursor))break;assert(!lstatSync(cursor).isSymbolicLink());assert.equal(realpathSync(cursor),path.resolve(cursor));}
}
const preservedTables=['ResearchPlan','ResearchEvidence','ResearchClaimV3','ResearchEvaluation','ResearchSnapshot','ResearchProcessedEvidenceV3'];
export async function readState(p){
  assert(!lstatSync(p.database).isSymbolicLink());const {DatabaseSync}=await import('node:sqlite'),db=new DatabaseSync(p.database,{readOnly:true});
  try{
    db.exec('BEGIN');const users=db.prepare('SELECT * FROM User').all();assert.equal(users.length,1);assert.equal(users[0].id,OWNER);
    for(const [field,value] of Object.entries(users[0]))if(/apiKey|Token|Cookie|Secret/i.test(field))assert(!value,`Fixture credential forbidden: ${field}`);
    const run=db.prepare('SELECT * FROM ValidationRun WHERE id=? AND projectId=?').get(RUN,PROJECT);assert(run);assert.equal(run.engineVersion,3);assert.equal(run.serverAdvance,0);assert.equal(run.leaseToken,null);
    const revision=JSON.parse(run.researchState).revision;
    const history=Object.fromEntries(preservedTables.map(table=>[table,db.prepare(`SELECT * FROM "${table}" WHERE runId=? AND revision=1 ORDER BY id`).all(RUN).map(row=>({id:row.id,sha256:sha(row)}))]));
    const claims=db.prepare('SELECT * FROM ResearchClaimV3 WHERE runId=? ORDER BY revision,id').all(RUN).map(row=>({...row,data:JSON.parse(row.data)}));
    const evidence=db.prepare('SELECT * FROM ResearchEvidence WHERE runId=? ORDER BY revision,id').all(RUN).map(row=>({...row,data:JSON.parse(row.data)}));
    const plans=db.prepare('SELECT * FROM ResearchPlan WHERE runId=? ORDER BY revision,id').all(RUN);
    const revisions=db.prepare('SELECT * FROM ResearchRevisionV3 WHERE runId=? ORDER BY revision').all(RUN).map(row=>({...row,data:JSON.parse(row.data)}));
    assert.equal(db.prepare('SELECT count(*) n FROM ResearchUsage WHERE runId=?').get(RUN).n,0,'No model/source attempt is part of this fixture');
    assert.equal(db.prepare('SELECT count(*) n FROM AgentStep WHERE runId=?').get(RUN).n,0,'Do not click Continue; this fixture tests revision creation only');
    assert.equal(db.prepare('SELECT count(*) n FROM ResearchTask WHERE runId=?').get(RUN).n,0);
    assert.equal(db.prepare('SELECT count(*) n FROM ResearchSnapshot WHERE runId=?').get(RUN).n,1,'Do not fabricate a completed second revision');
    return {observedAt:new Date().toISOString(),revision,status:run.status,stage:run.currentStage,approvalStatus:run.approvalStatus,history,claims,evidence,plans,revisions};
  }finally{try{db.exec('ROLLBACK');}finally{db.close();}}
}
export function assertMilestone(state,manifest,phase){
  assert.deepEqual(state.history,manifest.history,'Old revision rows/snapshot must remain unchanged');assert(['initial','retried'].includes(phase));
  const old=state.claims.filter(c=>c.revision===1);assert.equal(old.length,1);assert.equal(old[0].data.quoteFidelityFailures.length,1);
  assert.equal(old[0].data.quoteFidelityFailures[0].revision,1);assert.equal(old[0].data.quoteFidelityFailures[0].status,'check_failed');
  assert.equal(state.revision,phase==='initial'?1:2);assert.equal(state.claims.length,state.revision);assert.equal(state.evidence.length,state.revision);assert.equal(state.plans.length,state.revision);
  if(phase==='initial'){assert.equal(state.status,'completed');assert.equal(state.revisions.length,0);return;}
  assert.equal(state.status,'running');assert.equal(state.stage,'analyzing');assert.equal(state.approvalStatus,'pending');
  const next=state.claims.find(c=>c.revision===2),nextEvidence=state.evidence.find(e=>e.revision===2),oldEvidence=state.evidence.find(e=>e.revision===1);
  assert(next.data.semanticReview,'Same-input phase-one review must be retained');assert.equal(next.data.quoteFidelityChecks?.length||0,0);
  assert.deepEqual(next.data.quoteFidelityFailures,old[0].data.quoteFidelityFailures,'Failure audit must remain bound to OLD revision, not resigned');
  assert.notEqual(next.id,old[0].id);assert.notEqual(nextEvidence.id,oldEvidence.id);assert.deepEqual(next.data.citations.map(c=>c.evidenceId),[nextEvidence.id]);
  assert.equal(nextEvidence.contentHash,oldEvidence.contentHash);assert.equal(nextEvidence.data.text,oldEvidence.data.text);
  assert.equal(state.plans[1].data,state.plans[0].data);assert.equal(state.plans[1].approvedAt,state.plans[0].approvedAt);assert(state.plans[1].approvedAt);
  assert.equal(state.revisions.length,1);assert.equal(state.revisions[0].kind,'quote_check_retry');assert.equal(state.revisions[0].parentRevision,1);assert.equal(state.revisions[0].revision,2);assert.equal(state.revisions[0].data.sameApprovedScope,true);
}
export async function main(args=process.argv.slice(2)){
  const [action,phase]=args;assert(['prepare','serve','status','verify'].includes(action));assert.equal(args.length,action==='verify'?2:1);if(action==='verify')assert(['initial','retried'].includes(phase));
  const p=paths(process.cwd());checkPaths(p);
  if(action==='prepare'){
    const build=buildIdentity(p.root);assert(!existsSync(p.folder),'Never reuse an existing or failed fixture folder');mkdirSync(p.folder,{recursive:true});const env=environment(process.env,p);
    for(const argv of [['scripts/seed-v07-ui.mjs'],['node_modules/vitest/vitest.mjs','run','--config','scripts/ui-quote-failure-acceptance-v07.config.ts']]){
      const result=spawnSync(process.execPath,argv,{cwd:p.root,env:{...env,V07_UI_QUOTE_PREPARE:'1'},stdio:'inherit',windowsHide:true});assert.equal(result.status,0,'Retain failed fixture folder; no in-place retries');
    }
    assertBuildIdentity(buildIdentity(p.root),build);const state=await readState(p),proof=JSON.parse(readFileSync(path.join(p.folder,'prepare-proof.json'),'utf8'));
    assert.equal(proof.insights.quoteFidelity.technicalFailed,1);assert.equal(proof.insights.quoteFidelity.pending,0);
    const manifest={schema:'ui-quote-failure-v1',syntheticOnly:true,credentials:false,realModelCalls:0,database:p.database,projectId:PROJECT,runId:RUN,history:state.history,buildIdentity:build,prepareProofSha256:sha(readFileSync(path.join(p.folder,'prepare-proof.json'))),preparedAt:new Date().toISOString()};
    assertMilestone(state,manifest,'initial');save(p,'fixture.json',manifest);save(p,'initial.json',state);console.log(JSON.stringify({prepared:true,database:p.database,url:`http://localhost:${PORT}/projects/${PROJECT}`,runId:RUN,realResearchAccepted:false}));return;
  }
  assert(existsSync(p.manifest));assert(!lstatSync(p.manifest).isSymbolicLink());const manifest=JSON.parse(readFileSync(p.manifest,'utf8'));assert.equal(manifest.schema,'ui-quote-failure-v1');assert.equal(manifest.database,p.database);assert.equal(manifest.runId,RUN);assert.equal(manifest.syntheticOnly,true);
  const state=await readState(p);assert.deepEqual(state.history,manifest.history);if(action==='status'){console.log(JSON.stringify(state,null,2));return;}
  const build=buildIdentity(p.root);assertBuildIdentity(build,manifest.buildIdentity);
  if(action==='verify'){assertMilestone(state,manifest,phase);const audit={phase,observedAt:state.observedAt,state,buildIdentity:build,readOnlyDatabase:true,realResearchAccepted:false,limitation:'DB transition and immutable history only. Root must separately observe actual UI and live getResearchInsights pending count; no model acceptance.'};save(p,`verified-${phase}.json`,audit);console.log(JSON.stringify(audit,null,2));return;}
  const port=createServer();await new Promise((resolve,reject)=>{port.once('error',reject);port.listen(PORT,'127.0.0.1',resolve);});await new Promise((resolve,reject)=>port.close(e=>e?reject(e):resolve()));
  save(p,`server-${Date.now()}-${randomUUID()}.json`,{host:'127.0.0.1',port:PORT,pid:process.pid,buildIdentity:build,database:p.database,startedAt:new Date().toISOString()});
  const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-p',String(PORT),'-H','127.0.0.1'],{cwd:p.root,env:environment(process.env,p),stdio:'inherit',windowsHide:true});child.on('error',e=>{console.error(e.message);process.exitCode=1;});child.on('exit',code=>{process.exitCode=code??1;});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
