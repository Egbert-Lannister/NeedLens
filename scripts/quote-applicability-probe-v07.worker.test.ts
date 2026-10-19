/** Real production phase-two executor, opt-in and frozen. No collection, rewording or phase-one signing. */
/* eslint-disable @typescript-eslint/no-explicit-any -- Dynamic frozen imports are hash-bound before execution. */
import { describe,it,expect,vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdir,readFile,writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import type { PrismaClient } from "@prisma/client";
import { root,owner,BATCH,KIND,POLICY,MODULE,TARGET,TIMEOUT_MS,MAX_ATTEMPTS_PER_UNIT,folder,runtime,output,ensure,sha,fileHash,writeNew,treeHashes,verifyPrepared,assertLaunch,frozenSystemText,validateModelRequest,safeFailure,assertNoSecret } from "./quote-applicability-probe-v07.mjs";
import { assertClientTarget } from "./continue-benchmark-v07.mjs";
const enabled=process.env.NEED2CODE_QUOTE_APPLICABILITY_PROBE==="1";
describe.skipIf(!enabled)("four fixed quote applicability regression units",()=>{
  it("preserves originals, accounts physical requests and retains rejected/uncertain results",async()=>{
    ensure(process.env.N2C_QUOTE_APPLICABILITY_RUNTIME===runtime&&process.env.RESEARCH_MODEL_TIMEOUT_MS===String(TIMEOUT_MS)&&process.env.RESEARCH_MODEL_PRICES_JSON==="{}"&&process.env.DEBUG==="false","QUOTE_PROBE_WORKER_ENVIRONMENT");
    const manifest=JSON.parse(await readFile(path.join(folder,"manifest.json"),"utf8")),{sources}=await verifyPrepared(manifest),launch=JSON.parse(await readFile(path.join(folder,"execution-exclusive.json"),"utf8"));assertLaunch(launch,await fileHash(path.join(folder,"manifest.json")));
    await writeNew(path.join(output,"worker-exclusive.json"),{launchId:launch.launchId,startedAt:new Date().toISOString(),sourcesSha256:manifest.sourcesSha256});await mkdir(path.join(output,"calls"));await mkdir(path.join(output,"units"));
    const database=path.join(output,"research.db"),runId="quote-applicability-four-unit-probe",projectId="quote-applicability-probe-project";
    await writeFile(database,new Uint8Array(),{flag:"wx"});process.env.DATABASE_URL=`file:${database.replaceAll("\\","/")}`;
    const globals=globalThis as unknown as {prisma?:PrismaClient},previousDb=globals.prisma,rawFetch=globalThis.fetch,started=Date.now(),key=process.env.OPENAI_API_KEY!;
    const bytes=(value:unknown)=>{const b=Buffer.from(JSON.stringify(value,null,2)+"\n");assertNoSecret(b,key);return b;};
    const save=(name:string,value:unknown)=>writeFile(path.join(output,name),bytes(value),{flag:"wx"});
    let db:PrismaClient|undefined,active:any,phase:any,sequence=0,currentAttempt:any,knownUsage=new Set<string>(),status="failed_not_accepted",failure:any=null,integrityFailure:any=null;
    const attempts:any[]=[],results:any[]=[],closureFailures:any[]=[];
    globalThis.fetch=async()=>{throw Object.assign(Error("No unregistered network"),{code:"QUOTE_PROBE_UNREGISTERED_NETWORK"});};
    const bindLastUsage=async()=>{if(!currentAttempt||currentAttempt.usageId)return;ensure(db,"QUOTE_PROBE_USAGE_DB_MISSING");const all=await db!.researchUsage.findMany({orderBy:[{createdAt:"asc"},{id:"asc"}]}),added=all.filter(r=>!knownUsage.has(r.id));ensure(added.length===1&&added[0].runId===runId&&added[0].revision===1,"QUOTE_PROBE_USAGE_NOT_ONE_TO_ONE");currentAttempt.usageId=added[0].id;await save(`calls/${String(currentAttempt.number).padStart(6,"0")}.usage.json`,added[0]);};
    try{
      execFileSync(process.execPath,[path.join(root,"node_modules/prisma/build/index.js"),"migrate","deploy","--schema",path.join(runtime,"prisma/schema.prisma")],{cwd:output,env:process.env,windowsHide:true,stdio:"pipe",timeout:90000});
      const client=await vi.importActual<{PrismaClient:new(options:any)=>PrismaClient}>(path.join(root,"node_modules/@prisma/client/default.js"));db=new client.PrismaClient({datasourceUrl:process.env.DATABASE_URL});globals.prisma=db;
      const actualDb=await vi.importActual<{prisma:PrismaClient}>(path.join(runtime,"src/lib/db.ts")),list=await actualDb.prisma.$queryRawUnsafe<Array<{name:string;file:string}>>("PRAGMA database_list");ensure(path.resolve(list.find(d=>d.name==="main")!.file).toLowerCase()===database.toLowerCase(),"QUOTE_PROBE_DATABASE_NOT_ISOLATED");
      ensure(await db.user.count()===0&&await db.researchUsage.count()===0,"QUOTE_PROBE_NEW_DATABASE_REQUIRED");
      await db.user.create({data:{id:owner,email:"quote-fidelity-probe@example.invalid",passwordHash:"fixture-not-a-login"}});await db.project.create({data:{id:projectId,userId:owner,title:"Four public quote applicability regression units",ideaDescription:"Known-regression AI checker; not product research"}});await db.validationRun.create({data:{id:runId,projectId,objective:"Check four registered public quotations",engineVersion:3,status:"running",currentStage:"analyzing",serverAdvance:false,researchState:JSON.stringify({revision:1,probeOnly:true})}});
      const providerPath=path.join(runtime,"src/lib/ai/provider.ts"),provider=await vi.importActual<any>(providerPath),system=frozenSystemText(await readFile(path.join(runtime,MODULE),"utf8"));
      const checkedTransport:typeof fetch=async(input,init)=>{
        ensure(active&&currentAttempt&&!currentAttempt.networkStarted,"QUOTE_PROBE_UNREGISTERED_PHYSICAL_REQUEST");
        const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);ensure(url.href===`${TARGET.endpoint}/chat/completions`&&init?.method==="POST","QUOTE_PROBE_ENDPOINT_CHANGED");
        const raw=typeof init.body==="string"?init.body:"";assertNoSecret(Buffer.from(raw),key);const checked=validateModelRequest(raw,active.payload,system),stem=String(currentAttempt.number).padStart(6,"0");
        // Only headers' retry controls are retained; Authorization is never serialized.
        const headers=new Headers(init.headers);headers.delete("content-length");
        await writeFile(path.join(output,"calls",`${stem}.request.raw.json`),raw,{flag:"wx"});await save(`calls/${stem}.request-proof.json`,checked.proof);currentAttempt.networkStarted=true;const requestStart=Date.now();
        try{
          const response=await rawFetch(input,{...init,headers,redirect:"error"}),rawResponse=Buffer.from(await response.arrayBuffer());assertNoSecret(rawResponse,key);
          await writeFile(path.join(output,"calls",`${stem}.response.raw.json`),rawResponse,{flag:"wx"});Object.assign(currentAttempt,{httpStatus:response.status,responseSha256:sha(rawResponse),responseBytes:rawResponse.length,retryHeaders:Object.fromEntries(["retry-after","retry-after-ms","x-should-retry"].map(k=>[k,response.headers.get(k)]))});
          return new Response(rawResponse,{status:response.status,statusText:response.statusText,headers:response.headers});
        }catch(error){currentAttempt.transportFailure=safeFailure(error);throw error;}
        finally{currentAttempt.elapsedMs=Date.now()-requestStart;currentAttempt.closedAt=new Date().toISOString();await save(`calls/${stem}.finished.json`,currentAttempt);}
      };
      vi.doMock(providerPath,()=>({...provider,getAiClient:async(userId?:string)=>{const config=await provider.getAiClient(userId);assertClientTarget(config,TARGET);config.client.fetch=checkedTransport;return config;}}));
      const evidence=await vi.importActual<any>(path.join(runtime,"src/lib/research/evidence.ts")),semantic=await vi.importActual<any>(path.join(runtime,"src/lib/research/v3/semantic-review.ts")),policy=await vi.importActual<any>(path.join(runtime,"src/lib/research/v3/quote-fidelity-policy.ts")),model=await vi.importActual<any>(path.join(runtime,"src/lib/research/model.ts")),credentials=await vi.importActual<any>(path.join(runtime,"src/lib/credential-context.ts"));phase=await vi.importActual<any>(path.join(runtime,MODULE));ensure(policy.QUOTE_FIDELITY_POLICY===POLICY,"QUOTE_PROBE_POLICY_CHANGED");assertClientTarget(await provider.getAiClient(owner),TARGET);
      const guard=async(context:any)=>{
        await bindLastUsage();ensure(active&&context.userId===owner&&context.purpose==="research_v3_quote_fidelity"&&context.memoryVersionIds.length===0,"QUOTE_PROBE_PURPOSE_CHANGED");
        ensure(attempts.filter(a=>a.unitId===active.id).length<MAX_ATTEMPTS_PER_UNIT,"QUOTE_PROBE_RETRY_LIMIT");await verifyPrepared(manifest);assertClientTarget(await provider.getAiClient(owner),TARGET);
        knownUsage=new Set((await db!.researchUsage.findMany({select:{id:true}})).map(r=>r.id));ensure(knownUsage.size===attempts.length,"QUOTE_PROBE_EXTRA_USAGE");
        currentAttempt={number:++sequence,unitId:active.id,startedAt:new Date().toISOString(),networkStarted:false};attempts.push(currentAttempt);await save(`calls/${String(sequence).padStart(6,"0")}.guard.json`,currentAttempt);
      };
      for(const entry of sources.entries){
        const claim={...JSON.parse(entry.claimRow.data),id:entry.claimRow.id},input={plan:JSON.parse(entry.planRow.data),claims:[claim],evidence:evidence.readEvidence(entry.evidenceRows)},original=JSON.stringify(input),units=semantic.semanticReviewUnits(input),unit=units.find((u:any)=>u.citationIndex===entry.citationIndex);
        ensure(unit?.review&&!policy.currentQuoteFidelity(unit)&&unit.claim.citations[unit.citationIndex].quote===entry.originalUnit.quote,"QUOTE_PROBE_ORIGINAL_PHASE_ONE_NOT_AUTHORIZED");
        ensure(["groundedStatement","reason","limitations","role","grounding","audienceFit"].every(k=>same(unit.review[k],entry.originalReview[k])),"QUOTE_PROBE_PHASE_ONE_RESIGNED_OR_CHANGED");
        const payload=phase.quoteFidelityPayload(input,[unit]);active={id:entry.registered.id,payload};
        await save(`units/${active.id}.input.json`,{registered:entry.registered,originalInput:input,phaseOneReview:unit.review,payload,payloadSha256:sha(JSON.stringify(payload)),semanticFingerprint:unit.fingerprint,fidelityBinding:policy.fidelityBinding(unit)});
        try{
          const result=await credentials.withCredentialUser(owner,()=>model.withResearchUsage(runId,1,()=>model.withResearchModelGuard(guard,()=>phase.reviewRegisteredQuoteFidelityBatch({...input,userId:owner},[unit]))));await bindLastUsage();
          const updated={...input,claims:result.claims},checked=semantic.semanticReviewUnits(updated).find((u:any)=>u.citationIndex===entry.citationIndex),check=policy.currentQuoteFidelity(checked);
          ensure(JSON.stringify(input)===original&&result.reviewedUnits===1&&check&&same(result.claims.map(({quoteFidelityChecks:_c,...rest}:any)=>{void _c;return rest;}),input.claims),"QUOTE_PROBE_ORIGINAL_OR_BINDING_CHANGED");
          ensure(phase.selectQuoteFidelityBatch(updated).every((u:any)=>u.citationIndex!==entry.citationIndex),"QUOTE_PROBE_TERMINAL_RESULT_WOULD_REPEAT");
          const stored={unitId:active.id,status:"ai_check_returned_pending_independent_review",check,claim:result.claims[0],returnedUsage:result.usage,semanticAcceptance:false};await save(`units/${active.id}.result.json`,stored);results.push(stored);console.log("QUOTE_FIDELITY_PROBE_PROGRESS",JSON.stringify({unitId:active.id,verdict:check.verdict,physicalRequests:sequence,semanticAcceptance:false}));
        }catch(error){await bindLastUsage();await save(`units/${active.id}.failed.json`,{unitId:active.id,failure:safeFailure(error),diagnostics:error instanceof model.ResearchModelError?(error as any).diagnostics||null:null,semanticAcceptance:false});throw error;}
        finally{active=undefined;}
      }
      ensure(results.length===4,"QUOTE_PROBE_UNITS_INCOMPLETE");status="complete_pending_independent_semantic_review";
    }catch(error){failure=safeFailure(error);}finally{
      active=undefined;const safely=async<T,>(name:string,fn:()=>T|Promise<T>)=>{try{return await fn();}catch(error){integrityFailure=safeFailure(error);closureFailures.push({name,failure:integrityFailure});status="failed_not_accepted";return null;}};
      await safely("bind_last_usage",bindLastUsage);const usage=await safely("read_usage",()=>db?db.researchUsage.findMany({orderBy:[{createdAt:"asc"},{id:"asc"}]}):Promise.resolve([]));
      await safely("usage_binding",()=>ensure(usage?.length===attempts.length&&new Set(attempts.map(a=>a.usageId)).size===attempts.length&&attempts.every(a=>usage!.some(r=>r.id===a.usageId))&&usage!.every(r=>r.purpose==="research_v3_quote_fidelity"&&r.model===TARGET.adapterModelLabel&&r.estimatedCostUsd===null),"QUOTE_PROBE_USAGE_BINDING_FAILED"));
      await safely("verify_frozen",()=>verifyPrepared(manifest));await safely("disconnect",()=>db?.$disconnect());globals.prisma=previousDb;globalThis.fetch=rawFetch;
      await safely("write_usage",()=>save("usage.json",usage));await safely("write_attempts",()=>save("attempts.json",attempts));
      const metrics={kind:KIND,batch:BATCH,launchId:launch.launchId,status,failure,integrityFailure,closureFailures,unitsRegistered:4,unitsCompleted:results.length,guardedCalls:attempts.length,physicalRequests:attempts.filter(a=>a.networkStarted).length,inputTokens:usage?.reduce((n,r)=>n+r.inputTokens,0),outputTokens:usage?.reduce((n,r)=>n+r.outputTokens,0),totalTokens:usage?.reduce((n,r)=>n+r.totalTokens,0),estimatedCostUsd:null,costStatus:"gateway_price_unknown",elapsedMs:Date.now()-started,originalClaimsChanged:false,phaseOneResigned:false,semanticAcceptance:false,fullAgentAcceptance:false,databaseSha256:await safely("hash_database",()=>fileHash(database))};
      await safely("write_metrics",()=>save("metrics.json",metrics));const files=await safely("hash_artifacts",()=>treeHashes(output));await safely("write_closure",()=>save("closure.json",{files,status,integrityVerified:!integrityFailure,semanticAcceptance:false}));console.log("QUOTE_FIDELITY_PROBE_RESULT",JSON.stringify({status,failure,integrityFailure,unitsCompleted:results.length,physicalRequests:metrics.physicalRequests,semanticAcceptance:false}));
    }
    expect(status).toBe("complete_pending_independent_semantic_review");expect(integrityFailure).toBeNull();
  });
});
