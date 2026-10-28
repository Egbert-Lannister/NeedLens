import { fenced } from "./persistence";
export { fenced } from "./persistence";
import { authorizedEvidence } from "./evidence-authorization";
import { z } from "zod";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import type { Prisma, ValidationRun } from "@prisma/client";
import { withCredentialUser } from "@/lib/credential-context";
import { maintainRunLease, releaseRunLease, tryAcquireRunLease } from "@/lib/agent/lease";
import { assertSafePublicHttpUrl } from "@/lib/discovery/url-safety";
import { deepSourceCatalog as sourceCatalog, collectDeepPage, getDeepSourceReadiness, type DeepCollectionResult } from "../deep-connectors";
import { retireChangedContent } from "./content";
import { assertRequestVersion, requestLeaseTimestamp } from "./request";
import { planResearch, planSchema, marketSchema, researchTaskKey, validateResearchTasks, initialGaps } from "./planning";
import { stablePlanningModelInput } from "./planning-input";
import { initialMarkets } from "../markets";
import { usageDisclosure } from "../usage-disclosure";
import { invokeResearchNode, researchGraphCommand, type ResearchNode } from "../graph";
import { evaluateResearch, replanResearch } from "./evaluation";
import { prepareBoundEvaluation, nextBoundEvaluation, assertBoundEvaluation } from "./bound-evaluation";
import { BOUND_EVALUATION_PROTOCOL, BOUND_SCOPE_REUSE_POLICY, BOUND_SUFFICIENCY_POLICY, BOUND_STATEMENT_SEMANTIC_POLICY, BOUND_REVIEW_CONTRACT_POLICY, BOUND_QUALIFICATION_DRAFT_POLICY, type BoundEvaluationWork, type BoundReuseParent } from "./bound-evaluation-types";
import { RESEARCH_EXECUTION_POLICIES, RESEARCH_EXECUTION_POLICY_BUNDLE, assertExecutionPolicyBundle, hasCurrentExecutionPolicy, type ResearchExecutionPolicyBundle } from "./execution-policy";
import { withResearchTextPolicy, type ResearchTextPolicy } from "../text-contract";
import { boundHash, boundInputFingerprint } from "./bound-evaluation-identity";
import { generateResearchArtifacts } from "./artifacts";
import { generateDecisionBrief, assertDecisionBrief, renderDecisionBrief, DECISION_BRIEF_SYNTHESIS_REVISION } from "./decision-brief";
import { buildCollectionDisclosure } from "./collection-disclosure";
import { withResearchUsage, withResearchModelGuard, withResearchResponseAudit, type ResearchResponseAudit } from "../model";
import { MODEL_RECOVERY_PROTOCOL, withResearchModelRecovery, researchLogicalTaskKey, pendingUnknownModelAttemptIds, timeResearchTransactionPhase } from "../model-recovery";
import { readRecoveryUsage, recoveryUsageDisclosure } from "../model-recovery-usage";
import { stableRecoveryRows, stableRecoverySet, stableRecoveryCapabilities } from "./recovery-read-boundary";
import {INFLIGHT_WORK_PROTOCOL,assertInflightOwner,inflightContextHash,inflightWorkSchema,type InflightWork,type InflightWorkKind,type InflightWorkSource} from "./inflight-work";
import { boundStepAudit } from "./bound-step-audit";
import { boundAuditSourceReferences, captureStepAuditSources, type StepAuditInputSource } from "./step-audit-sources";
import { ResearchContentError } from "./content-failure";
import { readEvidence, evidenceIdentity } from "../evidence";
import { evidenceContentHash, MemoryError } from "../memory/policy";
import { extractClaims, validateClaims, mergeClaim, factInformationUnits, claimStorageKey, hasCurrentClaimIdentity, eligiblePriorClaims } from "./claims";
import { selectAnalysisBatch, prepareAnalysisChunks, registerAnalysis, stripAnalysisMetadata, extendCollectionPurposes, type AnalysisWork } from "./analysis-scope";
import { type ScopeBatchPolicy } from "./scope-batching";
import { advanceInformationProgress, createInformationProgress, informationProgressResetAudit, type InformationProgress } from "./information-progress";
import { reviewClaimBatch, reviewedFactualClaims, selectSemanticReviewBatch } from "./semantic-review";
import { PROPOSITION_AUDIENCE_ROLE_POLICY } from "./audience-policy";
import { reviewQuoteFidelityBatch, selectQuoteFidelityBatch } from "./quote-fidelity";
import { fidelityBinding } from "./quote-fidelity-policy";
import { evaluationInformationKeys } from "./information-gain";
import { saveDocumentVersion, saveConfirmedConclusion } from "../memory/store";
import { queryMemory, getConfirmedPreferences, assertMemoryVersionAccess } from "../memory/query";
import { isExcluded, type ResearchClaim, type ResearchGap, type CorrectionItem } from "./types";
import { draftExperiments, type ExperimentCard } from "./experiments";
import type { ClarificationQuestion, ConnectorResult, EvidenceInput, EvidenceRecord, MarketScope, ResearchArtifacts, ResearchEvaluation, ResearchPlan, ResearchRunView, ResearchTaskSpec, SourceStatus } from "../types";

import { ResearchError } from "../controller";
export { ResearchError } from "../controller";
type State = {
  revision: number; inputKind: "idea" | "question"; markets: MarketScope[]; sourceIds: string[];
  answers: Record<string, string>; messages: Array<{role: string; content: string}>;
  questions: ClarificationQuestion[]; planVersion: number; round: number;
  noProgressRounds: number; lastEvidenceCount: number; stopReason: string | null;
  sourceStatuses: SourceStatus[]; artifactMode?: "report" | "mvp" | "experiment";
  resumeStage?: string; snapshotId?: string; informationKeys?: string[]; dirtyHypothesisIds?: string[];
  corrections?: CorrectionItem[]; baseEvaluation?: ResearchEvaluation; purged?:boolean;
  informationProgress?:InformationProgress;
  evaluationProtocol?: typeof BOUND_EVALUATION_PROTOCOL;
  /** Server-owned new-run policy; absence preserves archived phase-one semantics. */
  audiencePolicy?: typeof PROPOSITION_AUDIENCE_ROLE_POLICY;
  boundReviewProtocol?: "locator-v2" | "legacy-v1";
  scopeReusePolicy?: typeof BOUND_SCOPE_REUSE_POLICY;
  sufficiencyPolicy?: typeof BOUND_SUFFICIENCY_POLICY;
  textPolicy?: ResearchTextPolicy;
  reviewFailurePolicy?: "isolated-check-failures-v1";
  citationRolePolicy?: "statement-quote-role-v1";
  scopeBatchPolicy?: ScopeBatchPolicy;
  counterevidencePolicy?: "visible-omission-witness-v1";
  statementSemanticPolicy?: typeof BOUND_STATEMENT_SEMANTIC_POLICY;
  reviewContractPolicy?: typeof BOUND_REVIEW_CONTRACT_POLICY;
  qualificationDraftPolicy?: typeof BOUND_QUALIFICATION_DRAFT_POLICY;
  executionPolicyBundle?: ResearchExecutionPolicyBundle;
  reportPresentationPolicy?: "separate-audit-v1";
  modelRecoveryPolicy?: typeof MODEL_RECOVERY_PROTOCOL;
  /** Opt-in input contract for new runs; old checkpoints retain their planner input. */
  decisionBriefPolicy?: "decision-brief-v1";
  allowedUnknownAttemptIds?: string[];
  inflightWork?: InflightWork;
  scopeReuseParent?: {snapshotId:string;snapshotHash:string;revision:number;evidenceIdMap:Array<{from:string;to:string}>};
  evaluationWork?: BoundEvaluationWork;
  contentBlock?:{stage:string;code:string};
};
export function stateOf(run: ValidationRun): State { return JSON.parse(run.researchState) as State; }
const projectInclude = { project: true } as const;
type Run = Prisma.ValidationRunGetPayload<{include: typeof projectInclude}>;
const ALL_MUTABLE = ["pending", "running", "failed", "paused", "clarifying", "awaiting_plan", "awaiting_approval", "completed"];

type StepAuditContext={inputs:StepAuditInputSource[];before?:BoundEvaluationWork;responses:ResearchResponseAudit[]};
function stepAuditOutput(state:State,audit:StepAuditContext,after=state.evaluationWork){
  return {revision:state.revision,round:state.round,...(state.evaluationProtocol===BOUND_EVALUATION_PROTOCOL?{evaluationAudit:boundStepAudit(audit.before,after,audit.responses)}:{})};
}
/** Authorize the same concrete output at checkpoint, completion and failure.
 * Unused excluded history is not a dependency; actual excluded inputs are. */
async function authorizeStepAudit(tx:Prisma.TransactionClient,run:Run,state:State,audit:StepAuditContext,output:ReturnType<typeof stepAuditOutput>,after=state.evaluationWork){
  const rows=readEvidence(await tx.researchEvidence.findMany({where:{runId:run.id,revision:state.revision}}));
  await authorizedEvidence(tx,run.project.userId,run.projectId,rows.filter(e=>!isExcluded(e)));
  const originals=new Map(rows.map(record=>[record.id,record]));
  let references:ReturnType<typeof boundAuditSourceReferences>;
  try{references=boundAuditSourceReferences(output.evaluationAudit,audit.before,after);}
  catch{throw new MemoryError("Audit source provenance is unavailable",403,"MEMORY_ACCESS_REVOKED");}
  const missingIds=[...new Set([...audit.inputs.map(source=>source.evidenceId),...references.map(source=>source.evidenceId)])].filter(id=>!originals.has(id));
  if(missingIds.length)for(const original of readEvidence(await tx.researchEvidence.findMany({where:{runId:run.id,id:{in:missingIds},run:{project:{userId:run.project.userId}}}})))originals.set(original.id,original);
  const needed=new Set<string>();
  for(const source of audit.inputs){
    const original=originals.get(source.evidenceId);
    if(!original||original.contentHash!==source.contentHash)throw new MemoryError("Audit input identity is no longer available",403,"MEMORY_ACCESS_REVOKED");
    // Exclusion/metadata replacement cannot erase an actual input dependency.
    if(source.memoryVersionId)await assertMemoryVersionAccess(tx,run.project.userId,run.projectId,source.memoryVersionId);
    needed.add(source.evidenceId);
  }
  for(const source of references){
    const original=originals.get(source.evidenceId);
    if(!original||(source.contentHash&&original.contentHash!==source.contentHash)||(source.quote&&!original.text.includes(source.quote)))throw new MemoryError("Audit binding identity is no longer available",403,"MEMORY_ACCESS_REVOKED");
    needed.add(source.evidenceId);
  }
  await authorizedEvidence(tx,run.project.userId,run.projectId,[...needed].map(id=>originals.get(id)!));
}

async function authorizedPreferences(tx:Prisma.TransactionClient,userId:string,projectId:string,preferences:Awaited<ReturnType<typeof getConfirmedPreferences>>) {
  if(!preferences.length)return;
  const member=await tx.researchGroupMembership.findFirst({where:{userId,projectId}});
  if(!member?.groupId)throw new MemoryError("Research preferences are no longer shared with this project",403,"MEMORY_ACCESS_REVOKED");
  const current=await tx.researchPreference.findMany({where:{userId,groupId:member.groupId,revokedAt:null,id:{in:preferences.map(p=>p.id)}}});
  if(preferences.some(p=>!current.some(c=>c.id===p.id&&c.revision===p.revision)))throw new MemoryError("Research preferences changed during planning. Retry with the current preferences.",409,"MEMORY_PREFERENCE_CHANGED");
}

async function modelCallAuthorized(run:Run,token:string,userId:string,memoryVersionIds:readonly string[],tx:Prisma.TransactionClient=prisma) {
  return timeResearchTransactionPhase("controller.authorize", async () => {
  assertExecutionPolicyBundle(stateOf(run));
  const current=await tx.validationRun.findFirst({where:{id:run.id,engineVersion:3,projectId:run.projectId,project:{userId},leaseToken:token,leaseUntil:{gt:new Date()},status:{notIn:["cancelled","paused"]}}});
  if(userId!==run.project.userId||!current||stateOf(current).revision!==stateOf(run).revision||["evaluationProtocol","audiencePolicy","boundReviewProtocol","textPolicy","scopeReusePolicy","sufficiencyPolicy","reviewFailurePolicy","citationRolePolicy","scopeBatchPolicy","counterevidencePolicy","statementSemanticPolicy","reviewContractPolicy","qualificationDraftPolicy","executionPolicyBundle","reportPresentationPolicy","modelRecoveryPolicy"].some(k=>stateOf(current)[k as keyof State]!==stateOf(run)[k as keyof State]))throw new ResearchError("Research stopped, changed, or lost its lease. No further model request was sent.","STALE_EXECUTION");
  const rows=await tx.researchEvidence.findMany({where:{runId:run.id,revision:stateOf(current).revision}});
  await authorizedEvidence(tx,userId,run.projectId,readEvidence(rows).filter(e=>!isExcluded(e)));
  for(const versionId of new Set(memoryVersionIds))await assertMemoryVersionAccess(tx,userId,run.projectId,versionId);
  // This guard is read-only: it must not perturb the UI's updatedAt compare-and-swap.
  if(!await tx.validationRun.findFirst({where:{id:run.id,leaseToken:token,leaseUntil:{gt:new Date()},status:{notIn:["cancelled","paused"]}},select:{id:true}}))throw new ResearchError("Research stopped or lost its lease. No further model request was sent.","STALE_EXECUTION");
  });
}

