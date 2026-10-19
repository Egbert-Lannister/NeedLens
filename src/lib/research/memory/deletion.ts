import { prisma } from "@/lib/db";
import { assertRevision, auditMemory, MemoryTx, memoryMutation, MutationGuard, ownedDocument, ownedProject } from "./store";
import { MemoryError, sha256 } from "./policy";
import { purgeResearchModelResponses } from "../model-recovery";

const deletionNotice = "This removes application-stored content and invalidates dependent reports. Independently exported files, database backups and copies previously sent to external providers are not deleted by this operation.";
export async function previewMaterialPurge(userId: string, documentId: string) {
  const document = await ownedDocument(prisma, userId, documentId);
  const links = await prisma.researchEvidenceLink.findMany({ where: { version: { documentId } }, select: { evidenceId: true, projectId: true } });
  const evidence = await prisma.researchEvidence.findMany({ where: { id: { in: links.map(l => l.evidenceId) } }, select: { runId: true } });
  const sameSourceDocuments = document.sourceUrl ? await prisma.researchDocument.findMany({ where: { userId, sourceUrl: document.sourceUrl, deletedAt: null, id: { not: documentId } }, select: { id: true } }) : [];
  return { documentId, expectedRevision: document.revision, linkedEvidenceCount: links.length, sameSourceDocumentIds: sameSourceDocuments.map(d => d.id),
    affectedProjectIds: [...new Set(links.map(l => l.projectId))], affectedRunIds: [...new Set(evidence.map(e => e.runId))],
    notice: deletionNotice + " Copies of the same source URL are also purged. All derived AI outputs for affected projects are conservatively invalidated, including historical report exports stored inside the app." };
}

