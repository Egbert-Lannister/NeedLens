import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ResearchEvaluation, ResearchPlan, EvidenceInput } from "../types";
import type { ExperimentCard } from "./experiments";
import type { ResearchClaim } from "./types";

const holder = vi.hoisted(() => ({ client: null as unknown as PrismaClient, cards: [] as unknown[], model: vi.fn(), source:vi.fn() }));
vi.mock("@/lib/db", () => ({ get prisma() { return holder.client; } }));
vi.mock("../model", async original => ({ ...await original<typeof import("../model")>(), researchJson: holder.model }));
vi.mock("./experiments", async original => ({ ...await original<typeof import("./experiments")>(), draftExperiments: vi.fn(async () => holder.cards) }));
vi.mock("../deep-connectors", async original => ({...await original<typeof import("../deep-connectors")>(),collectDeepPage:holder.source}));
import { mutateResearchInsights, getResearchInsights, remapEvaluation } from "./revisions";
import { draftExperiments } from "./experiments";
import { evidenceIdentity, readEvidence } from "../evidence";
import { saveDocumentVersion } from "../memory/store";
import { purgeMaterial } from "../memory/deletion";
import { EVALUATION_INPUT_POLICY, evaluateResearch } from "./evaluation";
import { fixtureReviewedClaims } from "./semantic-review.fixtures";
import { PROPOSITION_AUDIENCE_ROLE_POLICY } from "./audience-policy";
import { PROPOSITION_SEMANTIC_POLICY_REVISION } from "./semantic-review";
import { fixtureSelectionWire } from "./evaluation-selection.fixtures";
import { semanticReviewSummary,selectSemanticReviewBatch } from "./semantic-review";
import { renderResearchReport } from "./artifacts";
import { controlResearch,advanceResearchRun } from "./controller";
import { extractClaims,factInformationUnits,mergeClaim } from "./claims";
import { advanceInformationProgress, createInformationProgress } from "./information-progress";
import { prepareAnalysisChunks,registerAnalysis,selectAnalysisBatch } from "./analysis-scope";
import { ResearchModelError } from "../model";
import { currentQuoteFidelityFailure,recordQuoteFidelityBatchFailure } from "./quote-fidelity-failure";
import { semanticReviewUnits } from "./semantic-review";
import { selectQuoteFidelityBatch } from "./quote-fidelity";
import { currentQuoteFidelity } from "./quote-fidelity-policy";

const folder = mkdtempSync(path.join(tmpdir(), "need2code-revisions-"));
const url = `file:${path.join(folder, "test.db").replaceAll("\\", "/")}`;
const guard = (expectedRevision: number) => ({ expectedRevision, idempotencyKey: crypto.randomUUID() });
let userId: string, otherUserId: string, projectId: string;
const plan: ResearchPlan = { objective: "Validate local notes", targetUsers: "Independent makers", markets: [{ language: "en", priority: 1 }], hypotheses: ["h1", "h2"].map(id => ({ id, question: `Question ${id}`, importance: "core", requiresDirectFeedback: false })), sourceIds: ["web"], tasks: [], assumptions: [] };
const card: ExperimentCard = { template: "interview", title: "Interview for h1", hypothesisIds: ["h1"], audience: "Makers", recruitment: "Invite consenting makers yourself", steps: ["Ask about past behavior"], questions: ["What happened last time?"], metrics: [{ name: "past behavior", definition: "examples", decisionRule: "Review after 5 interviews", proposed: true }], risks: ["Self-report bias"], materials: ["Interview guide"], features: [{ name: "Note input", hypothesisId: "h1", kind: "experiment", measurement: "Task completion" }], limitations: ["Not verified payment"] };

beforeAll(async () => {
  holder.client = new PrismaClient({ datasourceUrl: url });
  await holder.client.$executeRawUnsafe("PRAGMA user_version = 0");
  execFileSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe", timeout: 90_000 });
  userId = (await holder.client.user.create({ data: { email: "revision-owner@example.invalid", passwordHash: "fixture" } })).id;
  otherUserId = (await holder.client.user.create({ data: { email: "revision-other@example.invalid", passwordHash: "fixture" } })).id;
  projectId = (await holder.client.project.create({ data: { userId, title: "Revision fixture", ideaDescription: "fixture" } })).id;
  holder.cards = ["interview", "prototype", "concierge_trial", "behavior_payment"].map(template => ({ ...card, template }));
}, 120_000);
afterAll(async () => { await holder.client?.$disconnect(); if (path.resolve(folder).startsWith(path.resolve(tmpdir()) + path.sep)) rmSync(folder, { recursive: true, force: true }); });

async function fixture() {
  const run = await holder.client.validationRun.create({ data: { projectId, objective: plan.objective, engineVersion: 3, serverAdvance: false, status: "completed", currentStage: "complete", researchState: JSON.stringify({ revision: 1, inputKind: "question", markets: plan.markets, sourceIds: plan.sourceIds, answers: {}, messages: [], questions: [], planVersion: 1, round: 1, noProgressRounds: 0, lastEvidenceCount: 2, stopReason: "questions_answered", sourceStatuses: [] }) } });
  await holder.client.researchPlan.create({ data: { runId: run.id, revision: 1, version: 1, data: JSON.stringify(plan), approvedAt: new Date() } });
  const evidenceIds: string[] = [];
  for (let i = 1; i <= 2; i++) {
    const input: EvidenceInput = { sourceId: "web", externalId: `${run.id}-${i}`, url: `https://example.org/${run.id}/${i}`, text: `Original statement for h${i}.`, kind: "discussion", language: "en", retrievedAt: new Date().toISOString(), method: "fixture", completeness: "full" };
    const evidence = await holder.client.researchEvidence.create({ data: { runId: run.id, revision: 1, ...evidenceIdentity(input), sourceId: input.sourceId, kind: input.kind, url: input.url, data: JSON.stringify(input), hypothesisIds: JSON.stringify([`h${i}`]) } });
    evidenceIds.push(evidence.id);
    await holder.client.$transaction(tx => saveDocumentVersion(tx, { userId, projectId, evidence: input, evidenceId: evidence.id }));
    const claim=mergeClaim(undefined,{ hypothesisId: `h${i}`, language: "en", semanticKey: `claim-${i}`, statement: input.text, stance: "support", citations: [{ evidenceId: evidence.id, quote: input.text }], evidenceIds: [evidence.id], limitations: [], relation: "new", independentKeys: [input.url] });
    await holder.client.researchClaimV3.create({ data: { runId: run.id, revision: 1, hypothesisId: `h${i}`, language: "en", semanticKey: claim.storageKey!, statement: input.text, data: JSON.stringify(claim) } });
    await holder.client.researchProcessedEvidenceV3.create({ data: { runId: run.id, revision: 1, evidenceId: `${evidence.id}:0` } });
    await holder.client.researchGapV3.create({ data: { runId: run.id, revision: 1, gapKey: `gap-${i}`, hypothesisId: `h${i}`, kind: "audience", language: "en", status: "answered", data: JSON.stringify({ id: `gap-${i}`, hypothesisId: `h${i}`, kind: "audience", language: "en", question: "Who?", expectedInformation: "Audience", status: "answered" }) } });
  }
  const evaluation: ResearchEvaluation = { hypotheses: evidenceIds.map((id, i) => ({ hypothesisId: `h${i + 1}`, status: "supported", supportingEvidenceIds: [id], opposingEvidenceIds: [], rationale: "Fixture original interpretation", gaps: [], citations: [{ evidenceId: id, quote: `Original statement for h${i + 1}.` }] })), sufficiency: "partial", opportunity: "uncertain", summary: "Fixture only", marketFindings: [{ language: "en", summary: "Fixture market", evidenceIds }], conflicts: [], unknowns: ["Payment unknown"], nextActions: ["Interview"], needsUserEvidence: true, suggestedTasks: [] };
  await holder.client.researchEvaluation.create({ data: { runId: run.id, revision: 1, round: 1, data: JSON.stringify(evaluation), newEvidenceCount: 2 } });
  const snapshot = await holder.client.researchSnapshot.create({ data: { runId: run.id, revision: 1, plan: JSON.stringify(plan), evidence: JSON.stringify(readEvidence(await holder.client.researchEvidence.findMany({ where: { runId: run.id } }))), evaluation: JSON.stringify(evaluation), report: "FROZEN original report", approvedAt: new Date() } });
  const checkpoint = await holder.client.collectionCheckpointV3.create({ data: { runId: run.id, revision: 1, taskKey: "checkpoint-key", sourceId: "web", request: JSON.stringify({ kind: "extract", sourceId: "web", url: "https://example.org", language: "en", hypothesisIds: ["h1"], rationale: "Read original" }), state: '{"cursor":"fixture-opaque"}' } });
  await holder.client.researchTask.create({ data: { runId: run.id, revision: 1, taskKey: "task-key", status: "completed", spec: JSON.stringify({ id: "task", kind: "extract", sourceId: "web", url: "https://example.org", language: "en", hypothesisIds: ["h1"], rationale: "Read original", checkpointId: checkpoint.id }) } });
  return { runId: run.id, evidenceIds, snapshot };
}
async function markRevisionConcluded(runId: string) {
  const run = await holder.client.validationRun.findUniqueOrThrow({ where: { id: runId } });
  const state = JSON.parse(run.researchState), evaluation = state.baseEvaluation;
  await holder.client.researchEvaluation.create({ data: { runId, revision: state.revision, round: 1, data: JSON.stringify(evaluation), newEvidenceCount: 0 } });
  await holder.client.researchSnapshot.create({ data: { runId, revision: state.revision, plan: JSON.stringify(plan), evidence: JSON.stringify(readEvidence(await holder.client.researchEvidence.findMany({ where: { runId, revision: state.revision } }))), evaluation: JSON.stringify(evaluation), report: "FIXTURE reassessment", approvedAt: new Date() } });
  await holder.client.validationRun.update({ where: { id: runId }, data: { status: "completed", currentStage: "complete" } });
}