export async function locked<T>(runId: string, fn: (run: Run, token: string) => Promise<T>): Promise<T> {
  const token = await tryAcquireRunLease(runId, undefined, ALL_MUTABLE, requestLeaseTimestamp());
  if (!token) {
    const latest=await prisma.validationRun.findUniqueOrThrow({where:{id:runId}});
    if(requestLeaseTimestamp()&&latest.updatedAt.getTime()!==requestLeaseTimestamp()!.getTime()&&(!latest.leaseUntil||latest.leaseUntil.getTime()<=Date.now()))throw new ResearchError("Research advanced in another tab. Refresh before continuing.","STALE_RESEARCH");
    throw new ResearchError("Another request currently holds this research lease.", "LEASE_BUSY");
  }
  const stop = maintainRunLease(runId, token);
  try {
    const run = await prisma.validationRun.findUniqueOrThrow({ where: { id: runId }, include: projectInclude });
    if (run.engineVersion !== 3) throw new ResearchError("This operation requires research engine v3.");
    assertRequestVersion(run,run.project.userId,true);
    return await withResearchTextPolicy(stateOf(run).textPolicy,()=>withCredentialUser(run.project.userId, () => withResearchUsage(run.id, stateOf(run).revision, () => withResearchModelGuard(context=>modelCallAuthorized(run,token,context.userId,context.memoryVersionIds,context.tx),()=>fn(run, token)))));
  } finally { stop(); await releaseRunLease(runId, token, false); }
}

/** Task identity is stable across leases/processes, but not across changed
 * semantic inputs. Neither Step sequence nor request idempotency keys belong here. */
function recoverableModelTask<T>(run:Run,token:string,state:State,kind:string,identity:unknown,operation:()=>Promise<T>):Promise<T>{
  if(state.modelRecoveryPolicy!==MODEL_RECOVERY_PROTOCOL)return operation();
  const logicalTaskKey=recoverableTaskKey(state,kind,identity);
  if(state.inflightWork){
    assertInflightOwner(state.inflightWork,run.project.userId,run.id,state.revision);
    const keys=kind==="analysis"?identity:Array.isArray(identity)?identity.map(unit=>JSON.stringify(unit)):null;
    if(state.inflightWork.status!=="ready"||state.inflightWork.kind!==kind||state.inflightWork.logicalTaskKey!==logicalTaskKey||JSON.stringify(state.inflightWork.taskKeys)!==JSON.stringify(keys))throw new ResearchError("The exact inherited work must finish under its registered quota before another task can start.","INFLIGHT_WORK_NOT_READY_OR_CHANGED");
  }
  return withResearchModelRecovery({ownerId:run.project.userId,runId:run.id,revision:state.revision,leaseToken:token,logicalTaskKey,allowedUnknownAttemptIds:state.allowedUnknownAttemptIds||[]},operation);
}
export function recoverableTaskKey(state:Pick<State,"round"|"planVersion"|"scopeBatchPolicy"|"counterevidencePolicy"|"statementSemanticPolicy"|"reviewContractPolicy"|"qualificationDraftPolicy"|"reportPresentationPolicy"|"textPolicy">,kind:string,identity:unknown){
  return researchLogicalTaskKey(kind,{round:state.round,planVersion:state.planVersion,identity,
    policies:{scopeBatch:state.scopeBatchPolicy,counterevidence:state.counterevidencePolicy,...(kind==="bound_evaluation"&&state.statementSemanticPolicy?{statementSemantics:state.statementSemanticPolicy}:{}),...(kind==="bound_evaluation"&&state.reviewContractPolicy?{reviewContract:state.reviewContractPolicy}:{}),...(kind==="bound_evaluation"&&state.qualificationDraftPolicy?{qualificationDraft:state.qualificationDraftPolicy}:{}),report:state.reportPresentationPolicy,text:state.textPolicy}});
}
export function reviewRecoveryIdentity(kind:"semantic_review"|"quote_fidelity",units:ReturnType<typeof selectSemanticReviewBatch>){
  return units.map(unit=>[unit.claim.id,unit.citationIndex,kind==="quote_fidelity"?fidelityBinding(unit).fingerprint:unit.fingerprint]);
}

async function inflightInputs(tx:Prisma.TransactionClient,run:Run){
  const current=await tx.validationRun.findUniqueOrThrow({where:{id:run.id},include:projectInclude}),state=stateOf(current);
  if(current.project.userId!==run.project.userId||current.projectId!==run.projectId||current.engineVersion!==3)throw new ResearchError("Inherited work ownership changed.","STALE_EXECUTION");
  const planRow=await tx.researchPlan.findFirstOrThrow({where:{runId:run.id,revision:state.revision},orderBy:{version:"desc"}});
  if(!planRow.approvedAt||planRow.version!==state.planVersion)throw new ResearchError("Inherited work requires the approved plan.","STALE_EXECUTION");
  const plan=JSON.parse(planRow.data) as ResearchPlan,evidence=readEvidence(stableRecoveryRows(state,await tx.researchEvidence.findMany({where:{runId:run.id,revision:state.revision}}))).filter(e=>!isExcluded(e));
  await authorizedEvidence(tx,run.project.userId,run.projectId,evidence);
  const claims=stableRecoveryRows(state,await tx.researchClaimV3.findMany({where:{runId:run.id,revision:state.revision},orderBy:{createdAt:"asc"}})).filter(row=>hasCurrentClaimIdentity(JSON.parse(row.data))).map(row=>({...JSON.parse(row.data),id:row.id}) as ResearchClaim);
  const processedKeys=(await tx.researchProcessedEvidenceV3.findMany({where:{runId:run.id,revision:state.revision}})).map(row=>row.evidenceId);
  const contextSha256=inflightContextHash({ownerId:run.project.userId,runId:run.id,revision:state.revision,state,plan,evidence,claims,processedKeys});
  return {state,plan,evidence,claims,processedKeys,contextSha256};
}
async function assertCurrentInflightWork(tx:Prisma.TransactionClient,run:Run,state:State){
  if(!state.inflightWork)return;
  assertInflightOwner(state.inflightWork,run.project.userId,run.id,state.revision);
  const current=await inflightInputs(tx,run);
  if(JSON.stringify(current.state.inflightWork)!==JSON.stringify(state.inflightWork)||current.contextSha256!==state.inflightWork.contextSha256)throw new ResearchError("Inherited work inputs or approved policies changed; no replacement batch is authorized.","STALE_EXECUTION");
}
/** Internal reviewed importer only, not an HTTP resume parameter. The caller
 * must first reconstruct the frozen source request and verify its sealed bytes. */
export async function registerInterruptedWork(runId:string,input:{kind:InflightWorkKind;taskKeys:string[];source:InflightWorkSource}){
  return locked(runId,async(run,token)=>fenced(runId,token,async tx=>{
    const i=await inflightInputs(tx,run);
    if(i.state.modelRecoveryPolicy!==MODEL_RECOVERY_PROTOCOL||run.currentStage!=="analyzing")throw new ResearchError("Inherited work registration is unavailable.","INFLIGHT_WORK_REGISTRATION_CONFLICT");
    const work=inflightWorkSchema.parse({protocol:INFLIGHT_WORK_PROTOCOL,ownerId:run.project.userId,runId,revision:i.state.revision,...input,contextSha256:i.contextSha256,registeredAt:new Date().toISOString(),status:"registered"});
    if(i.state.inflightWork){
      const previous=inflightWorkSchema.parse(i.state.inflightWork);
      if(previous.ownerId===work.ownerId&&previous.runId===work.runId&&previous.revision===work.revision&&previous.kind===work.kind&&previous.contextSha256===work.contextSha256&&JSON.stringify(previous.taskKeys)===JSON.stringify(work.taskKeys)&&boundHash(previous.source)===boundHash(work.source))return previous;
      throw new ResearchError("An incompatible inherited work registration already exists.","INFLIGHT_WORK_REGISTRATION_CONFLICT");
    }
    const transitionKey=createHash("sha256").update(JSON.stringify([work.source.sourceManifestSha256,work.source.sourceExecution,work.source.sourceCallNumber])).digest("hex");
    if(await tx.researchMemoryOperation.findFirst({where:{userId:work.ownerId,scope:`research-model-transition:v1:${runId}:${work.revision}`,key:transitionKey}}))throw new ResearchError("This inherited source call was already consumed.","INFLIGHT_WORK_ALREADY_CONSUMED");
    const state={...i.state,inflightWork:work};
    const analysis=selectAnalysisBatch(analysisInput(run,state,i.plan,i.evidence,i.processedKeys));
    const reviewInput={plan:i.plan,evidence:i.evidence,claims:i.claims,corrections:state.corrections,reviewScope:{runId,revision:state.revision},audiencePolicy:state.audiencePolicy,textPolicy:state.textPolicy,reviewFailurePolicy:state.reviewFailurePolicy,scopeBatchPolicy:state.scopeBatchPolicy,inflightWork:work};
    const selected=input.kind==="analysis"?analysis.map(w=>w.key):reviewRecoveryIdentity(input.kind,input.kind==="semantic_review"?selectSemanticReviewBatch(reviewInput):selectQuoteFidelityBatch(reviewInput)).map(u=>JSON.stringify(u));
    if(JSON.stringify(selected)!==JSON.stringify(work.taskKeys))throw new ResearchError("Inherited work is no longer pending.","INFLIGHT_WORK_REGISTRATION_CHANGED");
    await tx.validationRun.update({where:{id:runId},data:{researchState:JSON.stringify(state)}});
    await tx.researchMemoryAudit.create({data:{userId:run.project.userId,action:"research_inflight_work_registered",targetId:runId,data:JSON.stringify(work)}});
    return work;
  }));
}
async function completeInflightWork(tx:Prisma.TransactionClient,run:Run,state:State,kind:InflightWorkKind,taskKeys:string[]){
  if(!state.inflightWork)return;
  const work=state.inflightWork;
  if(work.status!=="ready"||work.kind!==kind||JSON.stringify(work.taskKeys)!==JSON.stringify(taskKeys))throw new ResearchError("Inherited business commit changed its registered units.","STALE_EXECUTION");
  const current=await tx.validationRun.findUniqueOrThrow({where:{id:run.id}}),fresh=stateOf(current);
  if(JSON.stringify(fresh.inflightWork)!==JSON.stringify(work))throw new ResearchError("Inherited registration changed before commit.","STALE_EXECUTION");
  delete fresh.inflightWork;
  await tx.validationRun.update({where:{id:run.id},data:{researchState:JSON.stringify(fresh)}});
  await tx.researchMemoryAudit.create({data:{userId:run.project.userId,action:"research_inflight_work_committed",targetId:run.id,data:JSON.stringify({protocol:INFLIGHT_WORK_PROTOCOL,revision:state.revision,kind,taskKeys,mappingSha256:work.mappingSha256,originalOutcome:"unknown",quotaHistoryPreserved:true})}});
}

async function storeEvidence(tx:Prisma.TransactionClient,runId:string,revision:number,inputs:EvidenceInput[],hypothesisIds:string[]) {
  const run=await tx.validationRun.findUniqueOrThrow({where:{id:runId},include:projectInclude});
  for(const input of inputs.filter(e=>e.text.trim())){
    const evidence=stripAnalysisMetadata(input);
    const identity=evidenceIdentity(evidence);
    identity.dedupeKey=createHash("sha256").update(identity.dedupeKey+evidenceContentHash(evidence)).digest("hex");
    const key={runId,revision,dedupeKey:identity.dedupeKey};
    const existing=await tx.researchEvidence.findUnique({where:{runId_revision_dedupeKey:key}});
    const linked=[...new Set([...(existing?JSON.parse(existing.hypothesisIds) as string[]:[]),...hypothesisIds])];
    const updated=existing?extendCollectionPurposes(readEvidence([existing])[0],hypothesisIds):undefined;
    const row=await tx.researchEvidence.upsert({where:{runId_revision_dedupeKey:key},create:{...key,...identity,sourceId:evidence.sourceId,kind:evidence.kind,url:evidence.url,data:JSON.stringify(evidence),hypothesisIds:JSON.stringify(linked)},update:{hypothesisIds:JSON.stringify(linked),...(updated?{data:JSON.stringify({...JSON.parse(existing!.data),metadata:updated.metadata})}:{})}});
    await saveDocumentVersion(tx,{userId:run.project.userId,projectId:run.projectId,evidence,evidenceId:row.id});
  }
}

async function enqueue(tx: Prisma.TransactionClient, runId: string, state: State, plan: ResearchPlan, tasks: ResearchTaskSpec[]) {
  const valid = validateResearchTasks(tasks, plan);
  let added = 0;
  for (const spec of valid) {
    if (spec.url) assertSafePublicHttpUrl(spec.url);
    if (!sourceCatalog().some(s => s.id === spec.sourceId)) throw new ResearchError(`Unknown source: ${spec.sourceId}`, "INVALID_PLAN", 400);
    const key = { runId, revision: state.revision, taskKey: researchTaskKey(spec) };
    const existing = await tx.researchTask.findUnique({ where: { runId_revision_taskKey: key } });
    if (existing) {
      const oldSpec = JSON.parse(existing.spec) as ResearchTaskSpec;
      const hypothesisIds = [...new Set([...oldSpec.hypothesisIds, ...spec.hypothesisIds])];
      await tx.researchTask.update({ where: { id: existing.id }, data: { spec: JSON.stringify({ ...oldSpec, hypothesisIds }) } });
      if (existing.result) await storeEvidence(tx, runId, state.revision, resultEvidence(JSON.parse(existing.result)), hypothesisIds);
      continue;
    }
    await tx.researchTask.create({ data: { ...key, spec: JSON.stringify(spec), round: state.round } });
    added++;
  }
  return added;
}

function resultEvidence(result: ConnectorResult): EvidenceInput[] {
  return [...(result.evidence || []), ...(result.candidates || []).filter(candidate=>candidate.snippet).map(candidate => ({ sourceId: candidate.sourceId, url: candidate.url, title: candidate.title, text: candidate.snippet!, kind: "search_snippet" as const, retrievedAt: new Date().toISOString(), language: candidate.language, market: candidate.region, method: candidate.discoveryMethod, completeness: "snippet" as const, metadata: { languageVerified: false, marketVerified: false } }))];
}

