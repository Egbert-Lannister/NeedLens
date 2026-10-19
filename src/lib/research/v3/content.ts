import type { Prisma } from "@prisma/client";
import type { EvidenceInput } from "../types";
import { evidenceContentHash } from "../memory/policy";
import { saveDocumentVersion } from "../memory/store";
import type { SourceChange } from "../deep-connectors/types";
import type { ResearchGap } from "./types";

/** Keep history, but do not let superseded/deleted originals support a current finding. */
export async function retireChangedContent(tx: Prisma.TransactionClient, input: {
  userId: string; projectId: string; runId: string; revision: number;
  sourceId: string; evidence: EvidenceInput[]; changes: SourceChange[];
}) {
  const rows = await tx.researchEvidence.findMany({ where: { runId: input.runId, revision: input.revision, sourceId: input.sourceId } });
  const retired: string[] = [];
  const affectedHypotheses = new Set<string>();
  for (const row of rows) {
    const previous = JSON.parse(row.data) as EvidenceInput;
    // Historical rows stay available for audit, but must not invalidate a fresh
    // answer again whenever the same source is collected in a later round.
    if (!previous.externalId || previous.metadata?.deleted === true || previous.metadata?.superseded === true) continue;
    const change = input.changes.find(c => c.externalId === previous.externalId && c.deleted);
    const replacement = input.evidence.find(e => e.sourceId === previous.sourceId && e.externalId === previous.externalId && evidenceContentHash(e) !== evidenceContentHash(previous));
    if (!change && !replacement) continue;
    const data = { ...previous, metadata: { ...previous.metadata, ...(change ? { deleted: true, deletedObservedAt: change.observedAt } : { superseded: true }) } };
    await tx.researchEvidence.update({ where: { id: row.id }, data: { data: JSON.stringify(data) } });
    retired.push(row.id);
    for (const hypothesisId of JSON.parse(row.hypothesisIds) as string[]) affectedHypotheses.add(hypothesisId);
    if (change) await saveDocumentVersion(tx, { userId: input.userId, projectId: input.projectId,
      evidence: { ...data, text: "[Source deleted; historical version retained for audit only]", retrievedAt: change.observedAt } });
  }
  if (retired.length) {
    // Gap judgments do not retain their own citation bindings. Conservatively
    // reopen only affected hypotheses in this revision within the caller's tx;
    // otherwise an omitted gap update can preserve a retired source's answer.
    const gaps = await tx.researchGapV3.findMany({ where: {
      runId: input.runId, revision: input.revision, hypothesisId: { in: [...affectedHypotheses] },
    } });
    for (const gap of gaps) {
      const data = JSON.parse(gap.data) as ResearchGap;
      data.status = "open";
      delete data.limitation;
      await tx.researchGapV3.update({ where: { id: gap.id }, data: { status: "open", data: JSON.stringify(data) } });
    }
    const claims = await tx.researchClaimV3.findMany({ where: { runId: input.runId, revision: input.revision } });
    for (const claim of claims) {
      const data = JSON.parse(claim.data) as { evidenceIds: string[] };
      if (data.evidenceIds.some(id => retired.includes(id))) await tx.researchClaimV3.delete({ where: { id: claim.id } });
    }
    await tx.researchProcessedEvidenceV3.deleteMany({ where: { runId: input.runId, revision: input.revision } });
  }
}
