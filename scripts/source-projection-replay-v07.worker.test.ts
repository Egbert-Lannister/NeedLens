/** Explicit network-enabled evaluator stage. Never imported by normal source tests. */
/* eslint-disable @typescript-eslint/no-explicit-any -- Frozen runtime and raw transport are independently verified. */
import {describe,it,vi,expect} from "vitest";
import {execFileSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import path from "node:path";
import type {PrismaClient} from "@prisma/client";
import {root,owner,BATCH,KIND,RUN_ID,PROJECT_ID,PURPOSE,TARGET,TIMEOUT_MS,SCOPE,MODULE,EVALUATION_MODULE,ensure,same,sha,fileHash,writeNew,treeHashes,noJournal,verifyPrepared,verifyCachedCorpus,validateModelRequest,repairTemplates,summarizeUsage,bindUsage,assertLaunch,draftReport} from "./source-projection-replay-v07.mjs";
import {assertClientTarget,bindClientTransport,safeFailure} from "./continue-benchmark-v07.mjs";
import {schemaTables,readArmDatabase,expectedEmptyTables} from "./verify-semantic-fidelity-v07.mjs";
const enabled=process.env.NEED2CODE_SOURCE_PROJECTION_REPLAY==="1";

describe.skipIf(!enabled)("fixed closed-corpus original-only evaluation stage",()=>{
  it("evaluates once and renders an unconfirmed draft, with isolated actual usage",async()=>{
    ensure(process.env.RESEARCH_MODEL_TIMEOUT_MS===String(TIMEOUT_MS)&&process.env.RESEARCH_MODEL_PRICES_JSON==="{}"&&process.env.DEBUG==="false","PROJECTION_UNSAFE_ENVIRONMENT");
    const folder=path.resolve(process.env.N2C_SOURCE_PROJECTION_FOLDER||"."),manifest=JSON.parse(await readFile(path.join(folder,"manifest.json"),"utf8")),verified=await verifyPrepared(manifest),{runtime,corpus,projection}=verified,output=path.join(folder,"output");
    ensure(folder===verified.folder&&process.env.N2C_SOURCE_PROJECTION_RUNTIME===runtime,"PROJECTION_WORKER_PATH_CHANGED");
    const exclusive=JSON.parse(await readFile(path.join(folder,"execution-exclusive.json"),"utf8")),launch=JSON.parse(await readFile(path.join(folder,"launch.json"),"utf8")),manifestSha256=await fileHash(path.join(folder,"manifest.json"));assertLaunch(exclusive,launch,manifestSha256);
    const binding={launchId:exclusive.launchId,manifestSha256};await writeNew(path.join(output,"worker-exclusive.json"),{batch:BATCH,kind:KIND,...binding,startedAt:new Date().toISOString(),inputSha256:manifest.inputSha256});
    const database=path.join(output,"research.db");await writeFile(database,new Uint8Array(),{flag:"wx"});process.env.DATABASE_URL=`file:${database.replaceAll("\\","/")}`;
    const globals=globalThis as unknown as {prisma?:PrismaClient},priorDb=globals.prisma,rawFetch=globalThis.fetch,started=Date.now(),beforeInput=JSON.stringify(corpus),attempts:any[]=[];
    let db:PrismaClient|undefined,status="failed_not_accepted",failure:any=null,integrityFailure:any=null,diagnostics:any=null,known=new Set<string>(),currentAttempt=0,networkRequests=0,callActive=false,result:any=null,report:string|null=null,disclosure:any=null,initialDb:any=null;
    const tables=schemaTables(await readFile(path.join(runtime,"prisma/schema.prisma"),"utf8"));
    globalThis.fetch=async()=>{throw Object.assign(Error("PROJECTION_NETWORK_OUTSIDE_MODEL_FORBIDDEN"),{code:"PROJECTION_NETWORK_OUTSIDE_MODEL_FORBIDDEN"});};
    const bindPending=async()=>{const a=attempts.at(-1);if(!a||a.usageId)return;ensure(db,"PROJECTION_USAGE_DB_MISSING");const rows=await db!.researchUsage.findMany({orderBy:[{createdAt:"asc"},{id:"asc"}]});const row=bindUsage(a,rows,known);ensure(row.runId===RUN_ID&&row.revision===1,"PROJECTION_USAGE_WRONG_RUN");await writeNew(path.join(output,"attempts",`${String(a.attempt).padStart(4,"0")}-usage.json`),{attempt:a.attempt,usageId:row.id,usageRowSha256:sha(JSON.stringify(row))});};
    try{
      await mkdir(path.join(output,"attempts"));
      execFileSync(process.execPath,[path.join(root,"node_modules/prisma/build/index.js"),"migrate","deploy"],{cwd:runtime,env:process.env,stdio:"pipe",windowsHide:true,timeout:90000});
      const client=await vi.importActual<{PrismaClient:new(options:any)=>PrismaClient}>(path.join(root,"node_modules/@prisma/client/default.js"));db=new client.PrismaClient({datasourceUrl:process.env.DATABASE_URL});globals.prisma=db;
      const actualDb=await vi.importActual<{prisma:PrismaClient}>(path.join(runtime,"src/lib/db.ts")),list=await actualDb.prisma.$queryRawUnsafe<Array<{name:string;file:string}>>("PRAGMA database_list");ensure(path.resolve(list.find(d=>d.name==="main")!.file).toLowerCase()===database.toLowerCase(),"PROJECTION_DATABASE_NOT_ISOLATED");
      await db.user.create({data:{id:owner,email:"benchmark-v07@example.invalid",passwordHash:"fixture-not-a-login"}});
      await db.project.create({data:{id:PROJECT_ID,userId:owner,title:"Unconfirmed fixed-corpus evaluation stage",ideaDescription:corpus.input.plan.objective}});
      await db.validationRun.create({data:{id:RUN_ID,projectId:PROJECT_ID,objective:corpus.input.plan.objective,engineVersion:3,serverAdvance:false,status:"running",currentStage:"evaluating",researchState:JSON.stringify({revision:1,stageReplayOnly:true,parentBatch:manifest.parentBatch,inputSha256:manifest.inputSha256,conclusionConfirmed:false})}});
      // Even an accidentally imported controller cannot write research state.
      for(const table of tables)for(const op of ["INSERT","UPDATE","DELETE"]){if(table==="ResearchUsage"&&op==="INSERT")continue;await db.$executeRawUnsafe(`CREATE TRIGGER "projection_fence_${table}_${op}" BEFORE ${op} ON "${table}" BEGIN SELECT RAISE(ABORT, 'PROJECTION_UNREGISTERED_DATABASE_WRITE'); END`);}
      initialDb=readArmDatabase(database,tables);ensure(initialDb.usage.length===0&&expectedEmptyTables(tables).every(t=>initialDb.emptyCounts[t]===0),"PROJECTION_FRESH_DATABASE_NOT_EMPTY");await writeNew(path.join(output,"initial-database.json"),initialDb);
      const providerPath=path.join(runtime,"src/lib/ai/provider.ts"),provider=await vi.importActual<any>(providerPath),secrets=[process.env.OPENAI_API_KEY!],templates=repairTemplates(await readFile(path.join(runtime,"src/lib/research/model.ts"),"utf8"));
      const checkedTransport=async(input:any,init:any)=>{
        ensure(callActive&&currentAttempt>0,"PROJECTION_UNREGISTERED_MODEL_REQUEST");const a=attempts[currentAttempt-1];ensure(!a.networkStarted,"PROJECTION_MULTIPLE_NETWORK_CALLS_PER_ATTEMPT");
        const checked=validateModelRequest(init.body,projection,templates),prefix=`attempts/${String(currentAttempt).padStart(4,"0")}`,rawBodyFile=`${prefix}-request.raw.json`,parsedBodyFile=`${prefix}-request.parsed.json`;
        await writeFile(path.join(output,rawBodyFile),init.body,{flag:"wx"});await writeNew(path.join(output,parsedBodyFile),checked.payload);
        await writeNew(path.join(output,`${prefix}-request.json`),{attempt:currentAttempt,...checked.proof,rawBodyFile,parsedBodyFile,rawBodyBytes:Buffer.byteLength(init.body,"utf8"),parsedBodyFileSha256:await fileHash(path.join(output,parsedBodyFile))});a.networkStarted=true;networkRequests++;
        try{const response=await rawFetch(input,init);a.httpStatus=response.status;if(response.ok){const body=await response.clone().text();ensure(secrets.every(s=>!s||s.length<8||!body.includes(s)&&!body.includes(JSON.stringify(s).slice(1,-1))),"PROJECTION_SECRET_IN_RESPONSE");const responseFile=`${prefix}-response.raw.json`;await writeFile(path.join(output,responseFile),body,{flag:"wx"});a.responseFile=responseFile;a.responseSha256=sha(body);a.responseBytes=Buffer.byteLength(body);}return response;}catch(e){a.transportFailure=safeFailure(e);throw e;}
      };
      vi.doMock(providerPath,()=>({...provider,getAiClient:async(userId?:string)=>bindClientTransport(await provider.getAiClient(userId),TARGET,checkedTransport,()=>{},secrets)}));
      const model=await vi.importActual<any>(path.join(runtime,"src/lib/research/model.ts")),credentials=await vi.importActual<any>(path.join(runtime,"src/lib/credential-context.ts")),semantic=await vi.importActual<any>(path.join(runtime,MODULE)),evaluation=await vi.importActual<any>(path.join(runtime,EVALUATION_MODULE)),artifacts=await vi.importActual<any>(path.join(runtime,"src/lib/research/v3/artifacts.ts")),collection=await vi.importActual<any>(path.join(runtime,"src/lib/research/v3/collection-disclosure.ts"));
      ensure(same(verifyCachedCorpus(corpus,semantic),manifest.cacheProof),"PROJECTION_ACTUAL_MODULE_CACHE_MISMATCH");assertClientTarget(await provider.getAiClient(owner),TARGET);
      const guard=async(context:any)=>{
        await bindPending();ensure(callActive&&context.userId===owner&&context.purpose===PURPOSE&&context.memoryVersionIds.length===0,"PROJECTION_MODEL_PURPOSE_REJECTED");
        ensure(process.env.RESEARCH_MODEL_TIMEOUT_MS===String(TIMEOUT_MS)&&process.env.RESEARCH_MODEL_PRICES_JSON==="{}","PROJECTION_CALL_POLICY_CHANGED");assertClientTarget(await provider.getAiClient(owner),TARGET);
        for(const name of [MODULE,EVALUATION_MODULE,"src/lib/research/model.ts","src/lib/research/model-field-repair.ts"])ensure(await fileHash(path.join(runtime,name))===manifest.runtimeFiles[name],"PROJECTION_CALL_SOURCE_CHANGED");
        ensure(await fileHash(path.join(folder,"input.json"))===manifest.inputSha256&&await fileHash(path.join(folder,"projection.json"))===manifest.projectionSha256,"PROJECTION_CALL_INPUT_CHANGED");
        const parentDb=path.join(root,"prisma/backups/verification/bench-v07",manifest.parentBatch,"consumer-engine3/research.db");await noJournal(parentDb);ensure(await fileHash(parentDb)===manifest.parentHashes.database,"PROJECTION_PARENT_CHANGED_BEFORE_CALL");
        known=new Set((await db!.researchUsage.findMany({select:{id:true}})).map(r=>r.id));ensure(known.size===attempts.length,"PROJECTION_UNREGISTERED_USAGE");currentAttempt=attempts.length+1;const a={attempt:currentAttempt,purpose:PURPOSE,startedAt:new Date().toISOString(),networkStarted:false};await writeNew(path.join(output,"attempts",`${String(currentAttempt).padStart(4,"0")}-guard.json`),a);attempts.push(a);
      };
      await writeNew(path.join(output,"dispatch.json"),{batch:BATCH,...binding,inputSha256:manifest.inputSha256,projectionSha256:manifest.projectionSha256,cacheProofSha256:sha(JSON.stringify(manifest.cacheProof)),parentScope:corpus.parentScope,scope:SCOPE});
      callActive=true;try{result=await credentials.withCredentialUser(owner,()=>model.withResearchUsage(RUN_ID,1,()=>model.withResearchModelGuard(guard,()=>evaluation.evaluateResearch(corpus.input))));}catch(e){diagnostics=e instanceof model.ResearchModelError?(e as any).diagnostics||null:null;throw e;}finally{callActive=false;await bindPending();}
      ensure(result.evaluation.evaluationInputPolicy===manifest.evaluationInputPolicy&&same(result.evaluation.semanticReviewSummary,semantic.semanticReviewSummary(corpus.input))&&JSON.stringify(corpus)===beforeInput,"PROJECTION_RESULT_OR_CACHE_MUTATED");
      disclosure=collection.buildCollectionDisclosure(corpus.disclosureInput);
      // Direct deterministic renderer: no artifact generator, controller or PRD path.
      report=draftReport(artifacts.renderResearchReport(corpus.input.plan,result.evaluation,corpus.input.evidence,disclosure));
      await writeNew(path.join(output,"evaluation.json"),result.evaluation);await writeNew(path.join(output,"gaps.json"),result.gaps);await writeNew(path.join(output,"collection-disclosure.json"),disclosure);await writeFile(path.join(output,"report.md"),report,{flag:"wx"});
      await writeNew(path.join(output,"result.json"),{kind:KIND,inputSha256:manifest.inputSha256,scope:SCOPE,stageCompleted:true,researchCompleted:false,conclusionConfirmed:false,semanticAcceptance:false,needsPublicEvidence:result.evaluation.needsPublicEvidence,parentStopReason:corpus.parentScope.stopReason,returnedUsage:result.usage});
      status="stage_completed_pending_independent_review";
    }catch(e){failure=safeFailure(e);}finally{
      callActive=false;const closureFailures:any[]=[];const safely=async<T,>(phase:string,fn:()=>T|Promise<T>):Promise<T|null>=>{try{return await fn();}catch(e){integrityFailure=safeFailure(e);closureFailures.push({phase,failure:integrityFailure});status="failed_not_accepted";return null;}};
      await safely("bind_usage",bindPending);const rows=await safely("read_usage",()=>db?db.researchUsage.findMany({orderBy:[{createdAt:"asc"},{id:"asc"}]}):Promise.resolve([]));
      const usage=await safely("validate_usage",()=>{ensure(rows&&rows.length===attempts.length&&attempts.every(a=>rows.some(r=>r.id===a.usageId))&&new Set(attempts.map(a=>a.usageId)).size===attempts.length&&rows.every(r=>!corpus.historicalUsage.some((old:any)=>old.id===r.id)),"PROJECTION_USAGE_ID_PARTITION_FAILED");return summarizeUsage(rows!);});
      await safely("input_unchanged",()=>ensure(JSON.stringify(corpus)===beforeInput,"PROJECTION_IN_MEMORY_PARENT_MUTATED"));await safely("parent_and_runtime",()=>verifyPrepared(manifest));
      try{await safely("disconnect",()=>db?.$disconnect());}finally{globals.prisma=priorDb;globalThis.fetch=rawFetch;}
      const finalDb=await safely("database_scope",()=>{const snapshot=readArmDatabase(database,tables);ensure(initialDb&&same(snapshot.users,initialDb.users)&&same(snapshot.projects,initialDb.projects)&&same(snapshot.runs,initialDb.runs)&&snapshot.credentialRows===0&&same(snapshot.emptyCounts,initialDb.emptyCounts)&&expectedEmptyTables(tables).every(t=>snapshot.emptyCounts[t]===0)&&same(snapshot.usage,rows),"PROJECTION_DATABASE_WRITE_SCOPE_CHANGED");return snapshot;});
      await safely("write_final_database",()=>writeNew(path.join(output,"final-database.json"),finalDb));await safely("write_usage",()=>writeNew(path.join(output,"usage.json"),rows));await safely("write_attempts",()=>writeNew(path.join(output,"attempts.json"),attempts));await safely("no_journal",()=>noJournal(database));const finalDatabaseSha256=await safely("database_hash",()=>fileHash(database));
      const metrics={batch:BATCH,kind:KIND,...binding,status,failure,integrityFailure,closureFailures,diagnostics,inputSha256:manifest.inputSha256,projectionSha256:manifest.projectionSha256,parentHashes:manifest.parentHashes,sourceSha256:manifest.sourceSha256,semanticModuleSha256:manifest.semanticModuleSha256,evaluationInputPolicy:manifest.evaluationInputPolicy,finalDatabaseSha256,usage,guardedCalls:attempts.length,networkRequests,elapsedMs:Date.now()-started,stageCompleted:status==="stage_completed_pending_independent_review",researchCompleted:false,conclusionConfirmed:false,semanticAcceptance:false,needsPublicEvidence:result?.evaluation.needsPublicEvidence??null,parentStopReason:corpus.parentScope.stopReason,reportSha256:report===null?null:sha(report),scope:SCOPE};
      await safely("metrics",()=>writeNew(path.join(output,"metrics.json"),metrics));const files=await safely("artifact_hashes",()=>treeHashes(output));await safely("closure",()=>writeNew(path.join(output,"stage-closure.json"),{batch:BATCH,...binding,status,files,closureFailures,integrityVerified:!integrityFailure,researchCompleted:false,semanticAcceptance:false}));
      console.log("SOURCE_PROJECTION_STAGE_RESULT",JSON.stringify({batch:BATCH,status,failure,integrityFailure,newUsage:usage,researchCompleted:false,semanticAcceptance:false}));
    }
    expect(status).toBe("stage_completed_pending_independent_review");expect(integrityFailure).toBeNull();
  });
});