export async function createResearchRun(input: { projectId: string; objective: string; inputKind?: string; markets?: unknown; sourceIds?: string[]; originRunId?:string; ownerId?:string; idempotencyKey?:string }) {
  const markets = input.markets === undefined ? initialMarkets(input.objective) : z.array(marketSchema).min(1).parse(input.markets);
  const available = sourceCatalog().map(s => s.id);
  const sourceIds = input.sourceIds?.length ? [...new Set(input.sourceIds)] : available;
  if (sourceIds.some(id => !available.includes(id))) throw new ResearchError("Unknown research source", "INVALID_SOURCE", 400);
  if (!input.objective.trim()) throw new ResearchError("A product idea or research question is required.", "INVALID_INPUT", 400);
  const state: State = {
    revision: 1, inputKind: input.inputKind === "question" ? "question" : "idea", markets, sourceIds,
    answers: {}, messages: [{ role: "user", content: input.objective }], questions: [],
    planVersion: 0, round: 1, noProgressRounds: 0, lastEvidenceCount: 0, stopReason: null, sourceStatuses: [],
    informationProgress:createInformationProgress(),informationKeys:[],
    ...RESEARCH_EXECUTION_POLICIES,allowedUnknownAttemptIds:[],decisionBriefPolicy:"decision-brief-v1",
  };
  assertExecutionPolicyBundle(state);
  const run = await prisma.$transaction(async tx => {
    const project=await tx.project.findUniqueOrThrow({where:{id:input.projectId}});
    if(input.ownerId&&project.userId!==input.ownerId)throw new ResearchError("Not found","NOT_FOUND",404);
    const operationScope=`research-create:${input.projectId}`;
    const requestHash=createHash("sha256").update(JSON.stringify([input.objective,input.originRunId||null,input.markets,input.sourceIds,input.inputKind])).digest("hex");
    if(input.idempotencyKey){const prior=await tx.researchMemoryOperation.findUnique({where:{userId_scope_key:{userId:project.userId,scope:operationScope,key:input.idempotencyKey}}});if(prior){const saved=JSON.parse(prior.result);if(prior.requestHash!==requestHash)throw new ResearchError("Idempotency key conflicts","IDEMPOTENCY_CONFLICT");return tx.validationRun.findUniqueOrThrow({where:{id:saved.runId}});}}
    const origin=input.originRunId?await tx.validationRun.findFirst({where:{id:input.originRunId,projectId:input.projectId},include:{researchSnapshots:{orderBy:{revision:"desc"},take:1}}}):null;
    if(input.originRunId&&!origin)throw new ResearchError("Original research not found","NOT_FOUND",404);
    const active = await tx.validationRun.findFirst({ where: { projectId: input.projectId, engineVersion: 3, status: { notIn: ["completed", "cancelled"] } } });
    if (active) throw new ResearchError(`An unfinished run already exists: ${active.id}`, "ACTIVE_RUN");
    const created=await tx.validationRun.create({ data: {
      projectId: input.projectId, objective: input.objective.trim(), engineVersion: 3,
      serverAdvance: false, status: "running", currentStage: "planning", researchState: JSON.stringify(state),
    } });
    await tx.researchRevisionV3.create({data:{runId:created.id,revision:1,kind:origin?"engine_upgrade":"initial",baseSnapshotId:origin?.researchSnapshots[0]?.id,data:JSON.stringify({originRunId:origin?.id,originEngine:origin?.engineVersion,baseline:origin?"Original run preserved; conclusions must be re-evaluated":"new research"})}});
    if(origin?.researchSnapshots[0]){const evidence=JSON.parse(origin.researchSnapshots[0].evidence) as EvidenceInput[];await storeEvidence(tx,created.id,1,evidence,[]);}
    if(input.idempotencyKey)await tx.researchMemoryOperation.create({data:{userId:project.userId,scope:operationScope,key:input.idempotencyKey,requestHash,result:JSON.stringify({runId:created.id})}});
    return created;
  });
  return getResearchRun(run.id);
}

export async function getResearchRun(runId: string): Promise<ResearchRunView> {
  const run = await prisma.validationRun.findUniqueOrThrow({ where: { id: runId } });
  const state = stateOf(run);
  const scope = { runId, revision: state.revision };
  const [planRow, tasks, evidenceRows, evaluationRow, snapshot, history, usageRead] = await Promise.all([
    prisma.researchPlan.findFirst({ where: scope, orderBy: { version: "desc" } }),
    prisma.researchTask.findMany({ where: scope, orderBy: { createdAt: "asc" } }),
    prisma.researchEvidence.findMany({ where: scope, orderBy: { createdAt: "asc" } }),
    prisma.researchEvaluation.findFirst({ where: scope, orderBy: { round: "desc" } }),
    prisma.researchSnapshot.findUnique({ where: { runId_revision: scope } }),
    prisma.researchSnapshot.findMany({ where: { runId }, orderBy: { revision: "desc" } }),
    state.modelRecoveryPolicy === MODEL_RECOVERY_PROTOCOL
      ? prisma.project.findUniqueOrThrow({ where: { id: run.projectId }, select: { userId: true } }).then(project => readRecoveryUsage(prisma, project.userId, runId))
      : prisma.researchUsage.findMany({ where: { runId } }).then(usageRows => ({ usageRows, ledger: undefined })),
  ]);
  const usage = usageRead.usageRows;
  const unpricedCalls = usage.filter(u => u.estimatedCostUsd === null).length;
  const tokenDisclosure = usageDisclosure(usage);
  const currentEvidence=state.purged?[]:readEvidence(evidenceRows);
  const currentEvaluation:ResearchEvaluation|null=!state.purged&&evaluationRow?JSON.parse(evaluationRow.data):null;
  let currentArtifacts:ResearchArtifacts|null=state.purged?null:snapshot?.artifacts?JSON.parse(snapshot.artifacts):snapshot?{report:snapshot.report,actionPlan:""}:null;
  if(currentArtifacts?.decisionBrief){
    try {
      if(!planRow||!currentEvaluation)throw Error("DECISION_BRIEF_INPUT_UNAVAILABLE");
      // Validation uses the same stable source ordering as the sealed evaluation.
      assertDecisionBrief(currentArtifacts.decisionBrief,JSON.parse(planRow.data),currentEvaluation,readEvidence(stableRecoveryRows(state,evidenceRows)).filter(e=>!isExcluded(e)));
    }catch{
      // Do not silently regenerate or mutate a historical snapshot on a read.
      const {decisionBrief:withheld,decisionBriefMarkdown:withheldMarkdown,...remaining}=currentArtifacts;void withheld;void withheldMarkdown;currentArtifacts=remaining;
    }
  }
  return {
    id: run.id, project_id: run.projectId, engine_version: 3, objective: run.objective,
    status: run.status, current_stage: run.currentStage, approval_status: run.approvalStatus,
    server_advance: false, error: run.error, created_at: run.createdAt.toISOString(), updated_at: run.updatedAt.toISOString(),
    research: {
      revision: state.revision, inputKind: state.inputKind, questions: state.questions, answers: state.answers, messages: state.messages,
      plan: planRow ? JSON.parse(planRow.data) : null, planVersion: planRow?.version || 0, planApproved: Boolean(planRow?.approvedAt),
      tasks: state.purged?[]:tasks.map(t => ({ ...JSON.parse(t.spec) as ResearchTaskSpec, id: t.id, key: t.taskKey, status: t.status, attempts: t.attempts, round: t.round, error: t.error, result: t.result ? JSON.parse(t.result) : null, nextAttemptAt: t.nextAttemptAt?.toISOString() || null })),
      evidence: currentEvidence, evaluation: currentEvaluation,
      snapshotId: snapshot?.id || null, round: state.round, noProgressRounds: state.informationProgress?.observedNoProgressRounds ?? state.noProgressRounds, stopReason: state.stopReason,
      artifacts: currentArtifacts,
      sourceStatuses: state.sourceStatuses,
      ...(state.evaluationProtocol && !state.purged ? { evaluationProgress: {
        protocol: state.evaluationProtocol, stage: state.contentBlock?.stage || state.evaluationWork?.stage || "not_started", status: state.contentBlock?"blocked":state.evaluationWork?.status || "pending",
        completedTasks: state.evaluationWork?.tasks.filter(task=>task.status==="completed").length || 0,
        totalTasks: state.evaluationWork?.tasks.length || 0,
        statements: state.evaluationWork?.statements.length || 0,
        reviewedStatements: state.evaluationWork?.reviews.length || 0,
        ...(state.contentBlock||state.evaluationWork?.error ? {errorCode:state.contentBlock?.code||state.evaluationWork?.error?.code} : {}),
      } } : {}),
      usage: { ...tokenDisclosure, calls: usage.length, modelCalls: usage.filter(u=>!u.model.startsWith("source/")).length, toolCalls: usage.filter(u=>u.model.startsWith("source/")).length, inputTokens: usage.reduce((n,u) => n+u.inputTokens,0), outputTokens: usage.reduce((n,u) => n+u.outputTokens,0), totalTokens: usage.reduce((n,u) => n+u.totalTokens,0), durationMs: usage.reduce((n,u) => n+u.durationMs,0), elapsedMs: (run.completedAt?.getTime() || Date.now()) - (run.startedAt || run.createdAt).getTime(), knownCostUsd: usage.reduce((n,u) => n+(u.estimatedCostUsd || 0),0), estimatedCostUsd: unpricedCalls ? null : usage.reduce((n,u) => n+(u.estimatedCostUsd || 0),0), unpricedCalls, ...(usageRead.ledger ? recoveryUsageDisclosure(usage, usageRead.ledger) : {}) },
      history: history.map(h => ({ revision: h.revision, snapshotId: h.id, createdAt: h.createdAt.toISOString(), artifacts: h.artifacts ? JSON.parse(h.artifacts) : { report: h.report, actionPlan: "" } })),
    },
  };
}

async function existingProjectEvidence(run: Run): Promise<EvidenceInput[]> {
  const [comments, pages, surveys] = await Promise.all([
    prisma.publicComment.findMany({ where: { projectId: run.projectId }, orderBy: { createdAt: "asc" } }),
    prisma.extractedContent.findMany({ where: { projectId: run.projectId } }),
    prisma.surveyResponse.findMany({ where: { survey: { projectId: run.projectId } } }),
  ]);
  const lang = (text: string) => /[\u3400-\u9fff]/.test(text) ? "zh" : "en";
  return [
    ...comments.map(c => ({ sourceId: "manual", externalId: c.id, url: c.url || `manual:${c.id}`, text: c.content, kind: "manual" as const, author: c.author, publishedAt: c.publishedAt?.toISOString(), retrievedAt: c.createdAt.toISOString(), language: lang(c.content), method: "existing_project_import", completeness: "partial" as const, metadata: { originalSourceType: c.sourceType, sourceName: c.sourceName, imported: true } })),
    ...pages.filter(p => p.content.trim()).map(p => ({ sourceId: "web", externalId: p.id, url: p.url, title: p.title || undefined, text: p.content, kind: "article" as const, retrievedAt: p.createdAt.toISOString(), language: lang(p.content), method: "existing_page_import", completeness: "partial" as const })),
    ...surveys.map(s => ({ sourceId: "survey", externalId: s.id, url: `survey:${s.surveyId}/${s.id}`, text: s.answers, kind: "survey" as const, retrievedAt: s.submittedAt.toISOString(), language: lang(s.answers), method: "survey_response", completeness: "full" as const, parentId: s.respondentId || s.id })),
  ];
}

