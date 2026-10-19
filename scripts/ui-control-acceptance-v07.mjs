// Local UI engineering only. No private/user research data and no model calls.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const action=process.argv[2], batch=process.argv[3];
if (!['prepare','serve','inspect','seed-usage'].includes(action)||!/^ui-\d{8}-r\d+$/.test(batch||'')) throw Error('Usage: node scripts/ui-control-acceptance-v07.mjs prepare|serve|inspect|seed-usage ui-YYYYMMDD-rN');
const folder=path.resolve(`prisma/backups/verification-v07-ui-${batch}`), database=path.join(folder,'ui.db');
const env={...process.env,DATABASE_URL:`file:${database.replaceAll('\\','/')}`,V07_UI_FIXTURE_FOLDER:folder,
  NEXTAUTH_URL:'http://localhost:3067',NEXTAUTH_SECRET:'synthetic-local-ui-acceptance-not-a-production-secret',
  AI_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'',OPENAI_API_KEY:'',TAVILY_API_KEY:'',FIRECRAWL_API_KEY:'',GITHUB_TOKEN:'',
  RESEARCH_AGENT_ENGINE:process.env.V07_UI_ENGINE||'v3',NEXT_TELEMETRY_DISABLED:'1'};
if(action==='prepare'){
  assert(!existsSync(folder),'Refuse to overwrite prior UI acceptance data');
  mkdirSync(folder,{recursive:true});
  const seed=spawnSync(process.execPath,['scripts/seed-v07-ui.mjs'],{env,stdio:'inherit',windowsHide:true});
  assert.equal(seed.status,0,'UI fixture initialization failed');
  const db=new PrismaClient({datasourceUrl:env.DATABASE_URL});
  try {
    const original=await db.validationRun.findUniqueOrThrow({where:{id:'v07-ui-run'}});
    const basePlan=await db.researchPlan.findFirstOrThrow({where:{runId:original.id}});
    for(const scenario of ['controls','cancel','recovery','v2','legacy','manual']){
      const projectId=`ui-${scenario}-project`,runId=`ui-${scenario}-run`,engineVersion=scenario==='legacy'?1:scenario==='v2'?2:3;
      await db.project.create({data:{id:projectId,userId:'v07-ui-owner',title:`[Synthetic UI] ${scenario}`,ideaDescription:'Disposable isolated UI engineering fixture; never market evidence.',targetUsers:'Synthetic QA only'}});
      if(scenario==='manual')continue;
      const state={...JSON.parse(original.researchState),snapshotId:undefined};
      await db.validationRun.create({data:{id:runId,projectId,engineVersion,serverAdvance:false,status:'running',currentStage:'reporting',approvalStatus:'requested',objective:`[Synthetic UI] ${scenario}`,researchState:JSON.stringify(state)}});
      if(engineVersion>1)await db.researchPlan.create({data:{runId,revision:1,version:1,data:basePlan.data,approvedAt:new Date()}});
    }
    const snapshot=await db.researchSnapshot.findUniqueOrThrow({where:{id:'ui-snapshot-r1'}});
    writeFileSync(path.join(folder,'fixture.json'),JSON.stringify({createdAt:new Date().toISOString(),database,synthetic:true,containsPrivateMaterial:false,modelConfigured:false,
      originalSnapshotHash:createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
      expectedOwner:'v07-ui-owner',port:3067},null,2)+'\n');
  }finally{await db.$disconnect();}
  console.log(JSON.stringify({prepared:true,folder,url:'http://localhost:3067'}));
}else{
  assert(existsSync(path.join(folder,'fixture.json')),'Prepare this isolated fixture first');
  if(action==='seed-usage'){
    const db=new PrismaClient({datasourceUrl:env.DATABASE_URL});
    try{
      const runId='v07-ui-run',owner='v07-ui-owner',protocol='persistent-model-attempts-v1';
      assert.equal(await db.user.count(),1);assert.equal(await db.user.count({where:{id:owner,llmApiKey:null}}),1);
      assert.equal(await db.researchUsage.count(),0,'Only a new unused synthetic fixture may receive display rows');
      assert.equal(await db.researchMemoryOperation.count(),0);
      const run=await db.validationRun.findUniqueOrThrow({where:{id:runId}});
      assert.equal(run.projectId,'v07-ui-project');assert.equal(run.status,'awaiting_approval');
      const sha=value=>createHash('sha256').update(value).digest('hex');
      await db.$transaction(async tx=>{
        await tx.validationRun.update({where:{id:runId},data:{researchState:JSON.stringify({...JSON.parse(run.researchState),modelRecoveryPolicy:protocol})}});
        await tx.researchUsage.create({data:{runId,revision:1,model:'synthetic-display-no-request',purpose:'synthetic_ui_display',inputTokens:3,outputTokens:2,totalTokens:5,durationMs:25,estimatedCostUsd:null,status:'completed'}});
        for(let i=0;i<2;i++){
          const key=sha(`synthetic-display-${i}`),requestSha256=sha('no network request'),targetSha256=sha('no model endpoint');
          const attempt={protocol,runId,revision:1,logicalTaskKey:key,ordinal:0,purpose:'synthetic_ui_display',physicalAttempt:1,leaseTokenSha256:sha('no real lease'),requestSha256,targetSha256,status:'started',startedAt:new Date().toISOString(),unknownOutcomePossible:true};
          await tx.researchMemoryOperation.create({data:{userId:owner,scope:`research-model:v1:${runId}:1:${key}:0`,key:'1',requestHash:sha(JSON.stringify({requestSha256,targetSha256,purpose:attempt.purpose})),result:JSON.stringify(attempt)}});
        }
      });
      writeFileSync(path.join(folder,'synthetic-usage-display.json'),JSON.stringify({createdAt:new Date().toISOString(),syntheticOnly:true,networkRequests:0,realUsage:false,runId,expected:{registeredAttempts:3,recordedCalls:1,unknownAttempts:2,tokens:5,price:null}},null,2)+'\n',{flag:'wx'});
      console.log(JSON.stringify({syntheticOnly:true,realRequests:0,expectedRegisteredAttempts:3,expectedUnknownAttempts:2}));
    }finally{await db.$disconnect();}
  }else if(action==='serve'){
    const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-p','3067','-H','127.0.0.1'],{env,stdio:'inherit',windowsHide:true});
    const stop=()=>{if(child.exitCode===null)child.kill('SIGTERM');};
    process.once('SIGINT',stop);process.once('SIGTERM',stop);
    child.on('exit',code=>{process.exitCode=code??1;});
  }else{
    const db=new PrismaClient({datasourceUrl:env.DATABASE_URL});
    try{
      assert.equal(await db.user.count(),1);assert.equal(await db.user.count({where:{llmApiKey:{not:null}}}),0);
      const runs=await db.validationRun.findMany({select:{id:true,engineVersion:true,status:true,currentStage:true,researchState:true,leaseToken:true,leaseUntil:true}});
      console.log(JSON.stringify({observedAt:new Date().toISOString(),database,runs:runs.map(r=>({...r,leaseToken:r.leaseToken?'present':null,researchState:undefined,revision:JSON.parse(r.researchState).revision})),modelUsage:await db.researchUsage.count()},null,2));
    }finally{await db.$disconnect();}
  }
}
