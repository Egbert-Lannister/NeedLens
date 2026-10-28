/** Explicit confirmed-snapshot reuse. Original model records are never re-signed.
 * A mapping receipt grants no source access: the controller checks it afresh. */
import { boundHash, boundMarketKey } from "./bound-evaluation-identity";
import { assertBoundStatementReview, boundStatementReviewIdentity } from "./bound-evaluation-review";
import { assertBoundEvaluation } from "./bound-evaluation-compile";
import { ANALYSIS_METADATA_KEY, enumerateAnalysisWork, stripAnalysisMetadata } from "./analysis-scope";
import { initialGaps } from "./planning";
import type { EvidenceRecord, ResearchHypothesis, ResearchPlan } from "../types";
import { BOUND_SCOPE_REUSE_POLICY, type BoundEvaluationInput, type BoundEvaluationWork, type BoundScope, type BoundSelection, type BoundStatement, type BoundStatementReview, type BoundReviewPolicy, type BoundReviewReuse } from "./bound-evaluation-types";
import { assertStatementQualifications, remapQualifications } from "./bound-statement-qualifications";

const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)])):value;
const hash=(value:unknown)=>boundHash(canonical(value));
const sorted=(values:unknown[])=>values.map(canonical).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
const fail=(code:string):never=>{throw Error(code);};
/** Row IDs/bookkeeping do not change a source; all real provenance still does. */
function sourceIdentity(record:EvidenceRecord){const {id,metadata,...rest}=stripAnalysisMetadata(record);void id;return hash({...rest,metadata:metadata||{}});}
function identities(evidence:EvidenceRecord[]){return new Map(evidence.map(e=>[e.id,sourceIdentity(e)]));}
function remap(value:unknown,ids:Map<string,string>,field?:string):unknown{
  // A semantic key or original text can equal a row ID. Only declared evidence
  // reference fields may be mapped; prose and model identities remain exact.
  if(typeof value==="string")return field==="evidenceId"||field==="evidenceIds"?ids.get(value)||value:value;
  if(Array.isArray(value))return value.map(v=>remap(v,ids,field));
  if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,remap(v,ids,k)]));
  return value;
}
function selectionIdentity(selection:BoundSelection){const {ref,evidenceId,...value}=selection;void ref;void evidenceId;return hash(value);}
const analysisScopeKey=(hypothesisId:string,market:BoundScope["market"])=>JSON.stringify([hypothesisId,boundMarketKey(market)]);
type AnalysisCensus={complete:boolean;entries:unknown[]};
/** Local to one synchronous immutable-input calculation. Never reuse this
 * context across an authorization read, input mutation or subsequent prepare. */
