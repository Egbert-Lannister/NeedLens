import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { EvidenceInput } from "../types";
import { evidenceContentHash, evidenceIdentity, evidenceVisibility, MemoryError, memoryTokens, sha256 } from "./policy";

export type MemoryTx = Prisma.TransactionClient;
export type MutationGuard = { expectedRevision: number; idempotencyKey: string };
export async function ownedProject(tx: MemoryTx, userId: string, projectId: string) {
  const project = await tx.project.findFirst({ where: { id: projectId, userId } });
  if (!project) throw new MemoryError("Project not found", 404, "NOT_FOUND");
  return project;
}
export async function ownedGroup(tx: MemoryTx, userId: string, groupId: string) {
  const group = await tx.researchProjectGroup.findFirst({ where: { id: groupId, userId } });
  if (!group) throw new MemoryError("Group not found", 404, "NOT_FOUND");
  return group;
}
export async function ownedDocument(tx: MemoryTx, userId: string, documentId: string) {
  const document = await tx.researchDocument.findFirst({ where: { id: documentId, userId, deletedAt: null } });
  if (!document) throw new MemoryError("Material not found", 404, "NOT_FOUND");
  return document;
}
export function assertRevision(actual: number, expected: number) {
  if (actual !== expected) throw new MemoryError("This record changed. Refresh before applying the change.", 409, "REVISION_CONFLICT");
}
export async function memoryMutation<T>(userId: string, scope: string, guard: MutationGuard, input: unknown, fn: (tx: MemoryTx) => Promise<T>): Promise<T> {
  if (!guard.idempotencyKey || guard.idempotencyKey.length > 200 || !Number.isInteger(guard.expectedRevision) || guard.expectedRevision < 0)
    throw new MemoryError("expectedRevision and an idempotencyKey are required");
  const requestHash = sha256(JSON.stringify(input));
  return prisma.$transaction(async tx => {
    const prior = await tx.researchMemoryOperation.findUnique({ where: { userId_scope_key: { userId, scope, key: guard.idempotencyKey } } });
    if (prior) {
      if (prior.requestHash !== requestHash) throw new MemoryError("Idempotency key already used for different input", 409, "IDEMPOTENCY_CONFLICT");
      return JSON.parse(prior.result) as T;
    }
    const result = await fn(tx);
    await tx.researchMemoryOperation.create({ data: { userId, scope, key: guard.idempotencyKey, requestHash, result: JSON.stringify(result) } });
    return result;
  }, { timeout: 30_000 });
}
export async function auditMemory(tx: MemoryTx, userId: string, action: string, targetId: string, data: Record<string, unknown> = {}) {
  return tx.researchMemoryAudit.create({ data: { userId, action, targetId, data: JSON.stringify(data) } });
}
async function grantPublic(tx: MemoryTx, userId: string, projectId: string, documentId: string) {
  const member = await tx.researchGroupMembership.findUnique({ where: { projectId } });
  if (!member?.groupId || member.userId !== userId) return;
  await tx.researchMemoryGrant.upsert({ where: { documentId_groupId: { documentId, groupId: member.groupId } },
    create: { userId, documentId, groupId: member.groupId }, update: {} }); // Never silently restore a revoked grant.
}

/** Call inside the same fenced transaction as ResearchEvidence insertion. */
export async function saveDocumentVersion(tx: MemoryTx, input: { userId: string; projectId: string; evidence: EvidenceInput; evidenceId?: string }) {
  const { userId, projectId, evidence, evidenceId } = input;
  await ownedProject(tx, userId, projectId);
  const remembered = evidence.metadata?.memory as { versionId?: string } | undefined;
  if (remembered?.versionId) {
    const { assertMemoryVersionAccess } = await import("./query");
    const version = await assertMemoryVersionAccess(tx, userId, projectId, remembered.versionId);
    const original = JSON.parse(version.data) as EvidenceInput;
    if (evidenceContentHash(original) !== evidenceContentHash(evidence)) throw new MemoryError("Reused material content does not match its immutable version", 409, "VERSION_CONFLICT");
    if (evidenceId) {
      const row = await tx.researchEvidence.findFirst({ where: { id: evidenceId, run: { projectId } } });
      if (!row) throw new MemoryError("Evidence does not belong to this project", 403);
      const existing = await tx.researchEvidenceLink.findUnique({ where: { evidenceId } });
      if (existing && existing.versionId !== version.id) throw new MemoryError("Evidence already links to another version", 409);
      await tx.researchEvidenceLink.upsert({ where: { evidenceId }, create: { versionId: version.id, evidenceId, projectId }, update: {} });
    }
    return { documentId: version.documentId, versionId: version.id };
  }
  const originKey = evidenceIdentity(projectId, evidence);
  let document = await tx.researchDocument.findUnique({ where: { userId_originKey: { userId, originKey } } });
  if (document?.deletedAt) throw new MemoryError("Previously purged source cannot be silently restored. Import it as a new explicit source.", 409, "MATERIAL_PURGED");
  if (!document) document = await tx.researchDocument.create({ data: { userId, originProjectId: projectId, originKey,
    sourceUrl: evidence.url, visibility: evidenceVisibility(evidence) } });
  if (document.visibility === "public" && evidenceVisibility(evidence) === "private") {
    document = await tx.researchDocument.update({ where: { id: document.id }, data: { visibility: "private", revision: { increment: 1 } } });
    await tx.researchMemoryGrant.updateMany({ where: { documentId: document.id, explicitPrivate: false, revokedAt: null }, data: { revokedAt: new Date(), revision: { increment: 1 } } });
    await auditMemory(tx, userId, "material_reclassified_private", document.id);
  }
  const contentHash = evidenceContentHash(evidence);
  let version = await tx.researchDocumentVersion.findUnique({ where: { documentId_contentHash: { documentId: document.id, contentHash } } });
  if (!version) {
    version = await tx.researchDocumentVersion.create({ data: { documentId: document.id, contentHash,
      data: JSON.stringify({ ...evidence, metadata: { ...evidence.metadata, memoryOriginProjectId: projectId } }) } });
    await tx.$executeRaw`INSERT INTO "ResearchMemoryFts" (versionId, tokens) VALUES (${version.id}, ${memoryTokens(`${evidence.title || ""} ${evidence.text}`).join(" ")})`;
  }
  if (document.currentVersionId !== version.id) await tx.researchDocument.update({ where: { id: document.id }, data: { currentVersionId: version.id, revision: { increment: 1 } } });
  if (evidenceId) {
    const row = await tx.researchEvidence.findUnique({ where: { id: evidenceId }, select: { run: { select: { projectId: true } } } });
    if (!row || row.run.projectId !== projectId) throw new MemoryError("Evidence does not belong to the source project", 403, "FORBIDDEN");
    const previous = await tx.researchEvidenceLink.findUnique({ where: { evidenceId } });
    if (previous && previous.versionId !== version.id) throw new MemoryError("Immutable evidence already links to another content version", 409, "VERSION_CONFLICT");
    await tx.researchEvidenceLink.upsert({ where: { evidenceId }, create: { versionId: version.id, evidenceId, projectId }, update: {} });
  }
  if (document.visibility === "public") await grantPublic(tx, userId, projectId, document.id);
  return { documentId: document.id, versionId: version.id };
}

