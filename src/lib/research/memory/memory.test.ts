import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import type { EvidenceInput } from "../types";

const holder = vi.hoisted(() => ({ client: null as unknown as PrismaClient, modelInputs: [] as Array<{ candidates: Array<{ versionId: string; text: string }> }> }));
vi.mock("@/lib/db", () => ({ get prisma() { return holder.client; } }));
vi.mock("../model", () => ({ withResearchModelMaterials: (_ids: string[], fn: () => unknown) => fn(), researchJson: async (_user: string, _purpose: string, _prompt: string, input: { candidates: Array<{ versionId: string; text: string }> }) => {
  holder.modelInputs.push(input);
  return { data: { results: input.candidates.map(c => ({ versionId: c.versionId, relevant: true, targetMatches: true, marketMatches: true, staleRisk: false, rationale: "Fixture relevance", limitations: [] })) } };
} }));
import { createGroup, moveProjectGroup, previewGroupMove, revokeMaterial, savePreference, shareMaterial } from "./groups";
import { evidenceContentHash, evidenceVisibility, memorySearchExpression, memoryTokens } from "./policy";
import { listProjectMemory, queryMemory } from "./query";
import { deleteProjectWithMemory, prepareProjectDeletion, previewMaterialPurge, previewProjectDeletion, purgeMaterial } from "./deletion";
import { saveDocumentVersion, saveConfirmedConclusion } from "./store";

const folder = mkdtempSync(path.join(tmpdir(), "need2code-memory-test-"));
const dbPath = path.join(folder, "test.db");
const guard = (expectedRevision: number) => ({ expectedRevision, idempotencyKey: crypto.randomUUID() });
let userId: string, otherUserId: string, projectA: string, projectB: string, projectC: string, groupId: string;
let runCount = 0;
const sample = (suffix = "one", kind: EvidenceInput["kind"] = "discussion"): EvidenceInput => ({ sourceId: "v2ex", externalId: suffix, url: `https://www.v2ex.com/t/${suffix}`, text: `中文笔记整理 复习计划 收藏内容 ${suffix}`, kind,
  retrievedAt: "2026-09-28T00:00:00.000Z", language: "zh", method: "public_api", completeness: "full" });
async function save(projectId: string, evidence: EvidenceInput) {
  const run = await holder.client.validationRun.create({ data: { projectId, objective: `fixture-${runCount++}`, engineVersion: 3, serverAdvance: false } });
  return holder.client.$transaction(async tx => {
    const row = await tx.researchEvidence.create({ data: { runId: run.id, revision: 1, dedupeKey: crypto.randomUUID(), contentHash: evidenceContentHash(evidence), independentKey: evidence.url, sourceId: evidence.sourceId, kind: evidence.kind, url: evidence.url, data: JSON.stringify(evidence) } });
    const stored = await saveDocumentVersion(tx, { userId, projectId, evidence, evidenceId: row.id });
    return { ...stored, evidenceId: row.id, runId: run.id };
  });
}
beforeAll(async () => {
  writeFileSync(dbPath, "");
  execFileSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: `file:${dbPath.replace(/\\/g, "/")}` }, stdio: "pipe", timeout: 90_000 });
  holder.client = new PrismaClient({ datasources: { db: { url: `file:${dbPath.replace(/\\/g, "/")}` } } });
  const user = await holder.client.user.create({ data: { email: "memory-test@example.invalid", passwordHash: "not-a-real-password" } }); userId = user.id;
  otherUserId = (await holder.client.user.create({ data: { email: "other@example.invalid", passwordHash: "fixture" } })).id;
  projectA = (await holder.client.project.create({ data: { userId, title: "A", ideaDescription: "fixture" } })).id;
  projectB = (await holder.client.project.create({ data: { userId, title: "B", ideaDescription: "fixture" } })).id;
  projectC = (await holder.client.project.create({ data: { userId, title: "C", ideaDescription: "fixture" } })).id;
  groupId = (await createGroup(userId, { name: "Research group", ...guard(0) })).id;
}, 120_000);
afterAll(async () => {
  if (holder.client) await holder.client.$disconnect();
  if (path.resolve(folder).startsWith(path.resolve(tmpdir()) + path.sep) && existsSync(folder)) rmSync(folder, { recursive: true, force: true });
});

