import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {parseEnv} from 'node:util';
import {createHash} from 'node:crypto';
import {PrismaClient} from '@prisma/client';
import {createServer} from 'vite';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const root=process.cwd();
const env={...parseEnv(await readFile('.env','utf8')),...await readFile('.env.local','utf8').then(parseEnv).catch(()=>({})),...process.env};
const raw=env.DATABASE_URL||'file:./dev.db';if(!raw.startsWith('file:'))throw Error('LOCAL_DATABASE_REQUIRED');
const db=new PrismaClient({datasourceUrl:'file:'+path.resolve(root,'prisma',raw.slice(5)).replaceAll('\\','/')});globalThis.prisma=db;
const server=await createServer({configFile:false,envDir:false,root,cacheDir:path.join(root,'scripts/.vite-workspace-check'),resolve:{alias:{'@':path.join(root,'src')}},oxc:{jsx:{runtime:'automatic'}},optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false,watch:null}});
try{
 const user=await db.user.findUniqueOrThrow({where:{email:'case05.test.20260525@need2code.local'},select:{id:true}});
 const row=await db.validationRun.findFirstOrThrow({where:{id:'cmvor2zqn0003hvr8kzhyv8j5',project:{userId:user.id}}});
 const original=JSON.parse(await readFile('prisma/backups/verification/designer-brief-comparison/20261026-brief-scope-v2/executions/2026-10-26T04-22-08-072Z-81f058eb/final-run.json','utf8'));
 const snapshot=await db.researchSnapshot.findFirstOrThrow({where:{runId:row.id}});
 const plan=await db.researchPlan.findFirstOrThrow({where:{runId:row.id},orderBy:{version:'desc'}});
 const evaluation=await db.researchEvaluation.findFirstOrThrow({where:{runId:row.id},orderBy:{round:'desc'}});
 const rows=await db.researchEvidence.findMany({where:{runId:row.id},orderBy:{createdAt:'asc'}});
 const {readEvidence}=await server.ssrLoadModule('/src/lib/research/evidence.ts');
 const run={...original,research:{...original.research,plan:JSON.parse(plan.data),evaluation:JSON.parse(evaluation.data),evidence:readEvidence(rows),artifacts:JSON.parse(snapshot.artifacts)}};
 for(const key of ['plan','evaluation','evidence','artifacts'])if(JSON.stringify(run.research[key])!==JSON.stringify(original.research[key]))throw Error('IMPORTED_RESEARCH_CHANGED_'+key);
 const {ProjectResearchView}=await server.ssrLoadModule('/src/components/agent/ProjectResearchView.tsx');
 const {LocaleProvider}=await server.ssrLoadModule('/src/components/locale-provider.tsx');
 const {researchResultView}=await server.ssrLoadModule('/src/components/agent/research-result-view.ts');
 const visible=researchResultView(run);if(!visible.decisionBrief)throw Error('IMPORTED_BRIEF_NOT_VISIBLE');
 const output=path.join(root,'.tmp/decision-workspace-check');await mkdir(output,{recursive:true});
 const pages={};for(const tab of ['overview','hypotheses','analysis','evidenceBoard','publicSignals','discovery','survey','responses','prd','prompt']){
   const html=renderToStaticMarkup(createElement(LocaleProvider,null,createElement(ProjectResearchView,{run,tab,navigate:()=>{}})));
   await writeFile(path.join(output,tab+'.html'),html);pages[tab]={bytes:Buffer.byteLength(html)};
   if(tab==='overview')for(const id of visible.decisionBrief.basisStatementIds)if(!html.includes(`id="research-statement-${id}"`))throw Error('MISSING_CITATION_TARGET');
 }
 if(run.research.artifacts.decisionBriefMarkdown!==original.research.artifacts.decisionBriefMarkdown)throw Error('IMPORTED_DOWNLOAD_CHANGED');
 const receipt={projectId:row.projectId,runId:run.id,revision:run.research.revision,snapshotId:run.research.snapshotId,pages,visibleStatements:visible.statements.length,citationTargetsVerified:visible.decisionBrief.basisStatementIds.length,downloadSha256:createHash('sha256').update(run.research.artifacts.decisionBriefMarkdown).digest('hex'),browserInteractionVerified:false};
 await writeFile(path.join(output,'verification.json'),JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt));
}finally{await server.close();await db.$disconnect();}