function scopeDependencyContext(input:BoundEvaluationInput,scopes:BoundScope[]){
  const ids=identities(input.evidence),done=new Set(input.processedKeys||[]),discovered=new Set<string>(),censuses=new Map<string,AnalysisCensus>();
  for(const scope of scopes)censuses.set(analysisScopeKey(scope.hypothesisId,scope.market),{complete:Array.isArray(input.processedKeys),entries:[]});
  const works=enumerateAnalysisWork({userId:input.userId,runId:input.reviewScope.runId,revision:input.reviewScope.revision,plan:input.plan,evidence:input.evidence,corrections:input.corrections,hypothesisIds:[...new Set(scopes.map(s=>s.hypothesisId))]});
  for(const work of works){
    if(discovered.has(work.key))fail("BOUND_REUSE_ANALYSIS_LOOP");discovered.add(work.key);
    const census=censuses.get(analysisScopeKey(work.hypothesisId,work));if(!census)continue;
    const registry=work.chunk.record.metadata?.[ANALYSIS_METADATA_KEY] as {registrations?:Array<{key:string;sourceDigest:string;planDigest:string;outcome:string;claimCount:number}>}|undefined;
    const registration=registry?.registrations?.find(r=>r.key===work.key&&r.sourceDigest===work.sourceDigest&&r.planDigest===work.planDigest);
    const valid=done.has(work.key)&&!!registration;census.complete=census.complete&&valid;
    census.entries.push({source:ids.get(work.chunk.record.id)!,chunk:work.chunk.key.slice(work.chunk.record.id.length),text:work.chunk.text,complete:valid,outcome:registration?.outcome,claimCount:registration?.claimCount});
  }
  for(const census of censuses.values())census.entries=sorted(census.entries);
  return {ids,censuses};
}
export function boundScopeDependencyInput(input:BoundEvaluationInput,scope:BoundScope){
  return scopeDependencyInput(input,scope,scopeDependencyContext(input,[scope]));
}
function scopeDependencyInput(input:BoundEvaluationInput,scope:BoundScope,context:ReturnType<typeof scopeDependencyContext>){
  const {ids}=context,analysis=context.censuses.get(analysisScopeKey(scope.hypothesisId,scope.market))!;
  const claims=input.claims.filter(c=>c.hypothesisId===scope.hypothesisId&&boundMarketKey(c)===boundMarketKey(scope.market));
  const evidence=input.evidence.filter(e=>e.hypothesisIds.includes(scope.hypothesisId)&&e.language===scope.market.language||claims.some(c=>c.evidenceIds.includes(e.id)));
  const gaps=(input.gaps||initialGaps(input.plan)).filter(g=>g.hypothesisId===scope.hypothesisId&&boundMarketKey(g)===boundMarketKey(scope.market)).map(({status,limitation,...requirements})=>{void status;void limitation;return requirements;});
  const normalizedClaims=claims.map(c=>{const {id,...claim}=c;void id;return remap(claim,ids);});
  const corrections=(input.corrections||[]).filter(c=>c&&typeof c==="object"&&"hypothesisId" in c&&c.hypothesisId===scope.hypothesisId);
  return {analysisComplete:analysis.complete,dependencies:{protocol:BOUND_SCOPE_REUSE_POLICY,owner:input.userId,runId:input.reviewScope.runId,
    objective:input.plan.objective,targetUsers:input.plan.targetUsers,hypothesis:input.plan.hypotheses.find(h=>h.id===scope.hypothesisId),market:scope.market,
    approvedMarkets:input.plan.markets,sourceIds:sorted(input.plan.sourceIds),assumptions:input.plan.assumptions,reviewProtocol:input.reviewProtocol||"legacy-v1",audiencePolicy:input.audiencePolicy,
    scopeReusePolicy:input.scopeReusePolicy,sufficiencyPolicy:input.sufficiencyPolicy,textPolicy:input.textPolicy,reviewFailurePolicy:input.reviewFailurePolicy,citationRolePolicy:input.citationRolePolicy,
    ...(input.counterevidencePolicy?{counterevidencePolicy:input.counterevidencePolicy}:{}),...(input.reportPresentationPolicy?{reportPresentationPolicy:input.reportPresentationPolicy}:{}),
    ...(input.statementSemanticPolicy?{statementSemanticPolicy:input.statementSemanticPolicy}:{}),...(input.reviewContractPolicy?{reviewContractPolicy:input.reviewContractPolicy}:{}),
    ...(input.qualificationDraftPolicy?{qualificationDraftPolicy:input.qualificationDraftPolicy}:{}),
    evidence:sorted(evidence.map(record=>ids.get(record.id)!)),analysis:analysis.entries,claims:sorted(normalizedClaims),corrections:sorted(corrections.map(c=>remap(c,ids))),gaps:sorted(gaps),
    sourceStatuses:sorted(input.sourceStatuses||[]),technicalFailures:scope.technicalFailures,pendingReviews:scope.pendingReviews,withheldOpposition:scope.withheldOpposition}};
}
export function boundScopeDependency(input:BoundEvaluationInput,scope:BoundScope){const value=boundScopeDependencyInput(input,scope);return {analysisComplete:value.analysisComplete,dependencyHash:hash(value.dependencies)};}

