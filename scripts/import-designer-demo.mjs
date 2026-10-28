import { PrismaClient } from '@prisma/client';
import { DatabaseSync, backup } from 'node:sqlite';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import path from 'node:path';
const root=process.cwd(), source=path.join(root,'prisma/backups/verification/designer-brief-comparison/20261026-brief-scope-v2/research.db');
const env={...parseEnv(await readFile('.env','utf8')),...await readFile('.env.local','utf8').then(parseEnv).catch(()=>({})),...process.env};
const raw=env.DATABASE_URL||'file:./dev.db';
if(!raw.startsWith('file:')||raw.includes('?'))throw Error('LOCAL_SQLITE_REQUIRED');
const target=path.resolve(root,'prisma',raw.slice(5));
if(target===source)throw Error('SAME_DATABASE');
const src=new PrismaClient({datasourceUrl:'file:'+source.replaceAll('\\','/')});
const dst=new PrismaClient({datasourceUrl:'file:'+target.replaceAll('\\','/')});
try{
 const user=await dst.user.findUniqueOrThrow({where:{email:'case05.test.20260525@need2code.local'},select:{id:true,email:true}});
 const run=await src.validationRun.findFirstOrThrow();
 const project=await src.project.findUniqueOrThrow({where:{id:run.projectId}});
 const snapshot=await src.researchSnapshot.findFirstOrThrow({where:{runId:run.id}});
 if(run.status!=='awaiting_approval'||JSON.parse(snapshot.artifacts).decisionBrief?.review?.status!=='pass')throw Error('REVIEWED_RESULT_REQUIRED');
 const existing=await dst.validationRun.findUnique({where:{id:run.id}});
 if(existing){if(existing.projectId!==project.id||(await dst.project.findUniqueOrThrow({where:{id:project.id}})).userId!==user.id)throw Error('IMPORT_ID_CONFLICT');console.log(JSON.stringify({alreadyImported:true,projectId:project.id,runId:run.id}));}
 else {
 const folder=path.join(root,'prisma/backups/demo-import-'+Date.now());await mkdir(folder,{recursive:true});
 const db=new DatabaseSync(target,{readOnly:true});try{await backup(db,path.join(folder,'before.db'));}finally{db.close();}
 const models=['researchPlan','researchEvidence','researchEvaluation','researchSnapshot','agentStep','agentDecision','researchUsage'];
 const rows={};for(const model of models)rows[model]=await src[model].findMany({where:{runId:run.id}});
 const operations=await src.researchMemoryOperation.findMany({where:{scope:{contains:run.id}}});
 await dst.$transaction(async tx=>{
  await tx.project.create({data:{...project,userId:user.id,title:'设计师处理客户修改意见｜真实研究演示',ideaDescription:project.ideaDescription+'\n固定公开材料对照：7个来源、9段摘录；简报经模型审核，尚待人工确认。导入的是封存输入上的报告阶段真实运行。'}});
  await tx.validationRun.create({data:{...run,serverAdvance:false,leaseToken:null,leaseUntil:null}});
  for(const model of models)for(const row of rows[model])await tx[model].create({data:row});
  for(const row of operations)await tx.researchMemoryOperation.create({data:{...row,userId:user.id}});
 },{timeout:30000});
 const receipt={projectId:project.id,runId:run.id,snapshotId:snapshot.id,account:user.email,source,backup:path.join(folder,'before.db'),counts:Object.fromEntries(models.map(m=>[m,rows[m].length])),status:run.status};
 await writeFile(path.join(folder,'receipt.json'),JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt));
 }
}finally{await src.$disconnect();await dst.$disconnect();}
