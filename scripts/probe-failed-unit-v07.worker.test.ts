/** Real frozen controller; exactly one failed logical unit. No output mocks. */
import {describe,it,expect,vi} from "vitest";
import {readFile,writeFile} from "node:fs/promises";
import path from "node:path";
import type {PrismaClient} from "@prisma/client";
import {root,owner,sha,PROBE_KIND,readProbeSource,verifyProbeManifest,verifyInheritedAudit,assertProbeSelection,protocolDiagnostics,probeReviewRetention} from "./probe-failed-unit-v07.mjs";
import {inspectDatabase,assertRetained,assertClientTarget,bindClientTransport,safeFailure,safeTransportEnvironment} from "./continue-benchmark-v07.mjs";
import {assertVersionedHistory} from "./versioned-repair-continuation-v07.mjs";
import {assertAppendOnly,unitProjection} from "./versioned-review-audit-v07.mjs";
import {partitionUsage,usageSummary} from "./summarize-provider-continuation-v07.mjs";
const enabled=process.env.NEED2CODE_UNIT_PROBE==="1";
describe.skipIf(!enabled)("isolated changed-model failed-unit probe",()=>{
  it("runs exactly one unchanged failed logical unit, never the entire research loop",async()=>{
    if(process.env.DEBUG==="true" || process.env.RESEARCH_MODEL_PRICES_JSON!=="{}" || process.env.RESEARCH_MODEL_TIMEOUT_MS!=="300000")throw Error("UNSAFE_PROBE_ENVIRONMENT");
    const output=path.resolve(process.env.N2C_UNIT_PROBE_OUTPUT || "."),manifest=JSON.parse(await readFile(path.join(path.dirname(output),"manifest.json"),"utf8"));await verifyProbeManifest(manifest);
    const arm=manifest.arms.find((a:any)=>path.join(path.dirname(output),a.directory)===output);if(!arm || arm.sourceRoot!==process.env.N2C_UNIT_PROBE_ROOT)throw Error("INVALID_PROBE_SCOPE");
    const source=await readProbeSource(arm.caseId,arm.sourceHashes);await verifyInheritedAudit(output,arm,source);
    const database=path.join(output,"research.db"),before=JSON.parse(await readFile(path.join(output,"original-checkpoint.json"),"utf8"));assertRetained(before,inspectDatabase(database),true);
    process.env.DATABASE_URL=`file:${database.replaceAll("\\","/")}`;
    const globals=globalThis as unknown as {prisma?:PrismaClient},priorDb=globals.prisma,rawFetch=globalThis.fetch,started=Date.now();
    const diagnostics:any[]=[{phase:"environment",...safeTransportEnvironment(process.env)}];let db:PrismaClient|undefined,controller:any,capture:any,initial:any,after:any,last:any,failure:any=null,status="failed_not_accepted",httpStatus:number|undefined,calls=0,advances=0;
    const save=(file:string,value:any,exclusive=false)=>writeFile(path.join(output,file),JSON.stringify(value,null,2)+"\n",exclusive?{flag:"wx"}:undefined);
    globalThis.fetch=async()=>{throw Object.assign(Error("Probe external tool HTTP forbidden"),{code:"PROBE_EXTERNAL_TOOLS_FORBIDDEN"});};
    try {
      const client=await vi.importActual<{PrismaClient:new(options:any)=>PrismaClient}>(path.join(root,"node_modules/@prisma/client/default.js"));db=new client.PrismaClient({datasourceUrl:process.env.DATABASE_URL});globals.prisma=db;
      const actualDb=await vi.importActual<{prisma:PrismaClient}>(path.join(arm.sourceRoot,"src/lib/db.ts"));const list=await actualDb.prisma.$queryRawUnsafe<Array<{name:string;file:string}>>("PRAGMA database_list");expect(path.resolve(list.find(d=>d.name==="main")!.file).toLowerCase()).toBe(database.toLowerCase());
      const providerPath=path.join(arm.sourceRoot,"src/lib/ai/provider.ts"),provider=await vi.importActual<any>(providerPath);
      const secrets=Object.entries(process.env).filter(([key,value])=>(/(API_KEY|TOKEN|SECRET|COOKIE)$/i.test(key)||key==="STACKEXCHANGE_KEY")&&value&&value.length>=8).map(([,value])=>value!);
      vi.doMock(providerPath,()=>({...provider,getAiClient:async(userId?:string)=>bindClientTransport(await provider.getAiClient(userId),manifest.target,rawFetch,(code:number)=>{httpStatus=code;},secrets,(event:any)=>diagnostics.push({call:calls,...event}))}));
      const model=await vi.importActual<any>(path.join(arm.sourceRoot,"src/lib/research/model.ts")),evidenceModule=await vi.importActual<any>(path.join(arm.sourceRoot,"src/lib/research/evidence.ts")),claimsModule=await vi.importActual<any>(path.join(arm.sourceRoot,"src/lib/research/v3/claims.ts")),semantic=await vi.importActual<any>(path.join(arm.sourceRoot,"src/lib/research/v3/semantic-review.ts")),types=await vi.importActual<any>(path.join(arm.sourceRoot,"src/lib/research/v3/types.ts"));
      capture=async()=>{
        const run=await db!.validationRun.findUniqueOrThrow({where:{id:arm.runId}}),state=JSON.parse(run.researchState!);
        const plan=JSON.parse((await db!.researchPlan.findFirstOrThrow({where:{runId:run.id,revision:state.revision},orderBy:{version:"desc"}})).data);
        const rows=await db!.researchEvidence.findMany({where:{runId:run.id,revision:state.revision}}),evidence=evidenceModule.readEvidence(rows).filter((e:any)=>!types.isExcluded(e));
        const claims=(await db!.researchClaimV3.findMany({where:{runId:run.id,revision:state.revision},orderBy:{createdAt:"asc"}})).map((row:any)=>({...JSON.parse(row.data),id:row.id}));
        const processed=(await db!.researchProcessedEvidenceV3.findMany({where:{runId:run.id,revision:state.revision}})).map((p:any)=>p.evidenceId),done=new Set(processed);
        const scoped=state.dirtyHypothesisIds?.length?{...plan,hypotheses:plan.hypotheses.filter((h:any)=>state.dirtyHypothesisIds.includes(h.id))}:plan;
        const chunks=claimsModule.selectClaimBatch(claimsModule.evidenceChunks(evidence).filter((c:any)=>!done.has(c.key)),scoped),input={plan,evidence,claims,corrections:state.corrections};
        const units=semantic.semanticReviewUnits(input),selected=chunks.length?chunks.map((c:any)=>({key:c.key,evidenceId:c.evidenceId,textHash:sha(c.text),recordHash:sha(JSON.stringify(c.record)),reviewAlreadyValid:false})):semantic.selectSemanticReviewBatch(input).map((u:any)=>({key:`${u.claim.id}:${u.citationIndex}`,fingerprint:u.fingerprint,projectionHash:sha(JSON.stringify(unitProjection(input,u))),reviewAlreadyValid:Boolean(u.review)}));
        return {input,units,processed,selection:{purpose:chunks.length?"research_claims":"research_v3_semantic_review",contextHash:sha(JSON.stringify({input,processed,scoped})),selected},validReviews:units.filter((u:any)=>u.review).map((u:any)=>({key:`${u.claim.id}:${u.citationIndex}`,hash:sha(JSON.stringify(u.review))}))};
      };
      initial=await capture();if(initial.selection.purpose!==arm.expectedPurpose)throw Error("FAILED_PURPOSE_NO_LONGER_NEXT");assertProbeSelection(initial.selection,initial.selection);await save("logical-input-proof.json",{sourceHashes:arm.sourceHashes,selection:initial.selection,validReviews:initial.validReviews,validReviewCount:initial.validReviews.length,inheritedAuditClosure:source.auditOptions.closure},true);
      controller=await vi.importActual<any>(path.join(arm.sourceRoot,"src/lib/research/v3/controller.ts"));
      const guard=async(context:any)=>{if(context.userId!==owner || context.purpose!==arm.expectedPurpose || process.env.RESEARCH_MODEL_TIMEOUT_MS!=="300000" || process.env.RESEARCH_MODEL_PRICES_JSON!=="{}")throw Error("PROBE_MODEL_SCOPE_REJECTED");assertClientTarget(await provider.getAiClient(owner),manifest.target);const current=await capture();assertProbeSelection(initial.selection,current.selection);httpStatus=undefined;calls++;await save(`dispatch-${String(calls).padStart(3,"0")}.json`,{purpose:context.purpose,target:manifest.target,selection:current.selection,validReviewsNotSelected:current.validReviews,scope:"one logical advance including engine repair/retry only"},true);};
      last=await model.withResearchModelGuard(guard,()=>controller.controlResearch(arm.runId,"resume",{}));assertRetained(before,inspectDatabase(database),true);
      advances++;last=await model.withResearchModelGuard(guard,()=>controller.advanceResearchRun(arm.runId));after=await capture();assertVersionedHistory(before,inspectDatabase(database));
      const retention=probeReviewRetention({purpose:arm.expectedPurpose,beforeRaw:before.retainedReviews,afterRaw:inspectDatabase(database).retainedReviews,beforeValid:initial.validReviews,afterValid:after.validReviews,selected:initial.selection.selected});
      if(last.status==="failed"){failure={code:"LOGICAL_UNIT_FAILED",...(httpStatus?{httpStatus}:{})};}
      else {
        if(!calls || advances!==1 || last.status!=="running" || inspectDatabase(database).run.stage!=="analyzing")throw Error("PROBE_ADVANCE_SCOPE_CHANGED");
        if(arm.expectedPurpose==="research_claims") {
          const expectedNew=new Set(initial.selection.selected.map((s:any)=>s.key)),added=after.processed.filter((id:string)=>!initial.processed.includes(id));if(added.length!==expectedNew.size || added.some((id:string)=>!expectedNew.has(id)))throw Error("PROBE_PROCESSED_WRONG_CHUNKS");
          for(const claim of initial.input.claims)assertAppendOnly(initial.input,after.input,claim.id);
        } else for(const selected of initial.selection.selected)if(!after.units.find((u:any)=>`${u.claim.id}:${u.citationIndex}`===selected.key)?.review)throw Error("PROBE_SELECTED_UNIT_NOT_COMMITTED");
        status="protocol_step_passed_not_semantic_acceptance";
      }
      await save("logical-output-proof.json",{status,retention,beforeSelection:initial.selection,afterSelection:after.selection,afterValidReviews:after.validReviews,newOrChangedClaims:after.input.claims.filter((c:any)=>JSON.stringify(c)!==JSON.stringify(initial.input.claims.find((old:any)=>old.id===c.id))),historicalAudits:"Original complete parent ledger remains byte-identical in inherited-review-audits; this is a one-step diagnostic, not a complete continuation ledger"},true);
    }catch(error){failure={...safeFailure(error),...(httpStatus?{httpStatus}:{})};status="failed_not_accepted";}
    finally {try {
      const final=inspectDatabase(database);let integrityFailure:any=null;try{assertVersionedHistory(before,final);if(JSON.stringify(before.hashes.ResearchTask)!==JSON.stringify(final.hashes.ResearchTask))throw Error("PROBE_TASK_QUEUE_CHANGED");await verifyInheritedAudit(output,arm,source);await verifyProbeManifest(manifest);}catch(error){integrityFailure=safeFailure(error);status="failed_not_accepted";failure=integrityFailure;}
      const oldIds=new Set(before.usage.map((u:any)=>u.id)),newRows=final.usage.filter((u:any)=>!oldIds.has(u.id));let usage={historical:usageSummary(before.usage),new:usageSummary(newRows)};try{usage=partitionUsage(before.usage,final.usage);}catch(error){integrityFailure=safeFailure(error);status="failed_not_accepted";failure=integrityFailure;}
      if(newRows.some((u:any)=>u.purpose!==arm.expectedPurpose || u.model!==manifest.target.adapterModelLabel)){status="failed_not_accepted";failure={code:"PROBE_UNEXPECTED_MODEL_PURPOSE"};}
      await save("new-usage.json",newRows);await save("transport-diagnostics.json",diagnostics);await save("final-checkpoint.json",final);
      const savedRun=await db?.validationRun.findUnique({where:{id:arm.runId},select:{error:true}});
      const metrics={kind:PROBE_KIND,caseId:arm.caseId,status,failure,integrityFailure,protocolDiagnostics:protocolDiagnostics(savedRun?.error),purpose:arm.expectedPurpose,logicalAdvances:advances,guardedCalls:calls,elapsedMs:Date.now()-started,sourceSha256:manifest.sourceSha256,sourceHashes:arm.sourceHashes,previousModel:arm.previousTarget.adapterModelLabel,newModel:manifest.target.adapterModelLabel,modelChanged:true,newUsage:usage.new,historicalUsage:usage.historical,sourceStage:before.run.stage,finalStatus:final.run.status,finalStage:final.run.stage,semanticAcceptance:false,scope:"One failed logical unit only; protocol pass does not finish or validate the research"};await save("metrics.json",metrics);console.log("FAILED_UNIT_PROBE_RESULT",JSON.stringify({caseId:arm.caseId,status,failure,newModel:metrics.newModel,newUsage:metrics.newUsage,selectedUnits:initial?.selection.selected.length || 0,proofDirectory:output}));
    }finally{try{await db?.$disconnect();}finally{globals.prisma=priorDb;globalThis.fetch=rawFetch;await verifyProbeManifest(manifest);}}}
    expect(status).toBe("protocol_step_passed_not_semantic_acceptance");
  });
});
