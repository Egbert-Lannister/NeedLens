/** Real frozen controller continuation; no mocked model responses and no implicit retry_failed. */
/* eslint-disable @typescript-eslint/no-explicit-any -- This isolated harness imports a separately frozen runtime dynamically; source hashes and runtime/DB/audit guards validate that boundary. */
import {describe,it,expect,vi} from "vitest";
import {readFile,writeFile} from "node:fs/promises";
import path from "node:path";
import type {PrismaClient} from "@prisma/client";
import {root,owner,sha,fileHash,captureStored,fieldControllerInput,assertFieldControllerSelection,assertVersionedHistory,assertSavedReviewCache,verifyFieldRuntime,FieldRepairAudit,fieldLineage,seedExecution,liveExecution,verifyFieldLedger,KIND,TIMEOUT_MS} from "./field-repair-continuation-v07.mjs";
import {SEMANTIC_SHA,POLICY} from "./versioned-review-audit-v07.mjs";
import {inspectDatabase,assertRetained,assertClientTarget,bindClientTransport,safeFailure,safeTransportEnvironment} from "./continue-benchmark-v07.mjs";
import {partitionUsage,usageSummary} from "./summarize-provider-continuation-v07.mjs";
import {protocolDiagnostics} from "./probe-failed-unit-v07.mjs";
import {writeNew} from "./replay-evaluation-v07.mjs";
const enabled=process.env.NEED2CODE_FIELD_REPAIR==="1";
describe.skipIf(!enabled)("field repair snapshot continuation",()=>{
  it("resumes closed failure, retains valid review cache and versions only new execution",async()=>{
    if(process.env.DEBUG==="true" || process.env.RESEARCH_MODEL_PRICES_JSON!=="{}" || process.env.RESEARCH_MODEL_TIMEOUT_MS!==String(TIMEOUT_MS))throw Error("UNSAFE_FIELD_REPAIR_ENVIRONMENT");
    const output=path.resolve(process.env.N2C_FIELD_REPAIR_OUTPUT || "."),manifest=JSON.parse(await readFile(path.join(path.dirname(output),"manifest.json"),"utf8")),verified=await verifyFieldRuntime(manifest);
    if(manifest.kind!==KIND || verified.snapshot!==process.env.N2C_FIELD_REPAIR_ROOT || output!==path.join(path.dirname(output),manifest.directory))throw Error("FIELD_WORKER_SCOPE_CHANGED");
    const database=path.join(output,"research.db"),before=JSON.parse(await readFile(path.join(output,"original-checkpoint.json"),"utf8"));
    if(JSON.stringify(before)!==JSON.stringify(verified.source.checkpoint))throw Error("FIELD_WORKER_PARENT_CHANGED");assertRetained(before,inspectDatabase(database),true);
    process.env.DATABASE_URL=`file:${database.replaceAll("\\","/")}`;
    const globals=globalThis as unknown as {prisma?:PrismaClient},priorDb=globals.prisma,rawFetch=globalThis.fetch,started=Date.now(),diagnostics:any[]=[{phase:"environment",...safeTransportEnvironment(process.env)}],transitions:any[]=[],approvals:any[]=[],oldIds=new Set(before.usage.map((u:any)=>u.id));
    const save=(name:string,value:any)=>writeFile(path.join(output,name),JSON.stringify(value,null,2)+"\n");
    let db:PrismaClient|undefined,controller:any,modules:any,audit:any,seedProof:any,last:any,status="failed_not_accepted",failure:any=null,integrityFailure:any=null,httpStatus:number|undefined,calls=0;
    const checkpoint=async(action:string)=>{const current=inspectDatabase(database);assertVersionedHistory(before,current);if(audit&&modules)await audit.observe(captureStored(database,modules).input);const rows=current.usage.filter((u:any)=>!oldIds.has(u.id)),progress={action,status:current.run.status,stage:current.run.stage,round:current.run.round,counts:current.counts,tasks:current.taskStatuses,savedReviewUnits:current.retainedReviews.length,audit:audit?.summary(),elapsedMs:Date.now()-started,newUsage:usageSummary(rows)};transitions.push(progress);await save("progress.json",{kind:KIND,caseId:manifest.caseId,guardedCalls:calls,...progress,transitions});await save("new-usage.json",rows);await save("transport-diagnostics.json",diagnostics);};
    globalThis.fetch=async(input,init)=>{const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);if(["api.deepseek.com","api.openai.com","sytokens.cn"].includes(url.hostname))throw Object.assign(Error("Direct model HTTP forbidden"),{code:"DIRECT_MODEL_HTTP_FORBIDDEN"});return rawFetch(input,init);};
    try {
      const client=await vi.importActual<{PrismaClient:new(options:any)=>PrismaClient}>(path.join(root,"node_modules/@prisma/client/default.js"));db=new client.PrismaClient({datasourceUrl:process.env.DATABASE_URL});globals.prisma=db;
      const actualDb=await vi.importActual<{prisma:PrismaClient}>(path.join(verified.snapshot,"src/lib/db.ts")),databases=await actualDb.prisma.$queryRawUnsafe<Array<{name:string;file:string}>>("PRAGMA database_list");expect(path.resolve(databases.find(d=>d.name==="main")!.file).toLowerCase()).toBe(database.toLowerCase());
      const providerPath=path.join(verified.snapshot,"src/lib/ai/provider.ts"),provider=await vi.importActual<any>(providerPath),secrets=Object.entries(process.env).filter(([key,value])=>(/(API_KEY|TOKEN|SECRET|COOKIE)$/i.test(key)||key==="STACKEXCHANGE_KEY")&&value&&value.length>=8).map(([,value])=>value!);
      vi.doMock(providerPath,()=>({...provider,getAiClient:async(userId?:string)=>bindClientTransport(await provider.getAiClient(userId),manifest.target,rawFetch,(code:number)=>{httpStatus=code;},secrets,(event:any)=>diagnostics.push({call:calls,elapsedMs:Date.now()-started,...event}))}));
      const model=await vi.importActual<any>(path.join(verified.snapshot,"src/lib/research/model.ts"));
      modules={evidence:await vi.importActual<any>(path.join(verified.snapshot,"src/lib/research/evidence.ts")),claims:await vi.importActual<any>(path.join(verified.snapshot,"src/lib/research/v3/claims.ts")),semantic:await vi.importActual<any>(path.join(verified.snapshot,"src/lib/research/v3/semantic-review.ts")),types:await vi.importActual<any>(path.join(verified.snapshot,"src/lib/research/v3/types.ts"))};
      const current=captureStored(database,modules);assertFieldControllerSelection(current.input,await fieldControllerInput(db,manifest.runId,modules),modules.semantic);
      const selected=modules.semantic.selectSemanticReviewBatch(current.input),cache=assertSavedReviewCache(before,current.units,selected);
      if(cache.pendingUnits!==0 || selected.length!==0 || current.selection.purpose!=="research_v3_semantic_review" || current.selection.selected.length!==0)throw Error("FIELD_SOURCE_HAS_UNFINISHED_ANALYSIS");
      audit=new FieldRepairAudit(path.join(output,"review-audits"),modules.semantic,fieldLineage(manifest),seedExecution(manifest));await audit.seed(current.input,current.input);
      seedProof={...cache,seedFiles:audit.files.size,selectedUnits:selected.length,apiCallsBySeed:0,semanticModuleSha256:SEMANTIC_SHA,semanticPolicy:POLICY,parentSourceHashes:manifest.sourceHashes,files:Object.fromEntries(audit.files),historyMeaning:"Seeded valid historical review bytes are not new model output; complete parent chain stays in its original verified directory"};
      await writeNew(path.join(output,"retained-review-validation.json"),seedProof);audit.execution=liveExecution(manifest);assertRetained(before,inspectDatabase(database),true);await checkpoint("historical_seed_zero_calls");
      controller=await vi.importActual<any>(path.join(verified.snapshot,"src/lib/research/v3/controller.ts"));
      const guard=async(context:any)=>{if(context.userId!==owner || process.env.RESEARCH_MODEL_PRICES_JSON!=="{}" || process.env.RESEARCH_MODEL_TIMEOUT_MS!==String(TIMEOUT_MS))throw Error("FIELD_MODEL_SCOPE_REJECTED");assertClientTarget(await provider.getAiClient(owner),manifest.target);if(context.purpose==="research_v3_semantic_review"){const stored=captureStored(database,modules).input;assertFieldControllerSelection(stored,await fieldControllerInput(db,manifest.runId,modules),modules.semantic);await audit.beforeSemanticCall(stored);}httpStatus=undefined;calls++;};
      assertClientTarget(await provider.getAiClient(owner),manifest.target);last=await model.withResearchModelGuard(guard,()=>controller.controlResearch(manifest.runId,"resume",{}));assertRetained(before,inspectDatabase(database),true);await checkpoint("resume_empty_body_no_retry_failed");
      while(last.status!=="completed") {
        if(last.status==="failed"){status="failed_not_accepted";failure={code:"RESEARCH_STAGE_FAILED",...(httpStatus?{httpStatus}:{})};break;}
        if(["clarifying","awaiting_plan","paused","cancelled"].includes(last.status)){status="requires_operator_input";break;}
        if(last.status==="awaiting_approval"){approvals.push({actor:"isolated_test_operator",scope:"persist report only; not quality endorsement",snapshotId:last.research.snapshotId});last=await model.withResearchModelGuard(guard,()=>controller.approveResearchConclusion(manifest.runId,{snapshotId:last.research.snapshotId,mode:"report",approved:true}));}
        else{const next=last.research.tasks.find((t:any)=>["pending","running"].includes(t.status));if(next?.nextAttemptAt && Date.parse(next.nextAttemptAt)>Date.now())await new Promise(resolve=>setTimeout(resolve,Math.min(1000,Date.parse(next.nextAttemptAt)-Date.now())));last=await model.withResearchModelGuard(guard,()=>controller.advanceResearchRun(manifest.runId));}
        await checkpoint("foreground_advance");
      }
      if(last.status==="completed")status="completed_pending_semantic_review";
    }catch(error){status="failed_not_accepted";failure={...safeFailure(error),...(httpStatus?{httpStatus}:{})};}
    finally {try {
      if(controller)last=await controller.getResearchRun(manifest.runId).catch(()=>last);
      try{await checkpoint("terminal");await verifyFieldRuntime(manifest);}catch(error){integrityFailure=safeFailure(error);failure=integrityFailure;status="failed_not_accepted";}
      const final=inspectDatabase(database),rows=final.usage.filter((u:any)=>!oldIds.has(u.id));let usage={historical:usageSummary(before.usage),new:usageSummary(rows)},auditClosure:any=null,ledgerChecks:any=null;
      try{usage=partitionUsage(before.usage,final.usage);if(rows.some((u:any)=>!u.model.startsWith("source/")&&u.model!==manifest.target.adapterModelLabel))throw Error("FIELD_NEW_USAGE_MODEL_MISMATCH");if(!audit || !seedProof)throw Error("FIELD_SEED_NOT_COMPLETE");auditClosure=await audit.close();ledgerChecks=await verifyFieldLedger(path.join(output,"review-audits"),manifest,before,final,auditClosure,audit.summary(),seedProof);}catch(error){integrityFailure=safeFailure(error);failure=integrityFailure;status="failed_not_accepted";}
      await save("final-checkpoint.json",final);await save("new-usage.json",rows);await save("transport-diagnostics.json",diagnostics);
      const blindId=sha(`${manifest.batch}:${manifest.caseId}:field-repair`).slice(0,12),research=last?.research,savedRun=await db?.validationRun.findUnique({where:{id:manifest.runId},select:{error:true}});
      const metrics={kind:KIND,caseId:manifest.caseId,status,failure,integrityFailure,protocolDiagnostics:protocolDiagnostics(savedRun?.error),stage:final.run.stage,runStatus:final.run.status,sourceSha256:manifest.sourceSha256,sourceHashes:manifest.sourceHashes,semanticModuleSha256:SEMANTIC_SHA,semanticPolicy:POLICY,finalDatabaseSha256:await fileHash(database),model:manifest.target.adapterModelLabel,gatewayDeclaredModel:manifest.target.gatewayDeclaredModel,timeoutMs:TIMEOUT_MS,newUsage:usage.new,historicalUsage:usage.historical,seedApiCalls:0,seedProofSha256:seedProof?await fileHash(path.join(output,"retained-review-validation.json")):null,audit:audit?.summary(),auditClosure,ledgerChecks,elapsedMs:Date.now()-started,guardedCalls:calls,approvals,blindId,evidenceRecords:research?.evidence.length || 0,sufficiency:research?.evaluation?.sufficiency || null,opportunity:research?.evaluation?.opportunity || null,semanticAcceptance:false,sharedDependenciesNotIndependent:true};
      await save("metrics.json",metrics);await save(`blind-${blindId}.json`,{blindId,caseId:manifest.caseId,objective:last?.objective,report:research?.artifacts?.report || "",evaluation:research?.evaluation || null,evidence:research?.evidence || [],scope:"Repaired source continuation with mixed historical provenance. Completion is not semantic acceptance."});console.log("FIELD_REPAIR_RESULT",JSON.stringify({caseId:manifest.caseId,status,failure,integrityFailure,newUsage:usage.new,blindId,output}));
    }finally{try{await db?.$disconnect();}finally{globals.prisma=priorDb;globalThis.fetch=rawFetch;await verifyFieldRuntime(manifest);}}}
    expect(status).toBe("completed_pending_semantic_review");
  });
});
