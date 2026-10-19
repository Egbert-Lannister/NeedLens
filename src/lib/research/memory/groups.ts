import { prisma } from "@/lib/db";
import { MemoryError } from "./policy";
import { assertRevision, auditMemory, memoryMutation, MutationGuard, ownedDocument, ownedGroup, ownedProject } from "./store";

export async function listGroups(userId: string) {
  const [groups, members] = await Promise.all([
    prisma.researchProjectGroup.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
    prisma.researchGroupMembership.findMany({ where: { userId } }),
  ]);
  return groups.map(group => ({ ...group, projectIds: members.filter(m => m.groupId === group.id).map(m => m.projectId) }));
}
export function createGroup(userId: string, input: MutationGuard & { name: string }) {
  return memoryMutation(userId, "groups:create", input, input, async tx => {
    assertRevision(0, input.expectedRevision);
    if (!input.name.trim() || input.name.length > 120) throw new MemoryError("Group name must contain 1–120 characters");
    const group = await tx.researchProjectGroup.create({ data: { userId, name: input.name.trim() } });
    await auditMemory(tx, userId, "group_created", group.id);
    return group;
  });
}
export function renameGroup(userId: string, groupId: string, input: MutationGuard & { name: string }) {
  return memoryMutation(userId, `group:${groupId}:rename`, input, input, async tx => {
    const group = await ownedGroup(tx, userId, groupId);
    assertRevision(group.revision, input.expectedRevision);
    if (!input.name.trim() || input.name.length > 120) throw new MemoryError("Group name must contain 1–120 characters");
    return tx.researchProjectGroup.update({ where: { id: groupId }, data: { name: input.name.trim(), revision: { increment: 1 } } });
  });
}
export async function previewGroupMove(userId: string, projectId: string, groupId: string | null) {
  await ownedProject(prisma, userId, projectId);
  if (groupId) await ownedGroup(prisma, userId, groupId);
  const [membership, publicDocuments, privateDocuments] = await Promise.all([
    prisma.researchGroupMembership.findUnique({ where: { projectId } }),
    prisma.researchDocument.count({ where: { userId, originProjectId: projectId, visibility: "public", deletedAt: null } }),
    prisma.researchDocument.count({ where: { userId, originProjectId: projectId, visibility: "private", deletedAt: null } }),
  ]);
  const receivingProjectIds = groupId ? (await prisma.researchGroupMembership.findMany({ where: { userId, groupId, projectId: { not: projectId } } })).map(m => m.projectId) : [];
  const previouslyRevokedNotRestored = groupId ? await prisma.researchMemoryGrant.count({ where: { userId, groupId, revokedAt: { not: null }, document: { originProjectId: projectId, visibility: "public", deletedAt: null } } }) : 0;
  return { projectId, fromGroupId: membership?.groupId || null, toGroupId: groupId, expectedRevision: membership?.revision || 0,
    publicDocumentsToShare: groupId ? publicDocuments - previouslyRevokedNotRestored : 0, previouslyRevokedNotRestored, privateDocumentsNotShared: privateDocuments, receivingProjectIds,
    notice: "Moving/leaving revokes this project's grants in the previous group. Previously confirmed snapshots remain historical; private materials require item-by-item permission in the new group. Earlier explicit revocations are not automatically restored on rejoining; use the per-material restore action." };
}
export function moveProjectGroup(userId: string, input: MutationGuard & { projectId: string; groupId: string | null }) {
  return memoryMutation(userId, `membership:${input.projectId}`, input, input, async tx => {
    await ownedProject(tx, userId, input.projectId);
    if (input.groupId) await ownedGroup(tx, userId, input.groupId);
    const prior = await tx.researchGroupMembership.findUnique({ where: { projectId: input.projectId } });
    assertRevision(prior?.revision || 0, input.expectedRevision);
    if (prior?.groupId && prior.groupId !== input.groupId) {
      await tx.researchMemoryGrant.updateMany({ where: { userId, groupId: prior.groupId, document: { originProjectId: input.projectId }, revokedAt: null }, data: { revokedAt: new Date(), revision: { increment: 1 } } });
    }
    const membership = await tx.researchGroupMembership.upsert({ where: { projectId: input.projectId },
      create: { userId, projectId: input.projectId, groupId: input.groupId }, update: { groupId: input.groupId, revision: { increment: 1 } } });
    if (input.groupId) {
      const docs = await tx.researchDocument.findMany({ where: { userId, originProjectId: input.projectId, visibility: "public", deletedAt: null } });
      for (const doc of docs) await tx.researchMemoryGrant.upsert({ where: { documentId_groupId: { documentId: doc.id, groupId: input.groupId } }, create: { userId, documentId: doc.id, groupId: input.groupId }, update: {} });
    }
    await auditMemory(tx, userId, "membership_changed", input.projectId, { fromGroupId: prior?.groupId || null, toGroupId: input.groupId });
    return membership;
  });
}
export function shareMaterial(userId: string, input: MutationGuard & { documentId: string; groupId: string; allowPrivate: boolean }) {
  return memoryMutation(userId, `document:${input.documentId}:share`, input, input, async tx => {
    const doc = await ownedDocument(tx, userId, input.documentId);
    assertRevision(doc.revision, input.expectedRevision);
    await ownedGroup(tx, userId, input.groupId);
    if (doc.visibility === "private" && !input.allowPrivate) throw new MemoryError("Explicit per-material private sharing approval is required", 403, "PRIVATE_CONSENT_REQUIRED");
    const grant = await tx.researchMemoryGrant.upsert({ where: { documentId_groupId: { documentId: doc.id, groupId: input.groupId } },
      create: { userId, documentId: doc.id, groupId: input.groupId, explicitPrivate: doc.visibility === "private" },
      update: { revokedAt: null, explicitPrivate: doc.visibility === "private", revision: { increment: 1 } } });
    await tx.researchDocument.update({ where: { id: doc.id }, data: { revision: { increment: 1 } } });
    await auditMemory(tx, userId, "material_shared", doc.id, { groupId: input.groupId, privateConsent: doc.visibility === "private" });
    return { grantId: grant.id, documentId: doc.id, revision: doc.revision + 1 };
  });
}
export async function previewRevocation(userId: string, documentId: string, groupId?: string) {
  const doc = await ownedDocument(prisma, userId, documentId);
  const grants = await prisma.researchMemoryGrant.findMany({ where: { userId, documentId, ...(groupId ? { groupId } : {}), revokedAt: null } });
  const usage = await prisma.researchMemoryUsage.findMany({ where: { userId, documentId }, select: { targetProjectId: true, runId: true } });
  return { documentId, expectedRevision: doc.revision, groupIds: grants.map(g => g.groupId), usedBy: usage,
    notice: "Revocation prevents future reuse, but does not erase previously confirmed history. Choose permanent purge to remove application-stored source text and invalidate dependent reports. Exports, external providers and independent backups are outside this operation." };
}
export function revokeMaterial(userId: string, input: MutationGuard & { documentId: string; groupId?: string }) {
  return memoryMutation(userId, `document:${input.documentId}:revoke`, input, input, async tx => {
    const doc = await ownedDocument(tx, userId, input.documentId);
    assertRevision(doc.revision, input.expectedRevision);
    await tx.researchMemoryGrant.updateMany({ where: { userId, documentId: doc.id, ...(input.groupId ? { groupId: input.groupId } : {}), revokedAt: null }, data: { revokedAt: new Date(), revision: { increment: 1 } } });
    await tx.researchDocument.update({ where: { id: doc.id }, data: { revision: { increment: 1 } } });
    await auditMemory(tx, userId, "sharing_revoked", doc.id, { groupId: input.groupId || "all" });
    return { documentId: doc.id, revision: doc.revision + 1 };
  });
}
export function savePreference(userId: string, input: MutationGuard & { id?: string; groupId: string; kind: "research_preference" | "trusted_source" | "exclusion"; text: string; confirmed: boolean; revoke?: boolean }) {
  return memoryMutation(userId, `preference:${input.id || "new"}`, input, input, async tx => {
    await ownedGroup(tx, userId, input.groupId);
    if (!input.confirmed) throw new MemoryError("Preferences are only stored after explicit user confirmation", 403);
    if (!input.text.trim() || input.text.length > 4000) throw new MemoryError("Preference must contain 1–4000 characters");
    const prior = input.id ? await tx.researchPreference.findFirst({ where: { id: input.id, userId, groupId: input.groupId } }) : null;
    if (input.id && !prior) throw new MemoryError("Preference not found", 404);
    assertRevision(prior?.revision || 0, input.expectedRevision);
    const data = { text: input.text.trim(), kind: input.kind, confirmedAt: new Date(), revokedAt: input.revoke ? new Date() : null };
    const preference = prior ? await tx.researchPreference.update({ where: { id: prior.id }, data: { ...data, revision: { increment: 1 } } }) :
      await tx.researchPreference.create({ data: { userId, groupId: input.groupId, ...data } });
    await auditMemory(tx, userId, input.revoke ? "preference_revoked" : "preference_confirmed", preference.id, { groupId: input.groupId });
    return preference;
  });
}
