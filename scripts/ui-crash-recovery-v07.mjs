// Real authenticated browser + HTTP + SQLite fault test, synthetic data only.
// The supervisor kills only the Next child it created, never unrelated processes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const action=process.argv[2];
assert(['prepare','serve','status','crash','restart','release','verify'].includes(action)&&process.argv.length===3);
const root=process.cwd(),folder=path.resolve('prisma/backups/verification-v07-ui-crash-20261004-r1');
const database=path.join(folder,'ui.db'),datasourceUrl=`file:${database.replaceAll('\\','/')}`;
const projectId='ui-crash-project',runId='ui-crash-run',evidenceId='ui-crash-evidence';
const text='[Synthetic crash recovery] A disposable local lease and checkpoint test, not market evidence.';
const model='synthetic-ui-crash-test',token='synthetic-loopback-only-no-user-key';
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(key)));
Object.assign(env,{DATABASE_URL:datasourceUrl,V07_UI_FIXTURE_FOLDER:folder,NEXTAUTH_URL:'http://localhost:3068',NEXTAUTH_SECRET:'synthetic-local-crash-ui-test',AI_PROVIDER:'openai',OPENAI_API_KEY:token,OPENAI_BASE_URL:'http://127.0.0.1:3069/v1',OPENAI_MODEL:model,DEEPSEEK_API_KEY:'',TAVILY_API_KEY:'',FIRECRAWL_API_KEY:'',GITHUB_TOKEN:'',RESEARCH_AGENT_ENGINE:'v3',NEXT_TELEMETRY_DISABLED:'1',RESEARCH_MODEL_TIMEOUT_MS:'300000'});
const sha=value=>createHash('sha256').update(value).digest('hex');
const has=name=>existsSync(path.join(folder,name));
const read=name=>JSON.parse(readFileSync(path.join(folder,name),'utf8'));
const save=(name,value)=>writeFileSync(path.join(folder,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
async function state(db){
  assert.equal(await db.user.count(),1);assert.equal(await db.user.count({where:{id:'v07-ui-owner',llmApiKey:null}}),1);
  const run=await db.validationRun.findUniqueOrThrow({where:{id:runId}});
  assert.equal(run.projectId,projectId);assert.equal(run.engineVersion,3);assert.equal(run.serverAdvance,false);
  return {observedAt:new Date().toISOString(),status:run.status,stage:run.currentStage,revision:JSON.parse(run.researchState).revision,
    leaseHeld:Boolean(run.leaseToken),leaseTokenHash:run.leaseToken?sha(run.leaseToken):null,leaseUntil:run.leaseUntil?.toISOString()||null,
    leaseExpired:!run.leaseUntil||run.leaseUntil.getTime()<Date.now(),
    evidence:await db.researchEvidence.count({where:{runId}}),claims:await db.researchClaimV3.count({where:{runId}}),
    processed:await db.researchProcessedEvidenceV3.count({where:{runId}}),usage:await db.researchUsage.count({where:{runId}}),
    evaluations:await db.researchEvaluation.count({where:{runId}}),snapshots:await db.researchSnapshot.count({where:{runId}})};
}
if(action==='prepare'){
  assert(!existsSync(folder),'Do not overwrite a previous fixture');mkdirSync(folder,{recursive:true});
  const seed=spawnSync(process.execPath,['scripts/seed-v07-ui.mjs'],{env,stdio:'inherit',windowsHide:true});assert.equal(seed.status,0);
  const db=new PrismaClient({datasourceUrl});try{
    await db.project.create({data:{id:projectId,userId:'v07-ui-owner',title:'[Synthetic UI] Crash and lease recovery',ideaDescription:text,targetUsers:'Synthetic reliability fixture only'}});
    const plan={objective:text,targetUsers:'Synthetic reliability fixture only',markets:[{language:'en',priority:1}],sourceIds:['web'],hypotheses:[{id:'h1',question:'[Synthetic] Can an interrupted task be manually resumed after its original lease expires?',importance:'core',requiresDirectFeedback:false}],tasks:[],assumptions:['Synthetic reliability test, not research']};
    const researchState={revision:1,inputKind:'question',markets:plan.markets,sourceIds:plan.sourceIds,answers:{},messages:[],questions:[],planVersion:1,round:1,noProgressRounds:0,lastEvidenceCount:0,sourceStatuses:[]};
    await db.validationRun.create({data:{id:runId,projectId,engineVersion:3,serverAdvance:false,objective:text,status:'running',currentStage:'analyzing',researchState:JSON.stringify(researchState)}});
    await db.researchPlan.create({data:{runId,revision:1,version:1,data:JSON.stringify(plan),approvedAt:new Date()}});
    const record={id:evidenceId,sourceId:'manual',externalId:'synthetic-crash',url:'manual:synthetic-crash',kind:'manual',text,retrievedAt:new Date().toISOString(),language:'en',method:'existing_project_import',completeness:'full',contentHash:sha(text),independentKey:'synthetic-crash',hypothesisIds:['h1'],metadata:{imported:true,private:true,fixture:true}};
    await db.researchEvidence.create({data:{id:evidenceId,runId,revision:1,sourceId:'manual',kind:'manual',url:record.url,contentHash:record.contentHash,independentKey:record.independentKey,dedupeKey:evidenceId,hypothesisIds:'["h1"]',data:JSON.stringify(record)}});
    save('fixture.json',{preparedAt:new Date().toISOString(),syntheticOnly:true,realProvider:false,database,projectId,runId,application:'http://localhost:3068',modelEndpoint:'http://127.0.0.1:3069/v1'});
    save('before.json',await state(db));console.log(JSON.stringify({prepared:true,database,projectId}));
  }finally{await db.$disconnect();}
}else{
  assert(has('fixture.json'),'Prepare a new isolated fixture first');
  if(action!=='serve'){
    const db=new PrismaClient({datasourceUrl});try{
      const current=await state(db);
      if(action==='crash'){
        assert(has('request-1.json')&&!has('child-1-exit.json')&&current.leaseHeld&&!current.leaseExpired&&current.claims===0);
        save('crash-command.json',{...current,operator:'synthetic_test_operator',purpose:'Kill only the supervised Next child during its first held local request'});
      }else if(action==='restart'){
        assert(has('child-1-exit.json')&&has('crash-command.json')&&!has('request-2.json'));
        assert(current.status==='running'&&current.leaseHeld&&current.leaseExpired&&current.usage===0&&current.claims===0,'Wait for the real persisted lease to expire; do not edit its timestamp');
        assert.equal(current.leaseTokenHash,read('crash-command.json').leaseTokenHash);
        save('restart-command.json',{...current,operator:'synthetic_test_operator',leaseTimestampEdited:false});
      }else if(action==='release'){
        assert(has('request-2.json')&&has('restart-command.json'));
        assert.equal(current.status,'paused');assert.equal(current.leaseHeld,false);
        save('release-command.json',{...current,operator:'synthetic_test_operator',reason:'Release second response only after formal UI pause revokes the new lease'});
      }else if(action==='verify'){
        assert.equal(current.status,'paused');assert.equal(current.leaseHeld,false);assert.equal(current.claims,0);assert.equal(current.processed,0);assert.equal(current.evaluations,0);assert.equal(current.snapshots,0);assert.equal(current.evidence,1);assert.equal(current.usage,1);
        assert(has('child-1-exit.json')&&has('request-1-closed.json')&&has('response-2.json')&&!has('request-3.json'));
        const first=read('request-1.json'),second=read('request-2.json');
        assert.equal(first.inputSha256,second.inputSha256);assert.notEqual(first.database.leaseTokenHash,second.database.leaseTokenHash);
        assert.equal(first.database.claims,0);assert.equal(second.database.claims,0);assert.equal(second.database.usage,0);
        save('verification.json',{...current,checkedAt:new Date().toISOString(),syntheticModel:true,passed:['actual app child killed during local HTTP call','checkpoint and old lease survived','real lease expiry without timestamp edits','restart alone caused no new call','manual browser continuation acquired a new lease for the same task','UI pause blocked late restarted output','two local requests, one recorded response, no derived research writes'],notClaimed:['real model quality','provider cost of interrupted request','successful resumed-result commit','platform login'],firstLease:first.database.leaseTokenHash,secondLease:second.database.leaseTokenHash});
      }
      console.log(JSON.stringify({...current,firstRequest:has('request-1.json'),childOneExited:has('child-1-exit.json'),secondRequest:has('request-2.json'),secondResponse:has('response-2.json')}));
    }finally{await db.$disconnect();}
  }else{
    assert(!has('supervisor-start.json'),'One supervisor per fixture; preserve interrupted records');
    save('supervisor-start.json',{startedAt:new Date().toISOString(),pid:process.pid,buildId:readFileSync(path.join(root,'.next/BUILD_ID'),'utf8').trim(),localOnly:true});
    const db=new PrismaClient({datasourceUrl});let app,generation=0,requests=0,crashHandled=false,restartHandled=false;
    const launch=()=>{
      generation++;const thisGeneration=generation;
      app=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-p','3068','-H','127.0.0.1'],{env,stdio:'inherit',windowsHide:true});
      save(`child-${thisGeneration}-start.json`,{startedAt:new Date().toISOString(),pid:app.pid,generation:thisGeneration,buildId:readFileSync(path.join(root,'.next/BUILD_ID'),'utf8').trim()});
      app.on('exit',(code,signal)=>{save(`child-${thisGeneration}-exit.json`,{closedAt:new Date().toISOString(),code,signal,supervised:true});console.log(`SYNTHETIC_CHILD_${thisGeneration}_EXITED`);});
    };
    const server=createServer(async(req,res)=>{
      try{
        if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.authorization!==`Bearer ${token}`){res.writeHead(403);res.end();return;}
        const parts=[];let size=0;for await(const part of req){size+=part.length;assert(size<300_000);parts.push(part);}
        const body=JSON.parse(Buffer.concat(parts).toString('utf8')),input=JSON.parse(body.messages.at(-1).content);
        assert.equal(body.model,model);assert.equal(input.goal.objective,text);assert(input.passages.every(p=>p.quote===text));
        const number=++requests;assert(number<=2,'Only one request before crash and one after manual recovery are registered');
        save(`request-${number}.json`,{receivedAt:new Date().toISOString(),number,generation,inputSha256:sha(JSON.stringify(input)),syntheticOnly:true,database:await state(db)});
        console.log(`SYNTHETIC_REQUEST_${number}_HELD`);
        const timer=setInterval(()=>{
          if(number!==2||!has('release-command.json'))return;clearInterval(timer);
          const output={claims:[{hypothesisId:'h1',semanticKey:'synthetic-crash-checkpoint',statement:text,stance:'context',passageRefs:['p0'],limitations:['Synthetic reliability fixture'],relation:'new'}]};
          res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({id:'synthetic-recovered-output',object:'chat.completion',model,choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(output)}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}));
          save('response-2.json',{returnedAt:new Date().toISOString(),syntheticOnly:true});
        },200);
        res.on('close',()=>{clearInterval(timer);save(`request-${number}-closed.json`,{closedAt:new Date().toISOString(),responseProduced:number===2&&has('response-2.json')});});
      }catch(error){console.error('SYNTHETIC_TRANSPORT_REJECTED',error instanceof Error?error.message:'unknown');if(!res.headersSent)res.writeHead(500);res.end();}
    });
    await new Promise(resolve=>server.listen(3069,'127.0.0.1',resolve));launch();
    const control=setInterval(()=>{
      if(has('crash-command.json')&&!crashHandled){assert.equal(generation,1);assert(app&&app.exitCode===null);crashHandled=true;app.kill('SIGKILL');}
      if(has('restart-command.json')&&!restartHandled){assert(crashHandled&&has('child-1-exit.json')&&generation===1);restartHandled=true;launch();}
    },200);
    const shutdown=()=>{clearInterval(control);if(app&&app.exitCode===null)app.kill('SIGTERM');server.close();void db.$disconnect();};
    process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
    console.log('SYNTHETIC_CRASH_SUPERVISOR_READY http://localhost:3068');
  }
}