export async function advanceResearchRun(runId: string) {
  await locked(runId, async (run, token) => {
    if (run.status !== "running") throw new ResearchError(`Cannot advance while ${run.status}. Use the appropriate confirmation or resume action.`);
    const state = stateOf(run);
    if(state.inflightWork&&run.currentStage!=="analyzing")throw new ResearchError("Inherited analysis or review must drain before another phase can advance.","INFLIGHT_WORK_PHASE_CHANGED");
    if(state.modelRecoveryPolicy===MODEL_RECOVERY_PROTOCOL&&await prisma.agentStep.findFirst({where:{runId,status:"running"},select:{id:true}})){
      // The exclusive new lease proves the prior Step is not our current work.
      // Keep its original output and unknown call record until explicit resume.
      await fenced(runId,token,tx=>tx.validationRun.update({where:{id:runId},data:{status:"failed",error:"MODEL_RECOVERY_RESUME_REQUIRED: A previous step did not finish. Resume explicitly to reconcile its checkpoint and unknown calls."}}));
      return;
    }
    const planRow = await prisma.researchPlan.findFirst({ where: { runId, revision: state.revision }, orderBy: { version: "desc" } });
    const plan: ResearchPlan | null = planRow ? JSON.parse(planRow.data) : null;
    const sequence = (await prisma.agentStep.aggregate({ where: { runId }, _max: { sequence: true } }))._max.sequence || 0;
    const step = await fenced(runId, token, tx => tx.agentStep.create({ data: { runId, sequence: sequence+1, stage: run.currentStage, tool: `research_${run.currentStage}`, status: "running", input: JSON.stringify({ revision: state.revision, round: state.round }), startedAt: new Date() } }));
    const beforeWork=state.evaluationWork, responses:ResearchResponseAudit[]=[];
    const audit:StepAuditContext={before:beforeWork,responses,inputs:captureStepAuditSources(readEvidence(await prisma.researchEvidence.findMany({where:{runId,revision:state.revision}})).filter(e=>!isExcluded(e)))};
    try {
      const execute=()=>invokeResearchNode(runId, run.currentStage as ResearchNode, {
        planning: async () => {
        const statuses = await getDeepSourceReadiness({ userId: run.project.userId });
        const observedPreferences=await getConfirmedPreferences(run.project.userId,run.projectId);
        const preferences=state.modelRecoveryPolicy===MODEL_RECOVERY_PROTOCOL?[...observedPreferences].sort((a,b)=>a.id.localeCompare(b.id)):observedPreferences;
        await fenced(runId,token,tx=>authorizedPreferences(tx,run.project.userId,run.projectId,preferences));
        const rawPlanningInput={userId:run.project.userId,project:run.project,objective:run.objective,answers:state.answers,markets:state.markets,sourceIds:state.sourceIds,sourceStatuses:statuses,textPolicy:state.textPolicy,...(state.decisionBriefPolicy?{decisionBriefEnabled:true}:{}),history:[...state.messages,{role:"user",content:`Explicitly confirmed research preferences (cannot expand scope): ${JSON.stringify(preferences)}`}]};
        const planningInput=state.modelRecoveryPolicy===MODEL_RECOVERY_PROTOCOL?stablePlanningModelInput(rawPlanningInput):rawPlanningInput;
        if(state.modelRecoveryPolicy===MODEL_RECOVERY_PROTOCOL){
          state.sourceStatuses=statuses;
          await fenced(runId,token,async tx=>{
            await authorizedPreferences(tx,run.project.userId,run.projectId,preferences);
            await tx.agentStep.update({where:{id:step.id},data:{input:JSON.stringify({revision:state.revision,round:state.round,planningInput})}});
            await tx.validationRun.update({where:{id:runId},data:{researchState:JSON.stringify(state)}});
          });
        }
        const result = await recoverableModelTask(run,token,state,"planning",planningInput,()=>withResearchModelGuard(context=>authorizedPreferences(context.tx||prisma,run.project.userId,run.projectId,preferences),()=>planResearch(planningInput)));
        state.questions = result.questions; state.sourceStatuses = statuses;
        if (result.plan) state.planVersion++;
        state.messages.push({ role: "assistant", content: result.questions.length ? result.questions.map(q=>q.question).join("\n") : "Research plan ready for review." });
        await fenced(runId, token, async tx => {
          await authorizedPreferences(tx,run.project.userId,run.projectId,preferences);
          if (result.plan) await tx.researchPlan.create({ data: { runId, revision: state.revision, version: state.planVersion, data: JSON.stringify(result.plan) } });
          await tx.validationRun.update({ where: { id: runId }, data: { researchState: JSON.stringify(state), status: result.plan ? "awaiting_plan" : "clarifying", startedAt: run.startedAt || new Date() } });
        });
        },
        ...Object.fromEntries((["executing", "analyzing", "evaluating", "replanning", "reporting", "artifacts"] as const).map(stage => [stage, async () => {
        if (!plan || !planRow?.approvedAt) throw new ResearchError("Confirm the current plan before execution.");
        const operations = { executing: executeOne, analyzing: analyzeOne, evaluating: evaluateRound, replanning: replanRound, reporting: reportResearch, artifacts: produceArtifacts };
        if(stage==="evaluating")await evaluateRound(run,token,state,plan,{stepId:step.id,...audit});
        else if(stage==="artifacts")await produceArtifacts(run,token,state,audit);
        else await operations[stage](run, token, state, plan);
        }])),
      });
      if(state.evaluationProtocol===BOUND_EVALUATION_PROTOCOL && ["evaluating","artifacts",...(plan?.decisionFrame?["reporting"]:[])].includes(run.currentStage)) await withResearchResponseAudit(responses,execute);
      else await execute();
      await fenced(runId, token, async tx => {
        const output=stepAuditOutput(state,audit);
        await authorizeStepAudit(tx,run,state,audit,output);
        return tx.agentStep.update({ where: { id: step.id }, data: { status: "completed", output: JSON.stringify(output), completedAt: new Date() } });
      });
    } catch (error) {
      if (error instanceof ResearchError && error.code === "STALE_EXECUTION") return;
      const message = error instanceof Error ? error.message : "Research step failed";
      try {
        await fenced(runId, token, async tx => {
          // A response can commit to its call journal while authorized, then
          // lose source permission before the business checkpoint commits.
          // Failure audit is another body-bearing write: recheck under this
          // same SQLite write lock. Actual excluded inputs/audit bindings still
          // count; unrelated excluded historical rows do not.
          let auditOutput:string, failureMessage=message, materialRevoked=false;
          try {
            const output=stepAuditOutput(state,audit);
            await authorizeStepAudit(tx,run,state,audit,output);
            auditOutput=JSON.stringify(output);
          } catch(authorizationError) {
            if(!(authorizationError instanceof MemoryError&&authorizationError.code==="MEMORY_ACCESS_REVOKED"))throw authorizationError;
            materialRevoked=true;
            failureMessage="MEMORY_ACCESS_REVOKED: Failed-step source bodies withheld because material authorization was revoked.";
            auditOutput=JSON.stringify({revision:state.revision,round:state.round,authorizationAudit:{protocol:"research-failed-step-authorization-v1",code:"MEMORY_ACCESS_REVOKED",bodyPersisted:false}});
          }
          await tx.agentStep.update({ where: { id: step.id }, data: { status: "failed", output:auditOutput, error: failureMessage, completedAt: new Date() } });
          if(!materialRevoked&&error instanceof ResearchContentError){
            const current=await tx.validationRun.findUniqueOrThrow({where:{id:runId}});
            await tx.validationRun.update({where:{id:runId},data:{researchState:JSON.stringify({...stateOf(current),contentBlock:{stage:run.currentStage,code:error.code}})}});
          }
          // Do not downgrade already-committed artifacts because step bookkeeping failed.
          await tx.validationRun.updateMany({ where: { id: runId, status: { notIn: ["completed", "cancelled", "paused"] } }, data: { status: "failed", error: failureMessage } });
        });
      } catch (commitError) {
        if (!(commitError instanceof ResearchError && commitError.code === "STALE_EXECUTION")) throw commitError;
      }
    }
  });
  return getResearchRun(runId);
}

async function executeOne(run: Run, token: string, state: State, plan: ResearchPlan) {
  const task = await prisma.researchTask.findFirst({ where: { runId: run.id, revision: state.revision, status: { in: ["pending", "running"] } }, orderBy: [{ round: "asc" }, { createdAt: "asc" }] });
  if (!task) {
    await fenced(run.id, token, tx => tx.validationRun.update({ where: { id: run.id }, data: { currentStage: "analyzing" } }));
    return;
  }
  if (task.nextAttemptAt && task.nextAttemptAt.getTime() > Date.now()) return;
  const spec = JSON.parse(task.spec) as ResearchTaskSpec;
  validateResearchTasks([spec], plan);
  if (spec.url) assertSafePublicHttpUrl(spec.url);
  await fenced(run.id, token, tx => tx.researchTask.update({ where: { id: task.id }, data: { status: "running", attempts: { increment: 1 }, startedAt: new Date(), error: null } }));
  const checkpoint=spec.checkpointId?await prisma.collectionCheckpointV3.findFirst({where:{id:spec.checkpointId,runId:run.id,revision:state.revision,status:"available"}}):null;
  if(spec.checkpointId&&!checkpoint)throw new ResearchError("Collection checkpoint is stale or outside this research.");
  const request=checkpoint?JSON.parse(checkpoint.request) as ResearchTaskSpec:spec;
  if(request.sourceId!==spec.sourceId||request.language!==spec.language||(request.region||"")!==(spec.region||""))throw new ResearchError("Checkpoint scope mismatch");
  let result: DeepCollectionResult;
  const started = Date.now();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const context = { userId: run.project.userId, signal: AbortSignal.timeout(90_000) };
    const operation=recoverableModelTask(run,token,state,"collection",{taskId:task.id,request,checkpoint:checkpoint?{id:checkpoint.id,state:checkpoint.state,pagesRead:checkpoint.pagesRead}:null},()=>collectDeepPage(spec.sourceId,{kind:request.kind,query:request.query,url:request.url,urls:request.urls,language:request.language,region:request.region},context,checkpoint?JSON.parse(checkpoint.state):undefined));
    result = await Promise.race([operation, new Promise<DeepCollectionResult>((_, reject) => { timeout = setTimeout(() => reject(new Error("Source call exceeded 90 seconds")), 90_000); })]);
  } catch (error) { result = { status: "failed", warnings: [], error: error instanceof Error ? error.message : "Source call failed",coverage:{body:"unknown",replies:"unknown",scope:"Requested task",reason:"Call failed"} }; }
  finally { if (timeout) clearTimeout(timeout); }
  // Account for actual calls even if pause/cancel rejects their research results.
  await prisma.researchUsage.create({ data: { runId: run.id, revision: state.revision, purpose: spec.kind, model: `source/${spec.sourceId}`, durationMs: Date.now()-started, status: ["available", "partial", "empty"].includes(result.status) ? "success" : "failed" } });
  const retry = ["failed", "rate_limited"].includes(result.status) && task.attempts < 2;
  const candidates = result.candidates || [];
  const evidence = resultEvidence(result);
  const previousStatus = state.sourceStatuses.find(s=>s.sourceId === spec.sourceId);
  const success = ["available", "partial", "empty"].includes(result.status);
  const replies = ({ none_confirmed: "empty", unavailable: "access_denied", partial: "partial", complete_for_requested_scope: "available", unknown: "unverified" } as const)[result.coverage.replies];
  state.sourceStatuses = [...state.sourceStatuses.filter(s=>s.sourceId !== spec.sourceId), { ...previousStatus, sourceId: spec.sourceId, status: result.status, [spec.kind === "discover" ? "discovery" : "detail"]: result.status, ...(spec.kind === "extract" ? { replies } : {}), message: result.error || result.warnings.join("; ") || result.status, checkedAt: new Date().toISOString(), verified: success }];
  await fenced(run.id, token, async tx => {
    await retireChangedContent(tx,{userId:run.project.userId,projectId:run.projectId,runId:run.id,revision:state.revision,sourceId:spec.sourceId,evidence,changes:result.changes||[]});
    await storeEvidence(tx, run.id, state.revision, evidence, spec.hypothesisIds);
    const {continuation,...visibleResult}=result;
    delete visibleResult.nextCursor;
    await tx.researchTask.update({ where: { id: task.id }, data: { status: retry ? "pending" : ["available", "partial", "empty"].includes(result.status) ? "completed" : "failed", result: JSON.stringify(visibleResult), error: result.error || null, completedAt: retry ? null : new Date(), nextAttemptAt: retry ? new Date(Date.now()+Math.max(result.retryAfterMs || 0, 1000*2**task.attempts)) : null } });
    if(success&&checkpoint)await tx.collectionCheckpointV3.update({where:{id:checkpoint.id},data:{status:"consumed"}});
    if(success&&continuation)await tx.collectionCheckpointV3.upsert({where:{runId_revision_taskKey:{runId:run.id,revision:state.revision,taskKey:task.taskKey}},create:{runId:run.id,revision:state.revision,taskKey:task.taskKey,sourceId:spec.sourceId,request:JSON.stringify({...request,notBefore:result.retryAfterMs?Date.now()+result.retryAfterMs:undefined}),state:JSON.stringify(continuation),pagesRead:(checkpoint?.pagesRead||0)+1},update:{}});
    const followups = candidates.filter(c=>/^https?:/.test(c.url)).map((c,i) => ({ id: `${task.id}-extract-${i}`, kind: "extract" as const, sourceId: plan.sourceIds.includes(c.sourceId) ? c.sourceId : spec.sourceId, url: c.url, language: spec.language, region: spec.region, hypothesisIds: spec.hypothesisIds, rationale: `Read original source for: ${spec.rationale}`,gapId:spec.gapId,expectedInformation:spec.expectedInformation,intent:spec.intent }));
    await enqueue(tx, run.id, state, plan, followups);
    await tx.validationRun.update({ where: { id: run.id }, data: { researchState: JSON.stringify(state) } });
  });
}

async function evaluationInputs(run: Run, state: State) {
  const rows = stableRecoveryRows(state,await prisma.researchEvidence.findMany({ where: { runId: run.id, revision: state.revision } }));
  const previous = await prisma.researchEvaluation.findFirst({ where: { runId: run.id, revision: state.revision }, orderBy: { round: "desc" } });
  const evidence = readEvidence(rows).filter(e=>!isExcluded(e));
  await authorizedEvidence(prisma,run.project.userId,run.projectId,evidence);
  return { evidence, previous: previous ? JSON.parse(previous.data) as ResearchEvaluation : null };
}

function analysisInput(run:Run,state:State,plan:ResearchPlan,evidence:ReturnType<typeof readEvidence>,processedKeys:string[]){
  return {userId:run.project.userId,runId:run.id,revision:state.revision,plan,evidence,processedKeys,corrections:state.corrections,hypothesisIds:state.dirtyHypothesisIds,scopeBatchPolicy:state.scopeBatchPolicy,inflightWork:state.inflightWork};
}
/** Revalidate approved scope and originals both before each physical model call
 * and inside the same lease-fenced transaction as associations/claims/done keys. */
async function currentAnalysis(tx:Prisma.TransactionClient,run:Run,state:State,plan:ResearchPlan,works:AnalysisWork[]){
  await assertCurrentInflightWork(tx,run,state);
  const current=await tx.validationRun.findFirst({where:{id:run.id,projectId:run.projectId,project:{userId:run.project.userId},engineVersion:3}});
  if(!current||stateOf(current).revision!==state.revision)throw new ResearchError("Local analysis owner or revision changed.","STALE_EXECUTION");
  const saved=await tx.researchPlan.findFirst({where:{runId:run.id,revision:state.revision},orderBy:{version:"desc"}});
  if(!saved?.approvedAt||JSON.stringify(JSON.parse(saved.data))!==JSON.stringify(plan))throw new ResearchError("Approved analysis plan changed.","STALE_EXECUTION");
  const rows=stableRecoveryRows(state,await tx.researchEvidence.findMany({where:{runId:run.id,revision:state.revision}})),evidence=readEvidence(rows).filter(e=>!isExcluded(e));
  await authorizedEvidence(tx,run.project.userId,run.projectId,evidence);
  const processed=await tx.researchProcessedEvidenceV3.findMany({where:{runId:run.id,revision:state.revision}});
  const fresh=selectAnalysisBatch(analysisInput(run,stateOf(current),plan,evidence,processed.map(p=>p.evidenceId)));
  if(JSON.stringify(fresh.map(w=>w.key))!==JSON.stringify(works.map(w=>w.key)))throw new ResearchError("Local analysis original, permission, correction or queue changed.","STALE_EXECUTION");
  return {rows,evidence};
}

/** A lease fences the executor, not the meaning of its authorization. Recheck
 * the exact approved context inside the same write transaction as each review
 * or evaluation commit. Absence of historical policy markers stays absence. */
