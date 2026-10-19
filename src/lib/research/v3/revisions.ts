import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, ValidationRun } from "@prisma/client";
import { prisma } from "@/lib/db";
import { fenced, locked, stateOf, getResearchRun, ResearchError } from "./controller";
import { experimentSchema, experimentResultSchema, validateExperiment, draftExperiments, experimentMarkdown, type ExperimentCard } from "./experiments";
import { evidenceIdentity, readEvidence } from "../evidence";
import { saveDocumentVersion } from "../memory/store";
import { assertMemoryVersionAccess } from "../memory/query";
import type { ResearchEvaluation, ResearchPlan, EvidenceInput, EvidenceRecord } from "../types";
import type { CorrectionItem, ResearchClaim, ResearchGap } from "./types";
import { hasCurrentClaimIdentity } from "./claims";
import { remapAnalysisCompletions } from "./analysis-scope";
import { semanticReviewFingerprint, semanticReviewUnits, semanticReviewSummary } from "./semantic-review";
import { currentQuoteFidelityFailure } from "./quote-fidelity-failure";
import { BOUND_SCOPE_REUSE_POLICY, type BoundResearchEvaluation } from "./bound-evaluation-types";
import { boundHash } from "./bound-evaluation-identity";

const correctionSchema = z.object({ kind: z.enum(["interpretation", "audience", "marketing", "repost", "outdated", "irrelevant", "restore"]), hypothesisId: z.string().min(1), evidenceId: z.string().min(1).optional(), reason: z.string().trim().min(1).max(4000) }).strict();
const guard = { expectedRevision: z.number().int().positive(), idempotencyKey: z.string().min(8).max(200) };
export const insightCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("draftCorrections"), ...guard, items: z.array(correctionSchema).max(100) }).strict(),
  z.object({ action: z.literal("applyCorrections"), ...guard, draftId: z.string().min(1) }).strict(),
  z.object({ action: z.literal("draftExperiments"), ...guard }).strict(),
  z.object({ action: z.literal("retryQuoteChecks"), ...guard }).strict(),
  z.object({ action: z.literal("saveExperiment"), ...guard, experimentId: z.string().optional(), expectedExperimentVersion: z.number().int().nonnegative().default(0), card: experimentSchema, thresholdsConfirmed: z.boolean() }).strict(),
  z.object({ action: z.literal("submitExperimentResult"), ...guard, experimentId: z.string(), experimentVersion: z.number().int().positive(), language: z.enum(["zh", "en"]).optional(), region: z.string().optional(), directObservationConfirmed: z.boolean().default(false), result: experimentResultSchema }).strict(),
]);
type Command = z.infer<typeof insightCommandSchema>;
type Tx = Prisma.TransactionClient;
type OperationResult = { revision: number; draftId?: string; experimentId?: string; experimentIds?: string[]; version?: number; resultId?: string };
const parse = <T>(value: string): T => JSON.parse(value) as T;
const operationHash = (command: Command) => createHash("sha256").update(JSON.stringify(command)).digest("hex");

async function ownedRun(tx: Tx, runId: string, userId: string, projectId?: string) {
  const run = await tx.validationRun.findFirst({ where: { id: runId, ...(projectId ? { projectId } : {}), project: { userId } }, include: { project: true } });
  if (!run) throw new ResearchError("Run not found", "NOT_FOUND", 404);
  if (run.engineVersion !== 3) throw new ResearchError("Upgrade this historical research to engine v3 first.", "ENGINE_VERSION", 409);
  return run;
}
async function approvedContext(tx: Tx, run: ValidationRun) {
  const revision = stateOf(run).revision;
  const planRow = await tx.researchPlan.findFirst({ where: { runId: run.id, revision, approvedAt: { not: null } }, orderBy: { version: "desc" } });
  const snapshot = await tx.researchSnapshot.findUnique({ where: { runId_revision: { runId: run.id, revision } } });
  if (!planRow || !snapshot) throw new ResearchError("A completed research conclusion and approved plan are required.", "STATE_CONFLICT");
  return { planRow, snapshot, plan: parse<ResearchPlan>(planRow.data), evaluation: parse<ResearchEvaluation>(snapshot.evaluation) };
}
async function assertEvidenceReuse(tx: Tx, userId: string, projectId: string, evidence: EvidenceInput) {
  const memory = evidence.metadata?.memory as { versionId?: string } | undefined;
  if (memory?.versionId && evidence.metadata?.excluded !== true) {
    try { await assertMemoryVersionAccess(tx, userId, projectId, memory.versionId); }
    catch { throw new ResearchError("A reused source is no longer authorized. Exclude it or restore its sharing permission before continuing.", "MEMORY_ACCESS_REVOKED", 403); }
  }
}
async function replay(tx: Tx, userId: string, runId: string, command: Command) {
  const prior = await tx.researchMemoryOperation.findUnique({ where: { userId_scope_key: { userId, scope: `research-insights:${runId}`, key: command.idempotencyKey } } });
  if (!prior) return null;
  if (prior.requestHash !== operationHash(command)) throw new ResearchError("This idempotency key was used for a different request.", "IDEMPOTENCY_CONFLICT", 409);
  return parse<OperationResult>(prior.result);
}
function assertEditable(run: ValidationRun, revision: number) {
  if (stateOf(run).revision !== revision) throw new ResearchError("Research changed. Refresh before applying this edit.", "REVISION_CONFLICT", 409);
  if (!["awaiting_approval", "completed"].includes(run.status)) throw new ResearchError("Wait for the current research conclusion before editing its interpretation or experiments.", "STATE_CONFLICT", 409);
}