describe("scoped research memory (isolated SQLite, fixture model only)", () => {
  it("tokenizes Chinese bigrams and binds a safe FTS expression", () => {
    expect(memoryTokens("收藏内容 Postman")).toEqual(expect.arrayContaining(["收藏", "藏内", "内容", "postman"]));
    expect(memorySearchExpression('" OR 1=1; -- 收藏')).not.toContain(";");
    expect(evidenceVisibility(sample("private", "manual"))).toBe("private");
  });
  it("denies cross-owner access and does not implicitly join projects", async () => {
    await expect(listProjectMemory(otherUserId, projectA)).rejects.toMatchObject({ status: 404 });
    expect((await listProjectMemory(userId, projectA)).membership).toBeNull();
  });
  it("preserves immutable content versions and idempotent links", async () => {
    const first = await save(projectA, sample("version"));
    const again = await save(projectA, { ...sample("version"), retrievedAt: new Date().toISOString() });
    expect(again.versionId).toBe(first.versionId);
    const changed = await save(projectA, { ...sample("version"), text: "Edited 中文笔记整理" });
    expect(changed.documentId).toBe(first.documentId); expect(changed.versionId).not.toBe(first.versionId);
    const old = await holder.client.researchDocumentVersion.findUniqueOrThrow({ where: { id: first.versionId } });
    expect(JSON.parse(old.data).text).toBe(sample("version").text);
  });
  it("requires explicit membership, shares public only, and checks access before model calls", async () => {
    const pub = await save(projectA, sample("public"));
    const privateDoc = await save(projectA, sample("private", "manual"));
    expect(await queryMemory(userId, projectB, "中文笔记")).toEqual([]);
    await moveProjectGroup(userId, { projectId: projectA, groupId, ...guard(0) });
    await moveProjectGroup(userId, { projectId: projectB, groupId, ...guard(0) });
    const results = await queryMemory(userId, projectB, "中文笔记", [{ language: "zh", priority: 1 }]);
    expect(results.some(e => (e.metadata?.memory as { versionId: string }).versionId === pub.versionId)).toBe(true);
    expect(results.some(e => (e.metadata?.memory as { versionId: string }).versionId === privateDoc.versionId)).toBe(false);
    expect(holder.modelInputs.at(-1)?.candidates.some(c => c.versionId === privateDoc.versionId)).toBe(false);
    const doc = await holder.client.researchDocument.findUniqueOrThrow({ where: { id: privateDoc.documentId } });
    await expect(shareMaterial(userId, { documentId: doc.id, groupId, allowPrivate: false, ...guard(doc.revision) })).rejects.toMatchObject({ code: "PRIVATE_CONSENT_REQUIRED" });
    await shareMaterial(userId, { documentId: doc.id, groupId, allowPrivate: true, ...guard(doc.revision) });
    expect((await queryMemory(userId, projectB, "中文笔记")).some(e => (e.metadata?.memory as { versionId: string }).versionId === privateDoc.versionId)).toBe(true);
    expect(await queryMemory(userId, projectC, "中文笔记")).toEqual([]);
  });
  it("prevents revoked materials from future reuse and from resurrection on recollection", async () => {
    const stored = await save(projectA, sample("revoke"));
    const doc = await holder.client.researchDocument.findUniqueOrThrow({ where: { id: stored.documentId } });
    await revokeMaterial(userId, { documentId: doc.id, ...guard(doc.revision) });
    await save(projectA, sample("revoke"));
    expect((await queryMemory(userId, projectB, "revoke")).length).toBe(0);
  });
  it("revokes implicit public grants if recollection marks the material private", async () => {
    const stored = await save(projectA, sample("reclassified"));
    await save(projectA, { ...sample("reclassified"), metadata: { private: true } });
    expect((await listProjectMemory(userId, projectB)).documents.some(d => d.id === stored.documentId)).toBe(false);
    expect((await holder.client.researchDocument.findUniqueOrThrow({ where: { id: stored.documentId } })).visibility).toBe("private");
  });
  it("never reuses a deleted-source marker as current evidence", async () => {
    const original = sample("removed-at-platform");
    await save(projectA, original);
    await save(projectA, { ...original, metadata: { deleted: true } });
    const current = await queryMemory(userId, projectB, "removed-at-platform");
    expect(current.some(e => e.externalId === original.externalId)).toBe(false);
  });
  it("guards revisions and idempotency and requires explicit confirmed preferences", async () => {
    const input = { projectId: projectC, groupId, ...guard(0) };
    const result = await moveProjectGroup(userId, input);
    expect(await moveProjectGroup(userId, input)).toEqual(JSON.parse(JSON.stringify(result)));
    await expect(moveProjectGroup(userId, { ...input, groupId: null })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await expect(moveProjectGroup(userId, { projectId: projectC, groupId: null, ...guard(0) })).rejects.toMatchObject({ code: "REVISION_CONFLICT" });
    await expect(savePreference(userId, { groupId, kind: "exclusion", text: "No marketing", confirmed: false, ...guard(0) })).rejects.toMatchObject({ status: 403 });
    const preference = await savePreference(userId, { groupId, kind: "exclusion", text: "No marketing", confirmed: true, ...guard(0) });
    expect(preference.confirmedAt).toBeTruthy();
  });
  it("revokes previous group access when moving a source project", async () => {
    const newGroup = await createGroup(userId, { name: "Other", ...guard(0) });
    const preview = await previewGroupMove(userId, projectC, newGroup.id);
    const material = await save(projectC, sample("moving"));
    await moveProjectGroup(userId, { projectId: projectC, groupId: newGroup.id, ...guard(preview.expectedRevision) });
    expect((await listProjectMemory(userId, projectB)).documents.some(d => d.id === material.documentId)).toBe(false);
  });
  it("purges source text, FTS and dependent snapshots while keeping a text-free audit", async () => {
    const raw = sample("purge");
    const source = await save(projectA, raw);
    const remembered = (await queryMemory(userId, projectB, "purge"))[0];
    const reused = await save(projectB, remembered);
    expect(reused.versionId).toBe(source.versionId);
    await holder.client.researchSnapshot.create({ data: { runId: reused.runId, revision: 1, plan: "{}", evidence: JSON.stringify([{ ...remembered, id: reused.evidenceId }]), evaluation: "{}", report: raw.text, approvedAt: new Date() } });
    const preview = await previewMaterialPurge(userId, source.documentId);
    expect(preview.affectedRunIds).toContain(reused.runId);
    await purgeMaterial(userId, { documentId: source.documentId, confirmed: true, ...guard(preview.expectedRevision) });
    expect(await queryMemory(userId, projectB, "purge")).toEqual([]);
    const snapshot = await holder.client.researchSnapshot.findFirstOrThrow({ where: { runId: reused.runId } });
    expect(snapshot.report).not.toContain(raw.text);
    const stored = await holder.client.researchDocumentVersion.findUniqueOrThrow({ where: { id: source.versionId } });
    expect(JSON.parse(stored.data).purged).toBe(true);
    expect(await holder.client.researchMemoryAudit.count({ where: { targetId: source.documentId, action: "material_purged" } })).toBe(1);
  });
  it("retains already shared public materials after source project deletion, not private material", async () => {
    const deletionProject = (await holder.client.project.create({ data: { userId, title: "Delete", ideaDescription: "fixture" } })).id;
    await moveProjectGroup(userId, { projectId: deletionProject, groupId, ...guard(0) });
    const publicDoc = await save(deletionProject, sample("retain"));
    const privateDoc = await save(deletionProject, sample("removeprivate", "survey"));
    await holder.client.researchClaimV3.create({ data: { runId: publicDoc.runId, revision: 1, hypothesisId: "h", language: "en", semanticKey: "orphan-check", statement: "Private interpretation of a public source", data: "{}" } });
    await holder.client.$transaction(async tx => { await prepareProjectDeletion(tx, userId, deletionProject); await tx.project.delete({ where: { id: deletionProject } }); });
    expect((await holder.client.researchDocument.findUniqueOrThrow({ where: { id: publicDoc.documentId } })).originProjectId).toBeNull();
    expect((await listProjectMemory(userId, projectB)).documents.some(d => d.id === publicDoc.documentId)).toBe(true);
    expect((await holder.client.researchDocument.findUniqueOrThrow({ where: { id: privateDoc.documentId } })).deletedAt).not.toBeNull();
    expect(await holder.client.researchClaimV3.count({ where: { runId: publicDoc.runId } })).toBe(0);
  });
  it("stores only confirmed conclusions and does not promote them to evidence", async () => {
    const source = await save(projectA, sample("conclusion"));
    const snapshot = await holder.client.researchSnapshot.create({ data: { runId: source.runId, revision: 1, plan: "{}", evidence: "[]", evaluation: "{}", report: "Prior product judgment about 中文笔记" } });
    await expect(holder.client.$transaction(tx => saveConfirmedConclusion(tx, { userId, projectId: projectA, snapshotId: snapshot.id }))).rejects.toMatchObject({ status: 409 });
    await holder.client.researchSnapshot.update({ where: { id: snapshot.id }, data: { approvedAt: new Date() } });
    const stored = await holder.client.$transaction(tx => saveConfirmedConclusion(tx, { userId, projectId: projectA, snapshotId: snapshot.id }));
    expect((await listProjectMemory(userId, projectB)).documents.some(d => d.id === stored.documentId && d.kind === "conclusion")).toBe(true);
    expect((await queryMemory(userId, projectB, "Prior product judgment")).some(e => (e.metadata?.memory as { versionId: string }).versionId === stored.versionId)).toBe(false);
  });
  it("does not auto-share conclusions derived from authenticated browser material", async () => {
    const evidence = { ...sample("logged-in-source", "article"), metadata: { requiresPrivateAuthorization: true } };
    const source = await save(projectA, evidence);
    const snapshot = await holder.client.researchSnapshot.create({ data: { runId: source.runId, revision: 1, plan: "{}", evidence: JSON.stringify([{ ...evidence, id: source.evidenceId }]), evaluation: "{}", report: evidence.text, approvedAt: new Date() } });
    const stored = await holder.client.$transaction(tx => saveConfirmedConclusion(tx, { userId, projectId: projectA, snapshotId: snapshot.id }));
    expect((await holder.client.researchDocument.findUniqueOrThrow({ where: { id: stored.documentId } })).visibility).toBe("private");
    expect((await listProjectMemory(userId, projectB)).documents.some(d => d.id === stored.documentId)).toBe(false);
    expect(await holder.client.researchMemoryGrant.count({ where: { documentId: stored.documentId, revokedAt: null } })).toBe(0);
  });
  it("respects source privacy reclassification after a snapshot, revoking an earlier derived public grant", async () => {
    const evidence = sample("privacy-changed");
    const source = await save(projectA, evidence);
    const snapshot = await holder.client.researchSnapshot.create({ data: { runId: source.runId, revision: 1, plan: "{}", evidence: JSON.stringify([{ ...evidence, id: source.evidenceId }]), evaluation: "{}", report: evidence.text, approvedAt: new Date() } });
    const initial = await holder.client.$transaction(tx => saveConfirmedConclusion(tx, { userId, projectId: projectA, snapshotId: snapshot.id }));
    expect((await listProjectMemory(userId, projectB)).documents.some(d => d.id === initial.documentId)).toBe(true);
    await save(projectA, { ...evidence, metadata: { visibility: "private" } });
    await holder.client.$transaction(tx => saveConfirmedConclusion(tx, { userId, projectId: projectA, snapshotId: snapshot.id }));
    expect((await listProjectMemory(userId, projectB)).documents.some(d => d.id === initial.documentId)).toBe(false);
  });
  it("requires a fresh deletion-impact preview and makes repeat deletion idempotent", async () => {
    const project = await holder.client.project.create({ data: { userId, title: "Guarded delete", ideaDescription: "fixture" } });
    const initial = await previewProjectDeletion(userId, project.id);
    await save(project.id, sample("after-preview"));
    await expect(deleteProjectWithMemory(userId, { projectId: project.id, impactToken: initial.impactToken, confirmed: true, mode: "retain_shared_public", ...guard(initial.expectedRevision) })).rejects.toMatchObject({ code: "IMPACT_CHANGED" });
    const fresh = await previewProjectDeletion(userId, project.id);
    const request = { projectId: project.id, impactToken: fresh.impactToken, confirmed: true, mode: "retain_shared_public" as const, ...guard(fresh.expectedRevision) };
    expect(await deleteProjectWithMemory(userId, request)).toMatchObject({ ok: true });
    expect(await deleteProjectWithMemory(userId, request)).toMatchObject({ ok: true });
    expect(await holder.client.project.findUnique({ where: { id: project.id } })).toBeNull();
  });
});
