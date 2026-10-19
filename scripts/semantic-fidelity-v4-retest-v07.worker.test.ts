/** Explicit real-model semantic-only retest; no collection/evaluation or inherited cache. */
/* eslint-disable @typescript-eslint/no-explicit-any -- Runtime/SDK imports are separately frozen and guarded. */
import { describe,it,vi,expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdir,readFile,writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { PrismaClient } from "@prisma/client";
import { root,owner,BATCH,KIND,ARMS,MODEL_SYSTEM_SUFFIX,TIMEOUT_MS,MODULE,TARGET,policyFor,ensure,verifyPrepared,fileHash,sha,writeNew,summarizeUsage,validateModelRequest,treeHashes,bindUsage,frozenSystemText,assertLaunchBinding } from "./semantic-fidelity-v4-retest-v07.mjs";
import { assertClientTarget,bindClientTransport,safeFailure } from "./continue-benchmark-v07.mjs";
const enabled=process.env.NEED2CODE_SEMANTIC_FIDELITY_V4_RETEST==="1";

describe.skipIf(!enabled)("isolated v3/v4 known-regression retest",()=>{
  it("executes one fixed pass per policy and retains every physical call",async()=>{
    const folder=path.resolve(process.env.N2C_FIDELITY_V4_FOLDER||"."),arm=process.env.N2C_FIDELITY_V4_ARM!;
    ensure(ARMS.includes(arm)&&process.env.RESEARCH_MODEL_TIMEOUT_MS===String(TIMEOUT_MS)&&process.env.RESEARCH_MODEL_PRICES_JSON==="{}"&&process.env.DEBUG==="false","RETEST_UNSAFE_WORKER_ENVIRONMENT");
    const manifest=JSON.parse(await readFile(path.join(folder,"manifest.json"),"utf8")),verified=await verifyPrepared(manifest),runtime=path.join(folder,"runtime",arm),output=path.join(folder,arm);
    ensure(folder===verified.folder&&process.env.N2C_FIDELITY_V4_RUNTIME===runtime,"RETEST_WORKER_PATH_CHANGED");
    const launch=JSON.parse(await readFile(path.join(output,"launch.json"),"utf8")),exclusive=JSON.parse(await readFile(path.join(folder,"execution-exclusive.json"),"utf8"));
    const manifestSha256=await fileHash(path.join(folder,"manifest.json"));assertLaunchBinding(exclusive,launch,manifestSha256);ensure(launch.arm===arm,"RETEST_WORKER_NOT_LAUNCHED");
    const binding={launchId:exclusive.launchId,manifestSha256};
    await writeNew(path.join(output,"worker-exclusive.json"),{batch:BATCH,arm,...binding,startedAt:new Date().toISOString(),inputSha256:manifest.inputSha256});
    const database=path.join(output,"research.db"),runId=`semantic-fidelity-v4-${arm}`,projectId=`semantic-fidelity-v4-project-${arm}`;
    await writeFile(database,new Uint8Array(),{flag:"wx"});process.env.DATABASE_URL=`file:${database.replaceAll("\\","/")}`;
    const globals=globalThis as unknown as {prisma?:PrismaClient},priorDb=globals.prisma,rawFetch=globalThis.fetch,corpus=verified.corpus,started=Date.now();
    const attempts:any[]=[],completed:any[]=[];let db:PrismaClient|undefined,claims=structuredClone(corpus.input.claims),semantic:any,activeGroup:number[]|undefined,groupNumber=0,networkRequests=0,currentAttempt=0,knownBeforeAttempt=new Set<string>();
    let status="failed_not_accepted",failure:any=null,integrityFailure:any=null,diagnostics:any=null;
    globalThis.fetch=async()=>{throw Object.assign(Error("Network outside the registered semantic SDK transport is forbidden"),{code:"RETEST_DIRECT_NETWORK_FORBIDDEN"});};
    const bindPendingUsage=async()=>{
      const pending=attempts.at(-1);if(!pending||pending.usageId)return;
      ensure(db,"RETEST_USAGE_DATABASE_MISSING");const rows=await db!.researchUsage.findMany({orderBy:[{createdAt:"asc"},{id:"asc"}]});
      const row=bindUsage(pending,rows,knownBeforeAttempt);
      ensure(row.runId===runId&&row.revision===1,"RETEST_ATTEMPT_USAGE_SCOPE");
      await writeNew(path.join(output,"attempts",`${String(pending.attempt).padStart(4,"0")}-usage.json`),{attempt:pending.attempt,groupNumber:pending.groupNumber,usageId:row.id,usageRowSha256:sha(JSON.stringify(row))});
    };
    try{
      await mkdir(path.join(output,"attempts"));await mkdir(path.join(output,"groups"));
      execFileSync(process.execPath,[path.join(root,"node_modules/prisma/build/index.js"),"migrate","deploy"],{cwd:runtime,env:process.env,stdio:"pipe",windowsHide:true,timeout:90000});
      const client=await vi.importActual<{PrismaClient:new(options:any)=>PrismaClient}>(path.join(root,"node_modules/@prisma/client/default.js"));db=new client.PrismaClient({datasourceUrl:process.env.DATABASE_URL});globals.prisma=db;
      const actualDb=await vi.importActual<{prisma:PrismaClient}>(path.join(runtime,"src/lib/db.ts"));
      const list=await actualDb.prisma.$queryRawUnsafe<Array<{name:string;file:string}>>("PRAGMA database_list");ensure(path.resolve(list.find(d=>d.name==="main")!.file).toLowerCase()===database.toLowerCase(),"RETEST_DATABASE_NOT_ISOLATED");
      await db.user.create({data:{id:owner,email:"benchmark-v07@example.invalid",passwordHash:"fixture-not-a-login"}});
      await db.project.create({data:{id:projectId,userId:owner,title:"Fixed known-regression v3/v4 semantic probe",ideaDescription:corpus.input.plan.objective}});
      await db.validationRun.create({data:{id:runId,projectId,objective:corpus.input.plan.objective,engineVersion:3,serverAdvance:false,status:"running",currentStage:"analyzing",researchState:JSON.stringify({revision:1,probeOnly:true})}});
      ensure(await db.researchUsage.count()===0&&await db.researchClaimV3.count()===0,"RETEST_DATABASE_NOT_EMPTY");
      const providerPath=path.join(runtime,"src/lib/ai/provider.ts"),provider=await vi.importActual<any>(providerPath),secrets=[process.env.OPENAI_API_KEY!];
      const systemText=frozenSystemText(await readFile(path.join(runtime,MODULE),"utf8"))+MODEL_SYSTEM_SUFFIX;
      const checkedTransport=async(input:any,init:any)=>{
        ensure(activeGroup&&currentAttempt>0,"RETEST_UNREGISTERED_NETWORK_CALL");
        // bindClientTransport checked endpoint/model/secret contamination BEFORE
        // entering here. Never persist headers/auth, only the actual SDK body.
        const request=validateModelRequest(init.body,corpus,activeGroup,arm,systemText),attempt=attempts[currentAttempt-1];ensure(!attempt.networkStarted,"RETEST_MULTIPLE_REQUESTS_PER_ATTEMPT");
        const prefix=`attempts/${String(currentAttempt).padStart(4,"0")}-request`,rawBodyFile=`${prefix}.raw.json`,parsedBodyFile=`${prefix}.parsed.json`;
        await writeFile(path.join(output,rawBodyFile),init.body,{flag:"wx"});await writeNew(path.join(output,parsedBodyFile),request.payload);
        await writeNew(path.join(output,`${prefix}.json`),{attempt:currentAttempt,groupNumber,arm,policy:policyFor(arm),...request.proof,rawBodyFile,parsedBodyFile,rawBodyBytes:Buffer.byteLength(init.body,"utf8"),parsedBodyFileSha256:await fileHash(path.join(output,parsedBodyFile))});
        attempt.networkStarted=true;networkRequests++;
        try{const response=await rawFetch(input,init);attempt.httpStatus=response.status;return response;}catch(error){attempt.transportFailure=safeFailure(error);throw error;}
      };
      vi.doMock(providerPath,()=>({...provider,getAiClient:async(userId?:string)=>bindClientTransport(await provider.getAiClient(userId),TARGET,checkedTransport,()=>{},secrets)}));
      const model=await vi.importActual<any>(path.join(runtime,"src/lib/research/model.ts")),credentials=await vi.importActual<any>(path.join(runtime,"src/lib/credential-context.ts"));semantic=await vi.importActual<any>(path.join(runtime,MODULE));
      ensure(semantic.SEMANTIC_POLICY_REVISION===policyFor(arm),"RETEST_WORKER_POLICY_CHANGED");assertClientTarget(await provider.getAiClient(owner),TARGET);
      const semanticInput=()=>({...corpus.input,claims}),initial=semantic.semanticReviewSummary(semanticInput());
      ensure(initial.totalCitationUnits===23&&initial.pendingCitationUnits===23&&initial.reviewedCitationUnits===0,"RETEST_CACHE_INHERITANCE_FORBIDDEN");
      await writeNew(path.join(output,"initial-review-state.json"),{totalCitationUnits:23,pendingCitationUnits:23,reviewedCitationUnits:0,usageRows:0,policy:policyFor(arm),inputSha256:manifest.inputSha256});
      const guard=async(context:any)=>{
        await bindPendingUsage();
        ensure(context.userId===owner&&context.purpose==="research_v3_semantic_review"&&context.memoryVersionIds.length===0&&activeGroup,"RETEST_MODEL_PURPOSE_REJECTED");
        ensure(process.env.RESEARCH_MODEL_TIMEOUT_MS===String(TIMEOUT_MS)&&process.env.RESEARCH_MODEL_PRICES_JSON==="{}","RETEST_CALL_POLICY_CHANGED");assertClientTarget(await provider.getAiClient(owner),TARGET);
        ensure(await fileHash(path.join(runtime,MODULE))===manifest.runtimeFiles[arm][MODULE]&&await fileHash(path.join(folder,"input.json"))===manifest.inputSha256,"RETEST_CALL_SOURCE_CHANGED");
        knownBeforeAttempt=new Set((await db!.researchUsage.findMany({select:{id:true}})).map(row=>row.id));ensure(knownBeforeAttempt.size===attempts.length,"RETEST_USAGE_OUTSIDE_REGISTERED_ATTEMPTS");
        currentAttempt=attempts.length+1;const attempt={attempt:currentAttempt,groupNumber,registeredIndices:[...activeGroup!],startedAt:new Date().toISOString(),networkStarted:false};
        await writeNew(path.join(output,"attempts",`${String(currentAttempt).padStart(4,"0")}-guard.json`),attempt);attempts.push(attempt);
      };
      for(const [index,group] of corpus.groups.entries()){
        groupNumber=index+1;activeGroup=group;
        const batch=semantic.selectSemanticReviewBatch(semanticInput());ensure(isDeepStrictEqual(batch.map((u:any)=>u.claimIndex),group)&&batch.every((u:any)=>!u.review&&u.citationIndex===0),"RETEST_SELECTOR_DIVERGED");
        const before=new Set((await db.researchUsage.findMany({select:{id:true}})).map(row=>row.id)),beforeAttempts=attempts.length;
        await writeNew(path.join(output,"groups",`${String(groupNumber).padStart(3,"0")}-dispatch.json`),{groupNumber,registeredIndices:group,registeredAuditIds:group.map((i:number)=>corpus.units[i].auditId),sourceInputSha256:manifest.inputSha256});
        try{
          const result=await credentials.withCredentialUser(owner,()=>model.withResearchUsage(runId,1,()=>model.withResearchModelGuard(guard,()=>semantic.reviewClaimBatch({...semanticInput(),userId:owner}))));await bindPendingUsage();
          const strip=(values:any[])=>values.map(({semanticReview:_review,...claim})=>{void _review;return claim;});ensure(isDeepStrictEqual(strip(result.claims),corpus.input.claims)&&result.reviewedUnits===group.length,"RETEST_ORIGINAL_CLAIM_CHANGED");claims=result.claims;
          const rows=(await db.researchUsage.findMany({orderBy:[{createdAt:"asc"},{id:"asc"}]})).filter(row=>!before.has(row.id));ensure(rows.length===attempts.length-beforeAttempts,"RETEST_GROUP_USAGE_MISMATCH");
          const stored={groupNumber,registeredIndices:group,status:"ai_reviewed_pending_independent_check",reviews:group.map((i:number)=>({auditId:corpus.units[i].auditId,claim:claims[i]})),usage:rows,returnedUsage:result.usage,attempts:attempts.slice(beforeAttempts)};await writeNew(path.join(output,"groups",`${String(groupNumber).padStart(3,"0")}-result.json`),stored);completed.push(stored);
        }catch(error){
          try{await bindPendingUsage();}catch(bindingError){integrityFailure=safeFailure(bindingError);}
          const rows=(await db.researchUsage.findMany({orderBy:[{createdAt:"asc"},{id:"asc"}]})).filter(row=>!before.has(row.id));diagnostics=model.ResearchModelError&&error instanceof model.ResearchModelError?(error as any).diagnostics||null:null;
          await writeNew(path.join(output,"groups",`${String(groupNumber).padStart(3,"0")}-failed.json`),{groupNumber,registeredIndices:group,failure:safeFailure(error),diagnostics,usage:rows,attempts:attempts.slice(beforeAttempts)});throw error;
        }finally{activeGroup=undefined;}
      }
      const final=semantic.semanticReviewSummary(semanticInput());ensure(final.reviewedCitationUnits===23&&final.pendingCitationUnits===0&&semantic.selectSemanticReviewBatch(semanticInput()).length===0,"RETEST_REVIEW_INCOMPLETE");status="complete_pending_independent_semantic_review";
    }catch(error){failure=safeFailure(error);}finally{
      activeGroup=undefined;const closureFailures:any[]=[];
      const safely=async<T,>(phase:string,operation:()=>T|Promise<T>):Promise<T|null>=>{try{return await operation();}catch(error){integrityFailure=safeFailure(error);closureFailures.push({phase,failure:integrityFailure});status="failed_not_accepted";return null;}};
      await safely("bind_last_usage",bindPendingUsage);
      const rows=await safely("read_usage",()=>db?db.researchUsage.findMany({orderBy:[{createdAt:"asc"},{id:"asc"}]}):Promise.resolve([]));
      const usage=await safely("validate_usage",()=>{ensure(rows&&rows.every(r=>r.runId===runId&&r.revision===1)&&rows.length===attempts.length&&new Set(attempts.map(a=>a.usageId)).size===attempts.length&&attempts.every(a=>rows!.some(r=>r.id===a.usageId)),"RETEST_FINAL_USAGE_MISMATCH");return summarizeUsage(rows!);});
      await safely("verify_runtime",()=>verifyPrepared(manifest));try{await safely("disconnect",()=>db?.$disconnect());}finally{globals.prisma=priorDb;globalThis.fetch=rawFetch;}
      const summary=await safely("semantic_summary",()=>semantic?semantic.semanticReviewSummary({...corpus.input,claims}):null);
      await safely("write_claims",()=>writeNew(path.join(output,"reviewed-claims.json"),claims));await safely("write_summary",()=>writeNew(path.join(output,"semantic-review.json"),summary));await safely("write_usage",()=>writeNew(path.join(output,"usage.json"),rows));await safely("write_attempts",()=>writeNew(path.join(output,"attempts.json"),attempts));
      const finalDatabaseSha256=await safely("hash_database",()=>fileHash(database));
      const metrics={kind:KIND,arm,...binding,status,failure,integrityFailure,closureFailures,diagnostics,policy:policyFor(arm),inputSha256:manifest.inputSha256,semanticModuleSha256:manifest.runtimeFiles[arm][MODULE],sourceHashes:manifest.sourceHashes,finalDatabaseSha256,groupsCompleted:completed.length,groupsRegistered:corpus.groups.length,reviewedUnits:summary?.reviewedCitationUnits||0,pendingUnits:summary?.pendingCitationUnits??23,guardedCalls:attempts.length,networkRequests,usage,elapsedMs:Date.now()-started,historicalCacheUnits:0,historicalUsageRows:0,semanticAcceptance:false,scope:manifest.scope};
      await safely("write_metrics",()=>writeNew(path.join(output,"metrics.json"),metrics));const files=await safely("hash_arm_artifacts",()=>treeHashes(output));await safely("write_closure",()=>writeNew(path.join(output,"arm-closure.json"),{files,status,closureFailures,integrityVerified:!integrityFailure,semanticAcceptance:false}));
      console.log("FIDELITY_V4_RETEST_ARM_RESULT",JSON.stringify({arm,status,failure,integrityFailure,groupsCompleted:completed.length,reviewedUnits:metrics.reviewedUnits,newUsage:usage}));
    }
    expect(status).toBe("complete_pending_independent_semantic_review");expect(integrityFailure).toBeNull();
  });
});