/** Append-only history; the separate head record remains an editable pointer. */
export async function saveExperimentVersion(tx: Tx, experiment: { id: string; runId: string; revision: number; version: number; data: string; status: string }, confirmed: boolean) {
  return tx.researchExperimentVersionV3.create({ data: { experimentId: experiment.id, runId: experiment.runId, revision: experiment.revision, version: experiment.version, data: experiment.data, status: experiment.status, thresholdsConfirmedAt: confirmed ? new Date() : null } });
}

function remapNarrativeReferences(text: string, evidenceIds: Map<string, string>, invalidate: () => void) {
  return text.replace(/\[evidence:([^\]\r\n]+)\]/g, (_marker, oldId: string) => {
    const mapped = evidenceIds.get(oldId);
    if (mapped) return `[evidence:${mapped}]`;
    invalidate();
    return "[unavailable evidence reference; reassessment required]";
  });
}

export function remapEvaluation(evaluation: ResearchEvaluation, evidenceIds: Map<string, string>, onInvalidReference?: (hypothesisId?: string) => void): ResearchEvaluation {
  const id = (value: string) => evidenceIds.get(value) || value;
  let invalid = false;
  const invalidate = (hypothesisId?: string) => { invalid = true; onInvalidReference?.(hypothesisId); };
  // Only server-owned narrative markers are rewritten. Original quotations and
  // AI audit statements may literally contain this syntax and remain untouched.
  const narrative = (text: string, hypothesisId?: string) => remapNarrativeReferences(text, evidenceIds, () => invalidate(hypothesisId));
  const unknown = (text: string) => {
    if (!/^Counterevidence candidate (?:remains unaddressed|interpretation not adopted) for /.test(text)) return narrative(text);
    // These legacy server notices embed JSON.stringify(originalQuote). Protect
    // every entire JSON string, including escaped quotes and marker-like text.
    let result = "", at = 0;
    for (const match of text.matchAll(/Original passage: ("(?:\\[\s\S]|[^"\\])*")/g)) {
      const prefix = text.slice(at, match.index);
      try { JSON.parse(match[1]); } catch { invalidate(); return "Prior counterevidence could not be safely remapped; reassessment is required."; }
      if (prefix.includes("Original passage:")) { invalidate(); return "Prior counterevidence could not be safely remapped; reassessment is required."; }
      result += narrative(prefix) + match[0];
      at = match.index! + match[0].length;
    }
    const tail = text.slice(at);
    if (tail.includes("Original passage:")) { invalidate(); return "Prior counterevidence could not be safely remapped; reassessment is required."; }
    return result + narrative(tail);
  };
  // The old compile seal belongs to the original immutable snapshot, not these
  // remapped narrative IDs. Reuse reads that approved snapshot separately.
  const {boundEvaluation:oldBoundSeal,...unsealed}=evaluation as Partial<BoundResearchEvaluation> & ResearchEvaluation;void oldBoundSeal;
  const mapped = { ...unsealed, summary: narrative(evaluation.summary),
    hypotheses: evaluation.hypotheses.map(h => ({ ...h, rationale: narrative(h.rationale, h.hypothesisId), gaps: h.gaps.map(g => narrative(g, h.hypothesisId)), supportingEvidenceIds: h.supportingEvidenceIds.map(id), opposingEvidenceIds: h.opposingEvidenceIds.map(id), citations: (h.citations || []).map(c => ({ ...c, evidenceId: id(c.evidenceId) })), ...(h.contextCitations ? { contextCitations: h.contextCitations.map(c => ({ ...c, evidenceId: id(c.evidenceId) })) } : {}) })),
    marketFindings: evaluation.marketFindings.map(m => ({ ...m, summary: narrative(m.summary), evidenceIds: m.evidenceIds.map(id) })),
    conflicts: evaluation.conflicts.map(t => narrative(t)), unknowns: evaluation.unknowns.map(unknown), nextActions: evaluation.nextActions.map(t => narrative(t)),
    ...(evaluation.semanticReviewSummary ? { semanticReviewSummary: { ...evaluation.semanticReviewSummary, audits: evaluation.semanticReviewSummary.audits.map(a => ({ ...a, evidenceId: id(a.evidenceId) })) } } : {}),
  };
  if (invalid) mapped.unknowns.push("One or more prior narrative references are unavailable in this revision. Affected findings require reassessment; no replacement evidence identity was inferred.");
  return mapped;
}

