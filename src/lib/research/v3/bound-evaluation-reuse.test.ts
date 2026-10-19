/** Synthetic model/SQLite fixtures are not actual research or quality acceptance. */
import {afterAll,beforeAll,beforeEach,expect,it,vi} from "vitest";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,readFileSync,readdirSync} from "node:fs";
import path from "node:path";
import {tmpdir} from "node:os";
import {PrismaClient} from "@prisma/client";
import {z,type ZodType} from "zod";
import type {BoundEvaluationInput} from "./bound-evaluation-types";
import type {ResearchClaim} from "./types";
import type {UsageRecord} from "../types";
const holder=vi.hoisted(()=>({db:null as unknown as PrismaClient,calls:[] as Array<{purpose:string;payload:unknown}>,model:vi.fn<typeof import("../model").researchJson>()}));
vi.mock("@/lib/db",()=>({get prisma(){return holder.db;}}));
vi.mock("../model",async original=>({...await original<typeof import("../model")>(),researchJson:holder.model}));
import {prepareBoundEvaluation,nextBoundEvaluation,assertBoundEvaluation} from "./bound-evaluation";
import {BOUND_SCOPE_REUSE_POLICY} from "./bound-evaluation-types";
import {fixtureReviewedClaims} from "./semantic-review.fixtures";
import {mergeClaim} from "./claims";
import {selectAnalysisBatch,registerAnalysis,remapAnalysisCompletions} from "./analysis-scope";
import {boundHash} from "./bound-evaluation-identity";
import {applyConfirmedScopeReuse,assertCurrentBoundStatementReview,boundScopeDependencyInput} from "./bound-evaluation-reuse";
import {mutateResearchInsights} from "./revisions";
import {advanceResearchRun,approveResearchConclusion,getResearchRun} from "./controller";
import {evidenceIdentity,readEvidence} from "../evidence";
import {initialGaps} from "./planning";
import {ResearchModelError} from "../model";

