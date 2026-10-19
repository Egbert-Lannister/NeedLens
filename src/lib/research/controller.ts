import { z } from "zod";
import { prisma } from "@/lib/db";
import type { Prisma, ValidationRun } from "@prisma/client";
import { withCredentialUser } from "@/lib/credential-context";
import { maintainRunLease, releaseRunLease, tryAcquireRunLease } from "@/lib/agent/lease";
import { assertSafePublicHttpUrl } from "@/lib/discovery/url-safety";
import { sourceCatalog, getSourceReadiness, discoverSource, extractSource } from "./connectors";
import { connectorRepliesStatus } from "./connectors/probe-summary";
import { planResearch, planSchema, marketSchema, researchTaskKey, validateResearchTasks } from "./planner";
import { initialMarkets } from "./markets";
import { usageDisclosure } from "./usage-disclosure";
import { invokeResearchNode, researchGraphCommand, type ResearchNode } from "./graph";
import { evaluateResearch, replanResearch } from "./evaluator";
import { generateResearchArtifacts } from "./artifacts";
import { withResearchUsage } from "./model";
import { effectiveEvidenceCount, readEvidence, storeEvidence } from "./evidence";
import type { ClarificationQuestion, ConnectorResult, EvidenceInput, MarketScope, ResearchArtifacts, ResearchEvaluation, ResearchPlan, ResearchRunView, ResearchTaskSpec, SourceStatus } from "./types";

export class ResearchError extends Error {
  constructor(message: string, public code = "STATE_CONFLICT", public status = 409) { super(message); }
}
type State = {
  revision: number; inputKind: "idea" | "question"; markets: MarketScope[]; sourceIds: string[];
  answers: Record<string, string>; messages: Array<{role: string; content: string}>;
  questions: ClarificationQuestion[]; planVersion: number; round: number;
  noProgressRounds: number; lastEvidenceCount: number; stopReason: string | null;
  sourceStatuses: SourceStatus[]; artifactMode?: "report" | "mvp" | "experiment";
  resumeStage?: string; snapshotId?: string;
};
function stateOf(run: ValidationRun): State { return JSON.parse(run.researchState) as State; }
const projectInclude = { project: true } as const;
type Run = Prisma.ValidationRunGetPayload<{include: typeof projectInclude}>;
const ALL_MUTABLE = ["pending", "running", "failed", "paused", "clarifying", "awaiting_plan", "awaiting_approval", "completed"];

async function locked<T>(runId: string, fn: (run: Run, token: string) => Promise<T>): Promise<T> {
  const token = await tryAcquireRunLease(runId, undefined, ALL_MUTABLE);
  if (!token) throw new ResearchError("Another request currently holds this research lease.", "LEASE_BUSY");
  const stop = maintainRunLease(runId, token);
  try {
    const run = await prisma.validationRun.findUniqueOrThrow({ where: { id: runId }, include: projectInclude });
    if (run.engineVersion !== 2) throw new ResearchError("This operation requires research engine v2.");
    return await withCredentialUser(run.project.userId, () => withResearchUsage(run.id, stateOf(run).revision, () => fn(run, token)));
  } finally { stop(); await releaseRunLease(runId, token, false); }
}

async function fenced<T>(runId: string, token: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async tx => {
    const run = await tx.validationRun.findFirst({ where: { id: runId, leaseToken: token, leaseUntil: { gt: new Date() }, status: { notIn: ["cancelled", "paused"] } } });
    if (!run) throw new ResearchError("Research was paused, cancelled, or taken over. This result was not committed.", "STALE_EXECUTION");
    return fn(tx);
  }, { timeout: 15_000 });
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