async function createRevision(tx: Tx, run: ValidationRun, userId: string, input: { kind: "correction" | "experiment_result" | "quote_check_retry"; dirty: string[]; corrections?: CorrectionItem[]; resultEvidence?: EvidenceInput; reasonId: string }) {
  const state = stateOf(run), oldRevision = state.revision, revision = oldRevision + 1;
  const { planRow, plan, snapshot, evaluation } = await approvedContext(tx, run);
  const scope = { runId: run.id, revision: oldRevision };
  const evidence = await tx.researchEvidence.findMany({ where: scope });
  const idMap = new Map(evidence.map(e => [e.id, randomUUID()]));
  const dirty = new Set(input.dirty);
  const sourceClaimRows=await tx.researchClaimV3.findMany({where:scope});
  // Old merged interpretations remain in the previous revision/snapshot. They
  // cannot establish a frozen finding in a new revision under the fixed policy.
  for(const row of sourceClaimRows)if(!hasCurrentClaimIdentity(parse<ResearchClaim>(row.data)))dirty.add(row.hypothesisId);
  // A source-wide exclusion/restoration can affect more than the selected card.
  for (const correction of input.corrections || []) {
    if (correction.kind !== "interpretation" && correction.evidenceId) {
      const row = evidence.find(e => e.id === correction.evidenceId);
      for (const hypothesisId of parse<string[]>(row?.hypothesisIds || "[]")) dirty.add(hypothesisId);
    }
  }
  // Resolve narrative references before copying claims so invalid references
  // cannot leave an otherwise unchanged hypothesis frozen in the new revision.
  const evaluationIds = remapEvaluation(evaluation, idMap, hypothesisId => {
    for (const id of hypothesisId ? [hypothesisId] : plan.hypotheses.map(h => h.id)) dirty.add(id);
  });
  const gapRows = await tx.researchGapV3.findMany({ where: scope });
  const remappedGaps = gapRows.map(row => {
    const gap = parse<ResearchGap>(row.data);
    const limitation = !dirty.has(gap.hypothesisId) && gap.limitation !== undefined
      ? remapNarrativeReferences(gap.limitation, idMap, () => {
        dirty.add(gap.hypothesisId);
        const notice = `Prior gap interpretation for hypothesis ${gap.hypothesisId} referenced unavailable evidence; it was cleared and the hypothesis reopened for reassessment.`;
        if (!evaluationIds.unknowns.includes(notice)) evaluationIds.unknowns.push(notice);
      }) : undefined;
    return { row, gap, limitation };
  });
  const priorCorrections = (state.corrections || []).map(c => ({ ...c, evidenceId: c.evidenceId ? idMap.get(c.evidenceId) || c.evidenceId : undefined }));
  const corrections = (input.corrections || []).map(c => ({ ...c, evidenceId: c.evidenceId ? idMap.get(c.evidenceId) : undefined }));
  for (const row of evidence) {
    const data = parse<EvidenceInput>(row.data);
    const metadata = { ...data.metadata };
    for (const correction of input.corrections || []) if (correction.evidenceId === row.id && correction.kind !== "interpretation") {
      if (correction.kind === "restore" && metadata.deleted === true) throw new ResearchError("Deleted source material cannot be restored by a relevance correction.", "DELETED_EVIDENCE");
      metadata.excluded = correction.kind !== "restore";
      metadata.exclusionReason = correction.kind === "restore" ? null : correction.reason;
      metadata.exclusionKind = correction.kind === "restore" ? null : correction.kind;
    }
    await assertEvidenceReuse(tx, userId, run.projectId, { ...data, metadata });
    const { id: oldId, ...copy } = row;
    await tx.researchEvidence.create({ data: { ...copy, id: idMap.get(oldId)!, revision, data: JSON.stringify({ ...data, metadata }) } });
    const memoryLink = await tx.researchEvidenceLink.findUnique({ where: { evidenceId: oldId } });
    if (memoryLink) await tx.researchEvidenceLink.create({ data: { versionId: memoryLink.versionId, evidenceId: idMap.get(oldId)!, projectId: memoryLink.projectId } });
  }
  const originals=readEvidence(evidence),copiedRows=await tx.researchEvidence.findMany({where:{runId:run.id,revision}});
  const retryChecks=input.kind==="quote_check_retry";
  const copiedEvidence=readEvidence(copiedRows),retainedHypotheses=plan.hypotheses.filter(h=>retryChecks||!dirty.has(h.id)).map(h=>h.id);
  const processed=await tx.researchProcessedEvidenceV3.findMany({where:scope});
  const transfer=remapAnalysisCompletions(
    {userId,runId:run.id,revision:oldRevision,plan,evidence:originals,processedKeys:processed.map(row=>row.evidenceId),corrections:state.corrections},
    {userId,runId:run.id,revision,plan,evidence:copiedEvidence,processedKeys:[],corrections:[...priorCorrections,...corrections],hypothesisIds:retainedHypotheses},idMap);
  for(let i=0;i<transfer.evidence.length;i++)if(transfer.evidence[i]!==copiedEvidence[i]){
    const row=copiedRows[i];
    await tx.researchEvidence.update({where:{id:row.id},data:{data:JSON.stringify({...parse<EvidenceInput>(row.data),metadata:transfer.evidence[i].metadata})}});
  }
  for(const key of transfer.keys)await tx.researchProcessedEvidenceV3.create({data:{runId:run.id,revision,evidenceId:key}});
  const retainedRows=sourceClaimRows.filter(row=>(retryChecks&&hasCurrentClaimIdentity(parse<ResearchClaim>(row.data)))||!dirty.has(row.hypothesisId)),retainedClaims=retainedRows.map(row=>parse<ResearchClaim>(row.data));
  const previousUnits=semanticReviewUnits({plan,evidence:originals,claims:retainedClaims,corrections:state.corrections,audiencePolicy:state.audiencePolicy,textPolicy:state.textPolicy,reviewFailurePolicy:state.reviewFailurePolicy});
  for(const [index,row] of retainedRows.entries()){
    const claim=retainedClaims[index],id=randomUUID();
    const nextClaim:ResearchClaim={...claim,id,evidenceIds:claim.evidenceIds.map(e=>idMap.get(e)!),citations:claim.citations.map(c=>({...c,evidenceId:idMap.get(c.evidenceId)!}))};
    // Technical failures remain historical records with their OLD scope/claim
    // binding. Never re-sign them for this revision; pending checks can retry.
    const units=previousUnits.filter(unit=>unit.claimIndex===index),verified=units.flatMap(unit=>unit.review?[unit.review]:[]);
    const fingerprint=semanticReviewFingerprint({plan,evidence:transfer.evidence,claims:[nextClaim],corrections:[...priorCorrections,...corrections],audiencePolicy:state.audiencePolicy,textPolicy:state.textPolicy,reviewFailurePolicy:state.reviewFailurePolicy},nextClaim);
    // Rebind only a validated same-policy cache whose complete meaningful input
    // remains equal. Never sign unknown/changed/unauthorized old review content.
    if(claim.semanticReview&&units.length===claim.citations.length&&verified.length&&units[0]?.fingerprint===fingerprint){
      nextClaim.semanticReview={...claim.semanticReview,fingerprint,citations:verified};
    }else delete nextClaim.semanticReview;
    await tx.researchClaimV3.create({data:{...row,id,revision,data:JSON.stringify(nextClaim)}});
  }
  for (const { row, gap, limitation } of remappedGaps) {
    const status = dirty.has(row.hypothesisId) ? "open" : gap.status;
    await tx.researchGapV3.create({ data: { ...row, id: randomUUID(), revision, status, data: JSON.stringify({ ...gap, status, limitation: dirty.has(row.hypothesisId) ? undefined : limitation }) } });
  }
  const checkpointMap = new Map<string, string>();
  for (const row of await tx.collectionCheckpointV3.findMany({ where: scope })) {
    const { id, ...copy } = row, newId = randomUUID(); checkpointMap.set(id, newId);
    await tx.collectionCheckpointV3.create({ data: { ...copy, id: newId, revision } });
  }
  for (const row of await tx.researchTask.findMany({ where: scope })) {
    const spec = parse<Record<string, unknown>>(row.spec);
    if (typeof spec.checkpointId === "string") spec.checkpointId = checkpointMap.get(spec.checkpointId);
    await tx.researchTask.create({ data: { ...row, id: randomUUID(), revision, spec: JSON.stringify(spec) } });
  }
  if (input.resultEvidence) {
    const e = input.resultEvidence, identity = evidenceIdentity(e);
    const stored = await tx.researchEvidence.create({ data: { runId: run.id, revision, ...identity, sourceId: e.sourceId, kind: e.kind, url: e.url, data: JSON.stringify(e), hypothesisIds: JSON.stringify([...dirty]) } });
    await saveDocumentVersion(tx, { userId, projectId: run.projectId, evidence: e, evidenceId: stored.id });
  }
  await tx.researchPlan.create({ data: { runId: run.id, revision, version: planRow.version, data: planRow.data, approvedAt: planRow.approvedAt } });
  const nextState = { ...state, revision, round: 1, noProgressRounds: 0, snapshotId: undefined, artifactMode: undefined, stopReason: null, dirtyHypothesisIds: [...dirty], corrections: [...priorCorrections, ...corrections], baseEvaluation: evaluationIds, questions: [], informationKeys: state.informationKeys || [], evaluationWork: undefined, contentBlock:undefined,allowedUnknownAttemptIds:[] };
  nextState.scopeReuseParent=state.scopeReusePolicy===BOUND_SCOPE_REUSE_POLICY&&snapshot.approvedAt&&(evaluation as Partial<BoundResearchEvaluation>).boundEvaluation?.scopeReusePolicy===BOUND_SCOPE_REUSE_POLICY
    ?{snapshotId:snapshot.id,snapshotHash:boundHash(snapshot),revision:oldRevision,evidenceIdMap:[...idMap].map(([from,to])=>({from,to}))}:undefined;
  if(nextState.informationProgress)nextState.informationProgress={...nextState.informationProgress,observedNoProgressRounds:0};
  await tx.researchRevisionV3.create({ data: { runId: run.id, revision, parentRevision: oldRevision, baseSnapshotId: snapshot.id, kind: input.kind, changedHypothesisIds: JSON.stringify([...dirty]), data: JSON.stringify({ reasonId: input.reasonId, sourceRevision: oldRevision, sameApprovedScope: true, planVersion: planRow.version, hypothesisIds: plan.hypotheses.map(h => h.id) }) } });
  await tx.validationRun.update({ where: { id: run.id }, data: { researchState: JSON.stringify(nextState), currentStage: "analyzing", status: "running", approvalStatus: "pending", result: null, completedAt: null, error: null } });
  return revision;
}