/** Approved conclusions are stored separately and never returned as raw evidence. */
export async function saveConfirmedConclusion(tx: MemoryTx, input: { userId: string; projectId: string; snapshotId: string }) {
  await ownedProject(tx, input.userId, input.projectId);
  const snapshot = await tx.researchSnapshot.findFirst({ where: { id: input.snapshotId, approvedAt: { not: null }, run: { projectId: input.projectId } } });
  if (!snapshot) throw new MemoryError("Only an owned, confirmed snapshot can be remembered", 409);
  const records: Array<EvidenceInput & { id?: string }> = JSON.parse(snapshot.evidence);
  const links = await tx.researchEvidenceLink.findMany({ where: { evidenceId: { in: records.flatMap(e => e.id ? [e.id] : []) } },
    include: { version: { include: { document: true } } } });
  // Derived conclusions inherit the strictest source visibility, including authenticated
  // browser material and sources reclassified private after the frozen snapshot was made.
  const privateMaterial = records.some(e => !e.id || evidenceVisibility(e) === "private") ||
    links.some(link => link.version.document.visibility !== "public" || link.version.document.userId !== input.userId);
  if (links.some(link => link.version.document.deletedAt)) throw new MemoryError("This conclusion references permanently deleted material", 409, "MATERIAL_PURGED");
  const key = `conclusion:${snapshot.id}`;
  let doc = await tx.researchDocument.upsert({ where: { userId_originKey: { userId: input.userId, originKey: key } },
    create: { userId: input.userId, originProjectId: input.projectId, originKey: key, sourceUrl: "", visibility: privateMaterial ? "private" : "public", kind: "conclusion" }, update: {} });
  if (doc.deletedAt) throw new MemoryError("Conclusion was purged", 409);
  if (privateMaterial && doc.visibility === "public") {
    doc = await tx.researchDocument.update({ where: { id: doc.id }, data: { visibility: "private", revision: { increment: 1 } } });
    await tx.researchMemoryGrant.updateMany({ where: { documentId: doc.id, explicitPrivate: false, revokedAt: null }, data: { revokedAt: new Date(), revision: { increment: 1 } } });
    await auditMemory(tx, input.userId, "derived_conclusion_reclassified_private", doc.id);
  }
  const data = JSON.stringify({ snapshotId: snapshot.id, originProjectId: input.projectId, revision: snapshot.revision, report: snapshot.report, evaluation: JSON.parse(snapshot.evaluation), evidenceIds: records.map(e => e.id).filter(Boolean), notice: "Confirmed conclusion from a different question; must be re-evaluated before reuse." });
  const version = await tx.researchDocumentVersion.upsert({ where: { documentId_contentHash: { documentId: doc.id, contentHash: sha256(data) } }, create: { documentId: doc.id, contentHash: sha256(data), data }, update: {} });
  await tx.researchDocument.update({ where: { id: doc.id }, data: { currentVersionId: version.id } });
  if (doc.visibility === "public") await grantPublic(tx, input.userId, input.projectId, doc.id);
  return { documentId: doc.id, versionId: version.id };
}

export async function backfillProjectMemory(userId: string, projectId: string) {
  await ownedProject(prisma, userId, projectId);
  const rows = await prisma.researchEvidence.findMany({ where: { run: { projectId }, NOT: { data: { contains: '"purged":true' } } } });
  let added = 0;
  for (const row of rows) {
    const evidence: EvidenceInput = JSON.parse(row.data);
    if (!evidence.text || !evidence.sourceId) continue;
    const exists = await prisma.researchEvidenceLink.findUnique({ where: { evidenceId: row.id } });
    if (exists) continue;
    await prisma.$transaction(tx => saveDocumentVersion(tx, { userId, projectId, evidence, evidenceId: row.id }));
    added++;
  }
  return { added };
}
