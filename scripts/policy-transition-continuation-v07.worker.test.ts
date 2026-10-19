/** Explicit real controller worker; disabled unless an approved prepared run launches it. */
/* eslint-disable @typescript-eslint/no-explicit-any -- Separately hash-pinned dynamic runtime, no source mutation. */
import {describe,it,expect,vi} from "vitest";
import {readFile,writeFile,stat} from "node:fs/promises";
import path from "node:path";
import type {PrismaClient} from "@prisma/client";
import {root,owner,sha,fileHash,inspectTransition,captureTransition,assertTransitionHistory,assertTransitionPurpose,fieldControllerInput,assertFieldControllerSelection,verifyTransitionRuntime,readParentArchives,transitionLineage,acquireWorkerAuthority,safeModelDiagnostics,KIND,TIMEOUT_MS,SEMANTIC_MODULE,writeNew} from "./policy-transition-continuation-v07.mjs";
import {PolicyTransitionAudit,verifyTransitionLedger,ensure,same,POLICY,OLD_POLICY} from "./policy-transition-review-audit-v07.mjs";
import {assertClientTarget,bindClientTransport,safeFailure,safeTransportEnvironment} from "./continue-benchmark-v07.mjs";
import {partitionUsage,usageSummary} from "./summarize-provider-continuation-v07.mjs";
const enabled=process.env.NEED2CODE_POLICY_TRANSITION==="1";
describe.skipIf(!enabled)("approved policy-transition consumer continuation",()=>{
  it("archives old policy, re-reviews under new policy, and advances the normal controller",async()=>{
    ensure(process.env.DEBUG!=="true"&&process.env.RESEARCH_MODEL_PRICES_JSON==="{}"&&process.env.RESEARCH_MODEL_TIMEOUT_MS===String(TIMEOUT_MS),"TRANSITION_UNSAFE_ENVIRONMENT");
    const output=path.resolve(process.env.N2C_POLICY_TRANSITION_OUTPUT||"."),manifest=JSON.parse(await readFile(path.join(path.dirname(output),"manifest.json"),"utf8")),verified=await verifyTransitionRuntime(manifest);
    ensure(manifest.kind===KIND&&verified.snapshot===process.env.N2C_POLICY_TRANSITION_ROOT&&output===path.join(path.dirname(output),manifest.directory),"TRANSITION_WORKER_SCOPE_CHANGED");
    const workerAuthority=await acquireWorkerAuthority(path.dirname(output),manifest,process.env.N2C_POLICY_TRANSITION_LAUNCH_ID);
    const database=path.join(output,"research.db"),before=JSON.parse(await readFile(path.join(output,"original-checkpoint.json"),"utf8"));
    ensure(same(before,inspectTransition(verified.source.database))&&same(before,inspectTransition(database)),"TRANSITION_WORKER_CHECKPOINT_CHANGED");
    process.env.DATABASE_URL=`file:${database.replaceAll("\\","/")}`;
    const globals=globalThis as unknown as {prisma?:PrismaClient},priorDb=globals.prisma,rawFetch=globalThis.fetch,started=Date.now(),oldIds=new Set(before.usage.map((u:any)=>u.id)),seenUsage=new Set(oldIds),transitions:any[]=[],diagnostics:any[]=[{phase:"environment",...safeTransportEnvironment(process.env)}],approvals:any[]=[];
    let db:PrismaClient|undefined,controller:any,modules:any,audit:any,initialInput:any,auditOptions:any,last:any,activeCall:any,status="failed_not_accepted",failure:any=null,integrityFailure:any=null,httpStatus:number|undefined,guardedCalls=0,networkRequests=0;
    const save=(name:string,value:any)=>writeFile(path.join(output,name),JSON.stringify(value,null,2)+"\n");
    const drainUsage=async()=>{
      const allRows=inspectTransition(database).usage.filter((u:any)=>!seenUsage.has(u.id));
      for(const row of allRows.filter((u:any)=>u.model.startsWith("source/")))seenUsage.add(row.id);
      const rows=allRows.filter((u:any)=>!u.model.startsWith("source/"));
      if(!activeCall){ensure(rows.length===0,"TRANSITION_UNGUARDED_USAGE");return;}
      ensure(rows.length<=1,"TRANSITION_MULTIPLE_USAGE_PER_GUARD");
      if(rows.length){const row=rows[0];ensure(row.purpose===activeCall.purpose&&row.model===manifest.target.adapterModelLabel&&row.estimatedCostUsd===null,"TRANSITION_USAGE_SCOPE_CHANGED");if(activeCall.dispatch)await audit.recordUsage(activeCall.dispatch,row);seenUsage.add(row.id);}
      else ensure(!activeCall.networkStarted,"TRANSITION_NETWORK_WITHOUT_USAGE");
      activeCall=null;
    };
    const checkpoint=async(action:string)=>{
      await drainUsage();const current=inspectTransition(database);assertTransitionHistory(before,current);
      if(audit&&modules)await audit.observe(captureTransition(database,modules).input);
      const rows=current.usage.filter((u:any)=>!oldIds.has(u.id)),progress={action,status:current.run.status,stage:current.run.stage,round:current.run.round,counts:current.counts,tasks:current.taskStatuses,audit:audit?.summary(),elapsedMs:Date.now()-started,newUsage:usageSummary(rows)};
      transitions.push(progress);await save("progress.json",{kind:KIND,caseId:"consumer",guardedCalls,networkRequests,...progress,transitions});await save("transport-diagnostics.json",diagnostics);
    };
    globalThis.fetch=async(input,init)=>{const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);if(["api.deepseek.com","api.openai.com","sytokens.cn"].includes(url.hostname))throw Object.assign(Error("Direct model HTTP forbidden"),{code:"DIRECT_MODEL_HTTP_FORBIDDEN"});return rawFetch(input,init);};
    try{
      const client=await vi.importActual<{PrismaClient:new(options:any)=>PrismaClient}>(path.join(root,"node_modules/@prisma/client/default.js"));db=new client.PrismaClient({datasourceUrl:process.env.DATABASE_URL});globals.prisma=db;
      const actualDb=await vi.importActual<{prisma:PrismaClient}>(path.join(verified.snapshot,"src/lib/db.ts")),databases=await actualDb.prisma.$queryRawUnsafe<Array<{name:string;file:string}>>("PRAGMA database_list");ensure(path.resolve(databases.find(d=>d.name==="main")!.file).toLowerCase()===database.toLowerCase(),"TRANSITION_DATABASE_NOT_ISOLATED");
      const providerPath=path.join(verified.snapshot,"src/lib/ai/provider.ts"),provider=await vi.importActual<any>(providerPath),secrets=Object.entries(process.env).filter(([key,value])=>(/(API_KEY|TOKEN|SECRET|COOKIE)$/i.test(key)||key==="STACKEXCHANGE_KEY")&&value&&value.length>=8).map(([,value])=>value!);
      const checkedTransport=async(input:any,init:any)=>{
        ensure(activeCall&&!activeCall.networkStarted,"TRANSITION_UNGUARDED_OR_DUPLICATE_NETWORK");
        if(activeCall.dispatch)await audit.request(activeCall.dispatch,init.body);
        activeCall.networkStarted=true;networkRequests++;
        try{const response=await rawFetch(input,init);diagnostics.push({phase:"model_response",call:guardedCalls,httpStatus:response.status});return response;}catch(error){diagnostics.push({phase:"model_transport",call:guardedCalls,failure:safeFailure(error)});throw error;}
      };
      vi.doMock(providerPath,()=>({...provider,getAiClient:async(userId?:string)=>bindClientTransport(await provider.getAiClient(userId),manifest.target,checkedTransport,(code:number)=>{httpStatus=code;},secrets,(event:any)=>diagnostics.push({call:guardedCalls,elapsedMs:Date.now()-started,...event}))}));
      const model=await vi.importActual<any>(path.join(verified.snapshot,"src/lib/research/model.ts"));
      modules={evidence:await vi.importActual<any>(path.join(verified.snapshot,"src/lib/research/evidence.ts")),claims:await vi.importActual<any>(path.join(verified.snapshot,"src/lib/research/v3/claims.ts")),semantic:await vi.importActual<any>(path.join(verified.snapshot,SEMANTIC_MODULE)),types:await vi.importActual<any>(path.join(verified.snapshot,"src/lib/research/v3/types.ts"))};
      const oldSemantic=await vi.importActual<any>(path.join(verified.source.parentSourceRoot,SEMANTIC_MODULE)),stored=captureTransition(database,modules);initialInput=stored.input;
      assertFieldControllerSelection(initialInput,await fieldControllerInput(db,manifest.runId,modules),modules.semantic);
      ensure(modules.semantic.SEMANTIC_POLICY_REVISION===POLICY&&oldSemantic.SEMANTIC_POLICY_REVISION===OLD_POLICY&&stored.selection.purpose==="research_v3_semantic_review"&&stored.units.length===127&&stored.units.every((u:any)=>!u.review),"TRANSITION_INITIAL_CACHE_NOT_INVALIDATED");
      auditOptions={oldSemantic,semantic:modules.semantic,lineage:transitionLineage(manifest),semanticSha256:manifest.semanticModuleSha256,target:manifest.target,parentArchives:await readParentArchives(verified.source)};
      audit=new PolicyTransitionAudit(path.join(output,"review-audits"),auditOptions);await audit.seed(initialInput);
      await writeNew(path.join(output,"policy-transition-proof.json"),{historicalReviewUnits:127,newPolicyCacheUnits:0,pendingPolicyInvalidations:127,archiveApiCalls:0,oldPolicy:OLD_POLICY,newPolicy:POLICY,parentSourceHashes:manifest.sourceHashes,initialInputSha256:sha(JSON.stringify(initialInput)),audit:audit.summary(),history:"Legacy review bytes and canonical proofs are versioned provenance only, never reusable new-policy results"});
      ensure(same(before,inspectTransition(database)),"TRANSITION_ARCHIVE_CHANGED_DATABASE");await checkpoint("archive_old_policy_zero_api");
      controller=await vi.importActual<any>(path.join(verified.snapshot,"src/lib/research/v3/controller.ts"));
      const guard=async(context:any)=>{
        ensure(context.userId===owner&&context.memoryVersionIds.length===0&&process.env.RESEARCH_MODEL_PRICES_JSON==="{}"&&process.env.RESEARCH_MODEL_TIMEOUT_MS===String(TIMEOUT_MS),"TRANSITION_MODEL_SCOPE_REJECTED");
        await drainUsage();assertClientTarget(await provider.getAiClient(owner),manifest.target);const state=inspectTransition(database);assertTransitionHistory(before,state);assertTransitionPurpose(state.run,context.purpose);
        ensure(await fileHash(path.join(verified.snapshot,SEMANTIC_MODULE))===manifest.semanticModuleSha256,"TRANSITION_SEMANTIC_SOURCE_CHANGED");
        let dispatch;
        if(context.purpose==="research_v3_semantic_review"){const stored=captureTransition(database,modules);assertFieldControllerSelection(stored.input,await fieldControllerInput(db!,manifest.runId,modules),modules.semantic);dispatch=await audit.beforeSemanticCall(stored.input);}
        activeCall={purpose:context.purpose,dispatch,networkStarted:false};guardedCalls++;httpStatus=undefined;
      };
      assertClientTarget(await provider.getAiClient(owner),manifest.target);last=await model.withResearchModelGuard(guard,()=>controller.controlResearch(manifest.runId,"resume",{}));
      // Resume itself must retain the source stage, state, task rows and raw cache.
      ensure(same(before.hashes,inspectTransition(database).hashes)&&before.run.stateHash===inspectTransition(database).run.stateHash&&before.run.stage===inspectTransition(database).run.stage,"TRANSITION_RESUME_REWROTE_CHECKPOINT");await checkpoint("resume_empty_body_no_retry_failed");
      while(last.status!=="completed"){
        if(last.status==="failed"){failure={code:"RESEARCH_STAGE_FAILED",...(httpStatus?{httpStatus}:{})};break;}
        if(["clarifying","awaiting_plan","paused","cancelled"].includes(last.status)){status="requires_operator_input";break;}
        if(last.status==="awaiting_approval"){approvals.push({actor:"isolated_test_operator",scope:"persist report only; not semantic or human quality acceptance",snapshotId:last.research.snapshotId});last=await model.withResearchModelGuard(guard,()=>controller.approveResearchConclusion(manifest.runId,{snapshotId:last.research.snapshotId,mode:"report",approved:true}));}
        else{const next=last.research.tasks.find((t:any)=>["pending","running"].includes(t.status));if(next?.nextAttemptAt&&Date.parse(next.nextAttemptAt)>Date.now())await new Promise(resolve=>setTimeout(resolve,Math.min(1000,Date.parse(next.nextAttemptAt)-Date.now())));last=await model.withResearchModelGuard(guard,()=>controller.advanceResearchRun(manifest.runId));}
        await checkpoint("foreground_advance");
      }
      if(last.status==="completed")status="completed_pending_semantic_review";
    }catch(error){status="failed_not_accepted";failure={...safeFailure(error),...(httpStatus?{httpStatus}:{})};}
    finally{
      try{
        if(controller)last=await controller.getResearchRun(manifest.runId).catch(()=>last);
        try{await checkpoint("terminal");await verifyTransitionRuntime(manifest);}catch(error){integrityFailure=safeFailure(error);status="failed_not_accepted";}
        const final=inspectTransition(database),rows=final.usage.filter((u:any)=>!oldIds.has(u.id));let usage:any={historical:usageSummary(before.usage),new:usageSummary(rows)},auditClosure:any=null,ledgerChecks:any=null;
        try{
          assertTransitionHistory(before,final);usage=partitionUsage(before.usage,final.usage);ensure(rows.every((u:any)=>u.model.startsWith("source/")||u.model===manifest.target.adapterModelLabel),"TRANSITION_NEW_USAGE_MODEL_MISMATCH");
          ensure(audit?.seeded&&initialInput,"TRANSITION_ARCHIVE_NOT_COMPLETE");auditClosure=await audit.close();ledgerChecks=await verifyTransitionLedger(path.join(output,"review-audits"),auditOptions,{closure:auditClosure,initialInput,finalInput:captureTransition(database,modules).input,newUsage:rows});
        }catch(error){integrityFailure=safeFailure(error);status="failed_not_accepted";}
        const savedRun=await db?.validationRun.findUnique({where:{id:manifest.runId},select:{error:true}});
        // Only known protocol diagnostics are retained, never arbitrary error prose.
        const modelDiagnostics=safeModelDiagnostics(savedRun?.error);
        await db?.$disconnect();db=undefined;
        for(const suffix of ["-wal","-journal"])ensure(!await stat(database+suffix).then(s=>s.size>0).catch((error:any)=>{if(error.code==="ENOENT")return false;throw error;}),"TRANSITION_FINAL_JOURNAL_ACTIVE");
        await writeNew(path.join(output,"final-checkpoint.json"),final);await writeNew(path.join(output,"new-usage.json"),rows);await save("transport-diagnostics.json",diagnostics);
        ensure(await fileHash(path.join(path.dirname(output),"execution-exclusive.json"))===workerAuthority.authoritySha256&&await fileHash(path.join(path.dirname(output),"worker-exclusive.json"))===workerAuthority.workerSha256,"TRANSITION_WORKER_AUTHORITY_CHANGED");
        const metrics={kind:KIND,caseId:"consumer",status,failure,integrityFailure,modelDiagnostics,workerAuthority,stage:final.run.stage,runStatus:final.run.status,sourceSha256:manifest.sourceSha256,sourceHashes:manifest.sourceHashes,semanticModuleSha256:manifest.semanticModuleSha256,semanticPolicy:POLICY,oldSemanticPolicy:OLD_POLICY,finalDatabaseSha256:await fileHash(database),model:manifest.target.adapterModelLabel,gatewayDeclaredModel:manifest.target.gatewayDeclaredModel,timeoutMs:TIMEOUT_MS,newUsage:usage.new,historicalUsage:usage.historical,archiveApiCalls:0,oldPolicyCacheReused:0,transitionProofSha256:audit?.seeded?await fileHash(path.join(output,"policy-transition-proof.json")):null,audit:audit?.summary(),auditClosure,ledgerChecks,elapsedMs:Date.now()-started,guardedCalls,networkRequests,approvals,semanticAcceptance:false,fairSameConfigurationComparison:false,sharedDependenciesNotIndependent:true};
        await writeNew(path.join(output,"metrics.json"),metrics);console.log("POLICY_TRANSITION_RESULT",JSON.stringify({caseId:"consumer",status,failure,integrityFailure,newUsage:usage.new,output}));
      }catch(error){await writeNew(path.join(output,"terminal-closure-failure.json"),{kind:KIND,failure:safeFailure(error),status:"failed_not_accepted",semanticAcceptance:false}).catch(()=>undefined);throw error;}
      finally{try{await db?.$disconnect();}finally{globals.prisma=priorDb;globalThis.fetch=rawFetch;await verifyTransitionRuntime(manifest);}}
    }
    expect(status).toBe("completed_pending_semantic_review");
  });
});
