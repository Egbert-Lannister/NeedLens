/** Synthetic offline DB contract test only. Never an actual research/correction acceptance record. */
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ResearchEvaluation, ResearchPlan } from "../src/lib/research/types";
import { OWNER, FIXTURES, objectiveFor } from "./current-agent-acceptance-v07.mjs";
import { inspectCompletedDatabase, preservedHistory, assertHistoryPreserved, HISTORY_TABLES, evidenceMapping, assertCorrectionWorker } from "./correction-revision-acceptance-v07.mjs";
const holder = vi.hoisted(() => ({ db: null as unknown as PrismaClient }));
vi.mock("@/lib/db", () => ({ get prisma() { return holder.db; } }));
import { mutateResearchInsights } from "../src/lib/research/v3/revisions";
const folder = mkdtempSync(path.join(tmpdir(), "n2c-correction-offline-")), database = path.join(folder, "fixture.db");
let originalFetch: typeof fetch;
beforeAll(async () => {
  originalFetch = globalThis.fetch; globalThis.fetch = vi.fn(async () => { throw Error("OFFLINE_NETWORK_FORBIDDEN"); });
  const sqlite = new DatabaseSync(database), migrationRoot = path.resolve("prisma/migrations");
  for (const e of readdirSync(migrationRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) if (e.isDirectory()) sqlite.exec(readFileSync(path.join(migrationRoot, e.name, "migration.sql"), "utf8")); sqlite.close();
  holder.db = new PrismaClient({ datasourceUrl: `file:${database.replaceAll("\\", "/")}` });
});
afterAll(async () => { await holder.db?.$disconnect(); globalThis.fetch = originalFetch; if (folder.startsWith(path.join(tmpdir(), "n2c-correction-offline-"))) rmSync(folder, { recursive: true, force: true }); });
test("actual Vitest fork belongs to the live config CLI process rather than sharing its PID", () => {
  const cliPid = Number(process.env.N2C_OFFLINE_CONFIG_PID), executorPid = Number(process.env.N2C_OFFLINE_CONFIG_PPID);
  expect(process.pid).not.toBe(cliPid); expect(process.ppid).toBe(cliPid);
  expect(assertCorrectionWorker({ execution: "offline", pid: executorPid }, { pid: cliPid }, "offline").workerPid).toBe(process.pid);
});
test("production draft/apply/repeated-apply creates one revision, preserves old material, remaps references and respects owner/base", async () => {
  const db = holder.db;
  await db.user.create({ data: { id: OWNER, email: "synthetic-offline@example.invalid", passwordHash: "synthetic-no-login" } });
  const project = await db.project.create({ data: { userId: OWNER, title: "Synthetic offline contract", ideaDescription: objectiveFor("consumer"), targetUsers: FIXTURES.consumer.audience } });
  const plan: ResearchPlan = { objective: "Synthetic contract objective, not a real finding", targetUsers: "Synthetic target", markets: [{ language: "zh", priority: 1 }, { language: "en", priority: 1 }], sourceIds: ["github"], hypotheses: ["h1", "h2"].map(id => ({ id, question: `Synthetic ${id}?`, importance: "core", requiresDirectFeedback: false })), tasks: [], assumptions: [] };
  const run = await db.validationRun.create({ data: { projectId: project.id, objective: objectiveFor("consumer"), engineVersion: 3, serverAdvance: false, status: "completed", currentStage: "complete", researchState: JSON.stringify({ revision: 1, inputKind: "idea", markets: plan.markets, sourceIds: plan.sourceIds, answers: {}, messages: [], questions: [], planVersion: 1, round: 1, noProgressRounds: 0, lastEvidenceCount: 2, sourceStatuses: [] }) } });
  await db.researchPlan.create({ data: { runId: run.id, revision: 1, version: 1, data: JSON.stringify(plan), approvedAt: new Date() } });
  const evidence = [];
  for (const h of plan.hypotheses) { const data = { sourceId: "github", url: `https://github.com/synthetic/offline/issues/${h.id === "h1" ? 1 : 2}`, externalId: h.id, text: `Synthetic original ${h.id}`, kind: "discussion", language: "en", retrievedAt: new Date().toISOString(), method: "synthetic_offline_fixture", completeness: "full", metadata: {} }; evidence.push(await db.researchEvidence.create({ data: { runId: run.id, revision: 1, sourceId: "github", kind: "discussion", url: data.url, dedupeKey: h.id, contentHash: h.id, independentKey: data.url, data: JSON.stringify(data), hypothesisIds: JSON.stringify([h.id]) } })); }
  const evaluation: ResearchEvaluation = { hypotheses: evidence.map((e, i) => ({ hypothesisId: `h${i + 1}`, status: "insufficient", supportingEvidenceIds: [], opposingEvidenceIds: [], rationale: `Synthetic context [evidence:${e.id}]`, gaps: [], contextCitations: [{ evidenceId: e.id, quote: JSON.parse(e.data).text }] })), sufficiency: "insufficient", opportunity: "uncertain", summary: "Synthetic only", marketFindings: [], conflicts: [], unknowns: [], nextActions: [], needsUserEvidence: true, suggestedTasks: [] };
  await db.researchEvaluation.create({ data: { runId: run.id, revision: 1, round: 1, data: JSON.stringify(evaluation), newEvidenceCount: 2 } });
  const snapshot = await db.researchSnapshot.create({ data: { runId: run.id, revision: 1, plan: JSON.stringify(plan), evidence: JSON.stringify(evidence), evaluation: JSON.stringify(evaluation), report: "SYNTHETIC original report", artifacts: JSON.stringify({ report: "SYNTHETIC original report", actionPlan: "Synthetic action" }), approvedAt: new Date() } });
  const base = inspectCompletedDatabase(database, "consumer"); expect(base.snapshotId).toBe(snapshot.id);
  const draftCommand = { action: "draftCorrections", expectedRevision: 1, idempotencyKey: "synthetic-draft-key", items: [{ kind: "marketing", hypothesisId: "h1", evidenceId: evidence[0].id, reason: "Synthetic exclusion contract, not a real reviewer finding" }] };
  await expect(mutateResearchInsights("wrong-owner", run.id, draftCommand, project.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(mutateResearchInsights(OWNER, run.id, { ...draftCommand, expectedRevision: 99 }, project.id)).rejects.toMatchObject({ code: "REVISION_CONFLICT" });
  const draft = await mutateResearchInsights(OWNER, run.id, draftCommand, project.id), applyCommand = { action: "applyCorrections", expectedRevision: 1, idempotencyKey: "synthetic-apply-key", draftId: draft.result.draftId };
  const applied = await mutateResearchInsights(OWNER, run.id, applyCommand, project.id); expect(applied.result.revision).toBe(2);
  const countBefore = await db.researchRevisionV3.count(), evidenceBefore = await db.researchEvidence.count();
  const replay = await mutateResearchInsights(OWNER, run.id, applyCommand, project.id); expect(replay.result).toEqual(applied.result); expect(await db.researchRevisionV3.count()).toBe(countBefore); expect(await db.researchEvidence.count()).toBe(evidenceBefore);
  await expect(mutateResearchInsights(OWNER, run.id, { ...applyCommand, draftId: "different" }, project.id)).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  const oldRows = Object.fromEntries(await Promise.all(HISTORY_TABLES.map(async table => [table, await db.$queryRawUnsafe(`SELECT * FROM "${table}" WHERE runId=? AND revision<=1 ORDER BY id`, run.id)])));
  expect(() => assertHistoryPreserved(base.history, preservedHistory(oldRows))).not.toThrow();
  const newEvidence = await db.researchEvidence.findMany({ where: { runId: run.id, revision: 2 } }), mapping = evidenceMapping(base.evidence, newEvidence);
  expect(mapping).toHaveLength(2); const excluded = newEvidence.find(e => e.dedupeKey === "h1")!; expect(JSON.parse(excluded.data).metadata.excluded).toBe(true); expect(JSON.parse(evidence[0].data).metadata.excluded).toBeUndefined();
  const head = await db.validationRun.findUniqueOrThrow({ where: { id: run.id } }), state = JSON.parse(head.researchState); expect(state.dirtyHypothesisIds).toEqual(["h1"]); expect(state.revision).toBe(2);
  const mappedH2 = mapping.find(m => m.fromEvidenceId === evidence[1].id)!; expect(state.baseEvaluation.hypotheses[1].contextCitations[0].evidenceId).toBe(mappedH2.toEvidenceId); expect(state.baseEvaluation.hypotheses[1].rationale).toContain(`[evidence:${mappedH2.toEvidenceId}]`);
  expect((await db.researchSnapshot.findUniqueOrThrow({ where: { id: snapshot.id } })).report).toBe("SYNTHETIC original report"); expect(globalThis.fetch).not.toHaveBeenCalled();
});
