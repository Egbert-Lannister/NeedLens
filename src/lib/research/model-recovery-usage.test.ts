/** Isolated real SQLite; no model/server/network calls or production data. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
const h = vi.hoisted(() => ({ db: null as unknown as PrismaClient }));
vi.mock("@/lib/db", () => ({ get prisma() { return h.db; } }));
import { getResearchRun } from "./v3/controller";
import { readRecoveryUsage } from "./model-recovery-usage";
import { MODEL_RECOVERY_PROTOCOL, beginPersistentModelAttempt, finishPersistentModelAttempt, nextPersistentModelCall, registerSourceTransitionUnknown, researchLogicalTaskKey, withResearchModelRecovery, type ModelRecoveryContext, type SourceTransitionPredecessor } from "./model-recovery";

const folder = mkdtempSync(path.join(process.cwd(), "prisma/backups/verification/recovery-usage-"));
const usage = { purpose: "test", model: "synthetic", inputTokens: 2, outputTokens: 3, totalTokens: 5, durationMs: 1, estimatedCostUsd: .001, status: "success" as const, createdAt: new Date().toISOString() };
const target = { endpoint: "https://synthetic.invalid/v1", model: "synthetic" }, digest = "a".repeat(64);
beforeAll(() => {
  const setup = new DatabaseSync(path.join(folder, "synthetic.db"));
  try { const root = path.join(process.cwd(), "prisma/migrations"); for (const entry of readdirSync(root, { withFileTypes: true }).filter(x => x.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) setup.exec(readFileSync(path.join(root, entry.name, "migration.sql"), "utf8")); }
  finally { setup.close(); }
  h.db = new PrismaClient({ datasourceUrl: `file:${path.join(folder, "synthetic.db").replaceAll("\\", "/")}` });
}, 120000);
afterAll(async () => { await h.db?.$disconnect(); });
async function fixture(enabled = true) {
  const user = await h.db.user.create({ data: { email: `usage-${crypto.randomUUID()}@example.invalid`, passwordHash: "synthetic-only" } });
  const project = await h.db.project.create({ data: { userId: user.id, title: "Synthetic usage", ideaDescription: "Synthetic engineering test" } });
  const state = { revision: 1, inputKind: "idea", markets: [], sourceIds: [], answers: {}, messages: [], questions: [], planVersion: 0, round: 0, noProgressRounds: 0, lastEvidenceCount: 0, stopReason: null, sourceStatuses: [], ...(enabled ? { modelRecoveryPolicy: MODEL_RECOVERY_PROTOCOL } : {}) };
  const run = await h.db.validationRun.create({ data: { projectId: project.id, objective: "Synthetic", engineVersion: 3, status: "running", currentStage: "analyzing", serverAdvance: false, leaseToken: "lease-a", leaseUntil: new Date(Date.now() + 600000), researchState: JSON.stringify(state) } });
  const context: ModelRecoveryContext = { ownerId: user.id, runId: run.id, revision: 1, leaseToken: "lease-a", logicalTaskKey: researchLogicalTaskKey("test", "known"), allowedUnknownAttemptIds: [] };
  return { user, project, run, context };
}
async function call(context: ModelRecoveryContext, task: string) { return withResearchModelRecovery({ ...context, logicalTaskKey: researchLogicalTaskKey("test", task) }, async () => nextPersistentModelCall(context.ownerId, "test")!); }
const predecessor = (): SourceTransitionPredecessor => ({ protocol: "reviewed-source-transition-v2", sourceManifestSha256: "1".repeat(64), sourceExecution: "synthetic-old", sourceRequestSha256: "2".repeat(64), sourceCodeSha256: "3".repeat(64), targetCodeSha256: "4".repeat(64), sourceCallNumber: 2, priorPhysicalAttempts: 2, lastObservedAt: new Date(0).toISOString(), sourceTaskKeys: ["old"], successorTaskKeys: ["old"], mappingSha256: "5".repeat(64) });

describe("recovery accounting read model (real SQLite)", () => {
  it("shows known usage plus outstanding reservations without double-counting responses, discarded responses or inherited retry", async () => {
    const f = await fixture(), knownCall = await call(f.context, "known"), ticket = await beginPersistentModelAttempt(knownCall, digest, target);
    const response = { content: "synthetic response body must not be in usage".repeat(1000), finishReason: "stop", usage: null };
    await finishPersistentModelAttempt(ticket, { response, retryable: false }, usage);
    await beginPersistentModelAttempt(await call(f.context, "pending"), digest, target);
    const inheritedCall = await call(f.context, "inherited");
    const p=predecessor(),{sourceManifestSha256,sourceExecution,sourceRequestSha256,sourceCodeSha256,targetCodeSha256,sourceCallNumber}=p;
    const initialState=JSON.parse(f.run.researchState);
    await h.db.validationRun.update({where:{id:f.run.id},data:{researchState:JSON.stringify({...initialState,inflightWork:{protocol:"exact-inflight-work-v1",ownerId:f.user.id,runId:f.run.id,revision:1,kind:"analysis",taskKeys:p.sourceTaskKeys,source:{sourceManifestSha256,sourceExecution,sourceRequestSha256,sourceCodeSha256,targetCodeSha256,sourceCallNumber},contextSha256:"f".repeat(64),registeredAt:new Date(0).toISOString(),status:"registered"}})}});
    await h.db.$transaction(tx => registerSourceTransitionUnknown(tx, inheritedCall, { requestSha256: digest, target, predecessor:p }));
    // Accounting fixture after the inherited business unit was committed:
    // preserve all attempt rows, while the scheduling registration has cleared.
    // Actual transactional business clearing is tested by the controller probe.
    await h.db.validationRun.update({where:{id:f.run.id},data:{researchState:JSON.stringify(initialState)}});
    // The prior known retry has already been accounted. Importing its slot is
    // not a new call. The final old unknown is kept distinct from that retry.
    const { createdAt: _, ...storedUsage } = usage;
    await h.db.researchUsage.create({ data: { ...storedUsage, runId: f.run.id, revision: 1, estimatedCostUsd: .002 } });
    await h.db.researchUsage.create({ data: { ...storedUsage, runId: f.run.id, revision: 1, model: "source/web", estimatedCostUsd: .004 } });
    const discarded = await beginPersistentModelAttempt(await call(f.context, "discarded"), digest, target);
    await expect(finishPersistentModelAttempt(discarded, { response, retryable: false }, { ...usage, estimatedCostUsd: .003 }, async () => { throw Error("SYNTHETIC_REVOKED"); })).rejects.toThrow("SYNTHETIC_REVOKED");
    const bodyQuery = vi.spyOn(h.db.researchMemoryOperation, "findMany");
    const before = (await getResearchRun(f.run.id)).research.usage;
    expect(bodyQuery).not.toHaveBeenCalled(); bodyQuery.mockRestore();
    expect(before).toMatchObject({ calls: 6, modelCalls: 5, toolCalls: 1, recordedCalls: 4, actualCallsLowerBound: 4, actualModelCallsLowerBound: 3, unknownOutcomeModelCalls: 2, callCountAvailability: "unknown", totalTokens: 20, durationMs: 4, estimatedCostUsd: null, unpricedCalls: 2, modelAttemptLedger: { protocol: MODEL_RECOVERY_PROTOCOL, startedAttempts: 1, inheritedUnknownAttempts: 1, unsettledAttempts: 2 } });
    expect(before.knownCostUsd).toBeCloseTo(.010);
    expect(JSON.stringify(before)).not.toContain("synthetic response body");
    // Real completed-call replay commits no second usage row or attempt.
    const replay = await beginPersistentModelAttempt(knownCall, digest, target);
    expect(replay?.replay).toEqual(response);
    await finishPersistentModelAttempt(replay, { retryable: false, response }, usage);
    const after = (await getResearchRun(f.run.id)).research.usage;
    expect({ ...after, elapsedMs: 0 }).toEqual({ ...before, elapsedMs: 0 });
    expect(await h.db.researchUsage.count({ where: { runId: f.run.id } })).toBe(4);
  });
  it("leaves unmarked archived runs on the original usage-only path", async () => {
    const f = await fixture(false);
    await beginPersistentModelAttempt(await call(f.context, "pending"), digest, target);
    const value = (await getResearchRun(f.run.id)).research.usage;
    expect(value).toMatchObject({ calls: 0, modelCalls: 0, estimatedCostUsd: 0, unpricedCalls: 0 });
    expect(value).not.toHaveProperty("modelAttemptLedger"); expect(value).not.toHaveProperty("actualCallsLowerBound");
  });
  it("scopes lightweight aggregation to exact owner and run, including all revisions", async () => {
    const a = await fixture(), b = await fixture();
    await beginPersistentModelAttempt(await call(a.context, "pending"), digest, target);
    const other = await beginPersistentModelAttempt(await call(b.context, "pending"), digest, target);
    // Different owner's row with the same scope must not enter the aggregate.
    const source = await h.db.researchMemoryOperation.findUniqueOrThrow({ where: { id: other!.id } });
    await h.db.researchMemoryOperation.create({ data: { userId: b.user.id, scope: `research-model:v1:${a.run.id}:1:foreign:0`, key: "1", requestHash: digest, result: "not JSON (out of owner scope)" } });
    expect(source.result).toContain(b.run.id);
    expect((await readRecoveryUsage(h.db, a.user.id, a.run.id)).ledger.unsettledAttempts).toBe(1);
    await expect(readRecoveryUsage(h.db, b.user.id, a.run.id)).rejects.toThrow("MODEL_RECOVERY_USAGE_OWNER");
    await expect(readRecoveryUsage(h.db, "' OR 1=1 --", a.run.id)).rejects.toThrow("MODEL_RECOVERY_USAGE_OWNER");
    await h.db.validationRun.update({ where: { id: a.run.id }, data: { researchState: JSON.stringify({ revision: 2 }) } });
    await beginPersistentModelAttempt(await call({ ...a.context, revision: 2 }, "pending-2"), digest, target);
    expect((await readRecoveryUsage(h.db, a.user.id, a.run.id)).ledger.unsettledAttempts).toBe(2);
  });
  it("does not silently treat a malformed outstanding row as zero usage", async () => {
    const f = await fixture(), ticket = await beginPersistentModelAttempt(await call(f.context, "pending"), digest, target);
    await h.db.researchMemoryOperation.update({ where: { id: ticket!.id }, data: { result: "not JSON" } });
    await expect(readRecoveryUsage(h.db, f.user.id, f.run.id)).rejects.toThrow("MODEL_RECOVERY_USAGE_CORRUPT_LEDGER");
  });
  it("reports a known empty ledger without inventing unknown charges", async () => {
    const f = await fixture(), value = (await getResearchRun(f.run.id)).research.usage;
    expect(value).toMatchObject({ calls: 0, actualCallsLowerBound: 0, unknownOutcomeModelCalls: 0, callCountAvailability: "recorded", unpricedCalls: 0, estimatedCostUsd: 0 });
  });
});