export async function createResearchRun(input: { projectId: string; objective: string; inputKind?: string; markets?: unknown; sourceIds?: string[] }) {
  const markets = input.markets === undefined ? initialMarkets(input.objective) : z.array(marketSchema).min(1).parse(input.markets);
  const available = sourceCatalog().map(s => s.id);
  const sourceIds = input.sourceIds?.length ? [...new Set(input.sourceIds)] : available;
  if (sourceIds.some(id => !available.includes(id))) throw new ResearchError("Unknown research source", "INVALID_SOURCE", 400);
  if (!input.objective.trim()) throw new ResearchError("A product idea or research question is required.", "INVALID_INPUT", 400);
  const state: State = {
    revision: 1, inputKind: input.inputKind === "question" ? "question" : "idea", markets, sourceIds,
    answers: {}, messages: [{ role: "user", content: input.objective }], questions: [],
    planVersion: 0, round: 1, noProgressRounds: 0, lastEvidenceCount: 0, stopReason: null, sourceStatuses: [],
  };
  const run = await prisma.$transaction(async tx => {
    const active = await tx.validationRun.findFirst({ where: { projectId: input.projectId, engineVersion: 2, status: { notIn: ["completed", "cancelled"] } } });
    if (active) throw new ResearchError(`An unfinished run already exists: ${active.id}`, "ACTIVE_RUN");
    return tx.validationRun.create({ data: {
      projectId: input.projectId, objective: input.objective.trim(), engineVersion: 2,
      serverAdvance: false, status: "running", currentStage: "planning", researchState: JSON.stringify(state),
    } });
  });
  return getResearchRun(run.id);
}