const usage:UsageRecord={purpose:"synthetic",model:"synthetic-offline",inputTokens:0,outputTokens:0,totalTokens:0,durationMs:0,estimatedCostUsd:null,status:"success",createdAt:"2026-10-15T00:00:00.000Z"};
const payloadScope=(payload:unknown)=>z.object({hypothesis:z.object({id:z.string()}).optional(),market:z.object({language:z.string()}).optional()}).parse(payload);
function output(purpose:string,payload:unknown){
  if(purpose==="research_claims")return {claims:[]};
  if(purpose==="research_v3_bound_statements"){
    const p=z.object({selections:z.array(z.object({role:z.enum(["support","oppose","context"]),quote:z.string(),ref:z.string()}))}).parse(payload);
    return {statements:p.selections.map(s=>({kind:"fact",role:s.role,text:s.quote,selectionRefs:[s.ref]}))};
  }
  if(purpose==="research_v3_bound_statement_review"){
    const p=z.object({units:z.array(z.object({statementRef:z.string(),fragments:z.array(z.object({fragmentRef:z.string()})),originals:z.array(z.object({quotes:z.array(z.object({quoteRef:z.string()}))}))}))}).parse(payload);
    return {checks:p.units.map(u=>({statementRef:u.statementRef,atomic:true,assertions:u.fragments.map(f=>({fragmentRef:f.fragmentRef,assessment:"supported",quoteRefs:u.originals.flatMap(o=>o.quotes.map(q=>q.quoteRef))})),applicability:{hypothesisFit:"contextual",audienceFit:"match",actor:"preserved",market:"preserved",role:"preserved",modality:"preserved",counterevidence:"not_applicable"},reason:"Synthetic engineering check only",limitations:[]}))};
  }
  if(purpose==="research_v3_bound_aggregate"){
    const p=z.object({statements:z.array(z.object({id:z.string()}))}).parse(payload);
    return {sufficiency:"insufficient",opportunity:"uncertain",statementIds:p.statements.map(s=>s.id)};
  }
  throw Error("UNEXPECTED_REUSE_FIXTURE_PURPOSE:"+purpose);
}
beforeEach(()=>{holder.calls=[];holder.model.mockReset();holder.model.mockImplementation(async<T>(_u:string,purpose:string,_s:string,p:unknown,schema:ZodType<T>)=>{holder.calls.push({purpose,payload:p});return {data:schema.parse(output(purpose,p)),usage};});vi.stubGlobal("fetch",()=>{throw Error("REUSE_TEST_NETWORK_FORBIDDEN");});});
const plan:BoundEvaluationInput["plan"]={objective:"Synthetic revision reuse",targetUsers:"Synthetic makers",hypotheses:["h1","h2"].map(id=>({id,question:`What does the source describe for ${id}?`,importance:"core",requiresDirectFeedback:false})),markets:[{language:"en",priority:1},{language:"zh",priority:1}],sourceIds:["web"],tasks:[],assumptions:[]};
function markAnalysis(input:BoundEvaluationInput){let evidence=input.evidence;const keys=new Set<string>();for(;;){const batch=selectAnalysisBatch({userId:input.userId,runId:input.reviewScope.runId,revision:input.reviewScope.revision,plan:input.plan,evidence,processedKeys:keys,corrections:input.corrections});if(!batch.length)break;evidence=evidence.map(e=>registerAnalysis(e,batch,input.claims.filter(c=>batch.some(w=>w.hypothesisId===c.hypothesisId&&w.chunk.record.id===c.evidenceIds[0]))));batch.forEach(w=>keys.add(w.key));}return {...input,evidence,processedKeys:[...keys]};}
function fixture():BoundEvaluationInput{
  const evidence:BoundEvaluationInput["evidence"]=plan.hypotheses.flatMap(h=>plan.markets.map(m=>({id:`${h.id}-${m.language}`,sourceId:"web",url:`https://example.invalid/${h.id}/${m.language}`,text:`Synthetic ${h.id} ${m.language} source describes a workflow.`,kind:"discussion",language:m.language,retrievedAt:"2026-10-15T00:00:00.000Z",method:"synthetic-offline",completeness:"full",independentKey:`independent-${h.id}-${m.language}`,contentHash:`synthetic-content-${h.id}-${m.language}`,hypothesisIds:[h.id]})));
  const claims:ResearchClaim[]=evidence.map(e=>mergeClaim(undefined,{hypothesisId:e.hypothesisIds[0],language:e.language as "en"|"zh",semanticKey:e.id,statement:e.text,stance:"context",citations:[{evidenceId:e.id,quote:e.text}],evidenceIds:[e.id],independentKeys:[e.independentKey],limitations:[],relation:"new"}));
  let input:BoundEvaluationInput={userId:"reuse-owner",reviewScope:{runId:"reuse-run",revision:1},plan,evidence,claims,scopeReusePolicy:BOUND_SCOPE_REUSE_POLICY,reviewProtocol:"locator-v2",sourceStatuses:[],gaps:initialGaps(plan)};
  input=markAnalysis(input);return {...input,claims:fixtureReviewedClaims(input)};
}
async function finish(input:BoundEvaluationInput){let work=prepareBoundEvaluation(input);for(let n=0;n<80;n++){const next=await nextBoundEvaluation(input,work);work=next.work;expect(work.status).not.toBe("blocked");if(next.evaluation){assertBoundEvaluation(next.evaluation,input.plan,input.evidence);return next;}}throw Error("REUSE_FIXTURE_TASK_LIMIT");}
async function revised(policies=false){
  let before=fixture();
  if(policies){before={...before,textPolicy:"bounded-narrative-v1",sufficiencyPolicy:"resolved-original-coverage-v2",reviewFailurePolicy:"isolated-check-failures-v1",citationRolePolicy:"statement-quote-role-v1"};before.claims=fixtureReviewedClaims(before);}
  const result=await finish(before),evaluation=result.evaluation!,map=new Map(before.evidence.map(e=>[e.id,"new-"+e.id]));
  const corrections=[{kind:"interpretation",hypothesisId:"h1",reason:"Synthetic h1 only correction"}];
  const nextEvidence=before.evidence.map(e=>({...e,id:map.get(e.id)!})),transferred=remapAnalysisCompletions({userId:before.userId,runId:before.reviewScope.runId,revision:1,plan,evidence:before.evidence,processedKeys:before.processedKeys!},{userId:before.userId,runId:before.reviewScope.runId,revision:2,plan,evidence:nextEvidence,processedKeys:[],corrections,hypothesisIds:["h2"]},map);
  const input:BoundEvaluationInput={...before,reviewScope:{...before.reviewScope,revision:2},evidence:transferred.evidence,processedKeys:transferred.keys,claims:before.claims.filter(c=>c.hypothesisId==="h2").map(c=>({...c,id:"new-"+(c.id||c.semanticKey),evidenceIds:c.evidenceIds.map(id=>map.get(id)!),citations:c.citations.map(q=>({...q,evidenceId:map.get(q.evidenceId)!}))})),corrections,dirtyHypothesisIds:["h1"],gaps:result.gaps,reuseParent:{ownerId:before.userId,runId:before.reviewScope.runId,revision:1,snapshotId:"approved-synthetic-snapshot",snapshotHash:boundHash("synthetic-snapshot"),plan,evidence:before.evidence,evaluation,evidenceIdMap:[...map].map(([from,to])=>({from,to}))}};
  return {before,evaluation,input};
}
it.each([false,true])("reuses unchanged h2 originals/reviews with new policies=%s, without new h2 model calls, while aggregate is new",async policies=>{
  const {before,input,evaluation}=await revised(policies),old=JSON.stringify(evaluation);holder.calls=[];
  const work=prepareBoundEvaluation(input),h2=work.scopes.filter(s=>s.hypothesisId==="h2");
  expect(boundScopeDependencyInput(input,h2[0])).toEqual(boundScopeDependencyInput(before,evaluation.boundEvaluation.scopes.find(s=>s.id===h2[0].id)!));
  expect(work.scopeReceipts!.filter(r=>h2.some(s=>s.id===r.scopeId)).every(r=>r.reusedFrom)).toBe(true);
  expect(work.tasks.filter(t=>h2.some(s=>s.id===t.scopeId)&&t.status==="pending")).toEqual([]);
  expect(work.reviews.every(r=>r.reuse&&!r.reuse.originalReview.reuse)).toBe(true);
  await finish(input);expect(holder.calls.map(c=>c.purpose)).toEqual(["research_v3_bound_aggregate"]);expect(JSON.stringify(evaluation)).toBe(old);
});
it.each(["targetUsers","assumptions","sourceScope","market","original","provenance","opposition","analysis","policy","gap"])("does not reuse scope when %s meaning/permission changes",async kind=>{
  const {input}=await revised();
  if(kind==="targetUsers")input.plan={...plan,targetUsers:"Different audience"};
  if(kind==="assumptions")input.plan={...plan,assumptions:["New assumption"]};
  if(kind==="sourceScope")input.plan={...plan,sourceIds:["web","github"]};
  if(kind==="market")input.plan={...plan,markets:[...plan.markets,{language:"en",region:"US",priority:1}]};
  if(kind==="original")input.evidence=input.evidence.map(e=>e.hypothesisIds.includes("h2")?{...e,text:e.text+" New fact."}:e);
  if(kind==="provenance")input.evidence=input.evidence.map(e=>e.hypothesisIds.includes("h2")?{...e,metadata:{...e.metadata,private:true}}:e);
  if(kind==="opposition")input.claims.push({...input.claims[0],semanticKey:"opposition",stance:"oppose",semanticReview:undefined,quoteFidelityChecks:[]});
  if(kind==="analysis")input.processedKeys=[];
  if(kind==="policy")input.sufficiencyPolicy="resolved-original-coverage-v2";
  if(kind==="gap")input.gaps=input.gaps!.map(g=>g.hypothesisId==="h2"?{...g,question:g.question+" Changed question"}:g);
  const work=prepareBoundEvaluation(input);
  if(kind==="opposition"){
    // English counterevidence must invalidate English; it must not silently
    // answer or erase the independently unchanged Chinese scope.
    const reused=work.scopeReceipts!.filter(r=>r.reusedFrom);expect(reused).toHaveLength(1);
    expect(work.scopes.find(s=>s.id===reused[0].scopeId)?.market.language).toBe("zh");
  }else expect(work.scopeReceipts!.filter(r=>r.reusedFrom)).toEqual([]);
});
it("never maps or re-signs a definite failed Bound review into a new revision",async()=>{
  const successfulModel=holder.model.getMockImplementation()!;
  holder.model.mockImplementation(async<T>(userId:string,purpose:string,system:string,payload:unknown,schema:ZodType<T>)=>{
    const scope=payloadScope(payload);
    if(purpose==="research_v3_bound_statement_review"&&scope.hypothesis?.id==="h2"&&scope.market?.language==="en"){
      holder.calls.push({purpose,payload});
      throw new ResearchModelError("Synthetic definite malformed reviews","INVALID_MODEL_OUTPUT",{attempts:[1,2].map(i=>({finishReason:"stop",outputTokens:20,outputCharacters:100,failureKind:"json_parse",jsonFailure:"duplicate_keys",responseSha256:boundHash(`synthetic-bound-failure-${i}`)}))});
    }
    return successfulModel(userId,purpose,system,payload,schema);
  });
  const {input,evaluation}=await revised(true),original=JSON.stringify(evaluation);
  const failures=evaluation.boundEvaluation.reviews.filter(r=>r.status==="failed");
  expect(failures).toHaveLength(1);expect(failures[0].technicalFailure?.execution.revision).toBe(1);
  expect(failures[0].reuse).toBeUndefined();expect(evaluation.sufficiency).toBe("insufficient");
  holder.model.mockImplementation(successfulModel);holder.calls=[];
  const work=prepareBoundEvaluation(input),english=work.scopes.find(s=>s.hypothesisId==="h2"&&s.market.language==="en")!,chinese=work.scopes.find(s=>s.hypothesisId==="h2"&&s.market.language==="zh")!;
  expect(work.scopeReceipts!.find(r=>r.scopeId===english.id)?.reusedFrom).toBeUndefined();
  expect(work.scopeReceipts!.find(r=>r.scopeId===chinese.id)?.reusedFrom).toBeDefined();
  expect(work.reviews.every(r=>r.status!=="failed"&&!r.technicalFailure)).toBe(true);
  const fresh=await finish(input);
  expect(holder.calls.filter(c=>c.purpose==="research_v3_bound_statement_review").map(c=>[payloadScope(c.payload).hypothesis?.id,payloadScope(c.payload).market?.language])).toEqual([["h2","en"]]);
  expect(fresh.evaluation!.boundEvaluation.reviews.filter(r=>r.reuse).every(r=>r.reuse!.originalReview.status!=="failed")).toBe(true);
  expect(JSON.stringify(evaluation)).toBe(original);
});
it("rejects a changed mapped review and never admits an unmarked reuse receipt",async()=>{
  const {input}=await revised(),work=prepareBoundEvaluation(input),s=work.statements[0],r=work.reviews[0],hypothesis=plan.hypotheses.find(h=>h.id===s.hypothesisId)!;
  expect(()=>assertCurrentBoundStatementReview({...s,text:"changed"},r,{...work,hypothesis})).toThrow();
  expect(()=>assertCurrentBoundStatementReview(s,r,{reviewProtocol:"locator-v2",hypothesis})).toThrow("BOUND_REUSE_POLICY_REQUIRED");
  const legacy={...input,scopeReusePolicy:undefined,reuseParent:undefined};expect(prepareBoundEvaluation(legacy).scopeReceipts).toBeUndefined();
  expect(()=>applyConfirmedScopeReuse({...input,userId:"another-user"},prepareBoundEvaluation({...input,reuseParent:undefined}))).toThrow("BOUND_REUSE_PARENT_SCOPE");
});

