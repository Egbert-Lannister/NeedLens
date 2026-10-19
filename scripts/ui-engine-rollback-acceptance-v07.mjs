// Synthetic local UI routing fixture. prepare only seeds a NEW DB; no model keys.
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {createHash, randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {fixtureEnvironment as safeBaseEnvironment} from './ui-memory-move-acceptance-v07.mjs';

export const BATCH='verification-v07-ui-engine-rollback-20261004-r3';
export const MODES=Object.freeze({v3:3,v2:2,legacy:1});
export const OWNER='v07-ui-owner', PROJECT='ui-engine-rollback-project', PORT=3068;
export const HISTORIC=Object.freeze({v3:'ui-rollback-old-v3',v2:'ui-rollback-old-v2',legacy:'ui-rollback-old-v1'});
export const OBJECTIVES=Object.freeze(Object.fromEntries(Object.keys(MODES).map(mode=>[mode,`[Synthetic rollback new ${mode}] UI routing only; do not configure keys or collect sources.`])));
const sha=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
const save=(folder,name,value)=>writeFileSync(path.join(folder,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
export function paths(root){const folder=path.resolve(root,'prisma/backups',BATCH);return {root:path.resolve(root),folder,database:path.join(folder,'ui.db'),manifest:path.join(folder,'fixture.json')};}
export function buildIdentity(root){
  const files=[];
  const walk=relative=>{
    const absolute=path.join(root,relative),stat=lstatSync(absolute);assert(!stat.isSymbolicLink(),'Build/source identity cannot traverse links');
    if(stat.isDirectory()){for(const name of readdirSync(absolute).sort())walk(path.join(relative,name));}
    else{assert(stat.isFile(),'Unexpected source file type');files.push([relative.replaceAll('\\','/'),sha(readFileSync(absolute))]);}
  };
  walk('src');assert(files.length,'Source tree must not be empty');
  const readBuild=relative=>{const absolute=path.join(root,relative),stat=lstatSync(absolute);assert(stat.isFile()&&!stat.isSymbolicLink(),'Missing/nonregular build identity file');return readFileSync(absolute);};
  assert(!lstatSync(path.join(root,'.next')).isSymbolicLink(),'Build directory cannot be a link');
  assert(!lstatSync(path.join(root,'.next/server')).isSymbolicLink(),'Build server directory cannot be a link');
  const id=readBuild('.next/BUILD_ID');assert(id.toString('utf8').trim(),'Build ID must not be empty');
  return {protocol:'ui-rollback-build-identity-v1',buildId:id.toString('utf8').trim(),buildIdSha256:sha(id),sourceSha256:sha(files),buildManifestSha256:sha(readBuild('.next/build-manifest.json')),appPathsManifestSha256:sha(readBuild('.next/server/app-paths-manifest.json'))};
}
export function assertBuildIdentity(current,registered){
  assert(registered&&registered.protocol==='ui-rollback-build-identity-v1','A frozen build/source identity is required');
  for(const field of ['sourceSha256','buildIdSha256','buildManifestSha256','appPathsManifestSha256'])assert(/^[a-f0-9]{64}$/.test(registered[field]),`Invalid frozen ${field}`);
  assert.deepEqual(current,registered,'Build or src changed after preparation; do not mix UI acceptance versions');
}
export function environment(parent,p,mode){
  assert(Object.hasOwn(MODES,mode));
  // NODE_OPTIONS parses backslashes inside double quotes as escapes on Windows.
  // Node accepts slash-separated absolute paths without losing drive separators.
  return {...safeBaseEnvironment(parent,p),RESEARCH_AGENT_ENGINE:mode,NEXTAUTH_URL:`http://localhost:${PORT}`,NEXT_PUBLIC_APP_URL:`http://localhost:${PORT}`,NEXTAUTH_SECRET:'synthetic-engine-rollback-local-only',N2C_FIXTURE_LOOPBACK_ONLY:'1',NODE_OPTIONS:`--require "${path.join(p.root,'scripts/fixture-loopback-only-v07.cjs').replaceAll('\\','/')}"`};
}
function checkPaths(p){
  assert.equal(realpathSync(p.root),realpathSync(path.resolve(fileURLToPath(new URL('..',import.meta.url)))));
  assert.equal(path.relative(p.root,p.folder),path.join('prisma','backups',BATCH));
  let cursor=p.root;
  for(const segment of path.relative(p.root,p.folder).split(path.sep)){cursor=path.join(cursor,segment);if(!existsSync(cursor))break;assert(!lstatSync(cursor).isSymbolicLink());assert.equal(realpathSync(cursor),path.resolve(cursor));}
}
const historicTables=['ValidationRun','ResearchPlan','ResearchEvaluation','ResearchSnapshot','ResearchEvidence','AgentStep','AgentDecision'];
async function readState(p){
  const {DatabaseSync}=await import('node:sqlite'),db=new DatabaseSync(p.database,{readOnly:true});
  try{
    db.exec('BEGIN');
    const users=db.prepare('SELECT * FROM User').all();assert.equal(users.length,1);assert.equal(users[0].id,OWNER);
    for(const [key,value] of Object.entries(users[0]))if(/apiKey|Token|Cookie|Secret/i.test(key))assert(!value,`No fixture credential permitted: ${key}`);
    const runs=db.prepare('SELECT * FROM ValidationRun WHERE projectId=? ORDER BY id').all(PROJECT);
    const history={};
    for(const id of Object.values(HISTORIC)){
      const run=runs.find(r=>r.id===id);assert(run&&run.status==='completed'&&!run.serverAdvance&&!run.leaseToken);
      history[id]=Object.fromEntries(historicTables.map(table=>[table,db.prepare(`SELECT * FROM "${table}" WHERE ${table==='ValidationRun'?'id':'runId'}=? ORDER BY id`).all(id).map(row=>({id:row.id,hash:sha(row)}))]));
    }
    const usage=db.prepare('SELECT * FROM ResearchUsage WHERE runId IN (SELECT id FROM ValidationRun WHERE projectId=?)').all(PROJECT);
    assert(usage.every(row=>row.status==='failed'&&row.totalTokens===0),'No successful model/source usage expected in keyless fixture');
    const sourceRows=db.prepare('SELECT count(*) n FROM ResearchEvidence WHERE runId IN (SELECT id FROM ValidationRun WHERE projectId=?)').get(PROJECT).n;
    assert.equal(sourceRows,0,'No collection is part of rollback UI fixture');
    const tasks=db.prepare('SELECT count(*) n FROM ResearchTask WHERE runId IN (SELECT id FROM ValidationRun WHERE projectId=?)').get(PROJECT).n;assert.equal(tasks,0);
    return {observedAt:new Date().toISOString(),history,runs:runs.map(r=>({id:r.id,objective:r.objective,engineVersion:r.engineVersion,status:r.status,currentStage:r.currentStage,serverAdvance:!!r.serverAdvance,error:r.error,createdAt:r.createdAt})),usageCalls:usage.length,sourceRows};
  }finally{try{db.exec('ROLLBACK');}finally{db.close();}}
}
export function assertMilestone(state,manifest,phase){
  assert.deepEqual(state.history,manifest.history,'Historical records must be byte-field unchanged across default changes');
  const created=state.runs.filter(run=>!Object.values(HISTORIC).includes(run.id));
  for(const run of created){const mode=Object.keys(MODES).find(mode=>OBJECTIVES[mode]===run.objective);assert(mode,'Only registered synthetic new-run objectives allowed');assert.equal(run.engineVersion,MODES[mode]);if(mode!=='legacy')assert.equal(run.serverAdvance,false);}
  assert(new Set(created.map(r=>r.objective)).size===created.length,'One UI-created run per registered mode');
  if(phase==='initial')assert.equal(created.length,0);
  else{assert(Object.hasOwn(MODES,phase)||phase==='all');for(const mode of phase==='all'?Object.keys(MODES):[phase])assert(created.some(r=>r.objective===OBJECTIVES[mode]&&r.engineVersion===MODES[mode]),`Missing UI-created ${mode} run`);}
}
export async function main(args=process.argv.slice(2)){
  const [action,mode]=args;assert(['prepare','serve','status','verify'].includes(action));assert(args.length===(['serve','verify'].includes(action)?2:1));
  if(action==='serve')assert(Object.hasOwn(MODES,mode));if(action==='verify')assert(['initial','v3','v2','legacy','all'].includes(mode));
  const p=paths(process.cwd());checkPaths(p);
  if(action==='prepare'){
    const build=buildIdentity(p.root);
    assert(!existsSync(p.folder),'Never reuse a failed or existing fixture folder');mkdirSync(p.folder,{recursive:true});
    const env=environment(process.env,p,'v3'),seed=spawnSync(process.execPath,['scripts/seed-v07-ui.mjs'],{cwd:p.root,env,stdio:'inherit',windowsHide:true});assert.equal(seed.status,0,'Retain failed fixture folder; do not retry in place');
    const {PrismaClient}=await import('@prisma/client'),db=new PrismaClient({datasourceUrl:env.DATABASE_URL});
    try{await db.$transaction(async tx=>{
      await tx.project.create({data:{id:PROJECT,userId:OWNER,title:'[Synthetic rollback] v1 / v2 / v3',ideaDescription:'Synthetic engine routing UI fixture only. Not real research.',targetUsers:'Synthetic UI operator'}});
      for(const [name,engineVersion]of Object.entries(MODES)){
        const id=HISTORIC[name],objective=`[Synthetic historical ${name}] Immutable archive for routing checks`,report=`# Synthetic ${name} archive\n\nThis is a synthetic compatibility record, not a research result. Marker: ${id}`;
        const plan={objective,targetUsers:'Synthetic UI operator',hypotheses:[{id:'h1',question:'Synthetic only?',importance:'core',requiresDirectFeedback:true}],markets:[{language:'zh',priority:1},{language:'en',priority:1}],sourceIds:['web'],tasks:[],assumptions:['Synthetic archive; no model call']};
        const evaluation={hypotheses:[{hypothesisId:'h1',status:'insufficient',supportingEvidenceIds:[],opposingEvidenceIds:[],citations:[],rationale:'Synthetic compatibility check, not a conclusion.',gaps:['No real evidence']}],sufficiency:'insufficient',opportunity:'uncertain',summary:'Synthetic only',marketFindings:[],conflicts:[],unknowns:['No real research'],nextActions:[],needsUserEvidence:true,suggestedTasks:[]};
        const state={revision:1,inputKind:'question',markets:plan.markets,sourceIds:plan.sourceIds,answers:{},messages:[],questions:[],planVersion:1,round:1,noProgressRounds:0,lastEvidenceCount:0,stopReason:'user_evidence_required',sourceStatuses:[],snapshotId:`${id}-snapshot`};
        await tx.validationRun.create({data:{id,projectId:PROJECT,engineVersion,serverAdvance:false,status:'completed',currentStage:engineVersion>=2?'complete':'completed',objective,researchState:JSON.stringify(state),result:JSON.stringify({synthetic:true,report,summary:{summary:report,demand_strength:'UNKNOWN'},recommendation:{decision:'WAIT',rationale:'Synthetic compatibility archive, not a real opportunity decision'}}),approvalStatus:'approved',createdAt:new Date('2026-10-03T23:58:00.000Z'),startedAt:new Date('2026-10-03T23:59:00.000Z'),completedAt:new Date('2026-10-04T00:00:00.000Z')}});
        if(engineVersion>=2){
          await tx.researchPlan.create({data:{id:`${id}-plan`,runId:id,revision:1,version:1,data:JSON.stringify(plan),approvedAt:new Date('2026-10-04T00:00:00.000Z')}});
          await tx.researchEvaluation.create({data:{id:`${id}-evaluation`,runId:id,revision:1,round:1,newEvidenceCount:0,data:JSON.stringify(evaluation)}});
          await tx.researchSnapshot.create({data:{id:`${id}-snapshot`,runId:id,revision:1,plan:JSON.stringify(plan),evidence:'[]',evaluation:JSON.stringify(evaluation),report,artifacts:JSON.stringify({report,actionPlan:'Synthetic only'}),approvedAt:new Date('2026-10-04T00:00:00.000Z')}});
        }
      }
    });}finally{await db.$disconnect();}
    assertBuildIdentity(buildIdentity(p.root),build);
    const state=await readState(p),manifest={schema:'ui-engine-rollback-v1',database:p.database,projectId:PROJECT,ownerId:OWNER,syntheticOnly:true,credentials:false,network:'loopback-only preloader; never production effectiveness acceptance',history:state.history,buildIdentity:build,preparedAt:new Date().toISOString()};save(p.folder,'fixture.json',manifest);assertMilestone(state,manifest,'initial');save(p.folder,'initial.json',state);console.log(JSON.stringify({prepared:true,database:p.database,projectId:PROJECT,buildIdentity:build,objectives:OBJECTIVES}));return;
  }
  assert(existsSync(p.manifest)&&existsSync(p.database));assert(!lstatSync(p.database).isSymbolicLink());const manifest=JSON.parse(readFileSync(p.manifest,'utf8'));assert.equal(manifest.schema,'ui-engine-rollback-v1');assert.equal(manifest.database,p.database);assert.equal(manifest.projectId,PROJECT);
  const state=await readState(p);assert.deepEqual(state.history,manifest.history);
  if(action==='status'){console.log(JSON.stringify(state,null,2));return;}
  if(action==='verify'){const build=buildIdentity(p.root);assertBuildIdentity(build,manifest.buildIdentity);assertMilestone(state,manifest,mode);const audit={phase:mode,state,buildIdentity:build,readOnlyDatabase:true,classification:'Build identity and DB postconditions; actual browser navigation and default-engine response must be recorded separately',realResearchAccepted:false};save(p.folder,`verified-${mode}.json`,audit);console.log(JSON.stringify(audit,null,2));return;}
  const build=buildIdentity(p.root);assertBuildIdentity(build,manifest.buildIdentity);
  const port=createServer();await new Promise((resolve,reject)=>{port.once('error',reject);port.listen(PORT,'127.0.0.1',resolve);});await new Promise((resolve,reject)=>port.close(error=>error?reject(error):resolve()));
  save(p.folder,`server-${mode}-${Date.now()}-${randomUUID()}.json`,{mode,expectedNewEngine:MODES[mode],database:p.database,buildIdentity:build,host:'127.0.0.1',port:PORT,startedAt:new Date().toISOString(),pid:process.pid,historySha256:sha(manifest.history)});
  const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-p',String(PORT),'-H','127.0.0.1'],{cwd:p.root,env:environment(process.env,p,mode),stdio:'inherit',windowsHide:true});child.on('error',error=>{console.error(error.message);process.exitCode=1;});child.on('exit',code=>{process.exitCode=code??1;});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