export async function getResearchRun(runId: string): Promise<ResearchRunView> {
  const run = await prisma.validationRun.findUniqueOrThrow({ where: { id: runId } });
  const state = stateOf(run);
  const scope = { runId, revision: state.revision };
  const [planRow, tasks, evidenceRows, evaluationRow, snapshot, history, usage] = await Promise.all([
    prisma.researchPlan.findFirst({ where: scope, orderBy: { version: "desc" } }),
    prisma.researchTask.findMany({ where: scope, orderBy: { createdAt: "asc" } }),
    prisma.researchEvidence.findMany({ where: scope, orderBy: { createdAt: "asc" } }),
    prisma.researchEvaluation.findFirst({ where: scope, orderBy: { round: "desc" } }),
    prisma.researchSnapshot.findUnique({ where: { runId_revision: scope } }),
    prisma.researchSnapshot.findMany({ where: { runId }, orderBy: { revision: "desc" } }),
    prisma.researchUsage.findMany({ where: { runId } }),
  ]);
  const unpricedCalls = usage.filter(u => u.estimatedCostUsd === null).length;
  const tokenDisclosure = usageDisclosure(usage);
  return {
    id: run.id, project_id: run.projectId, engine_version: 2, objective: run.objective,
    status: run.status, current_stage: run.currentStage, approval_status: run.approvalStatus,
    server_advance: false, error: run.error, created_at: run.createdAt.toISOString(), updated_at: run.updatedAt.toISOString(),
    research: {
      revision: state.revision, inputKind: state.inputKind, questions: state.questions, answers: state.answers, messages: state.messages,
      plan: planRow ? JSON.parse(planRow.data) : null, planVersion: planRow?.version || 0, planApproved: Boolean(planRow?.approvedAt),
      tasks: tasks.map(t => ({ ...JSON.parse(t.spec) as ResearchTaskSpec, id: t.id, key: t.taskKey, status: t.status, attempts: t.attempts, round: t.round, error: t.error, result: t.result ? JSON.parse(t.result) : null, nextAttemptAt: t.nextAttemptAt?.toISOString() || null })),
      evidence: readEvidence(evidenceRows), evaluation: evaluationRow ? JSON.parse(evaluationRow.data) : null,
      snapshotId: snapshot?.id || null, round: state.round, noProgressRounds: state.noProgressRounds, stopReason: state.stopReason,
      artifacts: snapshot?.artifacts ? JSON.parse(snapshot.artifacts) : snapshot ? { report: snapshot.report, actionPlan: "" } : null,
      sourceStatuses: state.sourceStatuses,
      usage: { ...tokenDisclosure, calls: usage.length, modelCalls: usage.filter(u=>!u.model.startsWith("source/")).length, toolCalls: usage.filter(u=>u.model.startsWith("source/")).length, inputTokens: usage.reduce((n,u) => n+u.inputTokens,0), outputTokens: usage.reduce((n,u) => n+u.outputTokens,0), totalTokens: usage.reduce((n,u) => n+u.totalTokens,0), durationMs: usage.reduce((n,u) => n+u.durationMs,0), elapsedMs: (run.completedAt?.getTime() || Date.now()) - (run.startedAt || run.createdAt).getTime(), knownCostUsd: usage.reduce((n,u) => n+(u.estimatedCostUsd || 0),0), estimatedCostUsd: unpricedCalls ? null : usage.reduce((n,u) => n+(u.estimatedCostUsd || 0),0), unpricedCalls },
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
    const planRow = await prisma.researchPlan.findFirst({ where: { runId, revision: state.revision }, orderBy: { version: "desc" } });
    const plan: ResearchPlan | null = planRow ? JSON.parse(planRow.data) : null;
    const sequence = (await prisma.agentStep.aggregate({ where: { runId }, _max: { sequence: true } }))._max.sequence || 0;
    const step = await fenced(runId, token, tx => tx.agentStep.create({ data: { runId, sequence: sequence+1, stage: run.currentStage, tool: `research_${run.currentStage}`, status: "running", input: JSON.stringify({ revision: state.revision, round: state.round }), startedAt: new Date() } }));
    try {
      await invokeResearchNode(runId, run.currentStage as ResearchNode, {
        planning: async () => {
        const statuses = await getSourceReadiness({ userId: run.project.userId });
        const result = await planResearch({ userId: run.project.userId, project: run.project, objective: run.objective, answers: state.answers, markets: state.markets, sourceIds: state.sourceIds, sourceStatuses: statuses, history: state.messages });
        state.questions = result.questions; state.sourceStatuses = statuses;
        if (result.plan) state.planVersion++;
        state.messages.push({ role: "assistant", content: result.questions.length ? result.questions.map(q=>q.question).join("\n") : "Research plan ready for review." });
        await fenced(runId, token, async tx => {
          if (result.plan) await tx.researchPlan.create({ data: { runId, revision: state.revision, version: state.planVersion, data: JSON.stringify(result.plan) } });
          await tx.validationRun.update({ where: { id: runId }, data: { researchState: JSON.stringify(state), status: result.plan ? "awaiting_plan" : "clarifying", startedAt: run.startedAt || new Date() } });
        });
        },
        ...Object.fromEntries((["executing", "evaluating", "replanning", "reporting", "artifacts"] as const).map(stage => [stage, async () => {
        if (!plan || !planRow?.approvedAt) throw new ResearchError("Confirm the current plan before execution.");
        const operations = { executing: executeOne, evaluating: evaluateRound, replanning: replanRound, reporting: reportResearch, artifacts: produceArtifacts };
        await operations[stage](run, token, state, plan);
        }])),
      });
      await fenced(runId, token, tx => tx.agentStep.update({ where: { id: step.id }, data: { status: "completed", output: JSON.stringify({ revision: state.revision, round: state.round }), completedAt: new Date() } }));
    } catch (error) {
      if (error instanceof ResearchError && error.code === "STALE_EXECUTION") return;
      const message = error instanceof Error ? error.message : "Research step failed";
      try {
        await fenced(runId, token, async tx => {
          await tx.agentStep.update({ where: { id: step.id }, data: { status: "failed", error: message, completedAt: new Date() } });
          // Do not downgrade already-committed artifacts because step bookkeeping failed.
          await tx.validationRun.updateMany({ where: { id: runId, status: { notIn: ["completed", "cancelled", "paused"] } }, data: { status: "failed", error: message } });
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
    await fenced(run.id, token, tx => tx.validationRun.update({ where: { id: run.id }, data: { currentStage: "evaluating" } }));
    return;
  }
  if (task.nextAttemptAt && task.nextAttemptAt.getTime() > Date.now()) return;
  const spec = JSON.parse(task.spec) as ResearchTaskSpec;
  validateResearchTasks([spec], plan);
  if (spec.url) assertSafePublicHttpUrl(spec.url);
  await fenced(run.id, token, tx => tx.researchTask.update({ where: { id: task.id }, data: { status: "running", attempts: { increment: 1 }, startedAt: new Date(), error: null } }));
  let result: ConnectorResult;
  const started = Date.now();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const context = { userId: run.project.userId, signal: AbortSignal.timeout(90_000) };
    const operation = spec.kind === "discover"
      ? discoverSource(spec.sourceId, { query: spec.query || "", urls: spec.urls, language: spec.language, region: spec.region, limit: 10 }, context)
      : extractSource(spec.sourceId, { url: spec.url!, language: spec.language, region: spec.region, includeReplies: true }, context);
    result = await Promise.race([Promise.resolve(operation), new Promise<ConnectorResult>((_, reject) => { timeout = setTimeout(() => reject(new Error("Source call exceeded 90 seconds")), 90_000); })]);
  } catch (error) { result = { status: "failed", warnings: [], error: error instanceof Error ? error.message : "Source call failed" }; }
  finally { if (timeout) clearTimeout(timeout); }
  // Account for actual calls even if pause/cancel rejects their research results.
  await prisma.researchUsage.create({ data: { runId: run.id, revision: state.revision, purpose: spec.kind, model: `source/${spec.sourceId}`, durationMs: Date.now()-started, status: ["available", "partial", "empty"].includes(result.status) ? "success" : "failed" } });
  const retry = ["failed", "rate_limited"].includes(result.status) && task.attempts < 2;
  const candidates = result.candidates || [];
  const evidence = resultEvidence(result);
  const previousStatus = state.sourceStatuses.find(s=>s.sourceId === spec.sourceId);
  state.sourceStatuses = [...state.sourceStatuses.filter(s=>s.sourceId !== spec.sourceId), { ...previousStatus, sourceId: spec.sourceId, status: result.status, [spec.kind === "discover" ? "discovery" : "detail"]: result.status, ...(spec.kind === "extract" ? { replies: connectorRepliesStatus(sourceCatalog().find(source => source.id === spec.sourceId)!, result) } : {}), message: result.error || result.warnings.join("; ") || result.status, checkedAt: new Date().toISOString(), verified: ["available", "partial", "empty"].includes(result.status) }];
  await fenced(run.id, token, async tx => {
    await storeEvidence(tx, run.id, state.revision, evidence, spec.hypothesisIds);
    await tx.researchTask.update({ where: { id: task.id }, data: { status: retry ? "pending" : ["available", "partial", "empty"].includes(result.status) ? "completed" : "failed", result: JSON.stringify(result), error: result.error || null, completedAt: retry ? null : new Date(), nextAttemptAt: retry ? new Date(Date.now()+Math.max(result.retryAfterMs || 0, 1000*2**task.attempts)) : null } });
    const followups = candidates.filter(c=>/^https?:/.test(c.url)).map((c,i) => ({ id: `${task.id}-extract-${i}`, kind: "extract" as const, sourceId: plan.sourceIds.includes(c.sourceId) ? c.sourceId : spec.sourceId, url: c.url, language: spec.language, region: spec.region, hypothesisIds: spec.hypothesisIds, rationale: `Read original source for: ${spec.rationale}` }));
    await enqueue(tx, run.id, state, plan, followups);
    await tx.validationRun.update({ where: { id: run.id }, data: { researchState: JSON.stringify(state) } });
  });
}

async function evaluationInputs(run: Run, state: State) {
  const rows = await prisma.researchEvidence.findMany({ where: { runId: run.id, revision: state.revision } });
  const previous = await prisma.researchEvaluation.findFirst({ where: { runId: run.id, revision: state.revision }, orderBy: { round: "desc" } });
  return { evidence: readEvidence(rows), previous: previous ? JSON.parse(previous.data) as ResearchEvaluation : null };
}

export function researchStopReason(evaluation: ResearchEvaluation, noProgressRounds: number) {
  if (evaluation.sufficiency === "sufficient") return "questions_answered";
  if (evaluation.needsUserEvidence && evaluation.suggestedTasks.length === 0) return "user_evidence_required";
  if (noProgressRounds >= 2) return "no_new_evidence";
  return null;
}

async function evaluateRound(run: Run, token: string, state: State, plan: ResearchPlan) {
  const { evidence, previous } = await evaluationInputs(run, state);
  const { evaluation } = await evaluateResearch({ userId: run.project.userId, plan, evidence, previous, sourceStatuses: state.sourceStatuses });
  const count = effectiveEvidenceCount(evidence);
  const delta = Math.max(0, count-state.lastEvidenceCount);
  state.noProgressRounds = delta ? 0 : state.noProgressRounds+1;
  state.lastEvidenceCount = count;
  state.stopReason = researchStopReason(evaluation, state.noProgressRounds);
  await fenced(run.id, token, async tx => {
    await tx.researchEvaluation.upsert({ where: { runId_revision_round: { runId: run.id, revision: state.revision, round: state.round } }, create: { runId: run.id, revision: state.revision, round: state.round, data: JSON.stringify(evaluation), newEvidenceCount: delta }, update: { data: JSON.stringify(evaluation), newEvidenceCount: delta } });
    await tx.validationRun.update({ where: { id: run.id }, data: { researchState: JSON.stringify(state), currentStage: state.stopReason ? "reporting" : "replanning" } });
  });
}

async function replanRound(run: Run, token: string, state: State, plan: ResearchPlan) {
  const { evidence, previous } = await evaluationInputs(run, state);
  if (!previous) throw new ResearchError("Evaluate current evidence before replanning.");
  const attempted = await prisma.researchTask.findMany({ where: { runId: run.id, revision: state.revision }, select: { taskKey: true } });
  const { tasks } = await replanResearch({ userId: run.project.userId, plan, evaluation: previous, evidence, sourceStatuses: state.sourceStatuses, completedTaskKeys: attempted.map(t=>t.taskKey) });
  state.round++;
  await fenced(run.id, token, async tx => {
    const added = await enqueue(tx, run.id, state, plan, tasks);
    if (!added) state.stopReason = "actionable_sources_exhausted";
    await tx.validationRun.update({ where: { id: run.id }, data: { researchState: JSON.stringify(state), currentStage: added ? "executing" : "reporting" } });
  });
}

async function reportResearch(run: Run, token: string, state: State, plan: ResearchPlan) {
  const { evidence, previous: evaluation } = await evaluationInputs(run, state);
  if (!evaluation) throw new ResearchError("Evidence evaluation is missing.");
  const outputs = await generateResearchArtifacts({ userId: run.project.userId, plan, evidence, evaluation, mode: "report" });
  const artifacts: ResearchArtifacts = { report: outputs.report, actionPlan: outputs.actionPlan, mode: "report" };
  await fenced(run.id, token, async tx => {
    const snapshot = await tx.researchSnapshot.upsert({ where: { runId_revision: { runId: run.id, revision: state.revision } }, create: { runId: run.id, revision: state.revision, plan: JSON.stringify(plan), evidence: JSON.stringify(evidence), evaluation: JSON.stringify(evaluation), report: artifacts.report, artifacts: JSON.stringify(artifacts) }, update: {} });
    state.snapshotId = snapshot.id;
    await tx.agentDecision.create({ data: { runId: run.id, decision: evaluation.opportunity.toUpperCase(), rationale: evaluation.summary, confidence: evaluation.sufficiency, evidenceIds: JSON.stringify(evidence.map(e=>e.id)), requiresApproval: true } });
    await tx.validationRun.update({ where: { id: run.id }, data: { status: "awaiting_approval", approvalStatus: "requested", researchState: JSON.stringify(state), result: JSON.stringify({ snapshot_id: snapshot.id, evaluation }) } });
  });
}

async function produceArtifacts(run: Run, token: string, state: State) {
  const snapshot = await prisma.researchSnapshot.findUniqueOrThrow({ where: { runId_revision: { runId: run.id, revision: state.revision } } });
  if (!snapshot.approvedAt) throw new ResearchError("Confirm the evidence snapshot first.");
  const mode = state.artifactMode || "report";
  const generated = mode === "report" ? JSON.parse(snapshot.artifacts || "{}") as ResearchArtifacts : await generateResearchArtifacts({ userId: run.project.userId, plan: JSON.parse(snapshot.plan), evaluation: JSON.parse(snapshot.evaluation), evidence: JSON.parse(snapshot.evidence), mode });
  const artifacts: ResearchArtifacts = { report: snapshot.report, actionPlan: generated.actionPlan, prd: generated.prd, prompt: generated.prompt, mode };
  await fenced(run.id, token, async tx => {
    await tx.researchSnapshot.update({ where: { id: snapshot.id }, data: { artifacts: JSON.stringify(artifacts) } });
    for (const [type, markdown] of Object.entries({ research_report: artifacts.report, action_plan: artifacts.actionPlan, prd: artifacts.prd, coding_prompt: artifacts.prompt })) {
      if (markdown) await tx.aiOutput.upsert({ where: { id: `research-${snapshot.id}-${type}` }, create: { id: `research-${snapshot.id}-${type}`, projectId: run.projectId, type, content: JSON.stringify({ markdown, snapshot_id: snapshot.id, research_revision: state.revision, mode }), modelName: "research-v2", promptVersion: "research-v2" }, update: {} });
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
    const existing = await existingProjectEvidence(run);
    await fenced(runId, token, async tx => {
      await tx.researchPlan.update({ where: { id: row.id }, data: { approvedAt: new Date() } });
      await enqueue(tx, runId, state, plan, plan.tasks);
      await storeEvidence(tx, runId, state.revision, existing, plan.hypotheses.map(h=>h.id));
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
    const evaluation: ResearchEvaluation = JSON.parse(snapshot.evaluation);
    if (mode === "mvp" && (evaluation.sufficiency !== "sufficient" || evaluation.opportunity !== "promising")) throw new ResearchError("Validated MVP materials require sufficient promising evidence. Choose experiment explicitly for an unvalidated trial.", "EVIDENCE_GATE");
    state.artifactMode = mode;
    await fenced(runId, token, async tx => {
      await tx.researchSnapshot.update({ where: { id: snapshot.id }, data: { approvedAt: new Date() } });
      await tx.agentDecision.create({ data: { runId, decision: "APPROVED", rationale: `User confirmed snapshot ${snapshot.id} and chose ${mode} materials.`, evidenceIds: JSON.stringify([snapshot.id]) } });
      await tx.validationRun.update({ where: { id: runId }, data: { approvalStatus: "approved", status: "running", currentStage: "artifacts", researchState: JSON.stringify(state) } });
    });
  });
  return getResearchRun(runId);
}

type ResearchResumeInput = { supplement?: string; direct_feedback_confirmed?: boolean; research_again?: boolean; retry_failed?: boolean };

async function controlResearchOperation(runId: string, action: "pause" | "resume" | "cancel", body: ResearchResumeInput = {}) {
  if (body.direct_feedback_confirmed && !body.supplement?.trim()) throw new ResearchError("Provide the original first-hand feedback before confirming its provenance.");
  if (action !== "resume") {
    await prisma.$transaction(async tx => {
      const changed = await tx.validationRun.updateMany({ where: { id: runId, engineVersion: 2, status: { notIn: ["cancelled", "completed"] } }, data: { status: action === "cancel" ? "cancelled" : "paused", leaseToken: null, leaseUntil: null } });
      if (changed.count) await tx.agentStep.updateMany({ where: { runId, status: "running" }, data: { status: "interrupted", error: action === "cancel" ? "Cancelled by user" : "Paused by user", completedAt: new Date() } });
    });
    return getResearchRun(runId);
  }
  await locked(runId, async(run, token) => {
    const state = stateOf(run);
    if (body.research_again || body.supplement?.trim() || run.status === "completed" || (body.retry_failed && state.snapshotId)) {
      const oldScope = { runId, revision: state.revision };
      const oldEvidence = await prisma.researchEvidence.findMany({ where: oldScope });
      if (body.retry_failed) {
        const failedTasks = await prisma.researchTask.findMany({ where: { ...oldScope, status: "failed" } });
        state.messages.push({ role: "user", content: `Source configuration was corrected. In the new revision, plan retries for these failed in-scope collection tasks: ${JSON.stringify(failedTasks.map(task => JSON.parse(task.spec)))}` });
      }
      state.revision++; state.planVersion = 0; state.round = 1; state.noProgressRounds = 0; state.lastEvidenceCount = 0;
      state.questions = []; state.stopReason = null; state.artifactMode = undefined; state.snapshotId = undefined;
      if (body.supplement?.trim()) state.messages.push({ role: "user", content: body.supplement.trim() });
      // Resume operations are allowed from paused state; atomically fence and reopen before copying.
      await prisma.$transaction(async tx => {
        const reopened = await tx.validationRun.updateMany({ where: { id: runId, leaseToken: token }, data: { status: "running", currentStage: "planning", approvalStatus: "not_requested", completedAt: null, error: null, researchState: JSON.stringify(state) } });
        if (reopened.count !== 1) throw new ResearchError("Research changed during resume.", "STALE_EXECUTION");
        for (const row of oldEvidence) await tx.researchEvidence.create({ data: { runId, revision: state.revision, dedupeKey: row.dedupeKey, contentHash: row.contentHash, independentKey: row.independentKey, sourceId: row.sourceId, kind: row.kind, url: row.url, data: row.data, hypothesisIds: "[]" } });
        if (body.supplement?.trim()) await storeEvidence(tx, runId, state.revision, [{ sourceId: "manual", url: `manual:revision-${state.revision}`, text: body.supplement.trim(), kind: "manual", retrievedAt: new Date().toISOString(), language: /[\u3400-\u9fff]/.test(body.supplement) ? "zh" : "en", method: "user_supplement", completeness: "full", metadata: { directFeedbackVerified: body.direct_feedback_confirmed === true, provenance: body.direct_feedback_confirmed ? "user_attested_firsthand" : "unverified_user_context", ...(body.direct_feedback_confirmed ? { attestedBy: run.project.userId, attestedAt: new Date().toISOString() } : {}), paymentVerified: false } }], []);
      });
    } else {
      if (!["paused", "failed"].includes(run.status) && !body.retry_failed) throw new ResearchError("Only paused or failed research can be resumed.");
      const plan = await prisma.researchPlan.findFirst({ where: { runId, revision: state.revision }, orderBy: { version: "desc" } });
      const nextStatus = state.questions.length ? "clarifying" : plan && !plan.approvedAt ? "awaiting_plan" : run.currentStage === "reporting" && run.approvalStatus === "requested" ? "awaiting_approval" : "running";
      await prisma.$transaction(async tx => {
        const reopened = await tx.validationRun.updateMany({ where: { id: runId, leaseToken: token }, data: { status: nextStatus, error: null, ...(body.retry_failed && plan?.approvedAt ? { currentStage: "executing" } : {}) } });
        if (reopened.count !== 1) throw new ResearchError("Research changed during resume.", "STALE_EXECUTION");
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