/** Read-only unwrapping for diagnostics/coverage, never a new review/check. */
export function originalBoundReview(review:BoundStatementReview):BoundStatementReview{
  const seen=new Set<BoundStatementReview>();let current=review;while(current.reuse){if(seen.has(current)||seen.size>100)fail("BOUND_REUSE_REVIEW_CYCLE");seen.add(current);current=current.reuse.originalReview;}return current;
}
type Context=BoundReviewPolicy&{hypothesis:ResearchHypothesis;inputFingerprint?:string;selections?:BoundSelection[]};
export function assertCurrentBoundStatementReview(statement:BoundStatement,review:BoundStatementReview,context:Context){
  assertStatementQualifications(statement,context.statementSemanticPolicy);
  if(!review.reuse){assertBoundStatementReview(statement,review,context);return;}
  if(context.scopeReusePolicy!==BOUND_SCOPE_REUSE_POLICY)fail("BOUND_REUSE_POLICY_REQUIRED");
  const receipt=review.reuse,{receiptHash,...body}=receipt;
  if(receipt.protocol!=="confirmed-scope-review-reuse-v1"||receiptHash!==hash(body)||receipt.originalReview.reuse)fail("BOUND_REUSE_RECEIPT_INVALID");
  assertBoundStatementReview(receipt.originalStatement,receipt.originalReview,context);
  const original=receipt.originalStatement,oldReview=receipt.originalReview;
  if(hash(statement.qualifications||null)!==hash(remapQualifications(original,statement.bindings)||null))fail("BOUND_REUSE_QUALIFICATION_CHANGED");
  if(original.hypothesisId!==statement.hypothesisId||boundMarketKey(original.market)!==boundMarketKey(statement.market)||original.text!==statement.text||original.kind!==statement.kind||original.role!==statement.role||
    review.status!==oldReview.status||review.reason!==oldReview.reason||hash(review.limitations)!==hash(oldReview.limitations)||
    Object.entries(boundStatementReviewIdentity(statement)).some(([k,v])=>review[k as keyof BoundStatementReview]!==v))fail("BOUND_REUSE_STATEMENT_CHANGED");
  if(receipt.selectionMapping.length!==original.bindings.length||new Set(receipt.selectionMapping.map(m=>m.from)).size!==original.bindings.length||new Set(receipt.selectionMapping.map(m=>m.to)).size!==original.bindings.length||statement.bindings.length!==original.bindings.length)fail("BOUND_REUSE_BINDING_MAP");
  for(const [i,b]of original.bindings.entries()){
    const mapped=receipt.selectionMapping.find(m=>m.from===b.ref),next=statement.bindings[i];
    if(!mapped||mapped.to!==next.ref||statement.selectionRefs[i]!==next.ref||selectionIdentity(b)!==selectionIdentity(next))fail("BOUND_REUSE_ORIGINAL_CHANGED");
  }
}
export function assertScopeReceipts(work:Pick<BoundEvaluationWork,"scopes"|"scopeReceipts"|"scopeReusePolicy"|"statements"|"reviews">,plan:ResearchPlan){
  if(work.scopeReusePolicy===undefined){if(work.scopeReceipts||work.reviews.some(r=>r.reuse))fail("BOUND_REUSE_UNMARKED_RECORD");return;}
  if(work.scopeReusePolicy!==BOUND_SCOPE_REUSE_POLICY||!work.scopeReceipts||work.scopeReceipts.length!==work.scopes.length||new Set(work.scopeReceipts.map(r=>r.scopeId)).size!==work.scopes.length)fail("BOUND_REUSE_SCOPE_COVERAGE");
  const receipts=work.scopeReceipts||fail("BOUND_REUSE_SCOPE_COVERAGE");
  for(const scope of work.scopes){const receipt=receipts.find(r=>r.scopeId===scope.id)||fail("BOUND_REUSE_SCOPE_IDENTITY");if(receipt.protocol!==BOUND_SCOPE_REUSE_POLICY||!receipt.ownerId||!receipt.runId||!Number.isSafeInteger(receipt.revision)||receipt.revision<1||!/^[a-f0-9]{64}$/.test(receipt.dependencyHash)||!plan.hypotheses.some(h=>h.id===scope.hypothesisId)||receipts.some(r=>r.ownerId!==receipt.ownerId||r.runId!==receipt.runId||r.revision!==receipt.revision))fail("BOUND_REUSE_SCOPE_IDENTITY");
    if(receipt.reusedFrom){const base=receipt.reusedFrom;if(!receipt.analysisComplete||base.revision!==receipt.revision-1||base.dependencyHash!==receipt.dependencyHash||!base.snapshotId||![base.snapshotHash,base.compileHash].every(h=>/^[a-f0-9]{64}$/.test(h)))fail("BOUND_REUSE_PARENT_IDENTITY");}
    for(const statement of work.statements.filter(s=>s.hypothesisId===scope.hypothesisId&&boundMarketKey(s.market)===boundMarketKey(scope.market))){const review=work.reviews.find(r=>r.statementId===statement.id);if(receipt.reusedFrom){if(!review?.reuse||review.reuse.scopeDependencyHash!==receipt.dependencyHash||hash(review.reuse.source)!==hash({...receipt.reusedFrom,dependencyHash:undefined}))fail("BOUND_REUSE_REVIEW_SCOPE");}else if(review?.reuse)fail("BOUND_REUSE_UNREGISTERED_REVIEW");}
  }
}