type BoundCommitExpectation={work:BoundEvaluationWork|undefined;inputFingerprint:string;priorContextHash:string};
/** Approved source snapshots are read afresh, never taken from remapped prose. */
async function readScopeReuseParent(tx:Prisma.TransactionClient,run:Run,state:State):Promise<BoundReuseParent|undefined>{
  const parent=state.scopeReuseParent;if(!parent)return;
  if(state.scopeReusePolicy!==BOUND_SCOPE_REUSE_POLICY||parent.revision!==state.revision-1)throw new ResearchError("Invalid scope reuse parent.","STALE_EXECUTION");
  const snapshot=await tx.researchSnapshot.findFirst({where:{id:parent.snapshotId,runId:run.id,revision:parent.revision,approvedAt:{not:null}}});
  if(!snapshot||boundHash(snapshot)!==parent.snapshotHash)throw new ResearchError("Confirmed parent snapshot changed.","STALE_EXECUTION");
  return {ownerId:run.project.userId,runId:run.id,revision:parent.revision,snapshotId:snapshot.id,snapshotHash:parent.snapshotHash,plan:JSON.parse(snapshot.plan),evidence:JSON.parse(snapshot.evidence),evaluation:JSON.parse(snapshot.evaluation),evidenceIdMap:parent.evidenceIdMap};
}
async function currentApprovedReviewContext(tx:Prisma.TransactionClient,run:Run,state:State,plan:ResearchPlan,expected?:BoundCommitExpectation){
  return timeResearchTransactionPhase("review.context", async () => {
  const current=await timeResearchTransactionPhase("review.context.owner", () => tx.validationRun.findFirst({where:{id:run.id,projectId:run.projectId,project:{userId:run.project.userId},engineVersion:3}}));
  const saved=await timeResearchTransactionPhase("review.context.plan", () => tx.researchPlan.findFirst({where:{runId:run.id,revision:state.revision},orderBy:{version:"desc"}}));
  const fresh=current&&stateOf(current);
  if(!fresh||fresh.revision!==state.revision||fresh.round!==state.round||fresh.planVersion!==state.planVersion||
    fresh.audiencePolicy!==state.audiencePolicy||fresh.boundReviewProtocol!==state.boundReviewProtocol||fresh.evaluationProtocol!==state.evaluationProtocol||fresh.textPolicy!==state.textPolicy||fresh.scopeReusePolicy!==state.scopeReusePolicy||fresh.sufficiencyPolicy!==state.sufficiencyPolicy||fresh.reviewFailurePolicy!==state.reviewFailurePolicy||fresh.citationRolePolicy!==state.citationRolePolicy||fresh.scopeBatchPolicy!==state.scopeBatchPolicy||fresh.counterevidencePolicy!==state.counterevidencePolicy||fresh.statementSemanticPolicy!==state.statementSemanticPolicy||fresh.reviewContractPolicy!==state.reviewContractPolicy||fresh.qualificationDraftPolicy!==state.qualificationDraftPolicy||fresh.executionPolicyBundle!==state.executionPolicyBundle||fresh.reportPresentationPolicy!==state.reportPresentationPolicy||JSON.stringify(fresh.scopeReuseParent)!==JSON.stringify(state.scopeReuseParent)||
    fresh.modelRecoveryPolicy!==state.modelRecoveryPolicy||JSON.stringify(fresh.corrections)!==JSON.stringify(state.corrections)||!saved?.approvedAt||saved.version!==state.planVersion||JSON.stringify(JSON.parse(saved.data))!==JSON.stringify(plan))
    throw new ResearchError("Approved review plan, policy, revision or corrections changed.","STALE_EXECUTION");
  if(expected&&JSON.stringify(fresh.evaluationWork)!==JSON.stringify(expected.work))
    throw new ResearchError("Evaluation checkpoint changed while this task was executing.","STALE_EXECUTION");
  if(expected){
    const scope={runId:run.id,revision:fresh.revision};
    const rows=stableRecoveryRows(fresh,await timeResearchTransactionPhase("review.context.evidence", () => tx.researchEvidence.findMany({where:scope})));
    const claimRows=stableRecoveryRows(fresh,await timeResearchTransactionPhase("review.context.claims", () => tx.researchClaimV3.findMany({where:scope,orderBy:{createdAt:"asc"}})));
    const gapRows=stableRecoverySet(fresh,await timeResearchTransactionPhase("review.context.gaps", () => tx.researchGapV3.findMany({where:scope})),row=>row.gapKey);
    const processed=stableRecoverySet(fresh,await timeResearchTransactionPhase("review.context.processed", () => tx.researchProcessedEvidenceV3.findMany({where:scope})),row=>row.evidenceId);
    const previousRow=await timeResearchTransactionPhase("review.context.previous", () => tx.researchEvaluation.findFirst({where:scope,orderBy:{round:"desc"}}));
    const evidence=readEvidence(rows).filter(e=>!isExcluded(e));
    await timeResearchTransactionPhase("review.context.materials", () => authorizedEvidence(tx,run.project.userId,run.projectId,evidence));
    try{
      const previous=previousRow?JSON.parse(previousRow.data) as ResearchEvaluation:null;
      const claims=claimRows.map(row=>({...JSON.parse(row.data),id:row.id}) as ResearchClaim).filter(hasCurrentClaimIdentity);
      const reuseParent=await timeResearchTransactionPhase("review.context.parent", () => readScopeReuseParent(tx,run,fresh));
      // The full derivation was validated outside this transaction. Re-read the
      // exact inputs under its write fence and compare their wire identity here;
      // rebuilding selections/tasks/census would repeat CPU work while locked.
      const inputFingerprint=await timeResearchTransactionPhase("review.context.fingerprint", () => boundInputFingerprint({userId:run.project.userId,plan:JSON.parse(saved.data),evidence,claims,
        previous:previous||fresh.baseEvaluation,corrections:fresh.corrections,sourceStatuses:stableRecoveryCapabilities(fresh,fresh.sourceStatuses),dirtyHypothesisIds:fresh.dirtyHypothesisIds,
        gaps:gapRows.map(row=>JSON.parse(row.data) as ResearchGap),reviewScope:scope,audiencePolicy:fresh.audiencePolicy,reviewProtocol:fresh.boundReviewProtocol||"legacy-v1",
        scopeReusePolicy:fresh.scopeReusePolicy,sufficiencyPolicy:fresh.sufficiencyPolicy,textPolicy:fresh.textPolicy,reviewFailurePolicy:fresh.reviewFailurePolicy,citationRolePolicy:fresh.citationRolePolicy,counterevidencePolicy:fresh.counterevidencePolicy,statementSemanticPolicy:fresh.statementSemanticPolicy,reviewContractPolicy:fresh.reviewContractPolicy,qualificationDraftPolicy:fresh.qualificationDraftPolicy,reportPresentationPolicy:fresh.reportPresentationPolicy,processedKeys:processed.map(p=>p.evidenceId),reuseParent}));
      // The legacy/core fingerprint deliberately excludes previous evaluation,
      // but controller progress depends on it. Bind that dependency separately
      // rather than changing archived work identities.
      if(inputFingerprint!==expected.inputFingerprint||boundHash({previous,baseEvaluation:fresh.baseEvaluation})!==expected.priorContextHash)
        throw new ResearchError("Bound evaluation originals, reviews, gaps, source status or prior context changed.","STALE_EXECUTION");
    }catch(error){
      if(error instanceof ResearchError&&error.code==="STALE_EXECUTION")throw error;
      throw new ResearchError("Current bound evaluation inputs no longer match the registered task.","STALE_EXECUTION");
    }
  }
  });
}

async function analyzeOne(run:Run,token:string,state:State,plan:ResearchPlan){
  await assertCurrentInflightWork(prisma,run,state);
  const {evidence}=await evaluationInputs(run,state);
  const processed=await prisma.researchProcessedEvidenceV3.findMany({where:{runId:run.id,revision:state.revision}});
  const works=selectAnalysisBatch(analysisInput(run,state,plan,evidence,processed.map(p=>p.evidenceId)));
  const chunks=prepareAnalysisChunks(works,state.scopeBatchPolicy);
  const oldRows=stableRecoveryRows(state,await prisma.researchClaimV3.findMany({where:{runId:run.id,revision:state.revision},orderBy:{createdAt:"asc"}}));
  const eligibleRows=oldRows.filter(row=>hasCurrentClaimIdentity(JSON.parse(row.data) as ResearchClaim));
  const allClaims=eligibleRows.map(row=>({...JSON.parse(row.data),id:row.id}) as ResearchClaim);
  if(!chunks.length){
    const reviewInput={plan,evidence,claims:allClaims,corrections:state.corrections,reviewScope:{runId:run.id,revision:state.revision},audiencePolicy:state.audiencePolicy,textPolicy:state.textPolicy,reviewFailurePolicy:state.reviewFailurePolicy,scopeBatchPolicy:state.scopeBatchPolicy,inflightWork:state.inflightWork};
    const phaseOne=selectSemanticReviewBatch(reviewInput),fidelity=phaseOne.length?[]:selectQuoteFidelityBatch(reviewInput);
    if(!phaseOne.length&&!fidelity.length){await fenced(run.id,token,tx=>tx.validationRun.update({where:{id:run.id},data:{currentStage:"evaluating"}}));return;}
    await fenced(run.id,token,tx=>authorizedEvidence(tx,run.project.userId,run.projectId,evidence));
    const reviewed=await recoverableModelTask(run,token,state,phaseOne.length?"semantic_review":"quote_fidelity",phaseOne.length?reviewRecoveryIdentity("semantic_review",phaseOne):reviewRecoveryIdentity("quote_fidelity",fidelity),()=>withResearchModelGuard(context=>assertCurrentInflightWork(context.tx||prisma,run,state),()=>phaseOne.length?reviewClaimBatch({...reviewInput,userId:run.project.userId}):reviewQuoteFidelityBatch({...reviewInput,userId:run.project.userId})));
    await fenced(run.id,token,async tx=>{
      await authorizedEvidence(tx,run.project.userId,run.projectId,evidence);
      await assertCurrentInflightWork(tx,run,state);
      if(phaseOne.length||fidelity.length){
        await currentApprovedReviewContext(tx,run,state,plan);
        const freshEvidence=readEvidence(stableRecoveryRows(state,await tx.researchEvidence.findMany({where:{runId:run.id,revision:state.revision}}))).filter(e=>!isExcluded(e));
        await authorizedEvidence(tx,run.project.userId,run.projectId,freshEvidence);
        const freshClaims=stableRecoveryRows(state,await tx.researchClaimV3.findMany({where:{runId:run.id,revision:state.revision},orderBy:{createdAt:"asc"}})).filter(row=>hasCurrentClaimIdentity(JSON.parse(row.data))).map(row=>({...JSON.parse(row.data),id:row.id}) as ResearchClaim);
        const currentInput={...reviewInput,evidence:freshEvidence,claims:freshClaims};
        if(phaseOne.length){
          const fresh=selectSemanticReviewBatch(currentInput);
          if(JSON.stringify(reviewRecoveryIdentity("semantic_review",fresh))!==JSON.stringify(reviewRecoveryIdentity("semantic_review",phaseOne)))throw new ResearchError("Original, claim, scope or semantic-review queue changed.","STALE_EXECUTION");
        }else{
          const fresh=selectQuoteFidelityBatch(currentInput);
          if(JSON.stringify(reviewRecoveryIdentity("quote_fidelity",fresh))!==JSON.stringify(reviewRecoveryIdentity("quote_fidelity",fidelity)))throw new ResearchError("Original, claim, scope or quote-fidelity queue changed.","STALE_EXECUTION");
        }
      }
      for(let i=0;i<reviewed.claims.length;i++)if(reviewed.claims[i]!==allClaims[i]){
        const row=eligibleRows[i];
        const changed=await tx.researchClaimV3.updateMany({where:{id:row.id,runId:run.id,revision:state.revision,data:row.data},data:{data:JSON.stringify(reviewed.claims[i])}});
        if(changed.count!==1)throw new ResearchError("Claim changed during semantic review; retry against the current original.","STALE_EXECUTION");
      }
      const kind=phaseOne.length?"semantic_review":"quote_fidelity";
      await completeInflightWork(tx,run,state,kind,reviewRecoveryIdentity(kind,phaseOne.length?phaseOne:fidelity).map(u=>JSON.stringify(u)));
    });
    delete state.inflightWork;
    return;
  }
  const oldClaims=eligiblePriorClaims(plan,evidence,allClaims);
  const scopedHypotheses=new Set(works.map(work=>work.hypothesisId));
  const scopedPlan={...plan,hypotheses:plan.hypotheses.filter(h=>scopedHypotheses.has(h.id)),markets:plan.markets.filter(m=>m.language===works[0].language&&(m.region||"")===(works[0].region||""))};
  const knownClaims=oldClaims.filter(c=>scopedHypotheses.has(c.hypothesisId)&&c.language===works[0].language&&(c.region||"")===(works[0].region||""));
  const corrections=state.corrections?.filter(c=>scopedHypotheses.has(c.hypothesisId)&&(!c.evidenceId||works.some(w=>w.chunk.evidenceId===c.evidenceId)));
  await fenced(run.id,token,tx=>currentAnalysis(tx,run,state,plan,works));
  const claims=validateClaims(await recoverableModelTask(run,token,state,"analysis",works.map(w=>w.key),()=>withResearchModelGuard(async context=>{
    await currentAnalysis(context.tx||prisma,run,state,plan,works);
    // Scope reads can themselves overlap a pause/revoke/takeover. End the guard
    // with the existing authorization + fresh lease check, before SDK dispatch.
    await modelCallAuthorized(run,token,context.userId,context.memoryVersionIds,context.tx);
  },()=>extractClaims(run.project.userId,scopedPlan,chunks,knownClaims,corrections,state.textPolicy,state.scopeBatchPolicy))),chunks,scopedPlan);
  await fenced(run.id,token,async tx=>{
    const current=await currentAnalysis(tx,run,state,plan,works);
    const currentClaims=await tx.researchClaimV3.findMany({where:{runId:run.id,revision:state.revision}});
    if(currentClaims.length!==oldRows.length||oldRows.some(old=>!currentClaims.some(row=>row.id===old.id&&row.data===old.data)))throw new ResearchError("Claims changed during local analysis.","STALE_EXECUTION");
    for(const record of current.evidence.filter(e=>works.some(w=>w.chunk.evidenceId===e.id))){
      const registered=registerAnalysis(record,works,claims),row=current.rows.find(r=>r.id===record.id)!;
      const changed=await tx.researchEvidence.updateMany({where:{id:row.id,runId:run.id,revision:state.revision,data:row.data,hypothesisIds:row.hypothesisIds},data:{data:JSON.stringify({...JSON.parse(row.data),metadata:registered.metadata}),hypothesisIds:JSON.stringify(registered.hypothesisIds)}});
      if(changed.count!==1)throw new ResearchError("Original changed during local analysis commit.","STALE_EXECUTION");
    }
    for(const incoming of claims){
      const key=claimStorageKey(incoming),previousIndex=oldClaims.findIndex(c=>c.storageKey===key);
      const merged=mergeClaim(previousIndex<0?undefined:oldClaims[previousIndex],incoming);
      if(previousIndex<0)oldClaims.push(merged);else oldClaims[previousIndex]=merged;
      // The legacy column remains a storage unique key for backward readability.
      // data.semanticKey is still the model's topic key, never this identity hash.
      await tx.researchClaimV3.upsert({where:{runId_revision_hypothesisId_language_semanticKey:{runId:run.id,revision:state.revision,hypothesisId:merged.hypothesisId,language:merged.language,semanticKey:key}},create:{runId:run.id,revision:state.revision,hypothesisId:merged.hypothesisId,language:merged.language,region:merged.region,semanticKey:key,statement:merged.statement,data:JSON.stringify(merged)},update:{data:JSON.stringify(merged),statement:merged.statement}});
    }
    for(const work of works)await tx.researchProcessedEvidenceV3.create({data:{runId:run.id,revision:state.revision,evidenceId:work.key}});
    await completeInflightWork(tx,run,state,"analysis",works.map(work=>work.key));
  });
  delete state.inflightWork;
}

