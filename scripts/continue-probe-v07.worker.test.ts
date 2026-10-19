/** Complete foreground continuation from passed probe; real SDK, no output mocks. */
import {describe,it,expect,vi} from "vitest";
import {readFile,writeFile} from "node:fs/promises";
import path from "node:path";
import type {PrismaClient} from "@prisma/client";
import {root,owner,sha,fileHash,KIND,SOURCE_BATCH,readPassedProbe,captureStored,verifyProbeTransition,verifyContinuationManifest,verifyImportedProvenance} from "./continue-probe-v07.mjs";
import {InheritedProbeAudit,importPassedProbe} from "./inherit-probe-audit-v07.mjs";
import {inspectDatabase,assertRetained,assertClientTarget,bindClientTransport,safeFailure,safeTransportEnvironment} from "./continue-benchmark-v07.mjs";
import {assertVersionedHistory} from "./versioned-repair-continuation-v07.mjs";
import {partitionUsage,usageSummary} from "./summarize-provider-continuation-v07.mjs";
import {verifyAuditLedger} from "./summarize-versioned-repair-v07.mjs";
import {protocolDiagnostics} from "./probe-failed-unit-v07.mjs";
const enabled=process.env.NEED2CODE_PROBE_CONTINUATION==="1";
describe.skipIf(!enabled)("passed probe full foreground continuation",()=>{
  it("imports immutable audit lineage and advances only remaining work",async()=>{
    if(process.env.DEBUG==="true" || process.env.RESEARCH_MODEL_PRICES_JSON!=="{}" || process.env.RESEARCH_MODEL_TIMEOUT_MS!=="300000")throw Error("UNSAFE_CONTINUATION_ENVIRONMENT");
    const output=path.resolve(process.env.N2C_PROBE_CONTINUATION_OUTPUT||"."),manifest=JSON.parse(await readFile(path.join(path.dirname(output),"manifest.json"),"utf8"));await verifyContinuationManifest(manifest);
    const arm=manifest.arms.find((a:any)=>path.join(path.dirname(output),a.directory)===output);if(!arm || arm.sourceRoot!==process.env.N2C_PROBE_CONTINUATION_ROOT || manifest.kind!==KIND)throw Error("CONTINUATION_SCOPE_INVALID");
    const source=await readPassedProbe(arm.caseId,arm.sourceHashes),database=path.join(output,"research.db"),before=JSON.parse(await readFile(path.join(output,"original-checkpoint.json"),"utf8"));assertRetained(before,inspectDatabase(database),true);
    process.env.DATABASE_URL=`file:${database.replaceAll("\\","/")}`;
    const globals=globalThis as unknown as {prisma?:PrismaClient},priorDb=globals.prisma,rawFetch=globalThis.fetch,started=Date.now(),transitions:any[]=[],approvals:any[]=[],diagnostics:any[]=[{phase:"environment",...safeTransportEnvironment(process.env)}];
    const oldIds=new Set(before.usage.map((u:any)=>u.id));let db:PrismaClient|undefined,controller:any,modules:any,audit:any,bridge:any,last:any,status="failed_not_accepted",failure:any=null,integrityFailure:any=null,httpStatus:number|undefined,calls=0;
    const save=(file:string,value:any)=>writeFile(path.join(output,file),JSON.stringify(value,null,2)+"\n");
    const checkpoint=async(action:string)=>{const current=inspectDatabase(database);assertVersionedHistory(before,current);if(audit&&modules)await audit.observe(captureStored(database,modules).input);const rows=current.usage.filter((u:any)=>!oldIds.has(u.id));const progress={action,status:current.run.status,stage:current.run.stage,round:current.run.round,tasks:current.taskStatuses,counts:current.counts,savedReviewUnits:current.retainedReviews.length,audit:audit?.summary(),elapsedMs:Date.now()-started,newUsage:usageSummary(rows)};transitions.push(progress);await save("progress.json",{caseId:arm.caseId,kind:KIND,guardedCalls:calls,...progress,transitions});await save("new-usage.json",rows);await save("transport-diagnostics.json",diagnostics);};
    globalThis.fetch=async(input,init)=>{const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);if(["api.deepseek.com","api.openai.com","sytokens.cn"].includes(url.hostname))throw Object.assign(Error("Direct model HTTP forbidden"),{code:"DIRECT_MODEL_HTTP_FORBIDDEN"});return rawFetch(input,init);};
    try {
      const client=await vi.importActual<{PrismaClient:new(options:any)=>PrismaClient}>(path.join(root,"node_modules/@prisma/client/default.js"));db=new client.PrismaClient({datasourceUrl:process.env.DATABASE_URL});globals.prisma=db;
      const actualDb=await vi.importActual<{prisma:PrismaClient}>(path.join(arm.sourceRoot,"src/lib/db.ts"));const list=await actualDb.prisma.$queryRawUnsafe<Array<{name:string;file:string}>>("PRAGMA database_list");expect(path.resolve(list.find(d=>d.name==="main")!.file).toLowerCase()).toBe(database.toLowerCase());
      const providerPath=path.join(arm.sourceRoot,"src/lib/ai/provider.ts"),provider=await vi.importActual<any>(providerPath),secrets=Object.entries(process.env).filter(([key,value])=>(/(API_KEY|TOKEN|SECRET|COOKIE)$/i.test(key)||key==="STACKEXCHANGE_KEY")&&value&&value.length>=8).map(([,value])=>value!);
      vi.doMock(providerPath,()=>({...provider,getAiClient:async(userId?:string)=>bindClientTransport(await provider.getAiClient(userId),manifest.target,rawFetch,(code:number)=>{httpStatus=code;},secrets,(event:any)=>diagnostics.push({call:calls,elapsedMs:Date.now()-started,...event}))}));
      const model=await vi.importActual<any>(path.join(arm.sourceRoot,"src/lib/research/model.ts"));
      modules={evidence:await vi.importActual<any>(path.join(arm.sourceRoot,"src/lib/research/evidence.ts")),claims:await vi.importActual<any>(path.join(arm.sourceRoot,"src/lib/research/v3/claims.ts")),semantic:await vi.importActual<any>(path.join(arm.sourceRoot,"src/lib/research/v3/semantic-review.ts")),types:await vi.importActual<any>(path.join(arm.sourceRoot,"src/lib/research/v3/types.ts"))};
      const prior=captureStored(path.join(source.parent.directory,"research.db"),modules),passed=captureStored(database,modules);verifyProbeTransition(source,prior,passed);
      const liveExecution={kind:"live_continuation",batch:manifest.batch,caseId:arm.caseId,model:manifest.target.adapterModelLabel,sourceProbeBatch:SOURCE_BATCH};
      audit=await InheritedProbeAudit.restore({parentDirectory:path.join(source.directory,"inherited-review-audits"),directory:path.join(output,"review-audits"),parentOptions:source.parent.auditOptions,semantic:modules.semantic,execution:liveExecution,parentIndexDestination:path.join(output,"parent-audit-index.json")});
      bridge=await importPassedProbe({audit,beforeInput:prior.input,afterInput:passed.input,probeInputProof:source.inputProof,probeOutputProof:source.outputProof,probeDispatches:source.dispatches,probeUsage:source.newUsage,probeHashes:source.hashes,probeBatch:SOURCE_BATCH,caseId:arm.caseId,bridgeFile:path.join(output,"probe-import.json"),liveExecution});
      assertRetained(before,inspectDatabase(database),true);await checkpoint("passed_probe_import_zero_new_api_calls");
      controller=await vi.importActual<any>(path.join(arm.sourceRoot,"src/lib/research/v3/controller.ts"));
      const guard=async(context:any)=>{if(context.userId!==owner || process.env.RESEARCH_MODEL_PRICES_JSON!=="{}" || process.env.RESEARCH_MODEL_TIMEOUT_MS!=="300000")throw Error("CONTINUATION_MODEL_SCOPE_REJECTED");assertClientTarget(await provider.getAiClient(owner),manifest.target);if(context.purpose==="research_v3_semantic_review")await audit.beforeSemanticCall(captureStored(database,modules).input);httpStatus=undefined;calls++;};
      assertClientTarget(await provider.getAiClient(owner),manifest.target);last=await controller.getResearchRun(arm.runId);
      if(last.status!=="running" || inspectDatabase(database).run.stage!=="analyzing")throw Error("PASSED_PROBE_ENTRY_CHANGED");
      // A successful probe already resumed the run. Never reset it or repeat its step.
      while(last.status!=="completed") {
        if(last.status==="failed"){status="failed_not_accepted";failure={code:"RESEARCH_STAGE_FAILED",...(httpStatus?{httpStatus}:{})};break;}
        if(["clarifying","awaiting_plan","paused","cancelled"].includes(last.status)){status="requires_operator_input";break;}
        if(last.status==="awaiting_approval"){approvals.push({actor:"isolated_test_operator",scope:"persist report only; not quality endorsement",snapshotId:last.research.snapshotId});last=await model.withResearchModelGuard(guard,()=>controller.approveResearchConclusion(arm.runId,{snapshotId:last.research.snapshotId,mode:"report",approved:true}));}
        else {const next=last.research.tasks.find((t:any)=>["pending","running"].includes(t.status));if(next?.nextAttemptAt && Date.parse(next.nextAttemptAt)>Date.now())await new Promise(resolve=>setTimeout(resolve,Math.min(1000,Date.parse(next.nextAttemptAt)-Date.now())));last=await model.withResearchModelGuard(guard,()=>controller.advanceResearchRun(arm.runId));}
        await checkpoint("foreground_advance");
      }
      if(last.status==="completed")status="completed_pending_semantic_review";
    }catch(error){status="failed_not_accepted";failure={...safeFailure(error),...(httpStatus?{httpStatus}:{})};}
    finally {try {
      if(controller)last=await controller.getResearchRun(arm.runId).catch(()=>last);
      try{await checkpoint("terminal");await verifyContinuationManifest(manifest);}catch(error){integrityFailure=safeFailure(error);status="failed_not_accepted";failure=integrityFailure;}
      const final=inspectDatabase(database),rows=final.usage.filter((u:any)=>!oldIds.has(u.id));let usage={historical:usageSummary(before.usage),new:usageSummary(rows)},auditClosure:any=null,ledgerChecks:any=null;
      try{usage=partitionUsage(before.usage,final.usage);if(rows.some((u:any)=>!u.model.startsWith("source/")&&u.model!==manifest.target.adapterModelLabel))throw Error("NEW_USAGE_MODEL_MISMATCH");if(audit){auditClosure=await audit.close();if(!auditClosure.integrityVerified)throw Error("AUDIT_CLOSURE_FAILED");ledgerChecks=await verifyAuditLedger(path.join(output,"review-audits"),{...source.parent.auditOptions,closure:auditClosure,finalReviews:final.retainedReviews,expectedSummary:audit.summary()});if(bridge){if(await fileHash(path.join(output,"probe-import.json"))!==bridge.bridgeSha256)throw Error("PROBE_BRIDGE_CHANGED");await verifyImportedProvenance(output,source,bridge,auditClosure);}else throw Error("PROBE_IMPORT_NOT_COMPLETE");}}catch(error){integrityFailure=safeFailure(error);status="failed_not_accepted";failure=integrityFailure;}
      await save("new-usage.json",rows);await save("transport-diagnostics.json",diagnostics);await save("final-checkpoint.json",final);
      const blindId=sha(`${manifest.batch}:${arm.caseId}:probe-continuation`).slice(0,12),research=last?.research,savedRun=await db?.validationRun.findUnique({where:{id:arm.runId},select:{error:true}});
      const metrics={kind:KIND,caseId:arm.caseId,status,failure,integrityFailure,protocolDiagnostics:protocolDiagnostics(savedRun?.error),auditClosure,audit:audit?.summary(),ledgerChecks,probeImportSha256:bridge?.bridgeSha256,ledgerOrigin:arm.ledgerOrigin,sourceSha256:manifest.sourceSha256,sourceHashes:arm.sourceHashes,finalDatabaseSha256:await fileHash(database),stage:final.run.stage,runStatus:final.run.status,model:manifest.target.adapterModelLabel,gatewayDeclaredModel:manifest.target.gatewayDeclaredModel,guardedCalls:calls,elapsedMs:Date.now()-started,newUsage:usage.new,historicalUsage:usage.historical,inheritedProbeUsage:usageSummary(source.newUsage),historicalProvenance:"Original DeepSeek, gateway flash, versioned continuation, and successful gpt-5.5 probe rows retain IDs and model labels; probe import makes zero calls",approvals,blindId,evidenceRecords:research?.evidence.length||0,sufficiency:research?.evaluation?.sufficiency||null,opportunity:research?.evaluation?.opportunity||null,semanticAcceptance:false,sharedDependenciesNotIndependent:true};
      await save("metrics.json",metrics);await save(`blind-${blindId}.json`,{blindId,caseId:arm.caseId,objective:last?.objective,report:research?.artifacts?.report||"",evaluation:research?.evaluation||null,evidence:research?.evidence||[],scope:"Mixed-provider resumed research with immutable audit lineage. Completion is not semantic acceptance or a fair same-configuration benchmark."});console.log("PROBE_CONTINUATION_RESULT",JSON.stringify({caseId:arm.caseId,status,failure,integrityFailure,newUsage:usage.new,blindId,output}));
    }finally{try{await db?.$disconnect();}finally{globals.prisma=priorDb;globalThis.fetch=rawFetch;await verifyContinuationManifest(manifest);}}}
    expect(status).toBe("completed_pending_semantic_review");
  });
});