async function validateCorrections(tx: Tx, run: ValidationRun, items: CorrectionItem[], plan: ResearchPlan) {
  for (const item of items) {
    if (!plan.hypotheses.some(h => h.id === item.hypothesisId)) throw new ResearchError("Correction references an unknown hypothesis.", "INVALID_INPUT", 400);
    if (item.kind !== "interpretation" && !item.evidenceId) throw new ResearchError("Source corrections require an evidence record.", "INVALID_INPUT", 400);
    if (item.evidenceId) {
      const evidence = await tx.researchEvidence.findFirst({ where: { id: item.evidenceId, runId: run.id, revision: stateOf(run).revision } });
      if (!evidence || !parse<string[]>(evidence.hypothesisIds).includes(item.hypothesisId)) throw new ResearchError("Correction evidence does not belong to this hypothesis and revision.", "INVALID_REFERENCE", 400);
    }
  }
}

export async function mutateResearchInsights(userId: string, runId: string, raw: unknown, projectId?: string) {
  const command = insightCommandSchema.parse(raw);
  // Validate ownership before even acquiring another user's run lease.
  await ownedRun(prisma, runId, userId, projectId);
  const result = await locked(runId, async (_run, token) => {
    const preflight = await fenced(runId, token, async tx => {
      const run = await ownedRun(tx, runId, userId, projectId);
      const prior = await replay(tx, userId, runId, command);
      if (prior) return { prior };
      assertEditable(run, command.expectedRevision);
      const context = await approvedContext(tx, run);
      if (command.action === "draftExperiments") for (const evidence of parse<EvidenceInput[]>(context.snapshot.evidence)) await assertEvidenceReuse(tx, userId, run.projectId, evidence);
      return { context };
    });
    if (preflight.prior) return preflight.prior;
    const drafted = command.action === "draftExperiments" ? await draftExperiments(userId, preflight.context!.plan, preflight.context!.evaluation,stateOf(_run).textPolicy) : undefined;
    return fenced(runId, token, async tx => {
      const run = await ownedRun(tx, runId, userId, projectId);
      const prior = await replay(tx, userId, runId, command); if (prior) return prior;
      assertEditable(run, command.expectedRevision);
      const { plan, snapshot } = await approvedContext(tx, run), revision = stateOf(run).revision;
      let output: OperationResult = { revision };
      if (command.action === "draftCorrections") {
        await validateCorrections(tx, run, command.items, plan);
        const draft = await tx.researchCorrectionV3.create({ data: { runId, revision, baseSnapshotId: snapshot.id, data: JSON.stringify(command.items), operationKey: command.idempotencyKey } });
        output.draftId = draft.id;
      } else if (command.action === "applyCorrections") {
        const draft = await tx.researchCorrectionV3.findFirst({ where: { id: command.draftId, runId, revision, status: "draft", baseSnapshotId: snapshot.id } });
        if (!draft) throw new ResearchError("Correction draft is stale or already applied.", "REVISION_CONFLICT");
        const items = z.array(correctionSchema).min(1).parse(JSON.parse(draft.data));
        await validateCorrections(tx, run, items, plan);
        output = { revision: await createRevision(tx, run, userId, { kind: "correction", dirty: items.map(i => i.hypothesisId), corrections: items, reasonId: draft.id }), draftId: draft.id };
        await tx.researchCorrectionV3.update({ where: { id: draft.id }, data: { status: "applied", appliedRevision: output.revision } });
      } else if (command.action === "retryQuoteChecks") {
        const evidence=readEvidence(await tx.researchEvidence.findMany({where:{runId,revision}}));
        const claims=(await tx.researchClaimV3.findMany({where:{runId,revision}})).map(row=>({...parse<ResearchClaim>(row.data),id:row.id})).filter(hasCurrentClaimIdentity);
        const reviewScope={runId,revision};
        const failed=semanticReviewUnits({plan,evidence,claims,corrections:stateOf(run).corrections,reviewScope,audiencePolicy:stateOf(run).audiencePolicy,textPolicy:stateOf(run).textPolicy,reviewFailurePolicy:stateOf(run).reviewFailurePolicy}).filter(unit=>currentQuoteFidelityFailure(unit,reviewScope));
        if(!failed.length)throw new ResearchError("No current technical quote-check failures are eligible for a new-revision retry.","NO_RETRYABLE_QUOTE_CHECKS",409);
        output={revision:await createRevision(tx,run,userId,{kind:"quote_check_retry",dirty:[...new Set(failed.map(unit=>unit.claim.hypothesisId))],reasonId:command.idempotencyKey})};
      } else if (command.action === "draftExperiments") {
        for (const evidence of parse<EvidenceInput[]>(snapshot.evidence)) await assertEvidenceReuse(tx, userId, run.projectId, evidence);
        output.experimentIds = [];
        for (const card of drafted!) {
          const row = await tx.researchExperimentV3.create({ data: { runId, revision, data: JSON.stringify(card) } });
          await saveExperimentVersion(tx, row, false); output.experimentIds.push(row.id);
        }
      } else if (command.action === "saveExperiment") {
        const textPolicy=stateOf(run).textPolicy;
        if(command.card.textPolicy!==undefined&&command.card.textPolicy!==textPolicy)throw new ResearchError("Experiment policy does not match this research version.","EXPERIMENT_VERSION_CONFLICT");
        const card = validateExperiment(experimentSchema.parse({...command.card,...(textPolicy?{textPolicy}:{})}), plan,textPolicy), data = JSON.stringify(card), status = command.thresholdsConfirmed ? "ready" : "draft";
        let row;
        if (command.experimentId) {
          const existing = await tx.researchExperimentV3.findFirst({ where: { id: command.experimentId, runId, revision: { lte: revision } } });
          if (!existing || existing.version !== command.expectedExperimentVersion) throw new ResearchError("Experiment changed. Refresh before saving.", "EXPERIMENT_VERSION_CONFLICT");
          validateExperiment(experimentSchema.parse(JSON.parse(existing.data)),plan,textPolicy);
          // Backfill history for cards created by earlier engine-v3 code.
          if (!(await tx.researchExperimentVersionV3.findUnique({ where: { experimentId_version: { experimentId: existing.id, version: existing.version } } }))) await saveExperimentVersion(tx, existing, existing.status === "ready");
          row = await tx.researchExperimentV3.update({ where: { id: existing.id }, data: { data, status, revision, version: existing.version + 1 } });
        } else {
          if (command.expectedExperimentVersion !== 0) throw new ResearchError("New experiments require version 0.", "EXPERIMENT_VERSION_CONFLICT");
          row = await tx.researchExperimentV3.create({ data: { runId, revision, data, status } });
        }
        await saveExperimentVersion(tx, row, command.thresholdsConfirmed);
        output = { revision, experimentId: row.id, version: row.version };
      } else {
        if (command.directObservationConfirmed && command.result.kind !== "observed") throw new ResearchError("Self-reports cannot be marked as first-hand observed evidence.", "INVALID_PROVENANCE", 400);
        const row = await tx.researchExperimentV3.findFirst({ where: { id: command.experimentId, runId, version: command.experimentVersion, revision: { lte: revision } } });
        const version = row && await tx.researchExperimentVersionV3.findUnique({ where: { experimentId_version: { experimentId: row.id, version: command.experimentVersion } } });
        if (!row || !version?.thresholdsConfirmedAt || row.status !== "ready") throw new ResearchError("Confirm the current experiment thresholds before submitting results.", "EXPERIMENT_NOT_CONFIRMED", 409);
        const card = validateExperiment(experimentSchema.parse(JSON.parse(row.data)), plan,stateOf(run).textPolicy);
        const language = command.language || (/[\u3400-\u9fff]/.test(command.result.observations) ? "zh" : "en");
        if (!plan.markets.some(m => m.language === language && (!command.region || m.region === command.region))) throw new ResearchError("Result language/region is outside the approved market scope. Update the research plan first.", "SCOPE_CHANGE_REQUIRED", 409);
        const directFeedbackVerified = command.result.kind === "observed" && command.directObservationConfirmed && command.result.attested;
        // This legacy routing flag means established market attribution, not
        // independent verification. Only the user's explicit in-scope region
        // grants it; language and the plan's requested region grant nothing.
        const marketAttribution = command.region ? {
          marketVerified: true, marketAttribution: "user_attested", marketIndependentlyVerified: false,
          marketAttestation: { region: command.region, language, attestedBy: userId, attestedAt: new Date().toISOString(), basis: "explicit_experiment_result_region" },
        } : { marketVerified: false, marketAttribution: "unknown", marketIndependentlyVerified: false };
        const result = await tx.researchExperimentResultV3.create({ data: { experimentId: row.id, runId, revision, experimentVersion: row.version, kind: command.result.kind, data: JSON.stringify({ ...command.result, language, region: command.region, directObservationConfirmed: command.directObservationConfirmed, independentlyVerified: false, paymentVerified: false }), operationKey: command.idempotencyKey } });
        const resultEvidence: EvidenceInput = { sourceId: "manual", externalId: result.id, parentId: row.id, url: `experiment:${row.id}/results/${result.id}`, title: card.title, text: command.result.observations, kind: "manual", language, market: command.region, retrievedAt: new Date().toISOString(), method: "user_submitted_experiment", completeness: "partial", metadata: { experimentId: row.id, experimentVersion: row.version, resultId: result.id, resultKind: command.result.kind, userAttested: true, ...marketAttribution, directFeedbackVerified, provenanceAttestation: directFeedbackVerified ? "first_hand_observation_confirmed_by_user" : "not_confirmed_as_first_hand", independentlyVerified: false, paymentVerified: false, private: true, metrics: command.result.metrics, sources: command.result.sources, limitations: [...command.result.limitations, "User-submitted evidence; payment and source authenticity have not been independently verified.", command.region ? "Market attribution is explicitly attested by the submitting user, not independently verified; it does not establish participant identity, demand or payment." : "No geographic market was supplied; language and the approved plan do not establish a region."] } };
        output = { revision: await createRevision(tx, run, userId, { kind: "experiment_result", dirty: card.hypothesisIds, resultEvidence, reasonId: result.id }), experimentId: row.id, resultId: result.id };
        await tx.researchExperimentResultV3.update({ where: { id: result.id }, data: { appliedRevision: output.revision } });
      }
      await tx.researchMemoryOperation.create({ data: { userId, scope: `research-insights:${runId}`, key: command.idempotencyKey, requestHash: operationHash(command), result: JSON.stringify(output) } });
      return output;
    });
  });
  return { result, run: await getResearchRun(runId), insights: await getResearchInsights(userId, runId, projectId) };
}

