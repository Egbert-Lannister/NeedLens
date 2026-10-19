/** Entirely synthetic fresh SQLite fixtures. No real research cloning or model/source calls. */
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { ResearchPlan, ResearchEvaluation, EvidenceInput } from "../src/lib/research/types";
const holder = vi.hoisted(() => ({ client: null as unknown as PrismaClient, model: vi.fn(() => { throw Error("OFFLINE_MODEL_FORBIDDEN"); }) }));
vi.mock("@/lib/db", () => ({ get prisma() { return holder.client; } }));
vi.mock("../src/lib/research/model", async original => ({ ...await original<typeof import("../src/lib/research/model")>(), researchJson: holder.model }));
import { mutateResearchInsights } from "../src/lib/research/v3/revisions";
import { advanceResearchRun, controlResearch } from "../src/lib/research/v3/controller";
import { evidenceIdentity, readEvidence } from "../src/lib/research/evidence";
import { syntheticMaterial, assertSyntheticEvidence, MARKER } from "./experiment-result-contract-v07.mjs";
import { HISTORY_TABLES, preservedHistory, assertHistoryPreserved, evidenceMapping } from "./experiment-result-acceptance-v07.mjs";

const folder = mkdtempSync(path.join(tmpdir(), "n2c-experiment-offline-"));
const database = path.join(folder, "synthetic.db");
let userId: string, otherId: string, projectId: string;
const plan: ResearchPlan = { objective: "Synthetic sparse fixture, not real research", targetUsers: "Fictional people", hypotheses: ["h1", "h2"].map(id => ({ id, question: `Synthetic ${id}`, importance: "core", requiresDirectFeedback: false })), markets: [{ language: "en", priority: 1 }, { language: "zh", priority: 1 }], sourceIds: ["web"], tasks: [], assumptions: [] };
beforeAll(async () => {
  vi.stubGlobal("fetch", () => { throw Error("OFFLINE_NETWORK_FORBIDDEN"); });
  // Execute checked-in migration SQL only in this new, empty test file. No CLI,
  // dotenv loader, production database, migration-history repair or subprocess.
  const sqlite = new DatabaseSync(database);
  try { for (const name of readdirSync(path.resolve("prisma/migrations")).filter(name => /^\d/.test(name)).sort()) sqlite.exec(readFileSync(path.resolve("prisma/migrations", name, "migration.sql"), "utf8")); } finally { sqlite.close(); }
  holder.client = new PrismaClient({ datasourceUrl: `file:${database.replaceAll("\\", "/")}` });
  userId = (await holder.client.user.create({ data: { email: "synthetic-experiment-owner@example.invalid", passwordHash: "not-real" } })).id;
  otherId = (await holder.client.user.create({ data: { email: "synthetic-experiment-other@example.invalid", passwordHash: "not-real" } })).id;
  projectId = (await holder.client.project.create({ data: { userId, title: "Synthetic experiment fixture", ideaDescription: plan.objective } })).id;
});
afterAll(async () => {
  await holder.client?.$disconnect(); vi.unstubAllGlobals();
  const relative = path.relative(tmpdir(), folder); expect(relative.startsWith("n2c-experiment-offline-") && !relative.includes(path.sep)).toBe(true);
  rmSync(folder, { recursive: true, force: true });
});
const key = () => `synthetic-${randomUUID()}`;
async function rows(runId: string, revision = 1) { return Object.fromEntries(await Promise.all(HISTORY_TABLES.map(async (table: string) => [table, await holder.client.$queryRawUnsafe(`SELECT * FROM "${table}" WHERE runId=? AND revision<=? ORDER BY id`, runId, revision)]))); }
async function fixture() {
  const run = await holder.client.validationRun.create({ data: { projectId, objective: plan.objective, engineVersion: 3, serverAdvance: false, status: "completed", currentStage: "complete", researchState: JSON.stringify({ revision: 1, inputKind: "question", markets: plan.markets, sourceIds: plan.sourceIds, answers: {}, messages: [], questions: [], planVersion: 1, round: 1, noProgressRounds: 0, lastEvidenceCount: 1, stopReason: "needs_user_evidence", sourceStatuses: [] }) } });
  await holder.client.researchPlan.create({ data: { runId: run.id, revision: 1, version: 1, data: JSON.stringify(plan), approvedAt: new Date() } });
  const input: EvidenceInput = { sourceId: "web", url: `https://example.invalid/${run.id}`, text: "Synthetic public original used only in a local regression fixture.", kind: "discussion", language: "en", retrievedAt: new Date().toISOString(), method: "synthetic_fixture", completeness: "full" };
  await holder.client.researchEvidence.create({ data: { runId: run.id, revision: 1, ...evidenceIdentity(input), sourceId: input.sourceId, kind: input.kind, url: input.url, data: JSON.stringify(input), hypothesisIds: '["h1"]' } });
  const evaluation: ResearchEvaluation = { hypotheses: plan.hypotheses.map(h => ({ hypothesisId: h.id, status: "insufficient", supportingEvidenceIds: [], opposingEvidenceIds: [], citations: [], rationale: "Synthetic fixture; no real demand established.", gaps: ["Real participants needed"] })), sufficiency: "insufficient", opportunity: "uncertain", summary: "Synthetic engineering fixture, not a product verdict.", marketFindings: [], conflicts: [], unknowns: ["Payment unknown"], nextActions: ["User validation needed"], needsUserEvidence: true, suggestedTasks: [] };
  const evidence = await holder.client.researchEvidence.findMany({ where: { runId: run.id, revision: 1 } });
  const snapshot = await holder.client.researchSnapshot.create({ data: { runId: run.id, revision: 1, plan: JSON.stringify(plan), evidence: JSON.stringify(readEvidence(evidence)), evaluation: JSON.stringify(evaluation), report: "FROZEN_SYNTHETIC_OLD_REPORT", approvedAt: new Date(), artifacts: '{"report":"FROZEN_SYNTHETIC_OLD_REPORT"}' } });
  const source = { caseId: "sparse", runId: run.id, projectId, revision: 1, snapshotId: snapshot.id, plan, evidence };
  return { source, input: syntheticMaterial(source, "h1"), before: preservedHistory(await rows(run.id)), snapshot };
}
async function prepared(f: Awaited<ReturnType<typeof fixture>>) {
  const draft = { action: "saveExperiment", expectedRevision: 1, idempotencyKey: key(), expectedExperimentVersion: 0, card: f.input.cardDraft, thresholdsConfirmed: false };
  const a = await mutateResearchInsights(userId, f.source.runId, draft, projectId);
  const edit = { action: "saveExperiment", expectedRevision: 1, idempotencyKey: key(), experimentId: a.result.experimentId, expectedExperimentVersion: 1, card: f.input.cardReady, thresholdsConfirmed: true };
  const b = await mutateResearchInsights(userId, f.source.runId, edit, projectId);
  const submit = { action: "submitExperimentResult", expectedRevision: 1, idempotencyKey: key(), experimentId: a.result.experimentId, experimentVersion: 2, language: f.input.language, directObservationConfirmed: false, result: f.input.result };
  expect(a.result.version).toBe(1); expect(b.result.version).toBe(2);
  return { draft, edit, submit, experimentId: a.result.experimentId! };
}
it("production insights preserves edited versions, exact private self-report provenance, new revision and old snapshot", async () => {
  const f = await fixture(), commands = await prepared(f), applied = await mutateResearchInsights(userId, f.source.runId, commands.submit, projectId);
  expect(applied.result.revision).toBe(2); expect(applied.run.status).toBe("running"); expect(applied.run.current_stage).toBe("analyzing");
  const binding = { resultId: applied.result.resultId!, experimentId: commands.experimentId, experimentVersion: 2 };
  const synthetic = applied.run.research.evidence.find(e => e.externalId === binding.resultId)!;
  expect(assertSyntheticEvidence(synthetic, f.input, binding)).toMatchObject({ synthetic: true, private: true, verifiedPayment: false, realParticipant: false });
  expect(synthetic.text).toContain(MARKER);
  const versions = await holder.client.researchExperimentVersionV3.findMany({ where: { experimentId: commands.experimentId }, orderBy: { version: "asc" } });
  expect(versions.map(v => JSON.parse(v.data))).toEqual([f.input.cardDraft, f.input.cardReady]); expect(versions[0].thresholdsConfirmedAt).toBeNull(); expect(versions[1].thresholdsConfirmedAt).not.toBeNull();
  const result = await holder.client.researchExperimentResultV3.findUniqueOrThrow({ where: { id: binding.resultId } });
  expect(result).toMatchObject({ kind: "self_report", revision: 1, appliedRevision: 2, experimentVersion: 2 });
  expect(JSON.parse(result.data)).toMatchObject({ directObservationConfirmed: false, independentlyVerified: false, paymentVerified: false });
  expect(await holder.client.researchRevisionV3.findUniqueOrThrow({ where: { runId_revision: { runId: f.source.runId, revision: 2 } } })).toMatchObject({ kind: "experiment_result", parentRevision: 1, baseSnapshotId: f.snapshot.id, changedHypothesisIds: '["h1"]' });
  assertHistoryPreserved(f.before, preservedHistory(await rows(f.source.runId)));
  expect(await holder.client.researchSnapshot.findUniqueOrThrow({ where: { id: f.snapshot.id } })).toEqual(f.snapshot);
  expect(evidenceMapping(f.source.evidence, await holder.client.researchEvidence.findMany({ where: { runId: f.source.runId, revision: 2 } }))).toHaveLength(1);
  // Replaying every original request after revision advancement models resume;
  // neither a second card, new result nor new revision may be generated.
  const beforeReplay = preservedHistory(await rows(f.source.runId, 2));
  for (const command of [commands.draft, commands.edit, commands.submit]) await mutateResearchInsights(userId, f.source.runId, command, projectId);
  expect(preservedHistory(await rows(f.source.runId, 2))).toEqual(beforeReplay); expect(holder.model).not.toHaveBeenCalled();
});
it("real owner, revision, card version, idempotency and provenance gates reject unapproved changes without result rows", async () => {
  const f = await fixture(), commands = await prepared(f);
  for (const [actor, patch, code] of [
    [otherId, {}, "NOT_FOUND"], [userId, { expectedRevision: 2 }, "REVISION_CONFLICT"],
    [userId, { experimentVersion: 1 }, "EXPERIMENT_NOT_CONFIRMED"], [userId, { directObservationConfirmed: true }, "INVALID_PROVENANCE"],
    [userId, { region: "US" }, "SCOPE_CHANGE_REQUIRED"],
  ] as const) await expect(mutateResearchInsights(actor, f.source.runId, { ...commands.submit, ...patch }, projectId)).rejects.toMatchObject({ code });
  await expect(mutateResearchInsights(userId, f.source.runId, { ...commands.edit, card: f.input.cardDraft }, projectId)).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  expect(await holder.client.researchExperimentResultV3.count({ where: { runId: f.source.runId } })).toBe(0); expect(await holder.client.researchRevisionV3.count({ where: { runId: f.source.runId } })).toBe(0);
  assertHistoryPreserved(f.before, preservedHistory(await rows(f.source.runId))); expect(holder.model).not.toHaveBeenCalled();
});
it("formal advance sees the new synthetic material, stops on unavailable offline model, and native resume preserves lineage", async () => {
  const f = await fixture(), commands = await prepared(f); await mutateResearchInsights(userId, f.source.runId, commands.submit, projectId);
  const before = holder.model.mock.calls.length;
  const failed = await advanceResearchRun(f.source.runId);
  expect(holder.model.mock.calls.length).toBeGreaterThan(before); expect(failed.status).toBe("failed");
  expect(JSON.stringify(holder.model.mock.calls.slice(before))).toContain(MARKER);
  const resumed = await controlResearch(f.source.runId, "resume", {}); expect(resumed.status).toBe("running"); expect(resumed.research.revision).toBe(2);
  const run = await holder.client.validationRun.findUniqueOrThrow({ where: { id: f.source.runId } }); expect(run.leaseToken).toBeNull(); expect(run.leaseUntil).toBeNull();
  assertHistoryPreserved(f.before, preservedHistory(await rows(f.source.runId))); expect(await holder.client.researchSnapshot.count({ where: { runId: f.source.runId } })).toBe(1);
});