/** Explicit permanent purge only; normal correction/revocation never calls this. */
export async function purgeDocumentInTransaction(tx: MemoryTx, userId: string, documentId: string) {
  const doc = await ownedDocument(tx, userId, documentId);
  const duplicates = doc.sourceUrl ? await tx.researchDocument.findMany({ where: { userId, sourceUrl: doc.sourceUrl, deletedAt: null, id: { not: documentId } }, select: { id: true } }) : [];
  const versions = await tx.researchDocumentVersion.findMany({ where: { documentId }, select: { id: true } });
  const links = await tx.researchEvidenceLink.findMany({ where: { versionId: { in: versions.map(v => v.id) } } });
  const evidenceIds = links.map(link => link.evidenceId);
  const rows = await tx.researchEvidence.findMany({ where: { id: { in: evidenceIds } }, select: { id: true, runId: true } });
  const runIds = [...new Set(rows.map(row => row.runId))];
  const projectIds = [...new Set([...links.map(link => link.projectId), ...(doc.originProjectId ? [doc.originProjectId] : [])])];
  const tombstone = JSON.stringify({ purged: true, documentId, reason: "Explicit owner deletion", deletedAt: new Date().toISOString() });
  for (const version of versions) await tx.$executeRaw`DELETE FROM "ResearchMemoryFts" WHERE versionId = ${version.id}`;
  await tx.researchDocumentVersion.updateMany({ where: { documentId }, data: { data: tombstone } });
  await tx.researchMemoryGrant.updateMany({ where: { documentId }, data: { revokedAt: new Date(), revision: { increment: 1 } } });
  await tx.researchDocument.update({ where: { id: documentId }, data: { deletedAt: new Date(), currentVersionId: null, sourceUrl: "", revision: { increment: 1 } } });
  if (evidenceIds.length) await tx.researchEvidence.updateMany({ where: { id: { in: evidenceIds } }, data: { data: tombstone, url: "", independentKey: `purged:${documentId}`, hypothesisIds: "[]" } });
  if (runIds.length) {
    await purgeResearchModelResponses(tx,userId,runIds);
    // Invalidate derived material conservatively; source paraphrases cannot be safely redacted by literal matching.
    const emptyPlan = JSON.stringify({ objective: "Source material deleted; plan invalidated", targetUsers: "", markets: [], hypotheses: [], sourceIds: [], tasks: [], assumptions: [] });
    await tx.researchSnapshot.updateMany({ where: { runId: { in: runIds } }, data: { plan: emptyPlan, evidence: "[]", evaluation: tombstone, report: "[Content removed by its owner; this report is invalidated.]", artifacts: null } });
    await tx.researchPlan.updateMany({ where: { runId: { in: runIds } }, data: { data: emptyPlan } });
    await tx.researchEvaluation.updateMany({ where: { runId: { in: runIds } }, data: { data: tombstone } });
    await tx.researchTask.updateMany({ where: { runId: { in: runIds } }, data: { spec: tombstone, result: null, error: "Source material was purged", status: "cancelled" } });
    await tx.agentStep.updateMany({ where: { runId: { in: runIds } }, data: { input: "{}", output: tombstone, error: null } });
    await tx.agentDecision.updateMany({ where: { runId: { in: runIds } }, data: { rationale: "Invalidated by source deletion", evidenceIds: "[]" } });
    await tx.validationRun.updateMany({ where: { id: { in: runIds } }, data: { status: "cancelled", leaseToken: null, leaseUntil: null, result: null, error: "Source material permanently deleted; prior conclusions invalidated" } });
    for (const runId of runIds) {
      const run = await tx.validationRun.findUnique({ where: { id: runId }, select: { researchState: true } });
      const state = JSON.parse(run?.researchState || "{}");
      await tx.validationRun.update({ where: { id: runId }, data: { researchState: JSON.stringify({ ...state, purged: true, answers: {}, messages: [], questions: [], corrections: [], baseEvaluation: null, evaluationWork:undefined, dirtyHypothesisIds: [], informationKeys: [], informationProgress: undefined, stopReason: "source_purged", sourceStatuses: [] }) } });
    }
    // Optional tables are queried from sqlite_master so this helper also supports v2-only baseline databases.
    const tables = await tx.$queryRaw<Array<{ name: string }>>`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('ResearchClaimV3','ResearchGapV3','ResearchCorrectionV3','ResearchExperimentV3','ResearchExperimentVersionV3','ResearchExperimentResultV3','ResearchRevisionV3','CollectionCheckpointV3')`;
    for (const { name } of tables) {
      // Names are a fixed allowlist from the query above; run IDs are bound values.
      const columns = await tx.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info("${name}")`);
      if (!columns.some(c => c.name === "runId")) continue;
      const jsonColumns = ["data", "request", "state"].filter(c => columns.some(column => column.name === c));
      const textColumns = ["statement"].filter(c => columns.some(column => column.name === c));
      if (!jsonColumns.length && !textColumns.length) continue;
      for (const runId of runIds) await tx.$executeRawUnsafe(`UPDATE "${name}" SET ${[...jsonColumns.map(c => `"${c}" = ?`), ...textColumns.map(c => `"${c}" = ?`)].join(", ")} WHERE "runId" = ?`,
        ...jsonColumns.map(() => tombstone), ...textColumns.map(() => "[Purged]"), runId);
    }
  }
  if (projectIds.length) {
    await tx.aiOutput.deleteMany({ where: { projectId: { in: projectIds } } });
    if (doc.sourceUrl) {
      await tx.publicComment.updateMany({ where: { projectId: { in: projectIds }, url: doc.sourceUrl }, data: { content: "[Purged]", author: null, metadata: tombstone, url: null } });
      await tx.extractedContent.updateMany({ where: { projectId: { in: projectIds }, url: doc.sourceUrl }, data: { content: "[Purged]", title: null, url: "" } });
      await tx.discoveredSource.updateMany({ where: { projectId: { in: projectIds }, url: doc.sourceUrl }, data: { snippet: null, title: "[Purged]", url: "" } });
    }
    await tx.validationInsight.deleteMany({ where: { projectId: { in: projectIds } } });
  }
  // Confirmed conclusions can embed quotes from deleted evidence: invalidate rather than retain text copies.
  const conclusions = await tx.researchDocument.findMany({ where: { userId, kind: "conclusion", deletedAt: null }, include: { versions: true } });
  for (const conclusion of conclusions) {
    const affected = conclusion.versions.some(v => evidenceIds.some(id => v.data.includes(id)));
    if (!affected && conclusion.id !== doc.id) continue;
    await tx.researchDocumentVersion.updateMany({ where: { documentId: conclusion.id }, data: { data: tombstone } });
    await tx.researchDocument.update({ where: { id: conclusion.id }, data: { deletedAt: new Date(), currentVersionId: null, revision: { increment: 1 } } });
    await tx.researchMemoryGrant.updateMany({ where: { documentId: conclusion.id }, data: { revokedAt: new Date(), revision: { increment: 1 } } });
  }
  await tx.researchMemoryUsage.updateMany({ where: { documentId }, data: { rationale: "Reuse invalidated by permanent source deletion" } });
  await auditMemory(tx, userId, "material_purged", documentId, { affectedRunIds: runIds, affectedProjectIds: projectIds, evidenceCount: evidenceIds.length });
  for (const duplicate of duplicates) {
    const active = await tx.researchDocument.findFirst({ where: { id: duplicate.id, deletedAt: null } });
    if (active) await purgeDocumentInTransaction(tx, userId, duplicate.id);
  }
  return { documentId, purged: true, affectedRunIds: runIds, affectedProjectIds: projectIds, notice: deletionNotice };
}
export function purgeMaterial(userId: string, input: MutationGuard & { documentId: string; confirmed: boolean }) {
  return memoryMutation(userId, `document:${input.documentId}:purge`, input, input, async tx => {
    const doc = await ownedDocument(tx, userId, input.documentId);
    assertRevision(doc.revision, input.expectedRevision);
    if (!input.confirmed) throw new MemoryError("Explicit purge confirmation required");
    return purgeDocumentInTransaction(tx, userId, input.documentId);
  });
}

async function projectDeletionImpact(tx: MemoryTx, userId: string, projectId: string) {
  const project = await ownedProject(tx, userId, projectId);
  const docs = await tx.researchDocument.findMany({ where: { userId, originProjectId: projectId, deletedAt: null }, include: { grants: { where: { revokedAt: null } } }, orderBy: { id: "asc" } });
  const runs = await tx.validationRun.findMany({ where: { projectId }, select: { id: true, updatedAt: true }, orderBy: { id: "asc" } });
  const usage = await tx.researchMemoryUsage.findMany({ where: { userId, documentId: { in: docs.map(d => d.id) } }, select: { targetProjectId: true } });
  const impactToken = sha256(JSON.stringify({ project: project.updatedAt.toISOString(), docs: docs.map(d => ({ id: d.id, revision: d.revision, grants: d.grants.map(g => `${g.id}:${g.revision}`).sort() })), runs }));
  return { projectId, expectedRevision: project.updatedAt.getTime(), impactToken, affectedReuseProjectIds: [...new Set(usage.map(u => u.targetProjectId))],
    runCount: runs.length, retainPublicDocumentIds: docs.filter(d => d.visibility === "public" && d.grants.length).map(d => d.id),
    privateDocumentIds: docs.filter(d => d.visibility === "private").map(d => d.id), purgeDocumentIds: docs.filter(d => d.visibility !== "public" || !d.grants.length).map(d => d.id),
    notice: "Deleting a project retains already shared public material by default. Private and unshared copies are permanently removed. Choose revoke or purge to change this. " + deletionNotice };
}
export async function previewProjectDeletion(userId: string, projectId: string) {
  return projectDeletionImpact(prisma, userId, projectId);
}
export function deleteProjectWithMemory(userId: string, input: MutationGuard & { projectId: string; impactToken: string; confirmed: boolean; mode: "retain_shared_public" | "purge" }) {
  return memoryMutation(userId, `project:${input.projectId}:delete`, input, input, async tx => {
    if (!input.confirmed) throw new MemoryError("Explicit project deletion confirmation required");
    const preview = await projectDeletionImpact(tx, userId, input.projectId);
    assertRevision(preview.expectedRevision, input.expectedRevision);
    if (input.impactToken !== preview.impactToken) throw new MemoryError("Project research or sharing changed since the deletion preview. Review the updated impact first.", 409, "IMPACT_CHANGED");
    await prepareProjectDeletion(tx, userId, input.projectId, input.mode);
    await tx.project.delete({ where: { id: input.projectId } });
    return { ok: true, projectId: input.projectId, mode: input.mode };
  });
}
/** Invoke inside the SAME transaction immediately before Project.delete. */
export async function prepareProjectDeletion(tx: MemoryTx, userId: string, projectId: string, mode: "retain_shared_public" | "revoke" | "purge" = "retain_shared_public") {
  await ownedProject(tx, userId, projectId);
  const runs = await tx.validationRun.findMany({ where: { projectId }, select: { id: true } });
  await purgeResearchModelResponses(tx,userId,runs.map(run=>run.id));
  const docs = await tx.researchDocument.findMany({ where: { userId, originProjectId: projectId, deletedAt: null }, include: { grants: { where: { revokedAt: null } } } });
  for (const doc of docs) {
    if (!await tx.researchDocument.findFirst({ where: { id: doc.id, deletedAt: null } })) continue;
    if (mode === "retain_shared_public" && doc.visibility === "public" && doc.grants.length) {
      await tx.researchDocument.update({ where: { id: doc.id }, data: { originProjectId: null, revision: { increment: 1 } } });
    } else await purgeDocumentInTransaction(tx, userId, doc.id);
  }
  await tx.researchGroupMembership.deleteMany({ where: { userId, projectId } });
  await tx.researchEvidenceLink.deleteMany({ where: { projectId } });
  // v3 supplemental tables intentionally have no Prisma relation to legacy Run. Delete
  // orphan-prone rows explicitly, even for empty runs with no archived source document.
  const tables = await tx.$queryRaw<Array<{ name: string }>>`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('ResearchClaimV3','ResearchProcessedEvidenceV3','ResearchGapV3','ResearchCorrectionV3','ResearchExperimentV3','ResearchExperimentVersionV3','ResearchExperimentResultV3','ResearchRevisionV3','CollectionCheckpointV3')`;
  for (const { name } of tables) for (const run of runs) await tx.$executeRawUnsafe(`DELETE FROM "${name}" WHERE "runId" = ?`, run.id);
  await tx.researchMemoryUsage.updateMany({ where: { userId, targetProjectId: projectId }, data: { rationale: "Target project deleted; historical reuse link retained without interpretation" } });
  await auditMemory(tx, userId, "project_deleted", projectId, { mode });
}