async function regionOnlyFixture() {
  const f = await fixture(), scopedPlan: ResearchPlan = { ...plan, markets: [{ language: "en", region: "US", priority: 1 }] };
  await holder.client.researchPlan.updateMany({ where: { runId: f.runId, revision: 1 }, data: { data: JSON.stringify(scopedPlan) } });
  const run = await holder.client.validationRun.findUniqueOrThrow({ where: { id: f.runId } });
  await holder.client.validationRun.update({ where: { id: run.id }, data: { researchState: JSON.stringify({ ...JSON.parse(run.researchState), markets: scopedPlan.markets }) } });
  const snapshot = await holder.client.researchSnapshot.update({ where: { id: f.snapshot.id }, data: { plan: JSON.stringify(scopedPlan) } });
  return { ...f, snapshot, scopedPlan };
}

async function seedInformationState(runId:string){
  const run=await holder.client.validationRun.findUniqueOrThrow({where:{id:runId}}),prior={...JSON.parse(run.researchState),informationKeys:["legacy-union-key-for-audit"],noProgressRounds:1};
  const evidence=readEvidence(await holder.client.researchEvidence.findMany({where:{runId,revision:1}}));
  const rows=await holder.client.researchClaimV3.findMany({where:{runId,revision:1}}),claims=fixtureReviewedClaims({plan,evidence,claims:rows.map(row=>JSON.parse(row.data) as ResearchClaim)});
  for(const [index,row] of rows.entries())await holder.client.researchClaimV3.update({where:{id:row.id},data:{data:JSON.stringify(claims[index])}});
  const progress=advanceInformationProgress(prior,factInformationUnits(claims,evidence),[JSON.stringify(["evaluation-state-v1","h2","en","","supported"])],true);
  const state={...prior,informationProgress:{...progress.informationProgress,observedNoProgressRounds:2},informationKeys:progress.informationKeys,lastEvidenceCount:progress.lastEvidenceCount,noProgressRounds:2};
  await holder.client.validationRun.update({where:{id:runId},data:{researchState:JSON.stringify(state)}});
  expect(progress.audit.measurement).toBe("compatibility_baseline");expect(progress.audit.newInformationCount).toBeNull();expect(state.informationProgress.facts.credits).toHaveLength(2);
  return state;
}