export function researchStopReason(evaluation: ResearchEvaluation, noProgressRounds: number) {
  if (evaluation.sufficiency === "sufficient" && !evaluation.needsPublicEvidence) return "questions_answered";
  if (evaluation.needsUserEvidence && !evaluation.needsPublicEvidence && evaluation.suggestedTasks.length === 0) return "user_evidence_required";
  if (noProgressRounds >= 2) return "no_new_evidence";
  return null;
}

async function evaluateRound(run: Run, token: string, state: State, plan: ResearchPlan, audit?:StepAuditContext&{stepId:string}) {
  const { evidence, previous } = await evaluationInputs(run, state);
  const processed=stableRecoverySet(state,await prisma.researchProcessedEvidenceV3.findMany({where:{runId:run.id,revision:state.revision}}),row=>row.evidenceId);
  if(selectAnalysisBatch(analysisInput(run,state,plan,evidence,processed.map(p=>p.evidenceId))).length){await fenced(run.id,token,tx=>tx.validationRun.update({where:{id:run.id},data:{currentStage:"analyzing"}}));return;}
  const claimRows=stableRecoveryRows(state,await prisma.researchClaimV3.findMany({where:{runId:run.id,revision:state.revision},orderBy:{createdAt:"asc"}}));
  const claims=claimRows.map(row=>({...JSON.parse(row.data),id:row.id}) as ResearchClaim).filter(hasCurrentClaimIdentity);
  const reviewInput={plan,evidence,claims,corrections:state.corrections,reviewScope:{runId:run.id,revision:state.revision},audiencePolicy:state.audiencePolicy,textPolicy:state.textPolicy,reviewFailurePolicy:state.reviewFailurePolicy,scopeBatchPolicy:state.scopeBatchPolicy};
  if(selectSemanticReviewBatch(reviewInput).length||selectQuoteFidelityBatch(reviewInput).length){await fenced(run.id,token,tx=>tx.validationRun.update({where:{id:run.id},data:{currentStage:"analyzing"}}));return;}
  const oldGaps=stableRecoverySet(state,await prisma.researchGapV3.findMany({where:{runId:run.id,revision:state.revision}}),row=>row.gapKey);
  await fenced(run.id,token,tx=>authorizedEvidence(tx,run.project.userId,run.projectId,evidence));
  const evaluationInput = { userId: run.project.userId, plan, evidence, previous:previous||state.baseEvaluation, sourceStatuses: stableRecoveryCapabilities(state,state.sourceStatuses),claims,corrections:state.corrections,dirtyHypothesisIds:state.dirtyHypothesisIds,gaps:oldGaps.map(g=>JSON.parse(g.data) as ResearchGap),reviewScope:reviewInput.reviewScope,audiencePolicy:state.audiencePolicy,reviewProtocol:state.boundReviewProtocol||"legacy-v1" as const,
    scopeReusePolicy:state.scopeReusePolicy,sufficiencyPolicy:state.sufficiencyPolicy,textPolicy:state.textPolicy,reviewFailurePolicy:state.reviewFailurePolicy,citationRolePolicy:state.citationRolePolicy,counterevidencePolicy:state.counterevidencePolicy,statementSemanticPolicy:state.statementSemanticPolicy,reviewContractPolicy:state.reviewContractPolicy,qualificationDraftPolicy:state.qualificationDraftPolicy,reportPresentationPolicy:state.reportPresentationPolicy,processedKeys:processed.map(p=>p.evidenceId),reuseParent:await readScopeReuseParent(prisma,run,state) };
  let evaluation:ResearchEvaluation, gaps:ResearchGap[];
  let boundCommit:BoundCommitExpectation|undefined;
  if(state.evaluationProtocol===BOUND_EVALUATION_PROTOCOL){
    const prepared=prepareBoundEvaluation(evaluationInput);
    // A fresh fingerprint is a new work ledger. The prior ledger remains in
    // AgentStep/confirmed history; it can never authorize a changed source.
    const work=state.evaluationWork?.inputFingerprint===prepared.inputFingerprint ? state.evaluationWork : prepared;
    boundCommit={work:state.evaluationWork,inputFingerprint:prepared.inputFingerprint,priorContextHash:boundHash({previous,baseEvaluation:state.baseEvaluation})};
    await fenced(run.id,token,tx=>currentApprovedReviewContext(tx,run,state,plan,boundCommit));
    const next=await recoverableModelTask(run,token,state,"bound_evaluation",{inputFingerprint:work.inputFingerprint,task:work.tasks.find(t=>t.status==="pending")?.id||work.status},()=>withResearchModelGuard(async context=>{
      await currentApprovedReviewContext(context.tx||prisma,run,state,plan,boundCommit);
      // Read-only input checks can overlap a pause/takeover. End every physical
      // request (including bounded retry/repair) with the fresh lease check.
      await modelCallAuthorized(run,token,context.userId,context.memoryVersionIds,context.tx);
    },()=>nextBoundEvaluation(evaluationInput,work)));
    const nextState={...state,evaluationWork:next.work};
    await fenced(run.id,token,async tx=>{
      await currentApprovedReviewContext(tx,run,state,plan,boundCommit);
      await authorizedEvidence(tx,run.project.userId,run.projectId,evidence);
      await tx.validationRun.update({where:{id:run.id},data:{researchState:JSON.stringify(nextState)}});
      if(audit){const output=stepAuditOutput(state,audit,next.work);await authorizeStepAudit(tx,run,state,audit,output,next.work);await tx.agentStep.update({where:{id:audit.stepId},data:{output:JSON.stringify(output)}});}
    });
    // Publish the in-memory checkpoint only after its transaction committed.
    // A rolled-back attempt must not be advertised as completed by catch audit.
    state.evaluationWork=next.work;
    boundCommit={...boundCommit,work:next.work};
    if(next.work.status==="blocked")throw new ResearchError("A source-bound judgment could not pass verification. Its draft and completed work were preserved. Start a new research revision after reviewing the failure; ordinary resume will not repeatedly regenerate it.","BOUND_EVALUATION_BLOCKED");
    if(!next.evaluation)return;
    evaluation=next.evaluation; gaps=next.gaps||evaluationInput.gaps;
    assertBoundEvaluation(evaluation,plan,evidence);
  }else{
    // Explicit compatibility: existing v3 records are not silently relabeled.
    ({evaluation,gaps}=await evaluateResearch(evaluationInput));
  }
  const progress=advanceInformationProgress(state,factInformationUnits(reviewedFactualClaims(reviewInput),evidence),evaluationInformationKeys(evaluation,gaps,evidence),Boolean(previous||state.baseEvaluation),plan.hypotheses.flatMap(h=>plan.markets.map(m=>({hypothesisId:h.id,language:m.language,region:m.region}))));
  const delta=progress.creditedDelta;
  state.informationProgress=progress.informationProgress;state.informationKeys=progress.informationKeys;
  state.noProgressRounds=progress.noProgressRounds;state.lastEvidenceCount=progress.lastEvidenceCount;
  evaluation.informationGainAudit=progress.audit;
  if(progress.audit.limitation){
    if(state.evaluationProtocol===BOUND_EVALUATION_PROTOCOL)evaluation.processNotices=[progress.audit.limitation];
    else evaluation.unknowns.push(progress.audit.limitation);
  }
  state.dirtyHypothesisIds=undefined;
  state.baseEvaluation=undefined;
  state.stopReason = researchStopReason(evaluation, progress.informationProgress.observedNoProgressRounds);
  await fenced(run.id, token, async tx => {
    await currentApprovedReviewContext(tx,run,state,plan,boundCommit);
    await authorizedEvidence(tx,run.project.userId,run.projectId,evidence);
    for(const gap of gaps)await tx.researchGapV3.upsert({where:{runId_revision_gapKey:{runId:run.id,revision:state.revision,gapKey:gap.id}},create:{runId:run.id,revision:state.revision,gapKey:gap.id,hypothesisId:gap.hypothesisId,kind:gap.kind,language:gap.language,region:gap.region,status:gap.status,data:JSON.stringify(gap)},update:{status:gap.status,data:JSON.stringify(gap)}});
    await tx.researchEvaluation.upsert({ where: { runId_revision_round: { runId: run.id, revision: state.revision, round: state.round } }, create: { runId: run.id, revision: state.revision, round: state.round, data: JSON.stringify(evaluation), newEvidenceCount: delta }, update: { data: JSON.stringify(evaluation), newEvidenceCount: delta } });
    await tx.validationRun.update({ where: { id: run.id }, data: { researchState: JSON.stringify(state), currentStage: state.stopReason ? "reporting" : "replanning" } });
  });
}

async function replanRound(run: Run, token: string, state: State, plan: ResearchPlan) {
  const { evidence, previous } = await evaluationInputs(run, state);
  if (!previous) throw new ResearchError("Evaluate current evidence before replanning.");
  if(state.evaluationProtocol===BOUND_EVALUATION_PROTOCOL)assertBoundEvaluation(previous,plan,evidence);
  const attempted = stableRecoverySet(state,await prisma.researchTask.findMany({ where: { runId: run.id, revision: state.revision }, select: { taskKey: true } }),row=>row.taskKey);
  const gaps=stableRecoverySet(state,await prisma.researchGapV3.findMany({where:{runId:run.id,revision:state.revision}}),row=>row.gapKey).map(g=>JSON.parse(g.data) as ResearchGap);
  const continuations=stableRecoveryRows(state,await prisma.collectionCheckpointV3.findMany({where:{runId:run.id,revision:state.revision,status:"available"},orderBy:{createdAt:"asc"}}));
  const unresolved=new Set(previous.hypotheses.filter(h=>h.status==="insufficient"||h.status==="conflicted"||h.gaps.length).map(h=>h.hypothesisId));
  const useful=continuations.find(c=>(JSON.parse(c.request) as ResearchTaskSpec).hypothesisIds.some(h=>unresolved.has(h)));
  const continuationSpec=useful?JSON.parse(useful.request):null;if(continuationSpec)delete continuationSpec.notBefore;
  await fenced(run.id,token,tx=>authorizedEvidence(tx,run.project.userId,run.projectId,evidence));
  const sourceStatuses=stableRecoveryCapabilities(state,state.sourceStatuses);
  const tasks:ResearchTaskSpec[]=useful?[{...continuationSpec,id:`continue-${useful.id}`,checkpointId:useful.id,rationale:`Continue original thread/page to address unresolved information: ${continuationSpec.rationale}`}]: (await recoverableModelTask(run,token,state,"replanning",{plan,evaluation:previous,evidence,sourceStatuses,completedTaskKeys:attempted.map(t=>t.taskKey),gaps},()=>replanResearch({ userId: run.project.userId, plan, evaluation: previous, evidence, sourceStatuses, completedTaskKeys: attempted.map(t=>t.taskKey),gaps,textPolicy:state.textPolicy }))).tasks;
  state.round++;
  await fenced(run.id, token, async tx => {
    await authorizedEvidence(tx,run.project.userId,run.projectId,evidence);
    const added = await enqueue(tx, run.id, state, plan, tasks);
    if(useful){const notBefore=(JSON.parse(useful.request) as {notBefore?:number}).notBefore;if(notBefore)await tx.researchTask.updateMany({where:{runId:run.id,revision:state.revision,taskKey:researchTaskKey(tasks[0])},data:{nextAttemptAt:new Date(notBefore)}});}
    if (!added) state.stopReason = "actionable_sources_exhausted";
    await tx.validationRun.update({ where: { id: run.id }, data: { researchState: JSON.stringify(state), currentStage: added ? "executing" : "reporting" } });
  });
}

/** A completed evidence seal is not permission to commit a synthesis after its
 * plan, source material or latest evaluation changed during a model request. */
