/** Real isolated SQLite + production controller/core; model responses are synthetic.
 * No source service, real credentials, formal database or external network. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { APIConnectionError } from "openai";
import type { EvidenceInput, ResearchPlan } from "../types";
import type { DecisionBriefContent, DecisionFrame } from "../decision-contract";
import { assertDecisionBrief } from "./decision-brief";
import type { BoundSelection } from "./bound-evaluation-types";
import type { boundStatementReviewPayload, boundLocatorReviewPayload } from "./bound-evaluation-review";

type Payload = {
  frame?: DecisionFrame; sourceStatements?: Array<{id:string}>; globalChecks?:string[];
  counterevidencePolicy?: string;
  statementSemanticPolicy?: string;
  qualificationDraftPolicy?: string;
  mode?: string; originalInput?: Payload; selections?: BoundSelection[];
  allowedDefiniteStatus?: boolean;
  units?: ReturnType<typeof boundStatementReviewPayload>["units"] | ReturnType<typeof boundLocatorReviewPayload>["payload"]["units"];
  allowed?: { sufficiency: string[]; opportunity: string[] }; statements?: Array<{ id: string }>;
  proposed?: unknown; gaps?: Array<{ gapId: string; kind: string }>;
  basis?: Array<{ id: string; hypothesisId: string }>; fragments?: Array<{ id: string }>;
  activeHypothesisRefs?: string[]; goal?: { markets: Array<{ ref: string }> };
};
const holder = vi.hoisted(() => ({ client: null as unknown as PrismaClient, call: vi.fn(), hook: null as null | ((payload: Payload) => Promise<unknown>) }));
vi.mock("@/lib/db", () => ({ get prisma() { return holder.client; } }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: async () => ({ client: { baseURL:"https://synthetic-offline.example.invalid/v1",chat: { completions: { create: holder.call } } }, model: "synthetic-offline", label: "synthetic-offline" }) }));
vi.mock("../deep-connectors", async original => ({ ...await original<typeof import("../deep-connectors")>(), getDeepSourceReadiness: vi.fn(async () => []), collectDeepPage: vi.fn(async () => { throw Error("No real collection in this test"); }) }));
import { advanceResearchRun, approveResearchConclusion, controlResearch, createResearchRun, locked, recoverableTaskKey } from "./controller";
import { withResearchModelRecovery, researchLogicalTaskKey, nextPersistentModelCall, beginPersistentModelAttempt } from "../model-recovery";
import * as modelRecovery from "../model-recovery";
import { researchAuditBundle } from "./report-audit-bundle";
import { exportResearchSnapshot } from "./snapshot-export";
import { mutateResearchInsights } from "./revisions";
import { evidenceIdentity, readEvidence } from "../evidence";
import { saveDocumentVersion } from "../memory/store";
import { purgeMaterial } from "../memory/deletion";
import { createGroup, moveProjectGroup, revokeMaterial } from "../memory/groups";
import { mergeClaim } from "./claims";
import { fixtureReviewedClaims } from "./semantic-review.fixtures";
import { registerAnalysis, selectAnalysisBatch } from "./analysis-scope";
import { boundHash } from "./bound-evaluation-identity";
import { assertBoundEvaluation } from "./bound-evaluation";
import * as boundPreparation from "./bound-evaluation-prepare";
import { generateResearchArtifacts, renderResearchReport } from "./artifacts";
import { researchMutation } from "./request";
import { draftExperiments } from "./experiments";
import { replanResearch } from "./evaluation";
import { RESEARCH_EXECUTION_POLICIES } from "./execution-policy";
import { inflightWorkSchema } from "./inflight-work";

const folder = mkdtempSync(path.join(tmpdir(), "need2code-bound-controller-"));
const url = `file:${path.join(folder, "synthetic.db").replaceAll("\\", "/")}`;
let userId: string;
function planFixture(): ResearchPlan {
  return { objective: "Synthetic inventory research", targetUsers: "Weekend vendors", hypotheses: [{ id: "h-engineering", question: "Do vendors report recurring inventory friction?", importance: "core", requiresDirectFeedback: false }],
    markets: [{ language: "en", priority: 1 }], sourceIds: ["web"], assumptions: [], tasks: [{ id: "runtime-task-id", checkpointId: "runtime-checkpoint", kind: "extract", sourceId: "web", url: "https://example.invalid/registered", language: "en", hypothesisIds: ["h-engineering"], rationale: "Synthetic source task; not executed" }] };
}
function valid(payload: Payload): unknown {
  if(payload.frame&&payload.sourceStatements){
    if(payload.globalChecks)return {checks:[...(payload.fragments||[]).map(item=>item.id),...payload.globalChecks].map(id=>({id,verdict:"bounded"}))};
    const refs=payload.sourceStatements.map(statement=>statement.id);
    const brief:DecisionBriefContent={
      recommendation:{optionId:"observe",headline:"Inspect a real inventory task before product work",rationale:"The synthetic self-report is a bounded lead; it does not establish frequency or market demand.",statementIds:refs},
      findings:refs.length?[{title:"A source reports inventory friction",statementIds:refs,implication:"Check the actual workflow before selecting a remedy."}]:[],
      alternatives:[],unknowns:[{id:"workflow",question:"What causes delays in an actual task?",decisionImpact:"If the existing process is sufficient, hold further investment.",method:"observation",statementIds:refs}],
      nextStep:{title:"Review the latest inventory task",method:"observation",unknownIds:["workflow"],materials:["Recent stock notes and order records"],steps:["Compare reported difficulty with the actual counting sequence"],observations:["Record the failure point and additional work"],changeConditions:[{condition:"If the existing method suffices, hold investment",optionId:"hold"}]},
      limitations:["Synthetic engineering fixture, not real research or customer observation."],
    };
    return brief;
  }
  if (payload.selections) return { statements: payload.selections.map(s => ({ kind: "fact", role: s.role, text: s.quote, selectionRefs: [s.ref], ...(payload.qualificationDraftPolicy ? {optionalQualifications:[]} : payload.statementSemanticPolicy ? {qualificationRefs:[]} : {}) })) };
  if (payload.units?.[0] && "statementRef" in payload.units[0]) return { checks: (payload.units as ReturnType<typeof boundLocatorReviewPayload>["payload"]["units"]).map(u => ({ statementRef: u.statementRef, atomic: true,
    assertions: u.fragments.map(f => ({ fragmentRef: f.fragmentRef, assessment: "supported", quoteRefs: u.originals.flatMap(o => o.quotes.map(q => q.quoteRef)) })),
    applicability: { hypothesisFit: u.role === "context" ? "contextual" : "direct", audienceFit: "match", actor: "preserved", market: "preserved", role: "preserved", modality: "preserved", counterevidence: "addressed" }, ...(payload.counterevidencePolicy?{omissionWitnesses:[]}:{}), ...(payload.statementSemanticPolicy?{qualificationChecks:(u.qualifications||[]).map(q=>({qualificationRef:q.qualificationRef,assessment:"warranted",quoteRefs:[],reason:"Synthetic server-owned use restriction; not a new factual assertion or human review."}))}:{}),reason: "Synthetic model review, not human verification", limitations: [] })) };
  if (payload.units) return { checks: (payload.units as ReturnType<typeof boundStatementReviewPayload>["units"]).map(u => ({ statementId: u.statementId, statementSha256: u.statementSha256, bindingsSha256: u.bindingsSha256, atomic: true,
    assertions: [{ fragment: u.exactStatement, assessment: "supported", quoteSnippets: [{ selectionRef: u.originals[0].selectionRef, text: u.originals[0].exactQuote }] }],
    applicability: { hypothesisFit: u.role === "context" ? "contextual" : "direct", audienceFit: "match", actor: "preserved", market: "preserved", role: "preserved", modality: "preserved", counterevidence: "addressed" }, reason: "Synthetic model review, not human verification", limitations: [] })) };
  if (payload.proposed) return { hypothesisResolved: false, gaps: payload.gaps!.map(g => ({ gapId: g.gapId, resolved: false })) };
  if (payload.gaps && payload.statements && !payload.allowed) return { status: "insufficient", statementIds: payload.statements.map(s => s.id), gaps: payload.gaps.map(g => ({ gapId: g.gapId, status: g.kind === "payment_behavior" ? "user_required" : "open", statementIds: [] })) };
  if (payload.allowed) return { sufficiency: payload.allowed.sufficiency[0], opportunity: payload.allowed.opportunity[0], statementIds: payload.statements!.map(s => s.id) };
  if (payload.activeHypothesisRefs) return { findings: Object.fromEntries(payload.activeHypothesisRefs.map(ref => [ref, { status: "insufficient", selectionRefs: [], rationale: "Unknown within this synthetic old-engine fixture", gaps: [] }])),
    sufficiency: "insufficient", opportunity: "uncertain", summary: "Unknown", markets: payload.goal!.markets.map(m => ({ marketRef: m.ref, summary: "Unknown", refs: [] })), conflicts: [], unknowns: [], nextActions: [], needsUserEvidence: true, needsPublicEvidence: false, gapUpdates: [], paymentRefs: [], oppositionDismissals: [] };
  throw Error("Unexpected synthetic request");
}
beforeAll(async () => {
  holder.client = new PrismaClient({ datasourceUrl: url });
  await holder.client.$executeRawUnsafe("PRAGMA user_version = 0");
  execFileSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe", timeout: 90_000 });
  userId = (await holder.client.user.create({ data: { email: "bound-controller@example.invalid", passwordHash: "synthetic" } })).id;
}, 120_000);
afterAll(async () => {
  await holder.client?.$disconnect();
  const absolute = path.resolve(folder), expectedParent = path.resolve(tmpdir());
  if (path.dirname(absolute) !== expectedParent || !path.basename(absolute).startsWith("need2code-bound-controller-")) throw Error("Test cleanup target escaped its temporary directory");
  rmSync(absolute, { recursive: true, force: true });
});
beforeEach(() => {
  holder.call.mockReset(); holder.hook = null;
  holder.call.mockImplementation(async (request: { messages: Array<{ content: string }> }) => {
    const payload = JSON.parse(request.messages[1].content) as Payload;
    const output = holder.hook ? await holder.hook(payload) : valid(payload);
    return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify(output) } }], usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 } };
  });
});

async function fixture(withEvidence = true, protocol = true, evidenceCount = 1, decision = false) {
  const plan = planFixture(), project = await holder.client.project.create({ data: { userId, title: "Bound controller synthetic", ideaDescription: "Synthetic" } });
  if(decision)plan.decisionFrame={protocol:"decision-frame-v1",question:"Is observing the current inventory workflow the next useful investment?",stage:"explore",scope:"Weekend vendors completing a recent stock task",investmentLimit:"Observe the existing task before building",
    options:[{id:"observe",label:"Observe a real task",action:"user_validation"},{id:"hold",label:"Hold investment",action:"hold"}]};
  const created = await createResearchRun({ ownerId: userId, projectId: project.id, objective: plan.objective, inputKind: "question", markets: plan.markets, sourceIds: plan.sourceIds });
  const runId = created.id;
  const original = await holder.client.validationRun.findUniqueOrThrow({ where: { id: runId } });
  const state = { ...JSON.parse(original.researchState), planVersion: 1, sourceStatuses: [], evaluationProtocol: protocol ? "bound-statements-v1" : undefined, ...(!protocol ? { executionPolicyBundle: undefined } : {}) };
  await holder.client.validationRun.update({ where: { id: runId }, data: { status: "running", currentStage: "evaluating", researchState: JSON.stringify(state) } });
  await holder.client.researchPlan.create({ data: { runId, revision: 1, version: 1, data: JSON.stringify(plan), approvedAt: new Date() } });
  let evidenceId: string | undefined;
  if (withEvidence) for (let index = 0; index < evidenceCount; index++) {
    const input: EvidenceInput = { sourceId: "web", externalId: `fixture-${runId}-${index}`, url: `https://example.invalid/${runId}/${index}`, text: index ? "Every Saturday at my stall, checking stock counts delays packing orders." : "I am a weekend vendor and repeatedly lose time counting inventory.", kind: "discussion", language: "en", method: "synthetic", retrievedAt: "2026-10-15T00:00:00.000Z", completeness: "full" };
    const row = await holder.client.researchEvidence.create({ data: { runId, revision: 1, ...evidenceIdentity(input), sourceId: input.sourceId, kind: input.kind, url: input.url, data: JSON.stringify(input), hypothesisIds: '["h-engineering"]' } });
    evidenceId = row.id;
    await holder.client.$transaction(tx => saveDocumentVersion(tx, { userId, projectId: project.id, evidence: input, evidenceId: row.id }));
    const claim = mergeClaim(undefined, { hypothesisId: "h-engineering", language: "en", semanticKey: `inventory-${index}`, statement: input.text, stance: "support", citations: [{ evidenceId: row.id, quote: input.text }], evidenceIds: [row.id], independentKeys: [input.url], limitations: [], relation: "new" });
    let evidence = readEvidence([row]);
    const processed = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const batch = selectAnalysisBatch({ userId, runId, revision: 1, plan, evidence, processedKeys: processed });
      if (!batch.length) break;
      evidence = evidence.map(e => registerAnalysis(e, batch, [claim])); batch.forEach(work => processed.add(work.key));
    }
    expect(selectAnalysisBatch({ userId, runId, revision: 1, plan, evidence, processedKeys: processed })).toEqual([]);
    await holder.client.researchEvidence.update({ where: { id: row.id }, data: { data: JSON.stringify({ ...input, metadata: evidence[0].metadata }) } });
    for (const key of processed) await holder.client.researchProcessedEvidenceV3.create({ data: { runId, revision: 1, evidenceId: key } });
    const reviewed = fixtureReviewedClaims({ plan, evidence, claims: [claim], audiencePolicy: state.audiencePolicy, textPolicy: state.textPolicy })[0];
    await holder.client.researchClaimV3.create({ data: { runId, revision: 1, hypothesisId: "h-engineering", language: "en", semanticKey: claim.storageKey!, statement: input.text, data: JSON.stringify(reviewed) } });
  }
  return { runId, plan, projectId: project.id, evidenceId };
}
async function stored(runId: string) {
  const run = await holder.client.validationRun.findUniqueOrThrow({ where: { id: runId } });
  return { run, state: JSON.parse(run.researchState) };
}
async function finishEvaluation(runId: string) {
  for (let i = 0; i < 20; i++) {
    const before = await stored(runId);
    if (before.run.currentStage !== "evaluating") return before;
    const calls = holder.call.mock.calls.length;
    await advanceResearchRun(runId);
    const after = await stored(runId);
    expect(after.run.status, `Synthetic run error: ${after.run.error}; stage: ${after.state.evaluationWork?.stage}`).toBe("running");
    expect(after.state.evaluationWork.sequence - (before.state.evaluationWork?.sequence || 0)).toBe(1);
    expect(holder.call.mock.calls.length - calls).toBeLessThanOrEqual(2);
    const step = await holder.client.agentStep.findFirstOrThrow({ where: { runId }, orderBy: { sequence: "desc" } });
    const audit = JSON.parse(step.output!).evaluationAudit;
    expect(step.status).toBe("completed");
    expect(audit.checkpoint?.checkpointHash || audit.checkpointHash).toBe(after.state.evaluationWork.checkpointHash);
    for (const field of ["scopeAssessments", "gapReviews", "scopeAudits"] as const) {
      const delta = after.state.evaluationWork[field].slice(before.state.evaluationWork?.[field]?.length || 0);
      expect(audit.kind === "initialized" ? audit.checkpoint[field] : audit[field]).toEqual(delta);
    }
    if (after.run.currentStage === "evaluating") expect(await holder.client.researchEvaluation.count({ where: { runId } })).toBe(0);
  }
  throw Error("Synthetic evaluation exceeded expected task count");
}

async function sharedAuditFixture() {
    const f=await fixture(),original=await holder.client.researchEvidence.findUniqueOrThrow({where:{id:f.evidenceId!}});
    const link=await holder.client.researchEvidenceLink.findUniqueOrThrow({where:{evidenceId:f.evidenceId!},include:{version:{include:{document:true}}}});
    const origin=await holder.client.project.create({data:{userId,title:"Synthetic source owner project",ideaDescription:"No real private material"}});
    const group=await createGroup(userId,{name:"Synthetic audit revocation",expectedRevision:0,idempotencyKey:randomUUID()});
    await moveProjectGroup(userId,{projectId:origin.id,groupId:group.id,expectedRevision:0,idempotencyKey:randomUUID()});
    await moveProjectGroup(userId,{projectId:f.projectId,groupId:group.id,expectedRevision:0,idempotencyKey:randomUUID()});
    // Establish a source-owned shared version before execution. All material is
    // synthetic; this setup changes no real document or user authorization.
    await holder.client.researchDocument.update({where:{id:link.version.documentId},data:{originProjectId:origin.id}});
    const data=JSON.parse(original.data);data.metadata={...data.metadata,memory:{versionId:link.versionId,documentId:link.version.documentId,originProjectId:origin.id}};
    await holder.client.researchEvidence.update({where:{id:original.id},data:{data:JSON.stringify(data)}});
    // Rebuild synthetic setup identities for the now-shared source context,
    // before the test timeline begins; never refresh a real research permission.
    const state=(await stored(f.runId)).state,claimRow=await holder.client.researchClaimV3.findFirstOrThrow({where:{runId:f.runId}}),claim=JSON.parse(claimRow.data);
    let evidence=readEvidence([await holder.client.researchEvidence.findUniqueOrThrow({where:{id:original.id}})]);
    const processed=new Set((await holder.client.researchProcessedEvidenceV3.findMany({where:{runId:f.runId,revision:1}})).map(p=>p.evidenceId));
    const added:string[]=[];
    for(let n=0;n<4;n++){const batch=selectAnalysisBatch({userId,runId:f.runId,revision:1,plan:f.plan,evidence,processedKeys:processed});if(!batch.length)break;evidence=evidence.map(e=>registerAnalysis(e,batch,[claim]));for(const work of batch){processed.add(work.key);added.push(work.key);}}
    await holder.client.researchEvidence.update({where:{id:original.id},data:{data:JSON.stringify({...data,metadata:evidence[0].metadata})}});
    for(const key of added)await holder.client.researchProcessedEvidenceV3.create({data:{runId:f.runId,revision:1,evidenceId:key}});
    await holder.client.researchClaimV3.update({where:{id:claimRow.id},data:{data:JSON.stringify(fixtureReviewedClaims({plan:f.plan,evidence,claims:[claim],audiencePolicy:state.audiencePolicy,textPolicy:state.textPolicy})[0])}});
    const prior=await holder.client.agentStep.create({data:{runId:f.runId,sequence:1,stage:"synthetic_history",tool:"synthetic_history",status:"completed",input:'{"historical":true}',output:'{"historicalAudit":"unchanged"}',completedAt:new Date()}});
    return {f,link,group,prior};
}

describe("bound controller integration in isolated SQLite", () => {
  it("persists a synthetic decision brief through reporting and report approval without regenerating it",async()=>{
    const f=await fixture(true,true,1,true);await finishEvaluation(f.runId);
    const evaluation=await holder.client.researchEvaluation.findFirstOrThrow({where:{runId:f.runId}});
    holder.call.mockClear();
    await advanceResearchRun(f.runId);
    const snapshot=await holder.client.researchSnapshot.findFirstOrThrow({where:{runId:f.runId}}),artifacts=JSON.parse(snapshot.artifacts!);
    expect((await stored(f.runId)).run.status).toBe("awaiting_approval");expect(holder.call).toHaveBeenCalledTimes(2);
    expect(artifacts.decisionBrief.content.recommendation.optionId).toBe("observe");
    assertDecisionBrief(artifacts.decisionBrief,JSON.parse(snapshot.plan),JSON.parse(snapshot.evaluation),JSON.parse(snapshot.evidence));
    expect(snapshot.evaluation).toBe(evaluation.data);
    const attempts=await holder.client.researchMemoryOperation.findMany({where:{userId,scope:{contains:f.runId}}});
    expect(attempts.some(row=>row.result.includes("research_decision_brief"))).toBe(true);
    await approveResearchConclusion(f.runId,{snapshotId:snapshot.id,mode:"report",approved:true});await advanceResearchRun(f.runId);
    const completed=await holder.client.researchSnapshot.findUniqueOrThrow({where:{id:snapshot.id}});
    expect((await stored(f.runId)).run.status).toBe("completed");expect(holder.call).toHaveBeenCalledTimes(2);
    expect(JSON.parse(completed.artifacts!).decisionBrief).toEqual(artifacts.decisionBrief);
    const exported=await exportResearchSnapshot(userId,f.projectId,f.runId,snapshot.id);
    expect(exported.artifacts?.decisionBrief).toEqual(artifacts.decisionBrief);
  });
  it("keeps reporting of a historical plan without a decision frame free of brief model calls",async()=>{
    const f=await fixture();await finishEvaluation(f.runId);holder.call.mockClear();
    await advanceResearchRun(f.runId);
    const snapshot=await holder.client.researchSnapshot.findFirstOrThrow({where:{runId:f.runId}});
    expect(JSON.parse(snapshot.artifacts!).decisionBrief).toBeUndefined();expect(holder.call).not.toHaveBeenCalled();
  });
  it.each([null,"{}"])("restores a historical snapshot action plan after report approval with artifacts=%s without model calls",async missingArtifacts=>{
    // Synthetic historical shape: the saved evidence/report remain valid, but
    // older snapshots may never have persisted the derived artifact object.
    const f=await fixture(false);await finishEvaluation(f.runId);await advanceResearchRun(f.runId);
    const snapshot=await holder.client.researchSnapshot.findFirstOrThrow({where:{runId:f.runId}});
    const expectedActionPlan=JSON.parse(snapshot.artifacts!).actionPlan;
    expect(typeof expectedActionPlan).toBe("string");expect(expectedActionPlan.trim()).not.toBe("");
    await holder.client.researchSnapshot.update({where:{id:snapshot.id},data:{artifacts:missingArtifacts}});
    holder.call.mockClear();
    await approveResearchConclusion(f.runId,{snapshotId:snapshot.id,mode:"report",approved:true});await advanceResearchRun(f.runId);
    const completed=await holder.client.researchSnapshot.findUniqueOrThrow({where:{id:snapshot.id}}),artifacts=JSON.parse(completed.artifacts!);
    expect((await stored(f.runId)).run.status).toBe("completed");expect(holder.call).not.toHaveBeenCalled();
    expect(completed.report).toBe(snapshot.report);expect(completed.evaluation).toBe(snapshot.evaluation);
    expect(artifacts.actionPlan).toBe(expectedActionPlan);expect(artifacts.decisionBrief).toBeUndefined();
    const actionOutput=await holder.client.aiOutput.findUniqueOrThrow({where:{id:`research-${snapshot.id}-action_plan`}});
    expect(JSON.parse(actionOutput.content).markdown).toBe(expectedActionPlan);
  });
  it.each(["plan","original"] as const)("does not dispatch review or save a brief after %s changes during synthesis",async change=>{
    const f=await fixture(true,true,1,true);await finishEvaluation(f.runId);holder.call.mockClear();
    holder.hook=async payload=>{
      if(payload.frame&&!payload.globalChecks){
        if(change==="plan"){
          const row=await holder.client.researchPlan.findFirstOrThrow({where:{runId:f.runId}});
          const changed=JSON.parse(row.data);changed.decisionFrame.investmentLimit="Changed while the model was running";
          await holder.client.researchPlan.update({where:{id:row.id},data:{data:JSON.stringify(changed)}});
        }else{
          const row=await holder.client.researchEvidence.findUniqueOrThrow({where:{id:f.evidenceId!}});
          const changed=JSON.parse(row.data);changed.text+=" Changed during synthesis.";
          await holder.client.researchEvidence.update({where:{id:row.id},data:{data:JSON.stringify(changed)}});
        }
      }
      return valid(payload);
    };
    await advanceResearchRun(f.runId);
    expect(holder.call).toHaveBeenCalledTimes(1);
    expect(await holder.client.researchSnapshot.count({where:{runId:f.runId}})).toBe(0);
    expect((await holder.client.agentStep.findFirstOrThrow({where:{runId:f.runId},orderBy:{sequence:"desc"}})).status).not.toBe("completed");
  });
  it("does not save a brief if the approved plan changes during its review",async()=>{
    const f=await fixture(true,true,1,true);await finishEvaluation(f.runId);holder.call.mockClear();
    holder.hook=async payload=>{
      if(payload.globalChecks){
        const row=await holder.client.researchPlan.findFirstOrThrow({where:{runId:f.runId}});
        await holder.client.researchPlan.update({where:{id:row.id},data:{approvedAt:null}});
      }
      return valid(payload);
    };
    await advanceResearchRun(f.runId);
    expect(holder.call).toHaveBeenCalledTimes(2);
    expect(await holder.client.researchSnapshot.count({where:{runId:f.runId}})).toBe(0);
  });
  it("replays both brief model responses after a failed snapshot commit without duplicate HTTP dispatch",async()=>{
    const f=await fixture(true,true,1,true);await finishEvaluation(f.runId);holder.call.mockClear();
    const client=holder.client;let injected=false;
    holder.client=new Proxy(client,{get(target,key){
      if(key!=="$transaction")return Reflect.get(target,key);
      return (callback:(tx:Prisma.TransactionClient)=>Promise<unknown>,options?:{timeout?:number})=>target.$transaction(async tx=>callback(new Proxy(tx,{get(transaction,property){
        if(property!=="researchSnapshot")return Reflect.get(transaction,property);
        return new Proxy(transaction.researchSnapshot,{get(delegate,method){
          if(method!=="upsert")return Reflect.get(delegate,method);
          return (args:Prisma.ResearchSnapshotUpsertArgs)=>{
            if(!injected){injected=true;throw Error("Synthetic decision brief snapshot commit failure");}
            return delegate.upsert(args);
          };
        }});
      }})),options);
    }});
    try{await advanceResearchRun(f.runId);}finally{holder.client=client;}
    expect(injected).toBe(true);expect(holder.call).toHaveBeenCalledTimes(2);
    expect(await client.researchSnapshot.count({where:{runId:f.runId}})).toBe(0);
    expect((await stored(f.runId)).run.status).toBe("failed");
    await controlResearch(f.runId,"resume",{});await advanceResearchRun(f.runId);
    expect(holder.call).toHaveBeenCalledTimes(2);
    const snapshot=await client.researchSnapshot.findFirstOrThrow({where:{runId:f.runId}});
    expect(JSON.parse(snapshot.artifacts!).decisionBrief.content.recommendation.optionId).toBe("observe");
    expect((await stored(f.runId)).run.status).toBe("awaiting_approval");
  });
  it("derives full bound work outside transactions and performs every transactional authority read on its own client",async()=>{
    const f=await sharedAuditFixture(),client=holder.client,prepare=boundPreparation.prepareBoundEvaluation;
    let depth=0,transactionCount=0;const externalReads:string[]=[];
    const prepared=vi.spyOn(boundPreparation,"prepareBoundEvaluation").mockImplementation(input=>{expect(depth,"full derivation entered a write transaction").toBe(0);return prepare(input);});
    holder.client=new Proxy(client,{get(target,key){
      if(key==="$transaction")return async(callback:(tx:Prisma.TransactionClient)=>Promise<unknown>,options?:{timeout?:number})=>{
        // getResearchRun also opens a default read transaction for usage totals.
        if(options){expect(options.timeout).toBe(15000);transactionCount++;}
        return target.$transaction(async tx=>{depth++;try{return await callback(tx);}finally{depth--;}},options);
      };
      const value=Reflect.get(target,key);
      if(typeof key==="string"&&!key.startsWith("$")&&value&&typeof value==="object")return new Proxy(value,{get(delegate,method){
        const operation=Reflect.get(delegate,method);if(typeof operation!=="function")return operation;
        return (...args:unknown[])=>{if(depth){externalReads.push(`${key}.${String(method)}`);throw Error("Synthetic transaction escaped to global Prisma");}return Reflect.apply(operation,delegate,args);};
      }});
      return typeof value==="function"?value.bind(target):value;
    }});
    try{await advanceResearchRun(f.f.runId);}finally{holder.client=client;prepared.mockRestore();}
    const after=await stored(f.f.runId);
    expect(after.run.error).toBeNull();expect(after.state.evaluationWork.sequence).toBe(1);
    expect(after.state.evaluationWork.qualificationDraftPolicy).toBe(after.state.qualificationDraftPolicy);
    expect(externalReads).toEqual([]);expect(transactionCount).toBeGreaterThanOrEqual(5);
    expect(await client.researchUsage.count({where:{runId:f.f.runId}})).toBe(1);
  });
  it("binds the qualification draft policy only to bound logical tasks",()=>{
    const base={round:1,planVersion:1},next={...base,qualificationDraftPolicy:"bound-qualification-choice-v1" as const};
    expect(recoverableTaskKey(next,"bound_evaluation",{})).not.toBe(recoverableTaskKey(base,"bound_evaluation",{}));
    for(const kind of ["analysis","semantic_review","quote_fidelity"])expect(recoverableTaskKey(next,kind,[])).toBe(recoverableTaskKey(base,kind,[]));
  });
  it("withholds failed-step bodies when sharing is revoked after response journal commit", async () => {
    const {f,link,group,prior}=await sharedAuditFixture();
    const realFinish=modelRecovery.finishPersistentModelAttempt,timeline:string[]=[];let committedResponse="";
    const spy=vi.spyOn(modelRecovery,"finishPersistentModelAttempt").mockImplementation(async(...args)=>{
      const result=await realFinish(...args);
      if(args[0]?.call.runId===f.runId&&args[1].response){
        const journal=await holder.client.researchMemoryOperation.findUniqueOrThrow({where:{id:args[0].id}});
        expect(JSON.parse(journal.result).status).toBe("response");committedResponse=args[1].response.content;timeline.push("response_journal_committed");
        const doc=await holder.client.researchDocument.findUniqueOrThrow({where:{id:link.version.documentId}});
        await revokeMaterial(userId,{documentId:doc.id,groupId:group.id,expectedRevision:doc.revision,idempotencyKey:randomUUID()});timeline.push("sharing_revocation_committed");
      }
      return result;
    });
    try{await advanceResearchRun(f.runId);}finally{spy.mockRestore();}
    const observed=(await stored(f.runId)).run;
    expect(timeline,JSON.stringify({status:observed.status,stage:observed.currentStage,error:observed.error,syntheticOnly:true})).toEqual(["response_journal_committed","sharing_revocation_committed"]);expect(holder.call).toHaveBeenCalledTimes(1);expect(committedResponse).toContain("I am a weekend vendor");
    const after=await stored(f.runId),failed=await holder.client.agentStep.findFirstOrThrow({where:{runId:f.runId},orderBy:{sequence:"desc"}});
    expect(after.run.status).toBe("failed");expect(after.state.evaluationWork).toBeUndefined();expect(failed.status).toBe("failed");
    expect(failed.output).not.toContain("I am a weekend vendor");expect(failed.output).not.toContain("responseText");expect(failed.output).not.toContain("selections");
    expect(JSON.parse(failed.output!)).toEqual({revision:1,round:1,authorizationAudit:{protocol:"research-failed-step-authorization-v1",code:"MEMORY_ACCESS_REVOKED",bodyPersisted:false}});
    expect(failed.error).toBe("MEMORY_ACCESS_REVOKED: Failed-step source bodies withheld because material authorization was revoked.");expect(after.run.error).toBe(failed.error);
    expect(await holder.client.agentStep.findUniqueOrThrow({where:{id:prior.id}})).toEqual(prior);
    expect(await holder.client.researchEvaluation.count({where:{runId:f.runId}})).toBe(0);
    // A prior authorized response remains historical, not future reuse permission.
    expect(await holder.client.researchUsage.count({where:{runId:f.runId}})).toBe(1);
  });
  it("withholds completion-step bodies when sharing is revoked after business checkpoint commit",async()=>{
    const {f,link,group,prior}=await sharedAuditFixture(),client=holder.client,timeline:string[]=[];
    let injected=false,committedCheckpoint:unknown;
    holder.client=new Proxy(client,{get(target,key){
      if(key!=="$transaction")return Reflect.get(target,key);
      return async(callback:(tx:Prisma.TransactionClient)=>Promise<unknown>,options:{timeout?:number})=>{
        const result=await target.$transaction(callback,options),current=await target.validationRun.findUniqueOrThrow({where:{id:f.runId}}),state=JSON.parse(current.researchState);
        if(!injected&&state.evaluationWork?.sequence===1){
          injected=true;committedCheckpoint=state.evaluationWork;
          const step=await target.agentStep.findFirstOrThrow({where:{runId:f.runId},orderBy:{sequence:"desc"}});
          expect(step.status).toBe("running");expect(step.output).toContain("I am a weekend vendor");timeline.push("business_checkpoint_committed");
          const doc=await target.researchDocument.findUniqueOrThrow({where:{id:link.version.documentId}});
          await revokeMaterial(userId,{documentId:doc.id,groupId:group.id,expectedRevision:doc.revision,idempotencyKey:randomUUID()});timeline.push("sharing_revocation_committed");
        }
        return result;
      };
    }});
    try{await advanceResearchRun(f.runId);}finally{holder.client=client;}
    expect(timeline).toEqual(["business_checkpoint_committed","sharing_revocation_committed"]);expect(holder.call).toHaveBeenCalledTimes(1);
    const after=await stored(f.runId),step=await client.agentStep.findFirstOrThrow({where:{runId:f.runId},orderBy:{sequence:"desc"}});
    expect(after.run.status).toBe("failed");expect(step.status).toBe("failed");expect(after.state.evaluationWork).toEqual(committedCheckpoint);
    expect(step.output).not.toContain("I am a weekend vendor");expect(step.output).not.toContain("responseText");
    expect(JSON.parse(step.output!)).toEqual({revision:1,round:1,authorizationAudit:{protocol:"research-failed-step-authorization-v1",code:"MEMORY_ACCESS_REVOKED",bodyPersisted:false}});
    expect(step.error).toBe(after.run.error);expect(step.error).toContain("MEMORY_ACCESS_REVOKED");
    expect(await client.agentStep.findUniqueOrThrow({where:{id:prior.id}})).toEqual(prior);
    expect(await client.researchUsage.count({where:{runId:f.runId}})).toBe(1);expect(await client.researchEvaluation.count({where:{runId:f.runId}})).toBe(0);
  });
  it("retains original input authorization after post-checkpoint exclusion and metadata removal",async()=>{
    const {f,link,group,prior}=await sharedAuditFixture(),client=holder.client,timeline:string[]=[];
    let injected=false,committedCheckpoint:unknown;
    holder.client=new Proxy(client,{get(target,key){
      if(key!=="$transaction")return Reflect.get(target,key);
      return async(callback:(tx:Prisma.TransactionClient)=>Promise<unknown>,options:{timeout?:number})=>{
        const result=await target.$transaction(callback,options),current=await target.validationRun.findUniqueOrThrow({where:{id:f.runId}}),state=JSON.parse(current.researchState);
        if(!injected&&state.evaluationWork?.sequence===1){
          injected=true;committedCheckpoint=state.evaluationWork;
          const step=await target.agentStep.findFirstOrThrow({where:{runId:f.runId},orderBy:{sequence:"desc"}});
          expect(step.status).toBe("running");expect(step.output).toContain("I am a weekend vendor");timeline.push("checkpoint_committed");
          const row=await target.researchEvidence.findUniqueOrThrow({where:{id:f.evidenceId!}}),data=JSON.parse(row.data);
          // Simulates a later excluded view dropping its memory metadata. The
          // original model input's version must still govern the final audit.
          data.metadata={excluded:true};await target.researchEvidence.update({where:{id:row.id},data:{data:JSON.stringify(data)}});
          const doc=await target.researchDocument.findUniqueOrThrow({where:{id:link.version.documentId}});
          await revokeMaterial(userId,{documentId:doc.id,groupId:group.id,expectedRevision:doc.revision,idempotencyKey:randomUUID()});timeline.push("excluded_and_revoked");
        }
        return result;
      };
    }});
    try{await advanceResearchRun(f.runId);}finally{holder.client=client;}
    expect(timeline).toEqual(["checkpoint_committed","excluded_and_revoked"]);expect(holder.call).toHaveBeenCalledTimes(1);
    const after=await stored(f.runId),step=await client.agentStep.findFirstOrThrow({where:{runId:f.runId},orderBy:{sequence:"desc"}});
    expect(after.run.status).toBe("failed");expect(step.status).toBe("failed");expect(after.state.evaluationWork).toEqual(committedCheckpoint);
    expect(JSON.parse(step.output!)).toEqual({revision:1,round:1,authorizationAudit:{protocol:"research-failed-step-authorization-v1",code:"MEMORY_ACCESS_REVOKED",bodyPersisted:false}});
    expect(step.output).not.toContain("I am a weekend vendor");expect(step.error).toContain("MEMORY_ACCESS_REVOKED");
    expect(await client.agentStep.findUniqueOrThrow({where:{id:prior.id}})).toEqual(prior);
    expect(await client.researchUsage.count({where:{runId:f.runId}})).toBe(1);
  });
  it("does not reauthorize excluded old checkpoint bodies when this step only writes metadata",async()=>{
    const {f,link,group}=await sharedAuditFixture();
    await advanceResearchRun(f.runId);
    const prior=(await stored(f.runId)).state.evaluationWork;
    expect(prior.selections).toHaveLength(1);
    const row=await holder.client.researchEvidence.findUniqueOrThrow({where:{id:f.evidenceId!}}),data=JSON.parse(row.data);
    data.metadata={...data.metadata,excluded:true};await holder.client.researchEvidence.update({where:{id:row.id},data:{data:JSON.stringify(data)}});
    const doc=await holder.client.researchDocument.findUniqueOrThrow({where:{id:link.version.documentId}});
    await revokeMaterial(userId,{documentId:doc.id,groupId:group.id,expectedRevision:doc.revision,idempotencyKey:randomUUID()});
    await holder.client.researchTask.deleteMany({where:{runId:f.runId}});
    await holder.client.validationRun.update({where:{id:f.runId},data:{currentStage:"executing"}});
    const calls=holder.call.mock.calls.length,result=await advanceResearchRun(f.runId);
    expect(result.status).toBe("running");expect(result.current_stage).toBe("analyzing");expect(holder.call).toHaveBeenCalledTimes(calls);
    const step=await holder.client.agentStep.findFirstOrThrow({where:{runId:f.runId},orderBy:{sequence:"desc"}});
    expect(step.status).toBe("completed");expect(JSON.parse(step.output!)).toEqual({revision:1,round:1});
    expect((await stored(f.runId)).state.evaluationWork).toEqual(prior);
  });
  it.each(["transport_retry", "format_repair"])("rechecks the complete bound input before the next physical %s request", async mode => {
    const f = await fixture(), original = await stored(f.runId);
    holder.hook = async payload => {
      const current = await stored(f.runId);
      await holder.client.validationRun.update({ where: { id: f.runId }, data: { researchState: JSON.stringify({ ...current.state, sourceStatuses: [{ sourceId: "web", status: "blocked", message: "Changed while awaiting provider" }] }) } });
      if (mode === "transport_retry") throw new APIConnectionError({ message: "Synthetic connection failure" });
      return { statements: [{ kind: "fact", role: "support", text: "Synthetic malformed candidate", selectionRefs: ["not-registered"], ...(payload.qualificationDraftPolicy?{optionalQualifications:[]}:payload.statementSemanticPolicy?{qualificationRefs:[]}: {}) }] };
    };
    await advanceResearchRun(f.runId);
    expect(holder.call).toHaveBeenCalledTimes(1);
    const after = await stored(f.runId); expect(after.state.evaluationWork).toEqual(original.state.evaluationWork);
    expect(after.state.sourceStatuses[0].status).toBe("blocked");
    expect(await holder.client.agentStep.count({ where: { runId: f.runId, status: "completed" } })).toBe(0);
    expect(await holder.client.researchEvaluation.count({ where: { runId: f.runId } })).toBe(0);
  });
  it.each(["plan", "policy", "review_protocol", "scope_batch_policy", "counterevidence_policy", "statement_semantic_policy", "qualification_draft_policy", "report_policy", "corrections", "revision", "checkpoint", "original", "claim_review", "gap", "source_status", "previous", "base_evaluation", "dirty_hypotheses"])("rejects late bound checkpoint commit after %s changes under the same lease", async mode => {
    const f = await fixture();
    // Exercise an existing durable checkpoint, not just initial creation.
    await advanceResearchRun(f.runId);
    const before = await stored(f.runId);
    let changedState = before.state;
    holder.hook = async payload => {
      if (mode === "plan") await holder.client.researchPlan.updateMany({ where: { runId: f.runId }, data: { data: JSON.stringify({ ...f.plan, hypotheses: f.plan.hypotheses.map(h => ({ ...h, requiresDirectFeedback: true })) }) } });
      else if (mode === "original") {
        const row = await holder.client.researchEvidence.findFirstOrThrow({ where: { runId: f.runId } });
        await holder.client.researchEvidence.update({ where: { id: row.id }, data: { data: JSON.stringify({ ...JSON.parse(row.data), text: "Changed original material" }) } });
      } else if (mode === "claim_review") {
        const row = await holder.client.researchClaimV3.findFirstOrThrow({ where: { runId: f.runId } }), data = JSON.parse(row.data);
        data.semanticReview.citations[0].reason = "Changed review reasoning";
        await holder.client.researchClaimV3.update({ where: { id: row.id }, data: { data: JSON.stringify(data) } });
      } else if (mode === "gap") {
        const gap = { id: "new-gap", hypothesisId: "h-engineering", language: "en", kind: "counterevidence", status: "open", question: "Newly registered gap" };
        await holder.client.researchGapV3.create({ data: { runId: f.runId, revision: 1, gapKey: gap.id, hypothesisId: gap.hypothesisId, language: gap.language, kind: gap.kind, status: gap.status, data: JSON.stringify(gap) } });
      } else if (mode === "previous") {
        await holder.client.researchEvaluation.create({ data: { runId: f.runId, revision: 1, round: 1, newEvidenceCount: 0, data: JSON.stringify({ hypotheses: [], summary: "Synthetic new prior context", sufficiency: "insufficient", opportunity: "uncertain" }) } });
      }
      else {
        changedState = structuredClone((await stored(f.runId)).state);
        if (mode === "policy") delete changedState.audiencePolicy;
        if (mode === "review_protocol") changedState.boundReviewProtocol = "legacy-v1";
        if (mode === "scope_batch_policy") delete changedState.scopeBatchPolicy;
        if (mode === "counterevidence_policy") delete changedState.counterevidencePolicy;
        if (mode === "statement_semantic_policy") delete changedState.statementSemanticPolicy;
        if (mode === "qualification_draft_policy") delete changedState.qualificationDraftPolicy;
        if (mode === "report_policy") delete changedState.reportPresentationPolicy;
        if (mode === "corrections") changedState.corrections = [{ kind: "interpretation", hypothesisId: "h-engineering", reason: "New user correction" }];
        if (mode === "revision") changedState.revision++;
        if (mode === "checkpoint") changedState.evaluationWork.sequence++;
        if (mode === "source_status") changedState.sourceStatuses = [{ sourceId: "web", status: "blocked", message: "Newly observed access failure" }];
        if (mode === "base_evaluation") changedState.baseEvaluation = { hypotheses: [], summary: "Synthetic changed base", sufficiency: "insufficient", opportunity: "uncertain" };
        if (mode === "dirty_hypotheses") changedState.dirtyHypothesisIds = ["h-engineering"];
        await holder.client.validationRun.update({ where: { id: f.runId }, data: { researchState: JSON.stringify(changedState) } });
      }
      return valid(payload);
    };
    await advanceResearchRun(f.runId);
    const after = await stored(f.runId);
    expect(after.state.evaluationWork).toEqual(changedState.evaluationWork);
    expect(after.state.audiencePolicy).toBe(changedState.audiencePolicy);
    expect(after.state.boundReviewProtocol).toBe(changedState.boundReviewProtocol);
    expect(after.state.corrections).toEqual(changedState.corrections);
    expect(after.state.revision).toBe(changedState.revision);
    expect(after.state.sourceStatuses).toEqual(changedState.sourceStatuses);
    expect(after.state.baseEvaluation).toEqual(changedState.baseEvaluation);
    expect(after.state.dirtyHypothesisIds).toEqual(changedState.dirtyHypothesisIds);
    expect(await holder.client.researchEvaluation.count({ where: { runId: f.runId } })).toBe(mode === "previous" ? 1 : 0);
    expect(await holder.client.agentStep.count({ where: { runId: f.runId, status: "completed" } })).toBe(1);
  });
  it.each(["plan", "policy"])("rechecks %s between completed checkpoint and final evaluation commit", async mode => {
    const f = await fixture();
    for (let i = 0; i < 10 && (await stored(f.runId)).state.evaluationWork?.stage !== "aggregate"; i++) await advanceResearchRun(f.runId);
    expect((await stored(f.runId)).state.evaluationWork.stage).toBe("aggregate");
    const client = holder.client;
    let injected = false;
    holder.client = new Proxy(client, { get(target, key) {
      if (key !== "$transaction") return Reflect.get(target, key);
      return async (callback: (tx: Prisma.TransactionClient) => Promise<unknown>, options: { timeout?: number }) => {
        const result = await target.$transaction(callback, options);
        const run = await target.validationRun.findUniqueOrThrow({ where: { id: f.runId } }), state = JSON.parse(run.researchState);
        if (!injected && run.currentStage === "evaluating" && state.evaluationWork?.status === "completed") {
          injected = true;
          if (mode === "plan") await target.researchPlan.updateMany({ where: { runId: f.runId }, data: { data: JSON.stringify({ ...f.plan, hypotheses: f.plan.hypotheses.map(h => ({ ...h, requiresDirectFeedback: true })) }) } });
          else { delete state.audiencePolicy; await target.validationRun.update({ where: { id: f.runId }, data: { researchState: JSON.stringify(state) } }); }
        }
        return result;
      };
    } });
    try { await advanceResearchRun(f.runId); } finally { holder.client = client; }
    expect(injected).toBe(true);
    const after = await stored(f.runId); expect(after.state.evaluationWork.status).toBe("completed");
    expect(after.run.currentStage).toBe("evaluating");
    if (mode === "policy") expect(after.state.audiencePolicy).toBeUndefined();
    expect(await client.researchEvaluation.count({ where: { runId: f.runId } })).toBe(0);
    expect(await client.researchGapV3.count({ where: { runId: f.runId } })).toBe(0);
    expect((await client.agentStep.findFirstOrThrow({ where: { runId: f.runId }, orderBy: { sequence: "desc" } })).status).not.toBe("completed");
  });
  it("defaults new runs to bound protocol and advances exactly one persisted task with its audit", async () => {
    const f = await fixture(); expect((await stored(f.runId)).state.evaluationProtocol).toBe("bound-statements-v1");
    await advanceResearchRun(f.runId);
    const first = await stored(f.runId); expect(first.state.evaluationWork.sequence).toBe(1); expect(first.state.evaluationWork.stage).toBe("review");
    expect(holder.call).toHaveBeenCalledTimes(1); expect(await holder.client.researchEvaluation.count({ where: { runId: f.runId } })).toBe(0);
    const step = await holder.client.agentStep.findFirstOrThrow({ where: { runId: f.runId } });
    const audit = JSON.parse(step.output!).evaluationAudit;
    expect(audit.kind).toBe("initialized"); expect(audit.checkpoint.checkpointHash).toBe(first.state.evaluationWork.checkpointHash);
    expect(audit.responses).toHaveLength(1); expect(JSON.stringify(audit.responses)).toContain("I am a weekend vendor");
    const result = await finishEvaluation(f.runId); expect(result.run.currentStage).toBe("reporting");
    const evaluation = JSON.parse((await holder.client.researchEvaluation.findFirstOrThrow({ where: { runId: f.runId } })).data);
    const evidence = readEvidence(await holder.client.researchEvidence.findMany({ where: { runId: f.runId } }));
    assertBoundEvaluation(evaluation, f.plan, evidence);
    expect(() => renderResearchReport(f.plan, evaluation, evidence)).not.toThrow();
    const calls = holder.call.mock.calls.length;
    const artifacts = await generateResearchArtifacts({ userId, plan: f.plan, evidence, evaluation, mode: "report" });
    expect(artifacts.report).toContain("研究报告"); expect(holder.call.mock.calls.length).toBe(calls);
    await advanceResearchRun(f.runId);
    expect((await stored(f.runId)).run.status).toBe("awaiting_approval"); expect(await holder.client.researchSnapshot.count({ where: { runId: f.runId } })).toBe(1);
  });
  it("request-journal replay does not execute the next bound task", async () => {
    const f = await fixture(), before = (await stored(f.runId)).run;
    const body = { expectedRevision: 1, expectedUpdatedAt: before.updatedAt.toISOString(), idempotencyKey: randomUUID() };
    const execute = () => advanceResearchRun(f.runId), replay = () => Promise.resolve({ replay: true });
    await researchMutation<unknown>(before, userId, "advance", body, execute, replay);
    const checkpoint = (await stored(f.runId)).state.evaluationWork, calls = holder.call.mock.calls.length;
    expect(await researchMutation<unknown>(before, userId, "advance", body, execute, replay)).toEqual({ replay: true });
    expect((await stored(f.runId)).state.evaluationWork).toEqual(checkpoint); expect(holder.call.mock.calls.length).toBe(calls);
  });
  it("permits only one model dispatch and checkpoint when two requests overlap", async () => {
    const f = await fixture();
    let entered!: () => void, release!: () => void;
    const waiting = new Promise<void>(resolve => { entered = resolve; }), released = new Promise<void>(resolve => { release = resolve; });
    holder.hook = async payload => { entered(); await released; return valid(payload); };
    const first = advanceResearchRun(f.runId);
    await waiting;
    try { await expect(advanceResearchRun(f.runId)).rejects.toMatchObject({ code: "LEASE_BUSY" }); }
    finally { release(); await first; }
    const after = await stored(f.runId);
    expect(holder.call).toHaveBeenCalledTimes(1); expect(after.state.evaluationWork.sequence).toBe(1);
    expect(await holder.client.agentStep.count({ where: { runId: f.runId } })).toBe(1);
  });
  it("rolls back checkpoint and audit together if the paired audit write fails", async () => {
    const f = await fixture(), client = holder.client;
    let injected = false, observedUncommittedWork: unknown;
    holder.client = new Proxy(client, { get(target, key) {
      if (key !== "$transaction") return Reflect.get(target, key);
      return (callback: (tx: Prisma.TransactionClient) => Promise<unknown>, options: { timeout?: number }) => target.$transaction(async tx => callback(new Proxy(tx, { get(transaction, property) {
        if (property !== "agentStep") return Reflect.get(transaction, property);
        return new Proxy(transaction.agentStep, { get(delegate, method) {
          if (method !== "update") return Reflect.get(delegate, method);
          return async (args: Prisma.AgentStepUpdateArgs) => {
            if (!injected && !args.data.status && typeof args.data.output === "string" && args.data.output.includes("evaluationAudit")) {
              injected = true;
              observedUncommittedWork = JSON.parse((await transaction.validationRun.findUniqueOrThrow({ where: { id: f.runId } })).researchState).evaluationWork;
              throw Error("Synthetic paired audit write failure");
            }
            return delegate.update(args);
          };
        } });
      } })), options);
    } });
    try { await advanceResearchRun(f.runId); } finally { holder.client = client; }
    const after = await stored(f.runId), step = await client.agentStep.findFirstOrThrow({ where: { runId: f.runId } });
    expect(injected).toBe(true); expect(observedUncommittedWork).toBeTruthy();
    expect(after.run.status).toBe("failed"); expect(after.state.evaluationWork).toBeUndefined();
    expect(await client.researchEvaluation.count({ where: { runId: f.runId } })).toBe(0);
    expect(step.status).toBe("failed");
    const audit = JSON.parse(step.output!).evaluationAudit;
    expect(audit.responses).toHaveLength(1);
    expect(audit.kind).toBe("attempted"); expect(audit.checkpointCommitted).toBe(false);
    // Failure diagnostics may preserve attempted model output, but cannot claim
    // that a rolled-back checkpoint is the durable research progress.
    expect(audit.checkpoint?.checkpointHash || audit.checkpointHash).toBeUndefined();
  });
  it("blocks malformed content once, preserves failed responses, and requires explicit new revision", async () => {
    const f = await fixture(); holder.hook = async payload => ({ statements: [{ kind: "fact", role: "support", text: "UNBOUND_BAD_FACT", selectionRefs: [], ...(payload.qualificationDraftPolicy?{optionalQualifications:[]}:payload.statementSemanticPolicy?{qualificationRefs:[]}: {}) }] });
    await advanceResearchRun(f.runId);
    const blocked = await stored(f.runId); expect(blocked.run.status).toBe("failed"); expect(blocked.state.evaluationWork.status).toBe("blocked");
    expect(await holder.client.researchEvaluation.count({ where: { runId: f.runId } })).toBe(0);
    const step = await holder.client.agentStep.findFirstOrThrow({ where: { runId: f.runId } });
    expect(step.status).toBe("failed"); expect(JSON.stringify(JSON.parse(step.output!).evaluationAudit.responses)).toContain("UNBOUND_BAD_FACT");
    const calls = holder.call.mock.calls.length;
    await expect(controlResearch(f.runId, "resume", {})).rejects.toMatchObject({ code: "BOUND_EVALUATION_BLOCKED" });
    expect(holder.call.mock.calls.length).toBe(calls); expect((await stored(f.runId)).state.evaluationWork).toEqual(blocked.state.evaluationWork);
    await controlResearch(f.runId, "resume", { research_again: true });
    const next = await stored(f.runId); expect(next.state.revision).toBe(2); expect(next.state.evaluationWork).toBeUndefined(); expect(next.run.currentStage).toBe("planning");
    expect((await holder.client.agentStep.findUniqueOrThrow({ where: { id: step.id } })).output).toBe(step.output);
  });
  it.each(["pause", "cancel"] as const)("does not commit a late draft/checkpoint after %s revokes the lease", async action => {
    const f = await fixture(); holder.hook = async payload => { await controlResearch(f.runId, action, {}); return valid(payload); };
    await advanceResearchRun(f.runId);
    const after = await stored(f.runId); expect(after.run.status).toBe(action === "pause" ? "paused" : "cancelled"); expect(after.state.evaluationWork).toBeUndefined();
    expect(await holder.client.researchEvaluation.count({ where: { runId: f.runId } })).toBe(0);
    const steps = await holder.client.agentStep.findMany({ where: { runId: f.runId } });
    expect(steps.every(s => s.status !== "completed")).toBe(true); expect(steps.every(s => !s.output?.includes("bound-step-audit"))).toBe(true);
  });
  it("rejects the old executor after an expired lease is taken over", async () => {
    const f = await fixture();
    let entered!: () => void, release!: () => void, count = 0;
    const waiting = new Promise<void>(resolve => { entered = resolve; }), released = new Promise<void>(resolve => { release = resolve; });
    holder.hook = async payload => { if (++count === 1) { entered(); await released; } return valid(payload); };
    const first = advanceResearchRun(f.runId); await waiting;
    try {
      await holder.client.validationRun.update({ where: { id: f.runId }, data: { leaseUntil: new Date(0) } });
      await advanceResearchRun(f.runId);
      expect((await stored(f.runId)).run.error).toContain("MODEL_RECOVERY_RESUME_REQUIRED");
      await controlResearch(f.runId,"resume",{});
      await advanceResearchRun(f.runId);
      const checkpoint = (await stored(f.runId)).state.evaluationWork;
      release(); await first;
      expect((await stored(f.runId)).state.evaluationWork).toEqual(checkpoint);
      const steps = await holder.client.agentStep.findMany({ where: { runId: f.runId }, orderBy: { sequence: "asc" } });
      expect(steps).toHaveLength(2); expect(steps[0].status).not.toBe("completed"); expect(steps[0].output).toBeNull(); expect(steps[1].status).toBe("completed");
      expect(checkpoint.sequence).toBe(1); expect(holder.call).toHaveBeenCalledTimes(2);
    } finally { release(); await first; }
  });
  it("retains legacy completed-draft resume behavior without retroactively enabling persistent attempt policy", async () => {
    const f = await fixture(), initial=await stored(f.runId);delete initial.state.modelRecoveryPolicy;delete initial.state.executionPolicyBundle;
    await holder.client.validationRun.update({where:{id:f.runId},data:{researchState:JSON.stringify(initial.state)}});
    await advanceResearchRun(f.runId); const before = await stored(f.runId), checkpoint = boundHash(before.state.evaluationWork);
    holder.hook = async () => { throw Error("Synthetic connection failure"); };
    await advanceResearchRun(f.runId);
    expect((await stored(f.runId)).run.status).toBe("failed"); expect(boundHash((await stored(f.runId)).state.evaluationWork)).toBe(checkpoint);
    await controlResearch(f.runId, "resume", {}); holder.hook = null; await advanceResearchRun(f.runId);
    const after = await stored(f.runId); expect(after.run.status).toBe("running"); expect(after.state.evaluationWork.sequence).toBe(before.state.evaluationWork.sequence + 1);
    expect(after.state.evaluationWork.draftAudits).toEqual(before.state.evaluationWork.draftAudits);
  });
  it("keeps unmarked historical v3 runs on the old evaluator without adding a new seal", async () => {
    const f = await fixture(false, false); await advanceResearchRun(f.runId);
    const after = await stored(f.runId); expect(after.state.evaluationProtocol).toBeUndefined(); expect(after.state.evaluationWork).toBeUndefined();
    const evaluation = JSON.parse((await holder.client.researchEvaluation.findFirstOrThrow({ where: { runId: f.runId } })).data);
    expect(evaluation.boundEvaluation).toBeUndefined(); expect(holder.call.mock.calls[0][0].messages[1].content).toContain("activeHypothesisRefs");
  });
  it("completes an empty-evidence bound report as unknown without any model call", async () => {
    const f = await fixture(false); const after = await finishEvaluation(f.runId);
    expect(after.run.currentStage).toBe("reporting"); expect(holder.call).not.toHaveBeenCalled();
    const evaluation = JSON.parse((await holder.client.researchEvaluation.findFirstOrThrow({ where: { runId: f.runId } })).data);
    assertBoundEvaluation(evaluation, f.plan, []);
    expect(evaluation.sufficiency).toBe("insufficient"); expect(evaluation.opportunity).toBe("uncertain");
    expect(evaluation.boundEvaluation.statements).toEqual([]);
    await advanceResearchRun(f.runId); expect((await stored(f.runId)).run.status).toBe("awaiting_approval");
  });
  it.each(["experiments", "replanning"] as const)("does not reintroduce withheld statement drafts into %s model context", async consumer => {
    const f = await fixture();
    holder.hook = async payload => {
      if (payload.selections) return { statements: [{ kind: "fact", role: "support", text: "WITHHELD_UNSUPPORTED_FACT", selectionRefs: [payload.selections[0].ref], ...(payload.qualificationDraftPolicy?{optionalQualifications:[]}:payload.statementSemanticPolicy?{qualificationRefs:[]}: {}) }] };
      if (payload.units) {
        const value = valid(payload) as { checks: Array<{ assertions: Array<{ assessment: string; quoteRefs?: string[]; quoteSnippets?: unknown[] }> }> };
        value.checks.forEach(c => c.assertions.forEach(a => { a.assessment = "unsupported"; if (a.quoteRefs) a.quoteRefs = []; else a.quoteSnippets = []; }));
        return value;
      }
      return valid(payload);
    };
    await finishEvaluation(f.runId);
    const evaluation = JSON.parse((await holder.client.researchEvaluation.findFirstOrThrow({ where: { runId: f.runId } })).data);
    expect(JSON.stringify(evaluation.boundEvaluation.statements)).toContain("WITHHELD_UNSUPPORTED_FACT"); expect(evaluation.summary).not.toContain("WITHHELD_UNSUPPORTED_FACT");
    let supplied: unknown;
    holder.hook = async payload => {
      supplied = payload;
      if (consumer === "replanning") return { tasks: [] };
      return { experiments: ["interview", "prototype", "concierge_trial", "behavior_payment"].map(template => ({ template, title: "Synthetic proposed experiment", hypothesisIds: ["h-engineering"], audience: "Weekend vendors", recruitment: "User chooses consenting participants", steps: ["Observe a proposed task"], questions: ["What happened?"], metrics: [{ name: "time", definition: "Observe task time", decisionRule: "Agree before observation", proposed: true }], risks: ["Self-report limitations"], materials: ["Prototype"], features: [{ name: "Observation input", hypothesisId: "h-engineering", kind: "experiment", measurement: "Proposed task observation" }], limitations: ["Unvalidated proposal"] })) };
    };
    if (consumer === "experiments") await draftExperiments(userId, f.plan, evaluation);
    else await replanResearch({ userId, plan: f.plan, evaluation, evidence: readEvidence(await holder.client.researchEvidence.findMany({ where: { runId: f.runId } })), completedTaskKeys: [], sourceStatuses: [], gaps: [] });
    expect(JSON.stringify(supplied)).not.toContain("WITHHELD_UNSUPPORTED_FACT");
    expect((supplied as { evaluation: Record<string, unknown> }).evaluation.boundEvaluation).toBeUndefined();
  });
  it.each(["accepted", "rejected"] as const)("keeps the real normal-MVP %s design on its authorized branch", async outcome => {
    const f = await fixture(true, true, 2);
    holder.hook = async payload => {
      if (payload.proposed) return { hypothesisResolved: true, gaps: payload.gaps!.map(g => ({ gapId: g.gapId, resolved: false })) };
      if (payload.gaps && payload.statements && !payload.allowed) return { status: "supported", statementIds: payload.statements.map(s => s.id), gaps: payload.gaps.map(g => ({ gapId: g.gapId, status: "open", statementIds: [] })) };
      if (payload.allowed) return { sufficiency: "sufficient", opportunity: "promising", statementIds: payload.statements!.map(s => s.id) };
      if (payload.basis) return { features: [{ hypothesisId: payload.basis[0].hypothesisId, statementIds: [payload.basis[0].id], kind: "product", proposal: outcome === "accepted" ? "Build optional inventory reminders." : "Build reminders because all vendors have already purchased this product.", acceptanceSteps: ["Test that reminders can be disabled."] }] };
      if (payload.fragments) return { checks: payload.fragments.map(f => ({ id: f.id, verdict: outcome === "accepted" ? "proposal_only" : "contains_factual_claim" })) };
      return valid(payload);
    };
    await finishEvaluation(f.runId); await advanceResearchRun(f.runId);
    const snapshot = await holder.client.researchSnapshot.findFirstOrThrow({ where: { runId: f.runId } }), evaluation = JSON.parse(snapshot.evaluation);
    expect(evaluation.sufficiency).toBe("sufficient"); expect(evaluation.opportunity).toBe("promising");
    assertBoundEvaluation(evaluation, f.plan, JSON.parse(snapshot.evidence));
    await approveResearchConclusion(f.runId, { snapshotId: snapshot.id, mode: "mvp", approved: true });
    await advanceResearchRun(f.runId);
    if (outcome === "accepted") {
      const after = await stored(f.runId), saved = await holder.client.researchSnapshot.findUniqueOrThrow({ where: { id: snapshot.id } }), artifacts = JSON.parse(saved.artifacts!);
      expect(after.run.status).toBe("completed"); expect(saved.report).toBe(snapshot.report); expect(saved.evaluation).toBe(snapshot.evaluation);
      expect(artifacts.prd).toContain("待确认设计"); expect(artifacts.prd).toContain("Build optional inventory reminders"); expect(artifacts.prompt).toContain("h\\-engineering");
      expect(await holder.client.aiOutput.count({ where: { projectId: f.projectId } })).toBe(4);
      expect(after.state.contentBlock).toBeUndefined(); return;
    }
    const failed = await stored(f.runId); expect(failed.run.status).toBe("failed");
    expect(JSON.parse((await holder.client.researchSnapshot.findUniqueOrThrow({ where: { id: snapshot.id } })).artifacts!).prd).toBeUndefined();
    const step = await holder.client.agentStep.findFirstOrThrow({ where: { runId: f.runId }, orderBy: { sequence: "desc" } });
    expect(step.output).toContain("all vendors have already purchased");
    const calls = holder.call.mock.calls.length;
    await expect(controlResearch(f.runId, "resume", {})).rejects.toMatchObject({ code: "BOUND_EVALUATION_BLOCKED" });
    expect(holder.call.mock.calls.length).toBe(calls);
    await controlResearch(f.runId, "resume", { research_again: true });
    const revision = await stored(f.runId); expect(revision.state.revision).toBe(2); expect(revision.state.contentBlock).toBeUndefined(); expect(revision.state.evaluationWork).toBeUndefined();
    expect((await holder.client.agentStep.findUniqueOrThrow({ where: { id: step.id } })).output).toBe(step.output);
  });
  it.each(["current", "legacy", "uncertain"] as const)("preserves rejected-draft audit while exercising formal %s stop and MVP authorization", async policy => {
    const f = await fixture(true, true, 2), initial = await stored(f.runId);
    if (policy === "legacy") {delete initial.state.sufficiencyPolicy;delete initial.state.executionPolicyBundle;}
    else initial.state.sufficiencyPolicy = "resolved-original-coverage-v2";
    await holder.client.validationRun.update({ where: { id: f.runId }, data: { researchState: JSON.stringify(initial.state) } });
    const rejected = "SYNTHETIC_REJECTED_REDUNDANT_CANDIDATE";
    holder.hook = async payload => {
      if (payload.selections) {
        const result = valid(payload) as { statements: Array<{ kind: string; role: string; text: string; selectionRefs: string[] }> };
        result.statements.push({ ...result.statements[0], text: rejected }); return result;
      }
      if (payload.units?.[0] && "statementRef" in payload.units[0]) {
        const units = payload.units as ReturnType<typeof boundLocatorReviewPayload>["payload"]["units"];
        const result = valid(payload) as { checks: Array<{ statementRef: string; assertions: Array<{ assessment: string; quoteRefs: string[] }>; applicability: { hypothesisFit: string } }> };
        for (const unit of units) if (unit.fragments.map(f => f.text).join("") === rejected) {
          const check = result.checks.find(c => c.statementRef === unit.statementRef)!;
          check.assertions.forEach(a => { a.assessment = policy === "uncertain" ? "uncertain" : "unsupported"; a.quoteRefs = []; });
          check.applicability.hypothesisFit = policy === "uncertain" ? "uncertain" : "irrelevant";
        }
        return result;
      }
      if (payload.proposed) return { hypothesisResolved: policy === "current", gaps: payload.gaps!.map(g => ({ gapId: g.gapId, resolved: false })) };
      if (payload.gaps && payload.statements && !payload.allowed) return { status: payload.allowedDefiniteStatus ? "supported" : "insufficient", statementIds: payload.statements.map(s => s.id), gaps: payload.gaps.map(g => ({ gapId: g.gapId, status: "open", statementIds: [] })) };
      if (payload.allowed) return { sufficiency: policy === "current" ? "sufficient" : "partial", opportunity: policy === "current" ? "promising" : "uncertain", statementIds: payload.statements!.map(s => s.id) };
      if (payload.basis) return { features: [{ hypothesisId: payload.basis[0].hypothesisId, statementIds: [payload.basis[0].id], kind: "product", proposal: "Build optional inventory reminders.", acceptanceSteps: ["Test that reminders can be disabled."] }] };
      if (payload.fragments) return { checks: payload.fragments.map(f => ({ id: f.id, verdict: "proposal_only" })) };
      return valid(payload);
    };
    const finished = await finishEvaluation(f.runId);
    expect(finished.state.stopReason).toBe(policy === "current" ? "questions_answered" : "user_evidence_required");
    await advanceResearchRun(f.runId);
    const snapshot = await holder.client.researchSnapshot.findFirstOrThrow({ where: { runId: f.runId } }), evaluation = JSON.parse(snapshot.evaluation);
    const bad = evaluation.boundEvaluation.statements.find((s: { text: string }) => s.text === rejected);
    expect(bad).toBeTruthy(); expect(evaluation.boundEvaluation.selectedStatementIds).not.toContain(bad.id);
    expect(evaluation.boundEvaluation.reviews.find((r: { statementId: string }) => r.statementId === bad.id).status).toBe(policy === "uncertain" ? "uncertain" : "needs_revision");
    expect(evaluation.hypotheses[0].rationale).not.toContain(rejected); expect(evaluation.summary).not.toContain(rejected);
    expect(snapshot.report).not.toContain(rejected);
    expect(snapshot.report).toContain("核验记录索引");
    const audit=researchAuditBundle(evaluation);
    expect(audit.boundEvaluation.statements.find(s=>s.id===bad.id)?.text).toBe(rejected);
    expect(audit.boundEvaluation.reviews.find(r=>r.statementId===bad.id)?.status).toBe(policy === "uncertain" ? "uncertain" : "needs_revision");
    const exported=await exportResearchSnapshot(userId,f.projectId,f.runId,snapshot.id);
    expect(exported.evaluation).toEqual(evaluation);expect(exported.audit).toEqual(audit);expect(exported.report).toBe(snapshot.report);
    await expect(exportResearchSnapshot("different-owner",f.projectId,f.runId,snapshot.id)).rejects.toMatchObject({code:"NOT_FOUND"});
    if (policy !== "current") {
      expect(evaluation.hypotheses[0].status).toBe("insufficient");
      await expect(approveResearchConclusion(f.runId, { snapshotId: snapshot.id, mode: "mvp", approved: true })).rejects.toMatchObject({ code: "EVIDENCE_GATE" }); return;
    }
    expect(evaluation.boundEvaluation.sufficiencyAudit[0].retainedRejected).toHaveLength(1);
    expect(evaluation.hypotheses[0].status).toBe("supported");
    await approveResearchConclusion(f.runId, { snapshotId: snapshot.id, mode: "mvp", approved: true }); await advanceResearchRun(f.runId);
    const after = await stored(f.runId), saved = await holder.client.researchSnapshot.findUniqueOrThrow({ where: { id: snapshot.id } });
    expect(after.run.status).toBe("completed"); expect(saved.evaluation).toBe(snapshot.evaluation); expect(JSON.parse(saved.artifacts!).prd).toContain("Build optional inventory reminders");
  });
  it("clears bound work on correction revision without changing the old snapshot or execution audit", async () => {
    const f = await fixture(); await finishEvaluation(f.runId); await advanceResearchRun(f.runId);
    const snapshot = await holder.client.researchSnapshot.findFirstOrThrow({ where: { runId: f.runId } });
    const history = await holder.client.agentStep.findMany({ where: { runId: f.runId }, orderBy: { sequence: "asc" } });
    const drafted = await mutateResearchInsights(userId, f.runId, { action: "draftCorrections", expectedRevision: 1, idempotencyKey: randomUUID(), items: [{ kind: "interpretation", hypothesisId: "h-engineering", reason: "Synthetic correction for revision isolation" }] }, f.projectId);
    await mutateResearchInsights(userId, f.runId, { action: "applyCorrections", expectedRevision: 1, idempotencyKey: randomUUID(), draftId: drafted.result.draftId }, f.projectId);
    const after = await stored(f.runId); expect(after.state.revision).toBe(2); expect(after.state.evaluationWork).toBeUndefined(); expect(after.state.evaluationProtocol).toBe("bound-statements-v1");
    expect(await holder.client.researchSnapshot.findUniqueOrThrow({ where: { id: snapshot.id } })).toEqual(snapshot);
    expect(await holder.client.agentStep.findMany({ where: { runId: f.runId }, orderBy: { sequence: "asc" } })).toEqual(history);
  });
  it("purges private in-progress original copies from bound work and retained execution audit", async () => {
    const f = await fixture(); await advanceResearchRun(f.runId);
    const before = await stored(f.runId); expect(JSON.stringify(before.state.evaluationWork)).toContain("I am a weekend vendor");
    expect(await holder.client.researchMemoryOperation.count({where:{userId,scope:{startsWith:`research-model:v1:${f.runId}:`}}})).toBeGreaterThan(0);
    const link = await holder.client.researchEvidenceLink.findUniqueOrThrow({ where: { evidenceId: f.evidenceId! }, include: { version: { include: { document: true } } } });
    await purgeMaterial(userId, { documentId: link.version.documentId, expectedRevision: link.version.document.revision, idempotencyKey: randomUUID(), confirmed: true });
    const after = await stored(f.runId); expect(after.run.status).toBe("cancelled"); expect(after.state.purged).toBe(true); expect(after.state.evaluationWork).toBeUndefined();
    expect(after.run.researchState).not.toContain("I am a weekend vendor");
    expect(JSON.stringify(await holder.client.agentStep.findMany({ where: { runId: f.runId } }))).not.toContain("I am a weekend vendor");
    expect(JSON.stringify(await holder.client.researchDocumentVersion.findMany({ where: { documentId: link.version.documentId } }))).not.toContain("I am a weekend vendor");
    expect(await holder.client.researchMemoryOperation.count({where:{userId,scope:{startsWith:`research-model:v1:${f.runId}:`}}})).toBe(0);
  });
  it("requires explicit resume for an orphan step and retains its original output",async()=>{
    const f=await fixture();
    const old=await holder.client.agentStep.create({data:{runId:f.runId,sequence:1,stage:"evaluating",tool:"research_evaluating",status:"running",input:'{"syntheticOriginal":true}',output:'{"partialAudit":"preserve"}',startedAt:new Date()}});
    await advanceResearchRun(f.runId);
    expect(holder.call).not.toHaveBeenCalled();
    expect((await stored(f.runId)).run.error).toContain("MODEL_RECOVERY_RESUME_REQUIRED");
    expect(await holder.client.agentStep.findUniqueOrThrow({where:{id:old.id}})).toEqual(old);
    await controlResearch(f.runId,"resume",{});
    const inherited=await holder.client.agentStep.findUniqueOrThrow({where:{id:old.id}});
    expect(inherited).toMatchObject({status:"interrupted",input:old.input,output:old.output});
    expect((await stored(f.runId)).state.allowedUnknownAttemptIds).toEqual([]);
    expect(await holder.client.researchMemoryAudit.count({where:{userId,targetId:f.runId,action:"research_checkpoint_resumed"}})).toBe(1);
    await advanceResearchRun(f.runId);
    expect(holder.call).toHaveBeenCalledTimes(1);
  });
  it("authorizes exactly the pending unknown attempts on explicit resume without an orphan Step",async()=>{
    const f=await fixture();
    const reserve=()=>locked(f.runId,async(run,leaseToken)=>withResearchModelRecovery({ownerId:userId,runId:run.id,revision:1,leaseToken,logicalTaskKey:researchLogicalTaskKey("synthetic_recovery",{}),allowedUnknownAttemptIds:[]},async()=>beginPersistentModelAttempt(nextPersistentModelCall(userId,"synthetic_recovery"),"a".repeat(64),{endpoint:"https://synthetic-offline.example.invalid/v1",model:"synthetic"})));
    const pending=await reserve();
    expect(await holder.client.agentStep.count({where:{runId:f.runId,status:"running"}})).toBe(0);
    await controlResearch(f.runId,"resume",{});
    expect((await stored(f.runId)).state.allowedUnknownAttemptIds).toEqual([pending!.id]);
    expect(JSON.parse((await holder.client.researchMemoryOperation.findUniqueOrThrow({where:{id:pending!.id}})).result).status).toBe("started");
    expect(holder.call).not.toHaveBeenCalled();
  });
  it.each([false,true])("does not silently upgrade old execution policy (explicit=%s)",async explicit=>{
    const f=await fixture(),before=await stored(f.runId),oldState=before.state;
    for(const name of ["executionPolicyBundle","scopeBatchPolicy","counterevidencePolicy","statementSemanticPolicy","qualificationDraftPolicy","reviewContractPolicy","reviewFailurePolicy","reportPresentationPolicy","modelRecoveryPolicy","allowedUnknownAttemptIds"])delete oldState[name];
    await holder.client.validationRun.update({where:{id:f.runId},data:{status:"failed",researchState:JSON.stringify(oldState)}});
    const plan=await holder.client.researchPlan.findFirstOrThrow({where:{runId:f.runId}});
    const originals=await holder.client.researchEvidence.findMany({where:{runId:f.runId}});
    const done=await holder.client.researchProcessedEvidenceV3.findMany({where:{runId:f.runId}});
    await controlResearch(f.runId,"resume",explicit?{upgrade_execution_policy:true}:{});
    const after=await stored(f.runId);
    expect(after.state.modelRecoveryPolicy).toBe(explicit?"persistent-model-attempts-v1":undefined);
    expect(after.state.scopeBatchPolicy).toBe(explicit?"scope-multiplex-v1":undefined);
    expect(after.state.counterevidencePolicy).toBe(explicit?"visible-omission-witness-v1":undefined);
    expect(after.state.statementSemanticPolicy).toBe(explicit?"evidence-use-qualifications-v1":undefined);
    expect(after.state.reviewFailurePolicy).toBe(explicit?"isolated-check-failures-v1":undefined);
    expect(after.state.reviewContractPolicy).toBe(explicit?"registered-review-coverage-v1":undefined);
    expect(after.state.qualificationDraftPolicy).toBe(explicit?"bound-qualification-choice-v1":undefined);
    if(explicit)for(const [key,value] of Object.entries(RESEARCH_EXECUTION_POLICIES))expect(after.state[key],key).toBe(value);
    expect(await holder.client.agentStep.count({where:{runId:f.runId,tool:"execution_policy_upgrade"}})).toBe(explicit?1:0);
    expect(await holder.client.researchPlan.findFirstOrThrow({where:{runId:f.runId}})).toEqual(plan);
    expect(await holder.client.researchEvidence.findMany({where:{runId:f.runId}})).toEqual(originals);
    expect(await holder.client.researchProcessedEvidenceV3.findMany({where:{runId:f.runId}})).toEqual(done);
    expect(holder.call).not.toHaveBeenCalled();
  });
  it.each([false,true])("preserves a complete v3 execution bundle unless explicitly upgraded (explicit=%s)",async explicit=>{
    const f=await fixture(),before=await stored(f.runId),oldState=before.state;
    oldState.executionPolicyBundle="research-execution-v3";
    delete oldState.qualificationDraftPolicy;
    await holder.client.validationRun.update({where:{id:f.runId},data:{status:"failed",researchState:JSON.stringify(oldState)}});
    const plan=await holder.client.researchPlan.findFirstOrThrow({where:{runId:f.runId}});
    const originals=await holder.client.researchEvidence.findMany({where:{runId:f.runId}});
    const done=await holder.client.researchProcessedEvidenceV3.findMany({where:{runId:f.runId}});
    await controlResearch(f.runId,"resume",explicit?{upgrade_execution_policy:true}:{});
    const after=await stored(f.runId);
    expect(after.state.executionPolicyBundle).toBe(explicit?RESEARCH_EXECUTION_POLICIES.executionPolicyBundle:"research-execution-v3");
    expect(after.state.qualificationDraftPolicy).toBe(explicit?"bound-qualification-choice-v1":undefined);
    for(const [key,value] of Object.entries(RESEARCH_EXECUTION_POLICIES)){
      if(key==="executionPolicyBundle"||key==="qualificationDraftPolicy")continue;
      expect(after.state[key],key).toBe(value);
    }
    expect(await holder.client.agentStep.count({where:{runId:f.runId,tool:"execution_policy_upgrade"}})).toBe(explicit?1:0);
    expect(await holder.client.researchPlan.findFirstOrThrow({where:{runId:f.runId}})).toEqual(plan);
    expect(await holder.client.researchEvidence.findMany({where:{runId:f.runId}})).toEqual(originals);
    expect(await holder.client.researchProcessedEvidenceV3.findMany({where:{runId:f.runId}})).toEqual(done);
    expect(holder.call).not.toHaveBeenCalled();
  });
  it("new runs declare the same complete bundle as an explicit upgrade",async()=>{
    const f=await fixture(),current=await stored(f.runId);
    for(const [key,value] of Object.entries(RESEARCH_EXECUTION_POLICIES))expect(current.state[key],key).toBe(value);
    expect(holder.call).not.toHaveBeenCalled();
  });
  it("cannot reset an unknown durable attempt by changing its policy identity",async()=>{
    const f=await fixture(),initial=await stored(f.runId);
    delete initial.state.executionPolicyBundle;delete initial.state.reviewContractPolicy;
    await holder.client.validationRun.update({where:{id:f.runId},data:{researchState:JSON.stringify(initial.state)}});
    const pending=await locked(f.runId,async(run,leaseToken)=>withResearchModelRecovery({ownerId:userId,runId:run.id,revision:1,leaseToken,logicalTaskKey:researchLogicalTaskKey("synthetic_recovery",{}),allowedUnknownAttemptIds:[]},async()=>beginPersistentModelAttempt(nextPersistentModelCall(userId,"synthetic_recovery"),"a".repeat(64),{endpoint:"https://synthetic-offline.example.invalid/v1",model:"synthetic"})));
    const originalAttempt=await holder.client.researchMemoryOperation.findUniqueOrThrow({where:{id:pending!.id}});
    await expect(controlResearch(f.runId,"resume",{upgrade_execution_policy:true})).rejects.toMatchObject({code:"POLICY_UPGRADE_REQUIRES_RESOLVED_INFLIGHT_WORK"});
    expect((await stored(f.runId)).state).toEqual(initial.state);
    expect(await holder.client.researchMemoryOperation.findUniqueOrThrow({where:{id:pending!.id}})).toEqual(originalAttempt);
    expect(await holder.client.agentStep.count({where:{runId:f.runId,tool:"execution_policy_upgrade"}})).toBe(0);
    expect(holder.call).not.toHaveBeenCalled();
  });
  it.each(["registered","ready"])("rejects a policy change while exact in-flight work is %s",async status=>{
    const f=await fixture(),initial=await stored(f.runId);
    delete initial.state.executionPolicyBundle;delete initial.state.reviewContractPolicy;
    initial.state.inflightWork=inflightWorkSchema.parse({protocol:"exact-inflight-work-v1",ownerId:userId,runId:f.runId,revision:1,status,kind:"analysis",taskKeys:["synthetic-pending-analysis"],contextSha256:"a".repeat(64),registeredAt:new Date().toISOString(),source:{sourceManifestSha256:"b".repeat(64),sourceExecution:"synthetic-offline",sourceRequestSha256:"c".repeat(64),sourceCodeSha256:"d".repeat(64),targetCodeSha256:"e".repeat(64),sourceCallNumber:1},...(status==="ready"?{logicalTaskKey:"f".repeat(64),requestSha256:"1".repeat(64),mappingSha256:"2".repeat(64)}:{})});
    await holder.client.validationRun.update({where:{id:f.runId},data:{researchState:JSON.stringify(initial.state)}});
    await expect(controlResearch(f.runId,"resume",{upgrade_execution_policy:true})).rejects.toMatchObject({code:"POLICY_UPGRADE_REQUIRES_RESOLVED_INFLIGHT_WORK"});
    expect((await stored(f.runId)).state).toEqual(initial.state);
    expect(await holder.client.agentStep.count({where:{runId:f.runId,tool:"execution_policy_upgrade"}})).toBe(0);
    expect(holder.call).not.toHaveBeenCalled();
  });
});