/** Only this deterministic path creates mapping receipts. No model or DB IO. */
export function applyConfirmedScopeReuse(input:BoundEvaluationInput,work:BoundEvaluationWork):BoundEvaluationWork{
  if(!input.scopeReusePolicy)return work;
  if(input.scopeReusePolicy!==BOUND_SCOPE_REUSE_POLICY)fail("BOUND_REUSE_POLICY_INVALID");
  work.scopeReusePolicy=input.scopeReusePolicy;
  const context=scopeDependencyContext(input,work.scopes);
  work.scopeReceipts=work.scopes.map(scope=>{
    const value=scopeDependencyInput(input,scope,context);
    return {protocol:BOUND_SCOPE_REUSE_POLICY,scopeId:scope.id,analysisComplete:value.analysisComplete,dependencyHash:hash(value.dependencies),ownerId:input.userId,runId:input.reviewScope.runId,revision:input.reviewScope.revision};
  });
  const base=input.reuseParent;if(!base)return work;
  if(base.ownerId!==input.userId||base.runId!==input.reviewScope.runId||base.revision+1!==input.reviewScope.revision||!base.snapshotId||!/^[a-f0-9]{64}$/.test(base.snapshotHash))fail("BOUND_REUSE_PARENT_SCOPE");
  assertBoundEvaluation(base.evaluation,base.plan,base.evidence);
  const seal=base.evaluation.boundEvaluation;
  if(seal.scopeReusePolicy!==input.scopeReusePolicy||seal.reviewProtocol!==work.reviewProtocol||seal.audiencePolicy!==work.audiencePolicy||seal.sufficiencyPolicy!==work.sufficiencyPolicy||seal.textPolicy!==work.textPolicy||seal.reviewFailurePolicy!==work.reviewFailurePolicy||seal.citationRolePolicy!==work.citationRolePolicy||seal.counterevidencePolicy!==work.counterevidencePolicy||seal.reportPresentationPolicy!==work.reportPresentationPolicy||seal.statementSemanticPolicy!==work.statementSemanticPolicy||seal.reviewContractPolicy!==work.reviewContractPolicy||seal.qualificationDraftPolicy!==work.qualificationDraftPolicy)return work;
  assertScopeReceipts(seal,base.plan);
  const mapping=new Map(base.evidenceIdMap.map(m=>[m.from,m.to]));
  if(mapping.size!==base.evidenceIdMap.length||new Set(mapping.values()).size!==mapping.size||base.evidence.some(e=>!mapping.has(e.id)))fail("BOUND_REUSE_EVIDENCE_MAP");
  for(const scope of work.scopes){
    const receipt=work.scopeReceipts.find(r=>r.scopeId===scope.id)!,parentScope=seal.scopes.find(s=>s.hypothesisId===scope.hypothesisId&&boundMarketKey(s.market)===boundMarketKey(scope.market));
    const prior=seal.scopeReceipts!.find(r=>r.scopeId===parentScope?.id);
    if(input.dirtyHypothesisIds?.includes(scope.hypothesisId)||!receipt.analysisComplete||!prior?.analysisComplete||prior.ownerId!==input.userId||prior.runId!==base.runId||prior.revision!==base.revision||prior.dependencyHash!==receipt.dependencyHash||scope.pendingReviews||scope.technicalFailures||scope.withheldOpposition)continue;
    const oldSelections=seal.selections.filter(s=>parentScope!.selectionRefs.includes(s.ref)),currentSelections=work.selections.filter(s=>scope.selectionRefs.includes(s.ref)),refs=new Map<string,BoundSelection>();
    for(const old of oldSelections){const matches=currentSelections.filter(s=>s.evidenceId===mapping.get(old.evidenceId)&&selectionIdentity(s)===selectionIdentity(old));if(matches.length===1)refs.set(old.ref,matches[0]);}
    if(refs.size!==oldSelections.length||new Set([...refs.values()].map(s=>s.ref)).size!==currentSelections.length)continue;
    const oldStatements=seal.statements.filter(s=>s.hypothesisId===scope.hypothesisId&&boundMarketKey(s.market)===boundMarketKey(scope.market));
    const assessment=seal.scopeAssessments.find(a=>a.scopeId===parentScope!.id),gapReview=seal.gapReviews.find(a=>a.scopeId===parentScope!.id);
    if(!assessment||!gapReview||oldStatements.some(s=>seal.reviews.find(r=>r.statementId===s.id)?.status==="failed"))continue;
    const source={snapshotId:base.snapshotId,snapshotHash:base.snapshotHash,revision:base.revision,compileHash:seal.compileHash,scopeId:parentScope!.id},statementIds=new Map<string,string>();
    for(const old of oldStatements){
      const oldReview=seal.reviews.find(r=>r.statementId===old.id)!;assertCurrentBoundStatementReview(old,oldReview,{...seal,hypothesis:input.plan.hypotheses.find(h=>h.id===scope.hypothesisId)!});
      const bindings=old.bindings.map(b=>refs.get(b.ref)!);if(bindings.some(b=>!b))fail("BOUND_REUSE_STATEMENT_REFERENCE");
      const next={...old,id:`br-${hash([input.reviewScope,source,old.id]).slice(0,32)}`,bindings,selectionRefs:bindings.map(b=>b.ref),...(old.qualifications?{qualifications:remapQualifications(old,bindings)}:{})};statementIds.set(old.id,next.id);
      const originalStatement=oldReview.reuse?.originalStatement||old,originalReview=originalBoundReview(oldReview);
      const selectionMapping=originalStatement.bindings.map((b,i)=>({from:b.ref,to:bindings[i].ref}));
      const body:Omit<BoundReviewReuse,"receiptHash">={protocol:"confirmed-scope-review-reuse-v1",scopeDependencyHash:receipt.dependencyHash,source,originalStatement,originalReview,selectionMapping};
      const review:BoundStatementReview={...boundStatementReviewIdentity(next),status:originalReview.status,reason:originalReview.reason,limitations:originalReview.limitations,reuse:{...body,receiptHash:hash(body)}};
      assertCurrentBoundStatementReview(next,review,{...work,hypothesis:input.plan.hypotheses.find(h=>h.id===scope.hypothesisId)!});work.statements.push(next);work.reviews.push(review);
    }
    const ids=(values:string[])=>values.map(id=>statementIds.get(id)||fail("BOUND_REUSE_ASSESSMENT_REFERENCE"));
    work.scopeAssessments.push({...assessment,scopeId:scope.id,statementIds:ids(assessment.statementIds),gaps:assessment.gaps.map(g=>({...g,statementIds:ids(g.statementIds)}))});
    work.gapReviews.push({...gapReview,scopeId:scope.id});
    receipt.reusedFrom={...source,dependencyHash:prior.dependencyHash};
    for(const task of work.tasks)if(task.scopeId===scope.id)task.status="completed";
  }
  work.stage=work.tasks.find(t=>t.status==="pending")?.kind||"completed";
  assertScopeReceipts(work,input.plan);return work;
}