async function currentDecisionBriefContext(tx:Prisma.TransactionClient,run:Run,state:State,plan:ResearchPlan,evaluation:ResearchEvaluation,evidence:EvidenceRecord[]) {
  const current=await tx.validationRun.findFirst({where:{id:run.id,projectId:run.projectId,project:{userId:run.project.userId},engineVersion:3}});
  if(!current||stateOf(current).revision!==state.revision||stateOf(current).purged)throw new ResearchError("Decision brief research scope changed.","STALE_EXECUTION");
  const savedPlan=await tx.researchPlan.findFirst({where:{runId:run.id,revision:state.revision},orderBy:{version:"desc"}});
  const savedEvaluation=await tx.researchEvaluation.findFirst({where:{runId:run.id,revision:state.revision},orderBy:{round:"desc"}});
  if(!savedPlan?.approvedAt||boundHash(JSON.parse(savedPlan.data))!==boundHash(plan)||!savedEvaluation||boundHash(JSON.parse(savedEvaluation.data))!==boundHash(evaluation))throw new ResearchError("Decision brief inputs changed.","STALE_EXECUTION");
  const fresh=readEvidence(stableRecoveryRows(state,await tx.researchEvidence.findMany({where:{runId:run.id,revision:state.revision}}))).filter(e=>!isExcluded(e));
  if(boundHash(fresh)!==boundHash(evidence))throw new ResearchError("Decision brief original material changed.","STALE_EXECUTION");
  await authorizedEvidence(tx,run.project.userId,run.projectId,fresh);
}

async function reportResearch(run: Run, token: string, state: State, plan: ResearchPlan) {
  const { evidence, previous: evaluation } = await evaluationInputs(run, state);
  if (!evaluation) throw new ResearchError("Evidence evaluation is missing.");
  if(state.evaluationProtocol===BOUND_EVALUATION_PROTOCOL)assertBoundEvaluation(evaluation,plan,evidence);
  await fenced(run.id,token,tx=>authorizedEvidence(tx,run.project.userId,run.projectId,evidence));
  const [tasks, checkpoints] = await Promise.all([
    prisma.researchTask.findMany({where:{runId:run.id,revision:state.revision},select:{id:true,spec:true,status:true,attempts:true,result:true,startedAt:true},orderBy:{createdAt:"asc"}}),
    prisma.collectionCheckpointV3.findMany({where:{runId:run.id,revision:state.revision,status:"available"},select:{id:true,sourceId:true,request:true,status:true,pagesRead:true},orderBy:{createdAt:"asc"}}),
  ]);
  const collectionDisclosure=buildCollectionDisclosure({plan,evidence,tasks,checkpoints,sourceStatuses:state.sourceStatuses,stopReason:state.stopReason});
  const outputs = await generateResearchArtifacts({ userId: run.project.userId, plan, evidence, evaluation, mode: "report", collectionDisclosure });
  const artifacts: ResearchArtifacts = { report: outputs.report, actionPlan: outputs.actionPlan, mode: "report" };
  if(plan.decisionFrame&&evaluation.boundEvaluation){
    await fenced(run.id,token,tx=>currentDecisionBriefContext(tx,run,state,plan,evaluation,evidence));
    const generated=await recoverableModelTask(run,token,state,"decision_brief",{protocol:"decision-brief-v1",synthesisRevision:DECISION_BRIEF_SYNTHESIS_REVISION,plan,evaluation,evidence},()=>withResearchModelGuard(context=>currentDecisionBriefContext(context.tx||prisma,run,state,plan,evaluation,evidence),()=>generateDecisionBrief({userId:run.project.userId,plan,evaluation,evidence,textPolicy:state.textPolicy})));
    assertDecisionBrief(generated.brief,plan,evaluation,evidence);
    artifacts.decisionBrief=generated.brief;
    artifacts.decisionBriefMarkdown=renderDecisionBrief(generated.brief,plan,evaluation,evidence);
  }
  await fenced(run.id, token, async tx => {
    if(artifacts.decisionBrief)await currentDecisionBriefContext(tx,run,state,plan,evaluation,evidence);
    await authorizedEvidence(tx,run.project.userId,run.projectId,evidence);
    const snapshot = await tx.researchSnapshot.upsert({ where: { runId_revision: { runId: run.id, revision: state.revision } }, create: { runId: run.id, revision: state.revision, plan: JSON.stringify(plan), evidence: JSON.stringify(evidence), evaluation: JSON.stringify(evaluation), report: artifacts.report, artifacts: JSON.stringify(artifacts) }, update: {} });
    state.snapshotId = snapshot.id;
    await tx.agentDecision.create({ data: { runId: run.id, decision: evaluation.opportunity.toUpperCase(), rationale: evaluation.summary, confidence: evaluation.sufficiency, evidenceIds: JSON.stringify(evidence.map(e=>e.id)), requiresApproval: true } });
    await tx.validationRun.update({ where: { id: run.id }, data: { status: "awaiting_approval", approvalStatus: "requested", researchState: JSON.stringify(state), result: JSON.stringify({ snapshot_id: snapshot.id, evaluation }) } });
  });
}

async function produceArtifacts(run: Run, token: string, state: State, audit?:StepAuditContext) {
  const snapshot = await prisma.researchSnapshot.findUniqueOrThrow({ where: { runId_revision: { runId: run.id, revision: state.revision } } });
  if (!snapshot.approvedAt) throw new ResearchError("Confirm the evidence snapshot first.");
  const evidence=JSON.parse(snapshot.evidence) as EvidenceRecord[];
  audit?.inputs.push(...captureStepAuditSources(evidence));
  await fenced(run.id,token,tx=>authorizedEvidence(tx,run.project.userId,run.projectId,evidence));
  if(state.evaluationProtocol===BOUND_EVALUATION_PROTOCOL)assertBoundEvaluation(JSON.parse(snapshot.evaluation),JSON.parse(snapshot.plan),evidence);
  const mode = state.artifactMode || "report";
  let experiments=stableRecoverySet(state,await prisma.researchExperimentV3.findMany({where:{runId:run.id,revision:state.revision}}),row=>row.id).map(e=>JSON.parse(e.data) as ExperimentCard);
  if(mode==="experiment"&&!experiments.length){experiments=await recoverableModelTask(run,token,state,"experiment_draft",{snapshotId:snapshot.id,plan:snapshot.plan,evaluation:snapshot.evaluation},()=>draftExperiments(run.project.userId,JSON.parse(snapshot.plan),JSON.parse(snapshot.evaluation),state.textPolicy));await fenced(run.id,token,async tx=>{await authorizedEvidence(tx,run.project.userId,run.projectId,evidence);for(const card of experiments){const row=await tx.researchExperimentV3.create({data:{runId:run.id,revision:state.revision,data:JSON.stringify(card)}});await tx.researchExperimentVersionV3.create({data:{experimentId:row.id,runId:run.id,revision:state.revision,version:1,data:row.data,status:"draft"}});}});}
  // The first in-process draft and a later restart must use the same persisted
  // card order. Fresh database IDs, not the model's transient array, own it.
  if(state.modelRecoveryPolicy===MODEL_RECOVERY_PROTOCOL)experiments=stableRecoverySet(state,await prisma.researchExperimentV3.findMany({where:{runId:run.id,revision:state.revision}}),row=>row.id).map(e=>JSON.parse(e.data) as ExperimentCard);
  await fenced(run.id,token,tx=>authorizedEvidence(tx,run.project.userId,run.projectId,evidence));
  const savedArtifacts=snapshot.artifacts?JSON.parse(snapshot.artifacts) as ResearchArtifacts:undefined;
  if(savedArtifacts?.decisionBrief)assertDecisionBrief(savedArtifacts.decisionBrief,JSON.parse(snapshot.plan),JSON.parse(snapshot.evaluation),evidence);
  // Historical snapshots may contain only the report. Complete their deterministic
  // action plan without regenerating a saved decision brief or calling the model.
  const generated = mode === "report"
    ? typeof savedArtifacts?.actionPlan === "string" ? savedArtifacts
      : await generateResearchArtifacts({userId:run.project.userId,plan:JSON.parse(snapshot.plan),evaluation:JSON.parse(snapshot.evaluation),evidence,mode})
    : await recoverableModelTask(run,token,state,"artifacts",{snapshotId:snapshot.id,plan:snapshot.plan,evaluation:snapshot.evaluation,evidence:snapshot.evidence,mode,experiments},()=>generateResearchArtifacts({ userId: run.project.userId, plan: JSON.parse(snapshot.plan), evaluation: JSON.parse(snapshot.evaluation), evidence: JSON.parse(snapshot.evidence), mode,experiments,textPolicy:state.textPolicy }));
  const artifacts: ResearchArtifacts = { report: snapshot.report, actionPlan: generated.actionPlan, prd: generated.prd, prompt: generated.prompt, mode, ...(savedArtifacts?.decisionBrief?{decisionBrief:savedArtifacts.decisionBrief,decisionBriefMarkdown:savedArtifacts.decisionBriefMarkdown}:{}) };
  await fenced(run.id, token, async tx => {
    await authorizedEvidence(tx,run.project.userId,run.projectId,evidence);
    await tx.researchSnapshot.update({ where: { id: snapshot.id }, data: { artifacts: JSON.stringify(artifacts) } });
    for (const [type, markdown] of Object.entries({ research_report: artifacts.report, action_plan: artifacts.actionPlan, prd: artifacts.prd, coding_prompt: artifacts.prompt })) {
      if (markdown) await tx.aiOutput.upsert({ where: { id: `research-${snapshot.id}-${type}` }, create: { id: `research-${snapshot.id}-${type}`, projectId: run.projectId, type, content: JSON.stringify({ markdown, snapshot_id: snapshot.id, research_revision: state.revision, mode }), modelName: "research-v3", promptVersion: "research-v3" }, update: {} });
    }
    await tx.validationRun.update({ where: { id: run.id }, data: { status: "completed", currentStage: "complete", completedAt: new Date() } });
  });
}

async function clarifyResearchOperation(runId: string, body: { answers?: unknown; message?: unknown }) {
  await locked(runId, async(run, token) => {
    if (run.status !== "clarifying") throw new ResearchError("This run is not waiting for clarification.");
    const answers = z.record(z.string().max(20_000)).parse(body.answers || {});
    const state = stateOf(run);
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!Object.keys(answers).length && !message) throw new ResearchError("Provide an answer or say what is unknown.", "INVALID_INPUT", 400);
    state.answers = { ...state.answers, ...answers };
    state.messages.push({ role: "user", content: message || JSON.stringify(answers) }); state.questions = [];
    await fenced(runId, token, tx => tx.validationRun.update({ where: { id: runId }, data: { researchState: JSON.stringify(state), status: "running", currentStage: "planning", error: null } }));
  });
  return getResearchRun(runId);
}

async function editResearchPlanOperation(runId: string, raw: unknown) {
  const plan = planSchema.parse(raw);
  validateResearchTasks(plan.tasks, plan);
  if (plan.sourceIds.some(id=>!sourceCatalog().some(s=>s.id===id))) throw new ResearchError("Unknown source in plan.", "INVALID_PLAN", 400);
  await locked(runId, async(run, token) => {
    if (run.status !== "awaiting_plan") throw new ResearchError("Plans can be edited before approval. Start a new research revision to change a confirmed plan.");
    const state = stateOf(run); state.planVersion++; state.markets = plan.markets; state.sourceIds = plan.sourceIds;
    await fenced(runId, token, async tx => {
      await tx.researchPlan.create({ data: { runId, revision: state.revision, version: state.planVersion, data: JSON.stringify(plan) } });
      await tx.validationRun.update({ where: { id: runId }, data: { objective: plan.objective, researchState: JSON.stringify(state) } });
    });
  });
  return getResearchRun(runId);
}

async function approveResearchPlanOperation(runId: string, version: number) {
  await locked(runId, async(run, token) => {
    if (run.status !== "awaiting_plan") throw new ResearchError("This run is not waiting for plan approval.");
    const state = stateOf(run);
    const row = await prisma.researchPlan.findFirstOrThrow({ where: { runId, revision: state.revision }, orderBy: { version: "desc" } });
    if (row.version !== version) throw new ResearchError("The plan changed. Review the latest version.", "STALE_PLAN");
    const plan = planSchema.parse(JSON.parse(row.data));
    const memoryOptions=state.modelRecoveryPolicy===MODEL_RECOVERY_PROTOCOL?{
      asOf:row.createdAt.toISOString(),
      withModelTask:<T>(identity:unknown,operation:()=>Promise<T>)=>recoverableModelTask(run,token,state,"memory_applicability",identity,operation),
    }:undefined;
    const existing = [...await existingProjectEvidence(run),...await queryMemory(run.project.userId,run.projectId,run.objective,plan.markets,run.id,state.textPolicy,memoryOptions)];
    await fenced(runId, token, async tx => {
      await tx.researchPlan.update({ where: { id: row.id }, data: { approvedAt: new Date() } });
      await enqueue(tx, runId, state, plan, plan.tasks);
      await storeEvidence(tx, runId, state.revision, existing, plan.hypotheses.map(h=>h.id));
      for(const gap of initialGaps(plan))await tx.researchGapV3.upsert({where:{runId_revision_gapKey:{runId,revision:state.revision,gapKey:gap.id}},create:{runId,revision:state.revision,gapKey:gap.id,hypothesisId:gap.hypothesisId,kind:gap.kind,language:gap.language,region:gap.region,status:gap.status,data:JSON.stringify(gap)},update:{}});
      // Carried/imported materials are candidate context for the new questions,
      // not automatic support. The evaluator still must validate relevance/quotes.
      await tx.researchEvidence.updateMany({ where: { runId, revision: state.revision, hypothesisIds: "[]" }, data: { hypothesisIds: JSON.stringify(plan.hypotheses.map(h=>h.id)) } });
      await tx.agentDecision.create({ data: { runId, decision: "PLAN_APPROVED", rationale: `User approved plan version ${version}, research revision ${state.revision}.` } });
      await tx.validationRun.update({ where: { id: runId }, data: { status: "running", currentStage: "executing", error: null } });
    });
  });
  return getResearchRun(runId);
}

