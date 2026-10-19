/** Real formal action worker. Test operator approval is not market validation. */
import {expect,it,vi} from 'vitest';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import type {PrismaClient} from '@prisma/client';
import {inspectRevisionClone,revisionExecutionVerifier,FORMAL_IMPORTS,assertRevisionEvidence,HISTORY_TABLES} from './research-revision-action-v07.mjs';
import {nextRevisionAction,readRevisionSteps} from './research-revision-action-driver-v07.mjs';
import {claimRevisionWorker,verifyRevisionWorker,observedRevisionTransport,assertRevisionConclusion} from './research-revision-runtime-v07.mjs';
import {bindRuntimeTransport,assertClientTarget} from './research-acceptance-runtime-transport-v07.mjs';
import {fileHash} from './research-acceptance-runtime-contract-v07.mjs';
import {OWNER,TARGET,sha,assertNoSecrets,safeFailure} from './current-agent-acceptance-v07.mjs';
const enabled=Boolean(process.env.N2C_REVISION_EXECUTION);
it.skipIf(!enabled)('executes one registered correction or exact synthetic experiment through formal revision controls',async()=>{
  const folder=process.env.N2C_REVISION_ACTION!,execution=process.env.N2C_REVISION_EXECUTION!,pin=process.env.N2C_REVISION_MANIFEST_SHA256!;
  const checked=await inspectRevisionClone(folder,pin,{allowAdvanced:true}),m=checked.manifest,workspace=m.workspaceRoot,snapshot=process.env.N2C_REVISION_SNAPSHOT!,dir=path.join(folder,'executions',execution),database=path.join(folder,'research.db');
  expect(snapshot).toBe(path.join(m.runtime.folder,'current-source'));expect(process.env.DEBUG).toBe('false');expect(process.env.OPENAI_BASE_URL).toBe(TARGET.endpoint);expect(process.env.OPENAI_MODEL).toBe(TARGET.model);
  const record=JSON.parse(await readFile(path.join(dir,'execution.json'),'utf8')),authorization=JSON.parse(await readFile(path.join(dir,'authorization.json'),'utf8'));
  expect(record.manifestSha256).toBe(pin);expect(record.authorizationSha256).toBe(sha(JSON.stringify(authorization)));
  const approval=record.approvalSha256?JSON.parse(await readFile(path.join(dir,'approval.json'),'utf8')):null;if(approval)expect(sha(JSON.stringify(approval))).toBe(record.approvalSha256);
  const lease=await claimRevisionWorker(checked,execution),verifier=revisionExecutionVerifier(checked),secret=process.env.OPENAI_API_KEY!;
  expect(typeof secret==='string'&&secret.length>=8).toBe(true);
  const save=(name:string,value:unknown)=>{const b=Buffer.from(JSON.stringify(value,(_k,v)=>typeof v==='bigint'?v.toString():v,2)+'\n');assertNoSecrets(b,[secret]);return writeFile(path.join(dir,name),b,{flag:'wx'});};
  let boundaryFailed=false,purpose='',db:PrismaClient|undefined,controller:typeof import('../src/lib/research/v3/controller')|undefined,last:Awaited<ReturnType<typeof import('../src/lib/research/v3/controller').getResearchRun>>|undefined,outcome:any,currentBinding=(await readRevisionSteps(folder)).at(-1)?.finished.binding;
  const boundary=async()=>{expect(boundaryFailed).toBe(false);try{await verifyRevisionWorker(checked,lease);const target=await verifier.boundary();for(const name of FORMAL_IMPORTS)expect(await fileHash(path.join(snapshot,name))).toBe(target.manifest.sourceFiles[name]);await verifyRevisionWorker(checked,lease);}catch(error){boundaryFailed=true;throw error;}};
  const globals=globalThis as unknown as {prisma?:PrismaClient},previous=globals.prisma,oldDatabase=process.env.DATABASE_URL,realFetch=globalThis.fetch;
  const observed=observedRevisionTransport({dir,secret,boundary,purpose:()=>purpose,send:realFetch});globalThis.fetch=async()=>{throw Error('REVISION_SOURCE_OR_UNOBSERVED_EGRESS_FORBIDDEN');};
  try{
    await boundary();process.env.DATABASE_URL='file:'+database.replaceAll('\\','/');
    const client=await vi.importActual<{PrismaClient:new(options:{datasourceUrl:string})=>PrismaClient}>(path.join(workspace,'node_modules/@prisma/client/default.js'));db=new client.PrismaClient({datasourceUrl:process.env.DATABASE_URL});globals.prisma=db;
    const actualDb=await vi.importActual<typeof import('../src/lib/db')>(path.join(snapshot,'src/lib/db.ts'));
    const locations=await actualDb.prisma.$queryRawUnsafe<Array<{name:string;file:string}>>('PRAGMA database_list');expect(path.resolve(locations.find(t=>t.name==='main')!.file).toLowerCase()).toBe(database.toLowerCase());
    const provider=await vi.importActual<typeof import('../src/lib/ai/provider')>(path.join(snapshot,'src/lib/ai/provider.ts')),target={endpoint:TARGET.endpoint,gatewayDeclaredModel:TARGET.model,adapterModelLabel:`openai/${TARGET.model}`};assertClientTarget(await provider.getAiClient(OWNER),target);
    vi.doMock(path.join(snapshot,'src/lib/ai/provider.ts'),()=>({...provider,getAiClient:async(userId?:string)=>bindRuntimeTransport(await provider.getAiClient(userId),target,observed.fetch,()=>{},[secret],boundary)}));
    const model=await vi.importActual<typeof import('../src/lib/research/model')>(path.join(snapshot,'src/lib/research/model.ts'));
    controller=await vi.importActual<typeof import('../src/lib/research/v3/controller')>(path.join(snapshot,'src/lib/research/v3/controller.ts'));
    const request=await vi.importActual<typeof import('../src/lib/research/v3/request')>(path.join(snapshot,'src/lib/research/v3/request.ts'));
    const revisions=await vi.importActual<typeof import('../src/lib/research/v3/revisions')>(path.join(snapshot,'src/lib/research/v3/revisions.ts'));
    const guard=async(context:{userId:string;purpose:string;memoryVersionIds:readonly string[]})=>{await boundary();expect(context.userId).toBe(OWNER);expect(context.memoryVersionIds).toEqual([]);purpose=context.purpose;const current=await controller!.getResearchRun(m.parent.sourceState.runId);assertRevisionEvidence(current,m,currentBinding);};
    while(true){
      const steps=await readRevisionSteps(folder);outcome=await model.withResearchModelGuard(guard,()=>nextRevisionAction({checked,authorization,modules:{controller,request,revisions},db,boundary,approval,expectedStepsSha256:sha(JSON.stringify(steps))}));last=outcome.view;currentBinding=outcome.binding||currentBinding;
      console.log('REVISION_ACTION_PROGRESS',JSON.stringify({caseId:m.parent.sourceState.caseId,kind:m.action.kind,status:outcome.status,action:outcome.action,revision:last?.research.revision,stage:last?.current_stage,physicalRequests:observed.count(),qualityAcceptance:false}));
      if(outcome.status!=='advanced')break;
    }
    if(outcome.status==='completed_pending_independent_review')assertRevisionConclusion(last,m,outcome.binding||((await readRevisionSteps(folder)).at(-1)?.finished.binding));
  }catch(error){outcome={status:'failed_not_accepted',failure:safeFailure(error)};}
  finally{
    try{
      if(controller)last=await controller.getResearchRun(m.parent.sourceState.runId).catch(()=>last);
      if(db)for(const table of [...new Set(['ValidationRun',...HISTORY_TABLES])])await save('database-'+table+'.json',await db.$queryRawUnsafe(`SELECT * FROM "${table}" WHERE ${table==='ValidationRun'?'id':'runId'} = ?`,m.parent.sourceState.runId));
      await save('run.json',last||null);if(last?.status==='completed'&&last.research.artifacts?.report){assertNoSecrets(Buffer.from(last.research.artifacts.report),[secret]);await writeFile(path.join(dir,'report.md'),last.research.artifacts.report,{flag:'wx'});}
      const steps=await readRevisionSteps(folder);await save('outcome.json',{...outcome,view:undefined,execution,stepsSha256:sha(JSON.stringify(steps)),binding:steps.at(-1)?.finished.binding||null,physicalRequests:observed.count(),qualityAcceptance:false,sourceEgressAllowed:false});
      await boundary();const final=await verifier.finalize();await verifyRevisionWorker(checked,lease);await save('integrity.final.json',{manifestSha256:pin,sourceSha256:final.manifest.sourceSha256,dependencyFilesSha256:final.manifest.dependencies.filesSha256,fullFinalInspection:true});
    }finally{await db?.$disconnect();globals.prisma=previous;globalThis.fetch=realFetch;if(oldDatabase===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=oldDatabase;}
  }
  expect(outcome.status).not.toBe('failed_not_accepted');
},2_147_000_000);