export async function getResearchInsights(userId: string, runId: string, projectId?: string) {
  return prisma.$transaction(async tx => {
    const run = await ownedRun(tx, runId, userId, projectId), revision = stateOf(run).revision, scope = { runId, revision };
    if ((JSON.parse(run.researchState) as { purged?: boolean }).purged) return { revision, purged: true, conclusions: [], semanticReviewSummary: null, claims: [], gaps: [], checkpoints: [], corrections: [], experiments: [], revisions: [], comparison: [] };
    const [claimRows, gapRows, evidenceRows, checkpoints, corrections, experiments, versions, results, revisions, snapshots, evaluationRow, planRow] = await Promise.all([
      tx.researchClaimV3.findMany({ where: scope }), tx.researchGapV3.findMany({ where: scope }), tx.researchEvidence.findMany({ where: scope }),
      tx.collectionCheckpointV3.findMany({ where: scope }), tx.researchCorrectionV3.findMany({ where: { runId }, orderBy: { createdAt: "desc" } }),
      tx.researchExperimentV3.findMany({ where: { runId }, orderBy: { createdAt: "asc" } }), tx.researchExperimentVersionV3.findMany({ where: { runId }, orderBy: { version: "desc" } }),
      tx.researchExperimentResultV3.findMany({ where: { runId }, orderBy: { createdAt: "desc" } }), tx.researchRevisionV3.findMany({ where: { runId }, orderBy: { revision: "desc" } }),
      tx.researchSnapshot.findMany({ where: { runId }, orderBy: { revision: "desc" } }), tx.researchEvaluation.findFirst({ where: scope, orderBy: { round: "desc" } }),
      tx.researchPlan.findFirst({where:{...scope,approvedAt:{not:null}},orderBy:{version:"desc"}}),
    ]);
    const evidence = readEvidence(evidenceRows), evaluation = evaluationRow ? parse<ResearchEvaluation>(evaluationRow.data) : null;
    const claims=claimRows.map(r=>({...parse<ResearchClaim>(r.data),id:r.id}));
    // Read-only current progress. Never rewrite a concluded snapshot merely
    // because a newer policy has become available in the application.
    const liveReview=planRow&&["analyzing","evaluating"].includes(run.currentStage)&&!["completed","cancelled","awaiting_approval"].includes(run.status)
      ?semanticReviewSummary({plan:parse<ResearchPlan>(planRow.data),evidence,claims:claims.filter(hasCurrentClaimIdentity),corrections:stateOf(run).corrections,reviewScope:{runId,revision},audiencePolicy:stateOf(run).audiencePolicy,textPolicy:stateOf(run).textPolicy,reviewFailurePolicy:stateOf(run).reviewFailurePolicy}):null;
    const enrichCitation = <T extends { evidenceId: string; quote: string }>(citation: T, hypothesisId: string) => {
      const e = evidence.find(e => e.id === citation.evidenceId), at = e?.text.indexOf(citation.quote) ?? -1;
      return { ...citation, exists: !!e, exact: at >= 0 && !!citation.quote.trim() && !!e?.hypothesisIds.includes(hypothesisId),
        source: e ? { url: e.url, title: e.title, author: e.author, language: e.language, market: e.market, kind: e.kind, completeness: e.completeness, metadata: e.metadata, retrievedAt: e.retrievedAt, context: at >= 0 ? e.text.slice(Math.max(0, at - 300), at + citation.quote.length + 300) : "" } : null,
      };
    };
    return {
      revision, purged: false, semanticReviewSummary: liveReview || evaluation?.semanticReviewSummary || null,
      conclusions: (evaluation?.hypotheses || []).map(h => ({ ...h, sources: (h.citations || []).map(c => enrichCitation(c, h.hypothesisId)), contextSources: (h.contextCitations || []).map(c => enrichCitation(c, h.hypothesisId)), semanticAudits: (evaluation?.semanticReviewSummary?.audits || []).filter(a => a.hypothesisId === h.hypothesisId).map(a => enrichCitation(a, h.hypothesisId)) })),
      claims, gaps: gapRows.map(r => parse<ResearchGap>(r.data)),
      checkpoints: checkpoints.map(c => ({ id: c.id, sourceId: c.sourceId, status: c.status, pagesRead: c.pagesRead, request: JSON.parse(c.request) })),
      corrections: corrections.map(c => ({ ...c, data: JSON.parse(c.data) })),
      experiments: experiments.map(e => ({ ...e, data: parse<ExperimentCard>(e.data), markdown: experimentMarkdown(parse<ExperimentCard>(e.data)), versions: versions.filter(v => v.experimentId === e.id).map(v => ({ ...v, data: JSON.parse(v.data) })), results: results.filter(r => r.experimentId === e.id).map(r => ({ ...r, data: JSON.parse(r.data) })) })),
      revisions: revisions.map(r => ({ ...r, changedHypothesisIds: JSON.parse(r.changedHypothesisIds), data: JSON.parse(r.data) })),
      comparison: snapshots.slice(0, -1).map((current, index) => {
        const previous = snapshots[index + 1], before = parse<ResearchEvaluation>(previous.evaluation), after = parse<ResearchEvaluation>(current.evaluation);
        const oldEvidence = parse<EvidenceRecord[]>(previous.evidence), newEvidence = parse<EvidenceRecord[]>(current.evidence);
        const reason = revisions.find(r => r.revision === current.revision);
        const compact = (e: EvidenceRecord) => ({ evidenceId: e.id, url: e.url, contentHash: e.contentHash, language: e.language, market: e.market });
        return { fromRevision: previous.revision, toRevision: current.revision, reason: reason?.kind || "research", reasonDetail: reason ? JSON.parse(reason.data) : null, evidenceChanges: {
          added: newEvidence.filter(e => !oldEvidence.some(old => old.contentHash === e.contentHash)).map(compact),
          removed: oldEvidence.filter(e => !newEvidence.some(next => next.contentHash === e.contentHash)).map(compact),
          excluded: newEvidence.filter(e => e.metadata?.excluded === true && oldEvidence.some(old => old.contentHash === e.contentHash && old.metadata?.excluded !== true)).map(compact),
          restored: newEvidence.filter(e => e.metadata?.excluded !== true && oldEvidence.some(old => old.contentHash === e.contentHash && old.metadata?.excluded === true)).map(compact),
        }, changedHypotheses: after.hypotheses.filter(h => { const old = before.hypotheses.find(o => o.hypothesisId === h.hypothesisId); return !old || old.status !== h.status || old.rationale !== h.rationale; }).map(h => ({ hypothesisId: h.hypothesisId, before: before.hypotheses.find(o => o.hypothesisId === h.hypothesisId), after: h })), unknowns: after.unknowns };
      }),
    };
  }, { timeout: 15_000 });
}