async function approveResearchConclusionOperation(runId: string, input: { snapshotId: string; mode: string; approved: boolean }) {
  if (!input.approved) return controlResearch(runId, "pause");
  const mode = z.enum(["report", "mvp", "experiment"]).parse(input.mode);
  await locked(runId, async(run, token) => {
    if (run.status !== "awaiting_approval") throw new ResearchError("This run is not awaiting conclusion approval.");
    const state = stateOf(run);
    const snapshot = await prisma.researchSnapshot.findUniqueOrThrow({ where: { runId_revision: { runId, revision: state.revision } } });
    if (snapshot.id !== input.snapshotId) throw new ResearchError("The evidence snapshot changed. Review the latest report.", "STALE_SNAPSHOT");
    await authorizedEvidence(prisma,run.project.userId,run.projectId,JSON.parse(snapshot.evidence));
    const evaluation: ResearchEvaluation = JSON.parse(snapshot.evaluation);
    if(state.evaluationProtocol===BOUND_EVALUATION_PROTOCOL)assertBoundEvaluation(evaluation,JSON.parse(snapshot.plan),JSON.parse(snapshot.evidence));
    if (mode === "mvp" && (evaluation.sufficiency !== "sufficient" || evaluation.opportunity !== "promising")) throw new ResearchError("Validated MVP materials require sufficient promising evidence. Choose experiment explicitly for an unvalidated trial.", "EVIDENCE_GATE");
    state.artifactMode = mode;
    await fenced(runId, token, async tx => {
      await authorizedEvidence(tx,run.project.userId,run.projectId,JSON.parse(snapshot.evidence));
      await tx.researchSnapshot.update({ where: { id: snapshot.id }, data: { approvedAt: new Date() } });
      await saveConfirmedConclusion(tx,{userId:run.project.userId,projectId:run.projectId,snapshotId:snapshot.id});
      await tx.agentDecision.create({ data: { runId, decision: "APPROVED", rationale: `User confirmed snapshot ${snapshot.id} and chose ${mode} materials.`, evidenceIds: JSON.stringify([snapshot.id]) } });
      await tx.validationRun.update({ where: { id: runId }, data: { approvalStatus: "approved", status: "running", currentStage: "artifacts", researchState: JSON.stringify(state) } });
    });
  });
  return getResearchRun(runId);
}

type ResearchResumeInput = { supplement?: string; direct_feedback_confirmed?: boolean; research_again?: boolean; retry_failed?: boolean; upgrade_execution_policy?: boolean };

async function controlResearchOperation(runId: string, action: "pause" | "resume" | "cancel", body: ResearchResumeInput = {}) {
  if (body.direct_feedback_confirmed && !body.supplement?.trim()) throw new ResearchError("Provide the original first-hand feedback before confirming its provenance.");
  if (action !== "resume") {
    await prisma.$transaction(async tx => {
      const current=await tx.validationRun.findUniqueOrThrow({where:{id:runId},include:projectInclude});
      assertRequestVersion(current,current.project.userId,true);
      const changed = await tx.validationRun.updateMany({ where: { id: runId, engineVersion: 3, status: { notIn: ["cancelled", "completed"] } }, data: { status: action === "cancel" ? "cancelled" : "paused", leaseToken: null, leaseUntil: null } });
      if (changed.count) await tx.agentStep.updateMany({ where: { runId, status: "running" }, data: { status: "interrupted", error: action === "cancel" ? "Cancelled by user" : "Paused by user", completedAt: new Date() } });
    });
    return getResearchRun(runId);
  }
  await locked(runId, async(run, token) => {
    const state = stateOf(run);
    if(body.upgrade_execution_policy&&!hasCurrentExecutionPolicy(state)){
      if(body.research_again||body.supplement?.trim()||!["running","paused","failed"].includes(run.status)||state.snapshotId)
        throw new ResearchError("Upgrade only an unfinished checkpoint without a delivered snapshot. For an existing report create a new research revision.","POLICY_UPGRADE_REQUIRES_UNFINISHED_CHECKPOINT");
      await prisma.$transaction(async tx=>{
        const held=await tx.validationRun.updateMany({where:{id:runId,leaseToken:token,leaseUntil:{gt:new Date()},status:run.status},data:{leaseToken:token}});
        if(held.count!==1)throw new ResearchError("Research changed during policy upgrade.","STALE_EXECUTION");
        // Changing policies changes logical request identities. An unresolved
        // physical attempt must not escape its consumed quota through upgrade.
        if(state.inflightWork||(await pendingUnknownModelAttemptIds(tx,run.project.userId,runId,state.revision)).length)
          throw new ResearchError("Policy changes with registered in-flight work or retained unknown attempts require a separately reviewed transition. Resume under the current policies to preserve their quota.","POLICY_UPGRADE_REQUIRES_RESOLVED_INFLIGHT_WORK");
        if(await tx.researchEvaluation.findFirst({where:{runId,revision:state.revision},select:{id:true}}))throw new ResearchError("An existing evaluation needs a new research revision, not an in-place policy upgrade.","POLICY_UPGRADE_REQUIRES_NEW_REVISION");
        const before={...state};
        Object.assign(state,RESEARCH_EXECUTION_POLICIES,{evaluationWork:undefined,contentBlock:undefined,allowedUnknownAttemptIds:[]});
        assertExecutionPolicyBundle(state);
        const sequence=(await tx.agentStep.aggregate({where:{runId},_max:{sequence:true}}))._max.sequence||0;
        const transition=await tx.agentStep.create({data:{runId,sequence:sequence+1,stage:run.currentStage,tool:"execution_policy_upgrade",status:"completed",input:JSON.stringify({revision:state.revision,policyBundle:RESEARCH_EXECUTION_POLICY_BUNDLE,policies:RESEARCH_EXECUTION_POLICIES,explicitOwnerRequest:true}),output:JSON.stringify({protocol:"execution-policy-transition-v2",priorResearchState:before,newPolicies:RESEARCH_EXECUTION_POLICIES,effectivePoliciesVerified:true,planAuthorizationUnchanged:true,originalCheckpointsRetained:true}),startedAt:new Date(),completedAt:new Date()}});
        await tx.researchMemoryAudit.create({data:{userId:run.project.userId,action:"research_execution_policy_upgraded",targetId:runId,data:JSON.stringify({protocol:"execution-policy-transition-v2",revision:state.revision,stepId:transition.id,priorStateHash:boundHash(before),policyBundle:RESEARCH_EXECUTION_POLICY_BUNDLE,newPolicies:RESEARCH_EXECUTION_POLICIES,effectivePoliciesVerified:true,planAuthorizationUnchanged:true})}});
        await tx.validationRun.update({where:{id:runId},data:{researchState:JSON.stringify(state)}});
        if(!await tx.validationRun.findFirst({where:{id:runId,leaseToken:token,leaseUntil:{gt:new Date()}}}))throw new ResearchError("Policy upgrade lease expired.","STALE_EXECUTION");
      });
    }
    if (body.research_again || body.supplement?.trim() || run.status === "completed" || (body.retry_failed && state.snapshotId)) {
      const oldScope = { runId, revision: state.revision };
      const oldEvidence = await prisma.researchEvidence.findMany({ where: oldScope });
      if (body.retry_failed) {
        const failedTasks = await prisma.researchTask.findMany({ where: { ...oldScope, status: "failed" } });
        state.messages.push({ role: "user", content: `Source configuration was corrected. In the new revision, plan retries for these failed in-scope collection tasks: ${JSON.stringify(failedTasks.map(task => JSON.parse(task.spec)))}` });
      }
      const progressReset=informationProgressResetAudit(state);
      state.revision++; state.planVersion = 0; state.round = 1; state.noProgressRounds = 0; state.lastEvidenceCount = 0;
      state.questions = []; state.stopReason = null; state.artifactMode = undefined; state.snapshotId = undefined; state.dirtyHypothesisIds=undefined; state.baseEvaluation=undefined; state.scopeReuseParent=undefined; state.informationKeys=[]; state.corrections=[];
      state.informationProgress=createInformationProgress();
      state.evaluationWork=undefined;
      state.contentBlock=undefined;
      state.allowedUnknownAttemptIds=[];
      state.inflightWork=undefined;
      if (body.supplement?.trim()) state.messages.push({ role: "user", content: body.supplement.trim() });
      // Resume operations are allowed from paused state; atomically fence and reopen before copying.
      await prisma.$transaction(async tx => {
        const reopened = await tx.validationRun.updateMany({ where: { id: runId, leaseToken: token, leaseUntil:{gt:new Date()} }, data: { status: "running", currentStage: "planning", approvalStatus: "not_requested", completedAt: null, error: null, researchState: JSON.stringify(state) } });
        if (reopened.count !== 1) throw new ResearchError("Research changed during resume.", "STALE_EXECUTION");
        if(state.modelRecoveryPolicy===MODEL_RECOVERY_PROTOCOL)await tx.agentStep.updateMany({where:{runId,status:"running"},data:{status:"interrupted",error:"Prior step observed unfinished when a new research revision was explicitly requested; original output retained.",completedAt:new Date()}});
        await authorizedEvidence(tx,run.project.userId,run.projectId,readEvidence(oldEvidence).filter(e=>!isExcluded(e)));
        for (const row of oldEvidence) {const copy=await tx.researchEvidence.create({ data: { runId, revision: state.revision, dedupeKey: row.dedupeKey, contentHash: row.contentHash, independentKey: row.independentKey, sourceId: row.sourceId, kind: row.kind, url: row.url, data: row.data, hypothesisIds: "[]" } });const link=await tx.researchEvidenceLink.findUnique({where:{evidenceId:row.id}});if(link)await tx.researchEvidenceLink.create({data:{evidenceId:copy.id,versionId:link.versionId,projectId:run.projectId}});}
        await tx.researchRevisionV3.create({data:{runId,revision:state.revision,parentRevision:state.revision-1,kind:"supplement",changedHypothesisIds:"[]",data:JSON.stringify({newPlanApprovalRequired:true,informationProgressReset:progressReset})}});
        if (body.supplement?.trim()) await storeEvidence(tx, runId, state.revision, [{ sourceId: "manual", url: `manual:revision-${state.revision}`, text: body.supplement.trim(), kind: "manual", retrievedAt: new Date().toISOString(), language: /[\u3400-\u9fff]/.test(body.supplement) ? "zh" : "en", method: "user_supplement", completeness: "full", metadata: { directFeedbackVerified: body.direct_feedback_confirmed === true, provenance: body.direct_feedback_confirmed ? "user_attested_firsthand" : "unverified_user_context", ...(body.direct_feedback_confirmed ? { attestedBy: run.project.userId, attestedAt: new Date().toISOString() } : {}), paymentVerified: false } }], []);
      });
    } else {
      if(state.contentBlock||state.evaluationWork?.status==="blocked")throw new ResearchError("The content failed verification, not transport. Review its preserved diagnostics and start a new research revision; unchanged resume cannot retry until an answer passes.","BOUND_EVALUATION_BLOCKED");
      const orphan=state.modelRecoveryPolicy===MODEL_RECOVERY_PROTOCOL&&run.status==="running"?await prisma.agentStep.findFirst({where:{runId,status:"running"},select:{id:true}}):null;
      const pendingUnknown=state.modelRecoveryPolicy===MODEL_RECOVERY_PROTOCOL?await pendingUnknownModelAttemptIds(prisma,run.project.userId,runId,state.revision):[];
      if (!["paused", "failed"].includes(run.status) && !body.retry_failed&&!orphan&&!pendingUnknown.length&&!body.upgrade_execution_policy) throw new ResearchError("Only paused, failed or checkpoint-interrupted research can be resumed.");
      const plan = await prisma.researchPlan.findFirst({ where: { runId, revision: state.revision }, orderBy: { version: "desc" } });
      const nextStatus = state.questions.length ? "clarifying" : plan && !plan.approvedAt ? "awaiting_plan" : run.currentStage === "reporting" && run.approvalStatus === "requested" ? "awaiting_approval" : "running";
      await prisma.$transaction(async tx => {
        const reopened = await tx.validationRun.updateMany({ where: { id: runId, leaseToken: token, leaseUntil:{gt:new Date()} }, data: { status: nextStatus, error: null, ...(body.retry_failed && plan?.approvedAt ? { currentStage: "executing" } : {}) } });
        if (reopened.count !== 1) throw new ResearchError("Research changed during resume.", "STALE_EXECUTION");
        if(state.modelRecoveryPolicy===MODEL_RECOVERY_PROTOCOL){
          const inherited=await tx.agentStep.findMany({where:{runId,status:"running"},select:{id:true}});
          state.allowedUnknownAttemptIds=await pendingUnknownModelAttemptIds(tx,run.project.userId,runId,state.revision);
          await tx.agentStep.updateMany({where:{runId,status:"running"},data:{status:"interrupted",error:"Observed unfinished at explicit checkpoint resume; previous response/outcome is not inferred and original output is retained.",completedAt:new Date()}});
          await tx.validationRun.update({where:{id:runId},data:{researchState:JSON.stringify(state)}});
          await tx.researchMemoryAudit.create({data:{userId:run.project.userId,action:"research_checkpoint_resumed",targetId:runId,data:JSON.stringify({protocol:MODEL_RECOVERY_PROTOCOL,revision:state.revision,interruptedStepIds:inherited.map(s=>s.id),allowedUnknownAttemptIds:state.allowedUnknownAttemptIds,priorCallOutcomesPreserved:true})}});
        }
        await tx.researchTask.updateMany({ where: { runId, revision: state.revision, status: "running" }, data: { status: "pending" } });
        if (body.retry_failed) await tx.researchTask.updateMany({ where: { runId, revision: state.revision, status: "failed" }, data: { status: "pending", attempts: 0, nextAttemptAt: null, error: null, completedAt: null } });
      });
    }
  });
  return getResearchRun(runId);
}

export const clarifyResearch = (runId: string, body: { answers?: unknown; message?: unknown }) => researchGraphCommand(runId, "clarification", () => clarifyResearchOperation(runId, body));
export const editResearchPlan = (runId: string, plan: unknown) => researchGraphCommand(runId, "plan_edit", () => editResearchPlanOperation(runId, plan));
export const approveResearchPlan = (runId: string, version: number) => researchGraphCommand(runId, "plan_confirmation", () => approveResearchPlanOperation(runId, version));
export const approveResearchConclusion = (runId: string, input: { snapshotId: string; mode: string; approved: boolean }) => researchGraphCommand(runId, "conclusion_confirmation", () => approveResearchConclusionOperation(runId, input));
export const controlResearch = (runId: string, action: "pause" | "resume" | "cancel", body: ResearchResumeInput = {}) => researchGraphCommand(runId, action, () => controlResearchOperation(runId, action, body));