const home=mkdtempSync(path.join(tmpdir(),"need2code-scope-reuse-")),database=path.join(home,"synthetic.db");
beforeAll(async()=>{const db=new DatabaseSync(database);try{for(const name of readdirSync(path.resolve("prisma/migrations")).filter(n=>/^\d/.test(n)).sort())db.exec(readFileSync(path.resolve("prisma/migrations",name,"migration.sql"),"utf8"));}finally{db.close();}holder.db=new PrismaClient({datasourceUrl:"file:"+database.replaceAll("\\","/")});});
afterAll(async()=>{await holder.db.$disconnect();vi.unstubAllGlobals();});
it("formal SQLite correction/apply/advance/approve preserves parent and locally reuses current h2 scope",async()=>{
  const user=await holder.db.user.create({data:{email:crypto.randomUUID()+"@example.invalid",passwordHash:"synthetic"}}),project=await holder.db.project.create({data:{userId:user.id,title:"Synthetic reuse",ideaDescription:plan.objective}});
  const run=await holder.db.validationRun.create({data:{projectId:project.id,objective:plan.objective,status:"completed",currentStage:"complete",engineVersion:3,serverAdvance:false,researchState:"{}"}});
  let input=fixture();input={...input,userId:user.id,reviewScope:{runId:run.id,revision:1},evidence:input.evidence.map(e=>({...e,metadata:undefined})),processedKeys:[]};
  for(const e of input.evidence){const {id,contentHash,independentKey,hypothesisIds,...data}=e;void contentHash;void independentKey;await holder.db.researchEvidence.create({data:{id,runId:run.id,revision:1,...evidenceIdentity(data),sourceId:e.sourceId,kind:e.kind,url:e.url,data:JSON.stringify(data),hypothesisIds:JSON.stringify(hypothesisIds)}});}
  input.evidence=readEvidence(await holder.db.researchEvidence.findMany({where:{runId:run.id,revision:1}}));input=markAnalysis(input);input.claims=fixtureReviewedClaims(input);
  for(const e of input.evidence){const {id,contentHash,independentKey,hypothesisIds,...data}=e;void contentHash;void independentKey;void hypothesisIds;await holder.db.researchEvidence.update({where:{id},data:{data:JSON.stringify(data)}});}
  for(const key of input.processedKeys!)await holder.db.researchProcessedEvidenceV3.create({data:{runId:run.id,revision:1,evidenceId:key}});
  for(const c of input.claims)await holder.db.researchClaimV3.create({data:{runId:run.id,revision:1,hypothesisId:c.hypothesisId,language:c.language,semanticKey:c.storageKey!,statement:c.statement,data:JSON.stringify(c)}});
  const result=await finish(input),evaluation=result.evaluation!;
  await holder.db.researchPlan.create({data:{runId:run.id,revision:1,version:1,data:JSON.stringify(plan),approvedAt:new Date()}});
  for(const g of result.gaps!)await holder.db.researchGapV3.create({data:{runId:run.id,revision:1,gapKey:g.id,hypothesisId:g.hypothesisId,kind:g.kind,language:g.language,status:g.status,data:JSON.stringify(g)}});
  await holder.db.researchEvaluation.create({data:{runId:run.id,revision:1,round:1,data:JSON.stringify(evaluation),newEvidenceCount:4}});
  const snapshot=await holder.db.researchSnapshot.create({data:{runId:run.id,revision:1,plan:JSON.stringify(plan),evidence:JSON.stringify(input.evidence),evaluation:JSON.stringify(evaluation),report:"Synthetic approved report",approvedAt:new Date(),artifacts:JSON.stringify({report:"Synthetic approved report",mode:"report"})}});
  await holder.db.validationRun.update({where:{id:run.id},data:{researchState:JSON.stringify({revision:1,inputKind:"question",markets:plan.markets,sourceIds:plan.sourceIds,answers:{},messages:[],questions:[],planVersion:1,round:1,noProgressRounds:0,lastEvidenceCount:4,stopReason:"user_evidence_required",sourceStatuses:[],evaluationProtocol:"bound-statements-v1",boundReviewProtocol:"locator-v2",scopeReusePolicy:BOUND_SCOPE_REUSE_POLICY})}});
  const oldRows=await holder.db.researchEvidence.findMany({where:{runId:run.id,revision:1},orderBy:{id:"asc"}}),oldClaims=await holder.db.researchClaimV3.findMany({where:{runId:run.id,revision:1},orderBy:{id:"asc"}});
  const wrongOwner=await holder.db.user.create({data:{email:crypto.randomUUID()+"@example.invalid",passwordHash:"synthetic"}});
  await expect(mutateResearchInsights(wrongOwner.id,run.id,{action:"draftCorrections",expectedRevision:1,idempotencyKey:crypto.randomUUID(),items:[]},project.id)).rejects.toThrow("Run not found");
  const draft=await mutateResearchInsights(user.id,run.id,{action:"draftCorrections",expectedRevision:1,idempotencyKey:crypto.randomUUID(),items:[{kind:"interpretation",hypothesisId:"h1",reason:"Synthetic interpretation correction, not new evidence"}]},project.id);
  const command={action:"applyCorrections",expectedRevision:1,idempotencyKey:crypto.randomUUID(),draftId:draft.result.draftId};
  const applied=await mutateResearchInsights(user.id,run.id,command,project.id);expect(applied.result.revision).toBe(2);expect((await mutateResearchInsights(user.id,run.id,command,project.id)).result).toEqual(applied.result);
  holder.calls=[];let view=await getResearchRun(run.id);for(let n=0;n<40&&view.status!=="awaiting_approval";n++){view=await advanceResearchRun(run.id);expect(view.status).not.toBe("failed");}
  expect(view.status).toBe("awaiting_approval");expect(holder.calls.filter(c=>c.purpose.startsWith("research_v3_bound_")&&payloadScope(c.payload).hypothesis?.id==="h2")).toEqual([]);
  const evaluated=view.research!.evaluation!;expect(evaluated.boundEvaluation?.scopeReceipts?.filter(r=>r.reusedFrom)).toHaveLength(2);
  await approveResearchConclusion(run.id,{approved:true,mode:"report",snapshotId:view.research!.snapshotId});view=await advanceResearchRun(run.id);expect(view.status).toBe("completed");
  expect(await holder.db.researchSnapshot.findUniqueOrThrow({where:{id:snapshot.id}})).toEqual(snapshot);
  expect(await holder.db.researchEvidence.findMany({where:{runId:run.id,revision:1},orderBy:{id:"asc"}})).toEqual(oldRows);expect(await holder.db.researchClaimV3.findMany({where:{runId:run.id,revision:1},orderBy:{id:"asc"}})).toEqual(oldClaims);
  // A later explicitly submitted experiment result uses the SAME native
  // revision/advance path. It is synthetic self-report, never verified payment.
  const second=await holder.db.researchSnapshot.findUniqueOrThrow({where:{runId_revision:{runId:run.id,revision:2}}});
  const card={template:"interview",title:"Synthetic h1 test",hypothesisIds:["h1"],audience:"Synthetic makers",recruitment:"No real recruiting",steps:["Record a synthetic observation"],questions:[],metrics:[{name:"signal",definition:"synthetic",decisionRule:"User-confirmed test threshold",proposed:true}],risks:[],materials:[],features:[{name:"test",hypothesisId:"h1",kind:"experiment",measurement:"synthetic"}],limitations:["Engineering test, not real research"]};
  const saved=await mutateResearchInsights(user.id,run.id,{action:"saveExperiment",expectedRevision:2,idempotencyKey:crypto.randomUUID(),expectedExperimentVersion:0,card,thresholdsConfirmed:true},project.id);
  const submitted=await mutateResearchInsights(user.id,run.id,{action:"submitExperimentResult",expectedRevision:2,idempotencyKey:crypto.randomUUID(),experimentId:saved.result.experimentId,experimentVersion:1,language:"en",directObservationConfirmed:false,result:{kind:"self_report",observations:"Synthetic engineering observation only; no real interview, behavior or payment.",metrics:[],sources:[],limitations:["Synthetic"],attested:true}},project.id);
  expect(submitted.result.revision).toBe(3);holder.calls=[];view=await getResearchRun(run.id);
  for(let n=0;n<40&&view.status!=="awaiting_approval";n++){view=await advanceResearchRun(run.id);expect(view.status).not.toBe("failed");}
  expect(view.status).toBe("awaiting_approval");expect(holder.calls.filter(c=>c.purpose.startsWith("research_v3_bound_")&&payloadScope(c.payload).hypothesis?.id==="h2")).toEqual([]);
  const third=view.research!.evaluation!;expect(third.boundEvaluation?.scopeReceipts?.filter(r=>r.reusedFrom)).toHaveLength(2);
  expect(third.boundEvaluation?.reviews.filter(r=>r.reuse).every(r=>!r.reuse!.originalReview.reuse&&r.reuse!.source.revision===2)).toBe(true);
  const manual=readEvidence(await holder.db.researchEvidence.findMany({where:{runId:run.id,revision:3}})).find(e=>e.method==="user_submitted_experiment")!;
  expect(manual.metadata).toMatchObject({private:true,resultKind:"self_report",directFeedbackVerified:false,independentlyVerified:false,paymentVerified:false,marketVerified:false,marketAttribution:"unknown",marketIndependentlyVerified:false});
  expect(await holder.db.researchSnapshot.findUniqueOrThrow({where:{id:second.id}})).toEqual(second);
});