describe("correction and experiment revisions (real SQLite, fixture model)", () => {
  it("preserves new-policy unaffected reviews through correction while keeping old snapshots and source rows unchanged",async()=>{
    const f=await fixture(),run=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}});
    const audiencePolicy=PROPOSITION_AUDIENCE_ROLE_POLICY;
    await holder.client.validationRun.update({where:{id:f.runId},data:{researchState:JSON.stringify({...JSON.parse(run.researchState),audiencePolicy,boundReviewProtocol:"locator-v2"})}});
    const rows=await holder.client.researchClaimV3.findMany({where:{runId:f.runId,revision:1},orderBy:{hypothesisId:"asc"}});
    const evidence=readEvidence(await holder.client.researchEvidence.findMany({where:{runId:f.runId,revision:1}}));
    const claims=fixtureReviewedClaims({plan,evidence,claims:rows.map(r=>JSON.parse(r.data)),audiencePolicy});
    // Explicitly synthetic new-policy audit; no real review success is asserted.
    claims[1].semanticReview!.citations[0].audienceFit="not_required";
    for(let i=0;i<rows.length;i++)await holder.client.researchClaimV3.update({where:{id:rows[i].id},data:{data:JSON.stringify(claims[i])}});
    const before=await holder.client.researchClaimV3.findMany({where:{runId:f.runId,revision:1},orderBy:{hypothesisId:"asc"}});
    const draft=await mutateResearchInsights(userId,f.runId,{...guard(1),action:"draftCorrections",items:[{kind:"interpretation",hypothesisId:"h1",reason:"Synthetic h1 correction only"}]});
    await mutateResearchInsights(userId,f.runId,{...guard(1),action:"applyCorrections",draftId:draft.result.draftId});
    const state=JSON.parse((await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}})).researchState);
    expect(state).toMatchObject({revision:2,audiencePolicy,boundReviewProtocol:"locator-v2"});
    const copied=await holder.client.researchClaimV3.findMany({where:{runId:f.runId,revision:2,hypothesisId:"h2"}});
    expect(copied).toHaveLength(1);expect(JSON.parse(copied[0].data).semanticReview).toMatchObject({policyRevision:PROPOSITION_SEMANTIC_POLICY_REVISION,citations:[{audienceFit:"not_required"}]});
    expect(await holder.client.researchClaimV3.findMany({where:{runId:f.runId,revision:1},orderBy:{hypothesisId:"asc"}})).toEqual(before);
    expect((await holder.client.researchSnapshot.findUniqueOrThrow({where:{id:f.snapshot.id}})).report).toBe("FROZEN original report");
  });
  it("retries technical quote failures in an owner-checked new revision without overwriting failure/snapshot or invoking a model",async()=>{
    const f=await fixture(),scope={runId:f.runId,revision:1};
    let evidence=readEvidence(await holder.client.researchEvidence.findMany({where:scope}));
    const rows=await holder.client.researchClaimV3.findMany({where:scope});
    const rawClaims=rows.map(row=>({...JSON.parse(row.data) as ResearchClaim,id:row.id})),processed=new Set<string>();
    for(;;){const work=selectAnalysisBatch({userId,...scope,plan,evidence,processedKeys:processed});if(!work.length)break;
      evidence=evidence.map(e=>registerAnalysis(e,work,rawClaims.filter(c=>work.some(w=>w.hypothesisId===c.hypothesisId&&c.citations.every(q=>q.evidenceId===w.chunk.evidenceId&&w.chunk.text.includes(q.quote))))));
      for(const w of work)processed.add(w.key);
    }
    for(const e of evidence){const row=await holder.client.researchEvidence.findUniqueOrThrow({where:{id:e.id}});await holder.client.researchEvidence.update({where:{id:e.id},data:{data:JSON.stringify({...JSON.parse(row.data),metadata:e.metadata})}});}
    await holder.client.researchProcessedEvidenceV3.deleteMany({where:scope});for(const key of processed)await holder.client.researchProcessedEvidenceV3.create({data:{...scope,evidenceId:key}});
    const claims=fixtureReviewedClaims({plan,evidence,claims:rows.map(row=>({...JSON.parse(row.data) as ResearchClaim,id:row.id}))});
    delete claims[0].quoteFidelityChecks;
    const reviewInput={plan,evidence,claims,reviewScope:scope};
    const units=semanticReviewUnits(reviewInput),error=new ResearchModelError("Synthetic invalid output","INVALID_MODEL_OUTPUT",{attempts:[0,1].map(i=>({finishReason:"stop",outputTokens:2,outputCharacters:20,failureKind:"schema",responseSha256:String(i+1).repeat(64)}))});
    const failed=recordQuoteFidelityBatchFailure({claims,scope,batch:[units[0]],payload:{synthetic:true},error})!;
    expect(failed.technicalFailedUnits).toBe(1);
    for(let i=0;i<rows.length;i++)await holder.client.researchClaimV3.update({where:{id:rows[i].id},data:{data:JSON.stringify(failed.claims[i])}});
    const oldFailure=JSON.stringify(failed.claims[0].quoteFidelityFailures),oldSnapshot=await holder.client.researchSnapshot.findUniqueOrThrow({where:{id:f.snapshot.id}});
    const key=crypto.randomUUID(),command={action:"retryQuoteChecks",expectedRevision:1,idempotencyKey:key};
    holder.model.mockClear();
    const result=await mutateResearchInsights(userId,f.runId,command,projectId);
    expect(result.result.revision).toBe(2);expect(holder.model).not.toHaveBeenCalled();
    const run=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}}),state=JSON.parse(run.researchState);
    expect(run).toMatchObject({status:"running",currentStage:"analyzing",approvalStatus:"pending"});expect(state.dirtyHypothesisIds).toEqual(["h1"]);
    const newPlan=await holder.client.researchPlan.findFirstOrThrow({where:{runId:f.runId,revision:2}});expect(newPlan.data).toBe(JSON.stringify(plan));expect(newPlan.approvedAt).not.toBeNull();
    const copied=(await holder.client.researchClaimV3.findMany({where:{runId:f.runId,revision:2}})).map(row=>({...JSON.parse(row.data) as ResearchClaim,id:row.id}));
    const copiedEvidence=readEvidence(await holder.client.researchEvidence.findMany({where:{runId:f.runId,revision:2}}));
    const next={plan,evidence:copiedEvidence,claims:copied,reviewScope:{runId:f.runId,revision:2}};
    expect(copied).toHaveLength(2);expect(semanticReviewUnits(next).every(u=>u.review)).toBe(true);
    expect(semanticReviewUnits(next).every(u=>!currentQuoteFidelityFailure(u,next.reviewScope))).toBe(true);expect(selectQuoteFidelityBatch(next).map(u=>u.claim.hypothesisId)).toEqual(["h1"]);
    expect(currentQuoteFidelity(semanticReviewUnits(next).find(u=>u.claim.hypothesisId==="h2")!)).toBeDefined();
    const copiedKeys=(await holder.client.researchProcessedEvidenceV3.findMany({where:{runId:f.runId,revision:2}})).map(r=>r.evidenceId);
    expect(selectAnalysisBatch({userId,runId:f.runId,revision:2,plan,evidence:copiedEvidence,processedKeys:copiedKeys})).toEqual([]);
    expect(copied.find(c=>c.hypothesisId==="h1")!.quoteFidelityFailures).toEqual(failed.claims[0].quoteFidelityFailures);
    expect(JSON.stringify(JSON.parse((await holder.client.researchClaimV3.findUniqueOrThrow({where:{id:rows[0].id}})).data).quoteFidelityFailures)).toBe(oldFailure);
    expect(await holder.client.researchSnapshot.findUniqueOrThrow({where:{id:f.snapshot.id}})).toEqual(oldSnapshot);
    const history=await holder.client.researchRevisionV3.findFirstOrThrow({where:{runId:f.runId,revision:2}});expect(history.kind).toBe("quote_check_retry");expect(JSON.parse(history.data).sameApprovedScope).toBe(true);
    expect((await mutateResearchInsights(userId,f.runId,command,projectId)).result.revision).toBe(2);expect(await holder.client.researchRevisionV3.count({where:{runId:f.runId}})).toBe(1);
    await expect(mutateResearchInsights(userId,f.runId,{...command,action:"draftExperiments"},projectId)).rejects.toMatchObject({code:"IDEMPOTENCY_CONFLICT"});
    await expect(mutateResearchInsights(userId,f.runId,{...command,idempotencyKey:crypto.randomUUID()},projectId)).rejects.toMatchObject({code:"REVISION_CONFLICT"});
    await expect(mutateResearchInsights(otherUserId,f.runId,command,projectId)).rejects.toMatchObject({code:"NOT_FOUND"});
  });
  it("refuses a technical-check retry without a current bound failure or with client-expanded scope",async()=>{
    const f=await fixture(),command={action:"retryQuoteChecks",expectedRevision:1,idempotencyKey:crypto.randomUUID()};
    await expect(mutateResearchInsights(userId,f.runId,command,projectId)).rejects.toMatchObject({code:"NO_RETRYABLE_QUOTE_CHECKS"});
    await expect(mutateResearchInsights(userId,f.runId,{...command,hypothesisIds:["h2"]},projectId)).rejects.toThrow();
    expect(await holder.client.researchRevisionV3.count({where:{runId:f.runId}})).toBe(0);
    expect((await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}})).status).toBe("completed");
  });
  it("retains verified analysis-v1 work and unaffected reviews through dirty reanalysis and subsequent collection",async()=>{
    const f=await fixture();
    // Both hypotheses already have authority to inspect both originals. A new
    // analysis registration must not impersonate a new source/permission change.
    await holder.client.researchEvidence.updateMany({where:{runId:f.runId},data:{hypothesisIds:'["h1","h2"]'}});
    const claimRows=await holder.client.researchClaimV3.findMany({where:{runId:f.runId}}),claims=claimRows.map(r=>JSON.parse(r.data) as ResearchClaim);
    let originals=readEvidence(await holder.client.researchEvidence.findMany({where:{runId:f.runId}}));
    const done=new Set<string>();
    for(;;){
      const works=selectAnalysisBatch({userId,runId:f.runId,revision:1,plan,evidence:originals,processedKeys:done});if(!works.length)break;
      originals=originals.map(e=>registerAnalysis(e,works,claims.filter(c=>works.some(w=>w.hypothesisId===c.hypothesisId&&c.citations.every(q=>q.evidenceId===w.chunk.evidenceId&&w.chunk.text.includes(q.quote))))));
      for(const work of works)done.add(work.key);
    }
    expect(done.size).toBe(4);
    for(const e of originals){const row=await holder.client.researchEvidence.findUniqueOrThrow({where:{id:e.id}});await holder.client.researchEvidence.update({where:{id:e.id},data:{data:JSON.stringify({...JSON.parse(row.data),metadata:e.metadata})}});}
    await holder.client.researchProcessedEvidenceV3.deleteMany({where:{runId:f.runId}});
    for(const key of done)await holder.client.researchProcessedEvidenceV3.create({data:{runId:f.runId,revision:1,evidenceId:key}});
    const reviewed=fixtureReviewedClaims({plan,evidence:originals,claims});
    for(let i=0;i<claimRows.length;i++)await holder.client.researchClaimV3.update({where:{id:claimRows[i].id},data:{data:JSON.stringify(reviewed[i])}});
    const evaluation=JSON.parse(f.snapshot.evaluation) as ResearchEvaluation;
    evaluation.evaluationInputPolicy=EVALUATION_INPUT_POLICY;evaluation.semanticReviewSummary=semanticReviewSummary({plan,evidence:originals,claims:reviewed});
    await holder.client.researchSnapshot.update({where:{id:f.snapshot.id},data:{evaluation:JSON.stringify(evaluation),evidence:JSON.stringify(originals)}});
    const oldSnapshot=await holder.client.researchSnapshot.findUniqueOrThrow({where:{id:f.snapshot.id}});
    const oldEvidence=await holder.client.researchEvidence.findMany({where:{runId:f.runId,revision:1},orderBy:{id:"asc"}});
    const oldClaims=await holder.client.researchClaimV3.findMany({where:{runId:f.runId,revision:1},orderBy:{id:"asc"}});
    const oldProcessed=await holder.client.researchProcessedEvidenceV3.findMany({where:{runId:f.runId,revision:1},orderBy:{id:"asc"}});
    const draft=await mutateResearchInsights(userId,f.runId,{action:"draftCorrections",...guard(1),items:[{kind:"interpretation",hypothesisId:"h1",evidenceId:f.evidenceIds[0],reason:"Reassess the actor in this original, not a new fact"}]});
    const applied=await mutateResearchInsights(userId,f.runId,{action:"applyCorrections",...guard(1),draftId:draft.result.draftId});
    expect(applied.insights.claims.map(c=>c.hypothesisId)).toEqual(["h2"]);
    expect(await holder.client.researchProcessedEvidenceV3.count({where:{runId:f.runId,revision:2}})).toBe(2);
    const cached=applied.insights.claims[0].semanticReview;
    const usage={purpose:"fixture",model:"fixture-no-network",inputTokens:0,outputTokens:0,totalTokens:0,durationMs:0,estimatedCostUsd:null,status:"success",createdAt:new Date(0).toISOString()};
    holder.model.mockReset();holder.source.mockReset();
    holder.model.mockImplementation(async(_user:string,purpose:string,_system:string,context:Record<string,unknown>)=>{
      if(purpose==="research_claims")return {data:{claims:[]},usage};
      if(purpose==="research_v3_evaluation"){
        const c=context as {activeHypothesisRefs:string[];frozenFindings:Array<{hypothesisRef:string;supportRefs:string[]}>};
        expect(c.activeHypothesisRefs).toEqual(["h0"]);expect(c.frozenFindings.map(f=>f.hypothesisRef)).toEqual(["h1"]);
        return {data:fixtureSelectionWire({findings:[{hypothesisRef:"h0",status:"insufficient",supportRefs:[],opposeRefs:[],contextRefs:[],rationale:"Needs additional original observations",gaps:["A public follow-up remains useful"]}],sufficiency:"partial",opportunity:"uncertain",summary:"Unresolved fixture question",markets:[{marketRef:"m0",summary:"Fixture scope",refs:c.frozenFindings[0].supportRefs}],conflicts:[],unknowns:[],nextActions:[],needsUserEvidence:true,needsPublicEvidence:true,gapUpdates:[],paymentRefs:[],oppositionDismissals:[]},context),usage};
      }
      throw Error(`UNEXPECTED_MODEL_PURPOSE_${purpose}`);
    });
    try{
      expect((await advanceResearchRun(f.runId)).current_stage).toBe("analyzing"); // Only dirty h1, both originals.
      const first=holder.model.mock.calls[0][3] as {goal:{hypotheses:Array<{id:string}>}};expect(first.goal.hypotheses.map(h=>h.id)).toEqual(["h1"]);
      const afterDirty=await getResearchInsights(userId,f.runId);
      expect(afterDirty.claims[0].semanticReview).toEqual(cached);
      const view=await advanceResearchRun(f.runId);expect(view.current_stage).toBe("evaluating");expect(holder.model).toHaveBeenCalledTimes(1);
      const state=JSON.parse((await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}})).researchState);
      expect(selectSemanticReviewBatch({plan,evidence:view.research.evidence,claims:afterDirty.claims,corrections:state.corrections})).toEqual([]);
      expect((await advanceResearchRun(f.runId)).current_stage).toBe("replanning");
      expect(JSON.parse((await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}})).researchState).dirtyHypothesisIds).toBeUndefined();
      // The existing registered checkpoint is continued through the actual
      // executor; only this source response is a synthetic no-network fixture.
      expect((await advanceResearchRun(f.runId)).current_stage).toBe("executing");
      const fresh:EvidenceInput={sourceId:"web",url:`https://example.org/${f.runId}/followup`,text:"A newly collected public fixture observation.",kind:"discussion",language:"en",retrievedAt:new Date().toISOString(),method:"fixture",completeness:"full"};
      holder.source.mockResolvedValue({status:"available",warnings:[],evidence:[fresh],coverage:{body:"full",replies:"none_confirmed",scope:"One fixture follow-up"}});
      await advanceResearchRun(f.runId);expect(holder.source).toHaveBeenCalledOnce();
      expect((await advanceResearchRun(f.runId)).current_stage).toBe("analyzing");
      await advanceResearchRun(f.runId);await advanceResearchRun(f.runId);
      expect((await advanceResearchRun(f.runId)).current_stage).toBe("evaluating");
      const extractionCalls=holder.model.mock.calls.filter(call=>call[1]==="research_claims");expect(extractionCalls).toHaveLength(3);
      for(const call of extractionCalls.slice(1))expect((call[3] as {sourceContext:Array<{url:string}>}).sourceContext.map(s=>s.url)).toEqual([fresh.url]);
      expect(extractionCalls.slice(1).map(call=>(call[3] as {goal:{hypotheses:Array<{id:string}>}}).goal.hypotheses[0].id)).toEqual(["h1","h2"]);
      expect(holder.model.mock.calls.filter(call=>call[1]==="research_v3_semantic_review")).toEqual([]);
      expect((await getResearchInsights(userId,f.runId)).claims.find(c=>c.hypothesisId==="h2")!.semanticReview).toEqual(cached);
      expect(await holder.client.researchProcessedEvidenceV3.count({where:{runId:f.runId,revision:2}})).toBe(6);
      expect(await holder.client.researchEvidence.findMany({where:{runId:f.runId,revision:1},orderBy:{id:"asc"}})).toEqual(oldEvidence);
      expect(await holder.client.researchClaimV3.findMany({where:{runId:f.runId,revision:1},orderBy:{id:"asc"}})).toEqual(oldClaims);
      expect(await holder.client.researchProcessedEvidenceV3.findMany({where:{runId:f.runId,revision:1},orderBy:{id:"asc"}})).toEqual(oldProcessed);
      expect(await holder.client.researchSnapshot.findUniqueOrThrow({where:{id:f.snapshot.id}})).toEqual(oldSnapshot);
    }finally{holder.model.mockReset();holder.source.mockReset();}
  });
  it("reopens historical merge-policy hypotheses without changing the old claim or snapshot",async()=>{
    const f=await fixture(),row=await holder.client.researchClaimV3.findFirstOrThrow({where:{runId:f.runId,hypothesisId:"h2"}});
    const claim=JSON.parse(row.data) as ResearchClaim;delete claim.interpretationPolicy;delete claim.storageKey;
    const legacyData=JSON.stringify(claim);await holder.client.researchClaimV3.update({where:{id:row.id},data:{data:legacyData}});
    const draft=await mutateResearchInsights(userId,f.runId,{action:"draftCorrections",...guard(1),items:[{kind:"interpretation",hypothesisId:"h1",reason:"Reassess this observation"}]});
    const applied=await mutateResearchInsights(userId,f.runId,{action:"applyCorrections",...guard(1),draftId:draft.result.draftId});
    const state=JSON.parse((await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}})).researchState);
    expect(new Set(state.dirtyHypothesisIds)).toEqual(new Set(["h1","h2"]));expect(applied.insights.claims).toEqual([]);
    expect((await holder.client.researchClaimV3.findUniqueOrThrow({where:{id:row.id}})).data).toBe(legacyData);
    expect(await holder.client.researchSnapshot.findUniqueOrThrow({where:{id:f.snapshot.id}})).toEqual(f.snapshot);
  });
  it("preserves the monotonic progress ledger on same-scope correction without crediting copied material again",async()=>{
    const f=await fixture(),state=await seedInformationState(f.runId);
    const oldEvaluation=await holder.client.researchEvaluation.findFirstOrThrow({where:{runId:f.runId,revision:1}});
    const draft=await mutateResearchInsights(userId,f.runId,{action:"draftCorrections",...guard(1),items:[{kind:"interpretation",hypothesisId:"h1",reason:"Reassess the same approved hypothesis"}]});
    const applied=await mutateResearchInsights(userId,f.runId,{action:"applyCorrections",...guard(1),draftId:draft.result.draftId});
    const next=JSON.parse((await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}})).researchState);
    expect(state.informationProgress.observedNoProgressRounds).toBe(2);
    expect(next.revision).toBe(2);expect(next.informationProgress).toEqual({...state.informationProgress,observedNoProgressRounds:0});expect(next.informationKeys).toEqual(state.informationKeys);
    expect(next.informationProgress.legacy.informationKeys).toEqual(["legacy-union-key-for-audit"]);
    expect(applied.insights.claims).toHaveLength(1);expect(applied.insights.claims[0].hypothesisId).toBe("h2");
    expect(applied.run.research.evidence.every(record=>!f.evidenceIds.includes(record.id))).toBe(true);
    const recount=advanceInformationProgress(next,factInformationUnits(applied.insights.claims,applied.run.research.evidence),next.informationProgress.milestoneKeys,true);
    expect(recount.creditedDelta).toBe(0);expect(recount.audit).toMatchObject({measurement:"measured",newInformationCount:0});
    expect(recount.informationProgress).toEqual({...state.informationProgress,observedNoProgressRounds:1});expect(recount.informationKeys).toEqual(state.informationKeys);
    expect(await holder.client.researchEvaluation.findUniqueOrThrow({where:{id:oldEvaluation.id}})).toEqual(oldEvaluation);
    expect(await holder.client.researchSnapshot.findUniqueOrThrow({where:{id:f.snapshot.id}})).toEqual(f.snapshot);
  });
  it("archives previous progress on explicit research_again and resets only the new plan's active ledger",async()=>{
    const f=await fixture(),state=await seedInformationState(f.runId),oldEvaluation=await holder.client.researchEvaluation.findFirstOrThrow({where:{runId:f.runId,revision:1}});
    const result=await controlResearch(f.runId,"resume",{research_again:true});
    const next=JSON.parse((await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}})).researchState);
    expect(result.current_stage).toBe("planning");expect(next.revision).toBe(2);expect(next.planVersion).toBe(0);
    expect(next.informationProgress).toEqual(createInformationProgress());expect(next.informationKeys).toEqual([]);expect(next.lastEvidenceCount).toBe(0);expect(next.noProgressRounds).toBe(0);
    const revision=await holder.client.researchRevisionV3.findFirstOrThrow({where:{runId:f.runId,revision:2}}),audit=JSON.parse(revision.data);
    expect(audit.newPlanApprovalRequired).toBe(true);
    expect(audit.informationProgressReset).toEqual({sourceRevision:1,informationKeys:state.informationKeys,informationProgress:state.informationProgress,lastEvidenceCount:state.lastEvidenceCount,noProgressRounds:state.noProgressRounds});
    expect(await holder.client.researchEvaluation.findUniqueOrThrow({where:{id:oldEvaluation.id}})).toEqual(oldEvaluation);
    expect(await holder.client.researchEvaluation.count({where:{runId:f.runId,revision:2}})).toBe(0);
    expect(await holder.client.researchSnapshot.findUniqueOrThrow({where:{id:f.snapshot.id}})).toEqual(f.snapshot);
  });
  it("remaps narrative markers but leaves exact originals and embedded counterevidence JSON untouched", async () => {
    const f = await fixture(), evaluation = JSON.parse(f.snapshot.evaluation) as ResearchEvaluation, oldId = f.evidenceIds[1];
    const marker = `[evidence:${oldId}]`, original = `Literal ${marker} with a \"quote\", \\slash and [evidence:literal-not-an-id].`;
    evaluation.summary = `Summary ${marker}`; evaluation.marketFindings[0].summary = `Market ${marker}`;
    evaluation.hypotheses[1].rationale = `Finding ${marker}`; evaluation.hypotheses[1].gaps = [`Gap ${marker}`];
    evaluation.hypotheses[1].citations![0].quote = original;
    evaluation.hypotheses[1].contextCitations = [{ evidenceId: oldId, quote: original }];
    evaluation.conflicts = [`Conflict ${marker}`]; evaluation.nextActions = [`Next ${marker}`];
    evaluation.unknowns = [`Unknown ${marker}`, `Counterevidence candidate remains unaddressed for h2; review is incomplete. ${marker} (https://example.org) Original passage: ${JSON.stringify(original)}; ${marker} (https://example.org/second) Original passage: ${JSON.stringify(original)}`];
    evaluation.semanticReviewSummary = { reviewer: "ai", protocolVersion: 1, totalCitationUnits: 1, reviewedCitationUnits: 1, pendingCitationUnits: 0, limitations: [], audits: [{ hypothesisId: "h2", evidenceId: oldId, quote: original, originalStatement: original, groundedStatement: original, audienceFit: "match", grounding: "explicit", role: "support", reason: "Fixture", limitations: [], model: "fixture", reviewedAt: new Date(0).toISOString() }] };
    const prior = structuredClone(evaluation), invalid = vi.fn(), mapped = remapEvaluation(evaluation, new Map([[oldId, "new-id"]]), invalid);
    for (const text of [mapped.summary, mapped.marketFindings[0].summary, mapped.hypotheses[1].rationale, ...mapped.hypotheses[1].gaps, ...mapped.conflicts, ...mapped.nextActions, mapped.unknowns[0]]) {
      expect(text).toContain("[evidence:new-id]"); expect(text).not.toContain(marker);
    }
    expect(mapped.unknowns[1].match(/\[evidence:new-id\]/g)).toHaveLength(2);
    expect(mapped.unknowns[1].match(/Original passage:/g)).toHaveLength(2);
    expect(mapped.unknowns[1]).toContain(JSON.stringify(original));
    expect(mapped.hypotheses[1].citations![0].quote).toBe(original);
    expect(mapped.hypotheses[1].contextCitations![0].quote).toBe(original);
    expect(mapped.semanticReviewSummary!.audits[0]).toMatchObject({ evidenceId: "new-id", quote: original, originalStatement: original, groundedStatement: original });
    expect(invalid).not.toHaveBeenCalled(); expect(evaluation).toEqual(prior);
  });
  it("keeps an unaffected hypothesis frozen with new narrative IDs after a real revision copy", async () => {
    const f = await fixture(), oldId = f.evidenceIds[1], marker = `[evidence:${oldId}]`;
    const row = await holder.client.researchEvidence.findUniqueOrThrow({ where: { id: oldId } });
    const source = { ...JSON.parse(row.data), metadata: {}, text: `Original source literally includes ${marker} and [evidence:not-a-citation].` } as EvidenceInput;
    await holder.client.researchEvidence.update({ where: { id: oldId }, data: { ...evidenceIdentity(source), data: JSON.stringify(source) } });
    const claimRows = await holder.client.researchClaimV3.findMany({ where: { runId: f.runId } });
    const evidence = readEvidence(await holder.client.researchEvidence.findMany({ where: { runId: f.runId } }));
    const claims = fixtureReviewedClaims({ plan, evidence, claims: claimRows.map(r => { const c = JSON.parse(r.data) as ResearchClaim; return c.hypothesisId === "h2" ? mergeClaim(undefined,{ ...c, statement: source.text, citations: [{ evidenceId: oldId, quote: source.text }] }) : c; }) });
    for (let i = 0; i < claimRows.length; i++) await holder.client.researchClaimV3.update({ where: { id: claimRows[i].id }, data: { data: JSON.stringify(claims[i]) } });
    const evaluation = JSON.parse(f.snapshot.evaluation) as ResearchEvaluation;
    evaluation.hypotheses[1] = { ...evaluation.hypotheses[1], rationale: `Prior reviewed interpretation ${marker}`, gaps: [`Unresolved scope ${marker}`], citations: [{ evidenceId: oldId, quote: source.text }] };
    evaluation.semanticReviewSummary = semanticReviewSummary({ plan, evidence, claims });
    evaluation.evaluationInputPolicy = EVALUATION_INPUT_POLICY; // This positive fixture represents an isolated-input evaluation.
    const gapRow = await holder.client.researchGapV3.findFirstOrThrow({ where: { runId: f.runId, hypothesisId: "h2" } });
    await holder.client.researchGapV3.update({ where: { id: gapRow.id }, data: { data: JSON.stringify({ ...JSON.parse(gapRow.data), limitation: `Gap boundary ${marker}` }) } });
    await holder.client.researchSnapshot.update({ where: { id: f.snapshot.id }, data: { evaluation: JSON.stringify(evaluation), evidence: JSON.stringify(evidence) } });
    const draft = await mutateResearchInsights(userId, f.runId, { action: "draftCorrections", ...guard(1), items: [{ kind: "interpretation", hypothesisId: "h1", reason: "Recheck only h1" }] });
    const applied = await mutateResearchInsights(userId, f.runId, { action: "applyCorrections", ...guard(1), draftId: draft.result.draftId });
    const state = JSON.parse((await holder.client.validationRun.findUniqueOrThrow({ where: { id: f.runId } })).researchState);
    const newId = applied.run.research.evidence.find(e => e.hypothesisIds.includes("h2"))!.id;
    expect(state.dirtyHypothesisIds).toEqual(["h1"]);
    expect(state.baseEvaluation.hypotheses[1].rationale).toBe(`Prior reviewed interpretation [evidence:${newId}]`);
    expect(applied.insights.gaps.find(g => g.hypothesisId === "h2")!.limitation).toBe(`Gap boundary [evidence:${newId}]`);
    holder.model.mockImplementationOnce(async (_user: string, _purpose: string, _system: string, context: { activeHypothesisRefs: string[]; frozenFindings: Array<{ hypothesisRef: string; rationale: string; supportRefs: string[] }>; gaps: Array<{ hypothesisRef: string; limitation?: string }> }) => {
      expect(context.activeHypothesisRefs).toEqual(["h0"]);
      expect(context.frozenFindings).toHaveLength(1);
      expect(context.frozenFindings[0].rationale).toBe(`Prior reviewed interpretation ${context.frozenFindings[0].supportRefs[0]}`);
      expect(context.gaps.find(g => g.hypothesisRef === "h1")!.limitation).toBe(`Gap boundary ${context.frozenFindings[0].supportRefs[0]}`);
      return { data: fixtureSelectionWire({ findings: [{ hypothesisRef: "h0", status: "insufficient", supportRefs: [], opposeRefs: [], contextRefs: [], rationale: "Needs new assessment", gaps: [] }], sufficiency: "partial", opportunity: "uncertain", summary: "Fixture review", markets: [{ marketRef: "m0", summary: "Fixture market", refs: context.frozenFindings[0].supportRefs }], conflicts: [], unknowns: [], nextActions: [], needsUserEvidence: true, needsPublicEvidence: false, gapUpdates: [], paymentRefs: [], oppositionDismissals: [] },context), usage: { purpose: "fixture", model: "fixture", inputTokens: 0, outputTokens: 0, totalTokens: 0, durationMs: 0, estimatedCostUsd: null, status: "success", createdAt: new Date(0).toISOString() } };
    });
    const result = await evaluateResearch({ userId, plan, evidence: applied.run.research.evidence, claims: applied.insights.claims, previous: state.baseEvaluation, dirtyHypothesisIds: state.dirtyHypothesisIds, corrections: state.corrections, gaps: applied.insights.gaps });
    const frozen = result.evaluation.hypotheses.find(h => h.hypothesisId === "h2")!;
    expect(frozen.rationale).toBe(`Prior reviewed interpretation [evidence:${newId}]`);
    expect(frozen.citations![0]).toEqual({ evidenceId: newId, quote: source.text });
    const report = renderResearchReport(plan, result.evaluation, applied.run.research.evidence);
    expect(report).toContain(`Prior reviewed interpretation [evidence:${newId}]`);
    expect(report).toContain(source.text);
    expect(JSON.parse((await holder.client.researchSnapshot.findUniqueOrThrow({ where: { id: f.snapshot.id } })).evaluation)).toEqual(evaluation);
  });
  it("invalidates unmapped narrative references and reopens affected hypotheses before copying claims", async () => {
    const f = await fixture(), evaluation = JSON.parse(f.snapshot.evaluation) as ResearchEvaluation;
    evaluation.hypotheses[1].rationale = "Stale interpretation [evidence:missing-older-revision]";
    await holder.client.researchSnapshot.update({ where: { id: f.snapshot.id }, data: { evaluation: JSON.stringify(evaluation) } });
    const draft = await mutateResearchInsights(userId, f.runId, { action: "draftCorrections", ...guard(1), items: [{ kind: "interpretation", hypothesisId: "h1", reason: "Recheck only h1" }] });
    const applied = await mutateResearchInsights(userId, f.runId, { action: "applyCorrections", ...guard(1), draftId: draft.result.draftId });
    const state = JSON.parse((await holder.client.validationRun.findUniqueOrThrow({ where: { id: f.runId } })).researchState);
    expect(new Set(state.dirtyHypothesisIds)).toEqual(new Set(["h1", "h2"])); expect(applied.insights.claims).toEqual([]);
    expect(state.baseEvaluation.hypotheses[1].rationale).toContain("unavailable evidence reference");
    expect(JSON.stringify(state.baseEvaluation)).not.toContain("missing-older-revision");
    expect(state.baseEvaluation.unknowns.some((s: string) => s.includes("Affected findings require reassessment"))).toBe(true);
    const invalid = vi.fn();
    evaluation.unknowns = ['Counterevidence candidate remains unaddressed for h2; Original passage: "BROKEN [evidence:old]'];
    const mapped = remapEvaluation(evaluation, new Map(), invalid);
    expect(mapped.unknowns[0]).toBe("Prior counterevidence could not be safely remapped; reassessment is required.");
    expect(mapped.unknowns[0]).not.toContain("BROKEN"); expect(invalid).toHaveBeenCalledWith(undefined);
  });
  it("reopens unmapped gap limitations before claim copying and clears dirty gap explanations", async () => {
    const f = await fixture();
    for (const row of await holder.client.researchGapV3.findMany({ where: { runId: f.runId } })) await holder.client.researchGapV3.update({ where: { id: row.id }, data: { data: JSON.stringify({ ...JSON.parse(row.data), limitation: row.hypothesisId === "h1" ? `Old dirty explanation [evidence:${f.evidenceIds[0]}]` : "Old unavailable explanation [evidence:missing-gap-original]" }) } });
    const draft = await mutateResearchInsights(userId, f.runId, { action: "draftCorrections", ...guard(1), items: [{ kind: "interpretation", hypothesisId: "h1", reason: "Recheck h1" }] });
    const applied = await mutateResearchInsights(userId, f.runId, { action: "applyCorrections", ...guard(1), draftId: draft.result.draftId });
    const state = JSON.parse((await holder.client.validationRun.findUniqueOrThrow({ where: { id: f.runId } })).researchState);
    expect(new Set(state.dirtyHypothesisIds)).toEqual(new Set(["h1", "h2"]));
    expect(applied.insights.claims).toEqual([]);
    expect(applied.insights.gaps.every(g => g.status === "open" && g.limitation === undefined)).toBe(true);
    const old = await holder.client.researchGapV3.findMany({ where: { runId: f.runId, revision: 1 } });
    expect(old.every(row => JSON.parse(row.data).limitation.includes("explanation"))).toBe(true);
  });
  it("remaps background and AI review originals without changing prior evaluation history", async () => {
    const f = await fixture();
    const evaluation = JSON.parse(f.snapshot.evaluation) as ResearchEvaluation;
    const h = evaluation.hypotheses[1], citation = h.citations![0];
    h.supportingEvidenceIds = []; h.citations = []; h.status = "insufficient"; h.contextCitations = [citation];
    evaluation.semanticReviewSummary = { reviewer: "ai", protocolVersion: 1, totalCitationUnits: 1, reviewedCitationUnits: 1, pendingCitationUnits: 0, limitations: ["AI not human review"], audits: [{ hypothesisId: "h2", ...citation, originalStatement: "Unsupported original AI extraction", groundedStatement: "Narrower AI interpretation", audienceFit: "uncertain", grounding: "qualified", role: "context", reason: "Original source has a narrower meaning", limitations: [], model: "fixture-model", reviewedAt: "2026-09-29T00:00:00.000Z" }] };
    const original = structuredClone(evaluation);
    const mapped = remapEvaluation(evaluation, new Map([[citation.evidenceId, "new-evidence-id"]]));
    expect(mapped.hypotheses[1].contextCitations![0].evidenceId).toBe("new-evidence-id");
    expect(mapped.semanticReviewSummary!.audits[0].evidenceId).toBe("new-evidence-id");
    expect(evaluation).toEqual(original);
    await holder.client.researchEvaluation.updateMany({ where: { runId: f.runId }, data: { data: JSON.stringify(evaluation) } });
    await holder.client.researchSnapshot.update({ where: { id: f.snapshot.id }, data: { evaluation: JSON.stringify(evaluation) } });
    const view = await getResearchInsights(userId, f.runId);
    expect(view.conclusions[1].sources).toEqual([]);
    expect(view.conclusions[1].contextSources[0]).toMatchObject({ exact: true, exists: true, evidenceId: citation.evidenceId });
    expect(view.conclusions[1].semanticAudits[0]).toMatchObject({ exact: true, originalStatement: "Unsupported original AI extraction", role: "context" });
    const draft = await mutateResearchInsights(userId, f.runId, { action: "draftCorrections", ...guard(1), items: [{ kind: "interpretation", hypothesisId: "h1", evidenceId: f.evidenceIds[0], reason: "Recheck only h1" }] });
    await mutateResearchInsights(userId, f.runId, { action: "applyCorrections", ...guard(1), draftId: draft.result.draftId });
    const state = JSON.parse((await holder.client.validationRun.findUniqueOrThrow({ where: { id: f.runId } })).researchState);
    expect(state.baseEvaluation.hypotheses[1].contextCitations[0].evidenceId).not.toBe(citation.evidenceId);
    expect(state.baseEvaluation.semanticReviewSummary.audits[0].evidenceId).toBe(state.baseEvaluation.hypotheses[1].contextCitations[0].evidenceId);
    expect(JSON.parse((await holder.client.researchSnapshot.findUniqueOrThrow({ where: { id: f.snapshot.id } })).evaluation)).toEqual(original);
  });
  it("authorizes GET and writes before taking another owner's lease", async () => {
    const f = await fixture();
    await expect(getResearchInsights(otherUserId, f.runId)).rejects.toMatchObject({ status: 404 });
    await expect(mutateResearchInsights(otherUserId, f.runId, { action: "draftCorrections", ...guard(1), items: [] })).rejects.toMatchObject({ status: 404 });
    expect((await holder.client.validationRun.findUniqueOrThrow({ where: { id: f.runId } })).leaseToken).toBeNull();
    const view = await getResearchInsights(userId, f.runId);
    expect(view.conclusions[0].sources[0]).toMatchObject({ exact: true, exists: true });
    expect(view.checkpoints[0]).not.toHaveProperty("state");
  });
  it("applies interpretation corrections without manufacturing evidence or rewriting snapshots", async () => {
    const f = await fixture();
    const draft = await mutateResearchInsights(userId, f.runId, { action: "draftCorrections", ...guard(1), items: [{ kind: "interpretation", hypothesisId: "h1", evidenceId: f.evidenceIds[0], reason: "The original does not establish willingness to pay" }] });
    const command = { action: "applyCorrections", ...guard(1), draftId: draft.result.draftId };
    const applied = await mutateResearchInsights(userId, f.runId, command);
    expect(applied.run).toMatchObject({ status: "running", current_stage: "analyzing", research: { revision: 2, planApproved: true } });
    expect(applied.run.research.evidence).toHaveLength(2);
    expect(applied.run.research.evidence.every(e => !e.text.includes("willingness"))).toBe(true);
    const current = await holder.client.validationRun.findUniqueOrThrow({ where: { id: f.runId } });
    const state = JSON.parse(current.researchState);
    expect(state.dirtyHypothesisIds).toEqual(["h1"]);
    expect(state.baseEvaluation.hypotheses[1].citations[0].evidenceId).not.toBe(f.evidenceIds[1]);
    expect(applied.insights.claims).toHaveLength(1);
    expect(applied.insights.claims[0].hypothesisId).toBe("h2");
    expect(applied.insights.claims[0].evidenceIds[0]).not.toBe(f.evidenceIds[1]);
    expect(applied.insights.gaps.find(g => g.hypothesisId === "h1")?.status).toBe("open");
    expect(applied.insights.gaps.find(g => g.hypothesisId === "h2")?.status).toBe("answered");
    expect(await holder.client.researchSnapshot.findUnique({ where: { id: f.snapshot.id } })).toEqual(f.snapshot);
    expect(await holder.client.researchEvidenceLink.count({ where: { evidenceId: { in: applied.run.research.evidence.map(e => e.id) } } })).toBe(2);
    const spec = applied.run.research.tasks[0];
    expect(applied.insights.checkpoints.some(c => c.id === spec.checkpointId)).toBe(true);
    expect((await mutateResearchInsights(userId, f.runId, command)).result).toEqual(applied.result);
    expect(await holder.client.researchRevisionV3.count({ where: { runId: f.runId } })).toBe(1);
  });
  it("rejects stale edits, cross-hypothesis references and reused keys with different payload", async () => {
    const f = await fixture(), request = { action: "draftCorrections", ...guard(1), items: [] };
    await mutateResearchInsights(userId, f.runId, request);
    await expect(mutateResearchInsights(userId, f.runId, { ...request, items: [{ kind: "interpretation", hypothesisId: "h1", reason: "different" }] })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await expect(mutateResearchInsights(userId, f.runId, { ...request, ...guard(2) })).rejects.toMatchObject({ code: "REVISION_CONFLICT" });
    await expect(mutateResearchInsights(userId, f.runId, { ...request, ...guard(1), items: [{ kind: "marketing", hypothesisId: "h1", evidenceId: f.evidenceIds[1], reason: "wrong card" }] })).rejects.toMatchObject({ code: "INVALID_REFERENCE" });
  });
  it("excludes and restores only new revision copies; past evidence remains intact", async () => {
    const f = await fixture();
    const draft = await mutateResearchInsights(userId, f.runId, { action: "draftCorrections", ...guard(1), items: [{ kind: "marketing", hypothesisId: "h1", evidenceId: f.evidenceIds[0], reason: "Product copy" }] });
    const excluded = await mutateResearchInsights(userId, f.runId, { action: "applyCorrections", ...guard(1), draftId: draft.result.draftId });
    expect(excluded.run.research.evidence.find(e => e.hypothesisIds.includes("h1"))?.metadata?.excluded).toBe(true);
    expect(JSON.parse((await holder.client.researchEvidence.findUniqueOrThrow({ where: { id: f.evidenceIds[0] } })).data).metadata?.excluded).not.toBe(true);
    await markRevisionConcluded(f.runId);
    const next = await mutateResearchInsights(userId, f.runId, { action: "draftCorrections", ...guard(2), items: [{ kind: "restore", hypothesisId: "h1", evidenceId: excluded.run.research.evidence.find(e => e.hypothesisIds.includes("h1"))!.id, reason: "Reviewed original context" }] });
    const restored = await mutateResearchInsights(userId, f.runId, { action: "applyCorrections", ...guard(2), draftId: next.result.draftId });
    expect(restored.run.research.evidence.find(e => e.hypothesisIds.includes("h1"))?.metadata?.excluded).toBe(false);
    expect(await holder.client.researchSnapshot.count({ where: { runId: f.runId } })).toBe(2);
  });
  it("keeps immutable experiment edits, requires confirmed current thresholds, and distinguishes self-reports", async () => {
    const f = await fixture();
    const saved = await mutateResearchInsights(userId, f.runId, { action: "saveExperiment", ...guard(1), card, thresholdsConfirmed: false });
    const experimentId = saved.result.experimentId!;
    const submitted = { action: "submitExperimentResult", ...guard(1), experimentId, experimentVersion: 1, result: { kind: "self_report", observations: "A participant said I would pay.", metrics: [], sources: [], limitations: ["No receipt or observation"], attested: true } };
    await expect(mutateResearchInsights(userId, f.runId, submitted)).rejects.toMatchObject({ code: "EXPERIMENT_NOT_CONFIRMED" });
    const ready = await mutateResearchInsights(userId, f.runId, { action: "saveExperiment", ...guard(1), experimentId, expectedExperimentVersion: 1, card: { ...card, title: "Edited interview" }, thresholdsConfirmed: true });
    expect(ready.insights.experiments[0].versions).toHaveLength(2);
    expect(ready.insights.experiments[0].versions.find(v => v.version === 1)?.data.title).toBe(card.title);
    await expect(mutateResearchInsights(userId, f.runId, { ...submitted, ...guard(1) })).rejects.toMatchObject({ code: "EXPERIMENT_NOT_CONFIRMED" });
    const applied = await mutateResearchInsights(userId, f.runId, { ...submitted, ...guard(1), experimentVersion: 2 });
    expect(applied.result.revision).toBe(2);
    const material = applied.run.research.evidence.find(e => e.method === "user_submitted_experiment")!;
    expect(material.metadata).toMatchObject({ resultKind: "self_report", userAttested: true, paymentVerified: false, directFeedbackVerified: false });
    expect(applied.insights.experiments[0].results[0]).toMatchObject({ experimentVersion: 2, appliedRevision: 2 });
  });
  it("drafts all four templates with immutable initial versions", async () => {
    const f = await fixture();
    const drafted = await mutateResearchInsights(userId, f.runId, { action: "draftExperiments", ...guard(1) });
    expect(new Set(drafted.insights.experiments.map(e => e.data.template)).size).toBe(4);
    expect(drafted.insights.experiments.every(e => e.versions.length === 1 && e.versions[0].thresholdsConfirmedAt === null)).toBe(true);
    expect(drafted.insights.experiments[0].markdown).toContain("UNVALIDATED");
  });
  it("requires separate first-hand confirmation for observed evidence and never infers verified payment", async () => {
    const f = await fixture();
    const saved = await mutateResearchInsights(userId, f.runId, { action: "saveExperiment", ...guard(1), card, thresholdsConfirmed: true });
    const command = { action: "submitExperimentResult", ...guard(1), experimentId: saved.result.experimentId, experimentVersion: 1, directObservationConfirmed: true, result: { kind: "self_report", observations: "I saw a participant complete the task.", metrics: [], sources: [], limitations: [], attested: true } };
    await expect(mutateResearchInsights(userId, f.runId, command)).rejects.toMatchObject({ code: "INVALID_PROVENANCE" });
    const applied = await mutateResearchInsights(userId, f.runId, { ...command, ...guard(1), result: { ...command.result, kind: "observed" } });
    const evidence = applied.run.research.evidence.find(e => e.method === "user_submitted_experiment")!;
    expect(evidence.metadata).toMatchObject({ directFeedbackVerified: true, independentlyVerified: false, paymentVerified: false, provenanceAttestation: "first_hand_observation_confirmed_by_user" });
  });
  it.each(["self_report", "observed"] as const)("routes explicit user-attested region through a new SQLite revision without upgrading %s provenance", async kind => {
    const f = await regionOnlyFixture();
    const saved = await mutateResearchInsights(userId, f.runId, { action: "saveExperiment", ...guard(1), card, thresholdsConfirmed: true });
    const command = { action: "submitExperimentResult", ...guard(1), experimentId: saved.result.experimentId, experimentVersion: 1, language: "en", region: "US", directObservationConfirmed: kind === "observed", result: { kind, observations: "Synthetic participant reported exporting notes manually.", metrics: [], sources: [], limitations: ["Synthetic fixture; not a real participant"], attested: true } };
    const applied = await mutateResearchInsights(userId, f.runId, command);
    expect(applied.result.revision).toBe(2);
    const material = applied.run.research.evidence.find(e => e.method === "user_submitted_experiment")!;
    expect(material).toMatchObject({ market: "US", language: "en", metadata: { marketVerified: true, marketAttribution: "user_attested", marketIndependentlyVerified: false, marketAttestation: { region: "US", language: "en", attestedBy: userId, basis: "explicit_experiment_result_region" }, resultKind: kind, directFeedbackVerified: kind === "observed", independentlyVerified: false, paymentVerified: false, private: true } });
    expect(Number.isFinite(Date.parse((material.metadata!.marketAttestation as { attestedAt: string }).attestedAt))).toBe(true);
    expect(material.metadata!.limitations).toContain("Market attribution is explicitly attested by the submitting user, not independently verified; it does not establish participant identity, demand or payment.");
    const link = await holder.client.researchEvidenceLink.findUniqueOrThrow({ where: { evidenceId: material.id }, include: { version: { include: { document: true } } } });
    expect(link.version.document.visibility).toBe("private");
    expect(await holder.client.researchSnapshot.findUniqueOrThrow({ where: { id: f.snapshot.id } })).toEqual(f.snapshot);
    const nextPlan = await holder.client.researchPlan.findFirstOrThrow({ where: { runId: f.runId, revision: 2 } });
    expect(JSON.parse(nextPlan.data)).toEqual(f.scopedPlan);
    const work = selectAnalysisBatch({ userId, runId: f.runId, revision: 2, plan: f.scopedPlan, evidence: [material], processedKeys: [], hypothesisIds: ["h1"] });
    expect(work).toHaveLength(1); expect(work[0]).toMatchObject({ hypothesisId: "h1", language: "en", region: "US" });
    const noNetwork = vi.fn(() => { throw Error("Offline synthetic experiment regression forbids network"); });
    vi.stubGlobal("fetch", noNetwork); holder.model.mockReset();
    holder.model.mockImplementation(async (_user: string, purpose: string) => {
      expect(purpose).toBe("research_claims");
      return { data: { claims: [{ hypothesisId: "h1", semanticKey: "manual-export", statement: "The submitted observation reports manual export.", stance: "context", passageRefs: ["p0"], limitations: ["User-submitted; not independently verified"], relation: "new" }] } };
    });
    try {
      const claims = await extractClaims(userId, f.scopedPlan, prepareAnalysisChunks(work), []);
      expect(holder.model).toHaveBeenCalledOnce();
      expect(claims).toHaveLength(1); expect(claims[0]).toMatchObject({ hypothesisId: "h1", region: "US", citations: [{ evidenceId: material.id, quote: material.text }] });
      expect(noNetwork).not.toHaveBeenCalled();
    } finally { holder.model.mockReset(); vi.unstubAllGlobals(); }
    expect((await mutateResearchInsights(userId, f.runId, command)).result).toEqual(applied.result);
    expect(await holder.client.researchExperimentResultV3.count({ where: { runId: f.runId } })).toBe(1);
    expect(await holder.client.researchRevisionV3.count({ where: { runId: f.runId } })).toBe(1);
  });
  it("does not infer a region from language, observation text or a region-only approved plan", async () => {
    const f = await regionOnlyFixture();
    const saved = await mutateResearchInsights(userId, f.runId, { action: "saveExperiment", ...guard(1), card, thresholdsConfirmed: true });
    const applied = await mutateResearchInsights(userId, f.runId, { action: "submitExperimentResult", ...guard(1), experimentId: saved.result.experimentId, experimentVersion: 1, language: "en", directObservationConfirmed: true, result: { kind: "observed", observations: "Synthetic record mentions US, but no region was supplied.", metrics: [], sources: [], limitations: [], attested: true } });
    const material = applied.run.research.evidence.find(e => e.method === "user_submitted_experiment")!;
    expect(material.market).toBeUndefined();
    expect(material.metadata).toMatchObject({ marketVerified: false, marketAttribution: "unknown", marketIndependentlyVerified: false, directFeedbackVerified: true, independentlyVerified: false, private: true, paymentVerified: false });
    expect(material.metadata).not.toHaveProperty("marketAttestation");
    expect(selectAnalysisBatch({ userId, runId: f.runId, revision: 2, plan: f.scopedPlan, evidence: [material], processedKeys: [] })).toEqual([]);
    holder.model.mockReset();
    expect(await extractClaims(userId, f.scopedPlan, [{ key: `${material.id}:0`, evidenceId: material.id, text: material.text, record: material }], [])).toEqual([]);
    expect(holder.model).not.toHaveBeenCalled();
  });
  it.each([{ language: "en", region: "GB" }, { language: "zh", region: "US" }, { language: "en", region: "   " }])("rejects experiment attribution outside the approved scope without a new revision: %j", async market => {
    const f = await regionOnlyFixture();
    const saved = await mutateResearchInsights(userId, f.runId, { action: "saveExperiment", ...guard(1), card, thresholdsConfirmed: true });
    await expect(mutateResearchInsights(userId, f.runId, { action: "submitExperimentResult", ...guard(1), experimentId: saved.result.experimentId, experimentVersion: 1, ...market, result: { kind: "self_report", observations: "Synthetic report", metrics: [], sources: [], limitations: [], attested: true } })).rejects.toMatchObject({ code: "SCOPE_CHANGE_REQUIRED" });
    expect(await holder.client.researchRevisionV3.count({ where: { runId: f.runId } })).toBe(0);
    expect(await holder.client.researchExperimentResultV3.count({ where: { runId: f.runId } })).toBe(0);
    expect(await holder.client.researchSnapshot.findUniqueOrThrow({ where: { id: f.snapshot.id } })).toEqual(f.snapshot);
    expect(JSON.parse((await holder.client.validationRun.findUniqueOrThrow({ where: { id: f.runId } })).researchState).revision).toBe(1);
  });
  it("returns a readable invalidated view after explicit permanent source deletion", async () => {
    const f = await fixture();
    const derived = JSON.parse(f.snapshot.evaluation) as ResearchEvaluation;
    derived.hypotheses[0].contextCitations = derived.hypotheses[0].citations;
    derived.semanticReviewSummary = { reviewer: "ai", protocolVersion: 1, totalCitationUnits: 1, reviewedCitationUnits: 1, pendingCitationUnits: 0, limitations: [], audits: [{ hypothesisId: "h1", ...derived.hypotheses[0].citations![0], originalStatement: "PRIVATE_DERIVED_AI_EXTRACTION", groundedStatement: "PRIVATE_DERIVED_AI_REVIEW", audienceFit: "uncertain", grounding: "qualified", role: "context", reason: "PRIVATE_DERIVED_REASON", limitations: [], model: "fixture-model", reviewedAt: "2026-09-29T00:00:00.000Z" }] };
    await holder.client.researchEvaluation.updateMany({ where: { runId: f.runId }, data: { data: JSON.stringify(derived) } });
    await holder.client.researchSnapshot.update({ where: { id: f.snapshot.id }, data: { evaluation: JSON.stringify(derived) } });
    await mutateResearchInsights(userId, f.runId, { action: "draftExperiments", ...guard(1) });
    const link = await holder.client.researchEvidenceLink.findUniqueOrThrow({ where: { evidenceId: f.evidenceIds[0] }, include: { version: { include: { document: true } } } });
    await purgeMaterial(userId, { ...guard(link.version.document.revision), documentId: link.version.document.id, confirmed: true });
    const view = await getResearchInsights(userId, f.runId);
    expect(view).toMatchObject({ purged: true, conclusions: [], semanticReviewSummary: null, experiments: [], comparison: [] });
    const deletedEvaluation = await holder.client.researchEvaluation.findFirstOrThrow({ where: { runId: f.runId } });
    const deletedSnapshot = await holder.client.researchSnapshot.findUniqueOrThrow({ where: { id: f.snapshot.id } });
    expect(deletedEvaluation.data).not.toContain("PRIVATE_DERIVED");
    expect(deletedSnapshot.evaluation).not.toContain("PRIVATE_DERIVED");
    const history = await holder.client.researchExperimentVersionV3.findMany({ where: { runId: f.runId } });
    expect(history.every(h => JSON.parse(h.data).purged === true)).toBe(true);
  });
  it("rechecks revoked shared-material access before model drafting or new revision reuse", async () => {
    const f = await fixture();
    const link = await holder.client.researchEvidenceLink.findUniqueOrThrow({ where: { evidenceId: f.evidenceIds[0] }, include: { version: true } });
    const sourceProject = await holder.client.project.create({ data: { userId, title: "Unshared origin", ideaDescription: "fixture" } });
    await holder.client.researchDocument.update({ where: { id: link.version.documentId }, data: { originProjectId: sourceProject.id } });
    const row = await holder.client.researchEvidence.findUniqueOrThrow({ where: { id: f.evidenceIds[0] } });
    const evidence = { ...JSON.parse(row.data), metadata: { memory: { versionId: link.versionId } } };
    await holder.client.researchEvidence.update({ where: { id: row.id }, data: { data: JSON.stringify(evidence) } });
    const snapshotEvidence = JSON.parse(f.snapshot.evidence); snapshotEvidence[0].metadata = evidence.metadata;
    await holder.client.researchSnapshot.update({ where: { id: f.snapshot.id }, data: { evidence: JSON.stringify(snapshotEvidence) } });
    await expect(mutateResearchInsights(userId, f.runId, { action: "draftExperiments", ...guard(1) })).rejects.toMatchObject({ code: "MEMORY_ACCESS_REVOKED" });
    expect(draftExperiments).not.toHaveBeenCalled();
    const draft = await mutateResearchInsights(userId, f.runId, { action: "draftCorrections", ...guard(1), items: [{ kind: "interpretation", hypothesisId: "h1", evidenceId: row.id, reason: "Reconsider source" }] });
    await expect(mutateResearchInsights(userId, f.runId, { action: "applyCorrections", ...guard(1), draftId: draft.result.draftId })).rejects.toMatchObject({ code: "MEMORY_ACCESS_REVOKED" });
    // Synthetic cached failure does not grant access to a now-revoked source.
    const scope={runId:f.runId,revision:1},originals=readEvidence(await holder.client.researchEvidence.findMany({where:scope}));
    const claimRows=await holder.client.researchClaimV3.findMany({where:scope}),claims=fixtureReviewedClaims({plan,evidence:originals,claims:claimRows.map(r=>({...JSON.parse(r.data) as ResearchClaim,id:r.id}))});
    delete claims[0].quoteFidelityChecks;
    const unit=semanticReviewUnits({plan,evidence:originals,claims})[0],failure=recordQuoteFidelityBatchFailure({claims,scope,batch:[unit],payload:{synthetic:true},error:new ResearchModelError("Synthetic failure","INVALID_MODEL_OUTPUT",{attempts:[1,2].map(i=>({finishReason:"stop",failureKind:"schema",outputTokens:1,outputCharacters:1,responseSha256:String(i).repeat(64)}))})})!;
    for(let i=0;i<claimRows.length;i++)await holder.client.researchClaimV3.update({where:{id:claimRows[i].id},data:{data:JSON.stringify(failure.claims[i])}});
    await expect(mutateResearchInsights(userId,f.runId,{action:"retryQuoteChecks",...guard(1)})).rejects.toMatchObject({code:"MEMORY_ACCESS_REVOKED"});
    expect(await holder.client.researchRevisionV3.count({where:{runId:f.runId,revision:2}})).toBe(0);expect(await holder.client.researchEvidence.count({where:{runId:f.runId,revision:2}})).toBe(0);
    expect((await holder.client.validationRun.findUniqueOrThrow({ where: { id: f.runId } })).researchState).toContain('"revision":1');
  });
});
