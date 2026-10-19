/** Explicit repaired source; shared installed dependencies; no model-output mocks. */
import { describe, it, expect, vi } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import type { ResearchRunView } from "../src/lib/research/types";
import { owner, root, sha, readVersionedSource, readReviewInput, assertVersionedHistory, verifyVersionedRuntime, KIND, TIMEOUT_MS } from "./versioned-repair-continuation-v07.mjs";
import { VersionedReviewAudit } from "./versioned-review-audit-v07.mjs";
import { inspectDatabase, assertRetained, assertClientTarget, bindClientTransport, safeFailure, safeTransportEnvironment } from "./continue-benchmark-v07.mjs";
const enabled = process.env.NEED2CODE_VERSIONED_CONTINUATION === "1";
describe.skipIf(!enabled)("versioned repaired runtime isolated continuation", () => {
  it("versions every audit and resumes one logical step at a time", async () => {
    if (process.env.DEBUG === "true" || process.env.RESEARCH_MODEL_PRICES_JSON !== "{}" || process.env.RESEARCH_MODEL_TIMEOUT_MS !== String(TIMEOUT_MS)) throw Error("UNSAFE_REPAIR_ENVIRONMENT");
    const output = path.resolve(process.env.N2C_VERSIONED_OUTPUT || "."), manifest = JSON.parse(await readFile(path.join(path.dirname(output), "manifest.json"), "utf8"));
    const sourceRoot = await verifyVersionedRuntime(manifest);
    const arm = manifest.arms.find((a: { directory: string }) => path.join(path.dirname(output), a.directory) === output);
    if (!arm || sourceRoot !== process.env.N2C_VERSIONED_ROOT || manifest.kind !== KIND) throw Error("INVALID_REPAIR_SCOPE");
    await readVersionedSource(arm.caseId, arm.sourceHashes);
    const database = path.join(output, "research.db"), before = JSON.parse(await readFile(path.join(output, "original-checkpoint.json"), "utf8"));
    assertRetained(before, inspectDatabase(database), true);
    process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
    const globalState = globalThis as unknown as { prisma?: PrismaClient }, priorDb = globalState.prisma, rawFetch = globalThis.fetch;
    const started = Date.now(), diagnostics: unknown[] = [{ phase: "environment", ...safeTransportEnvironment(process.env) }], transitions: unknown[] = [], approvals: unknown[] = [];
    const oldIds = new Set(before.usage.map((u: { id: string }) => u.id));
    let db: PrismaClient | undefined, last: ResearchRunView | undefined, controller: typeof import("../src/lib/research/v3/controller") | undefined;
    let status = "initializing", failure: { code: string; httpStatus?: number } | null = null, gatewayStatus: number | undefined, guardedCalls = 0;
    let audit: VersionedReviewAudit | undefined, reviewInput: (() => any) | undefined;
    const save = (name: string, value: unknown) => writeFile(path.join(output, name), JSON.stringify(value, null, 2) + "\n");
    const aggregate = (rows: Array<{ model: string; inputTokens: number; outputTokens: number; totalTokens: number; durationMs: number; estimatedCostUsd: number | null }>) => ({ calls: rows.length, modelCalls: rows.filter(r => !r.model.startsWith("source/")).length, toolCalls: rows.filter(r => r.model.startsWith("source/")).length, inputTokens: rows.reduce((s, r) => s + r.inputTokens, 0), outputTokens: rows.reduce((s, r) => s + r.outputTokens, 0), totalTokens: rows.reduce((s, r) => s + r.totalTokens, 0), durationMs: rows.reduce((s, r) => s + r.durationMs, 0), estimatedCostUsd: null, unpricedCalls: rows.filter(r => r.estimatedCostUsd === null).length });
    const checkpoint = async (action: string) => {
      const current = inspectDatabase(database); assertVersionedHistory(before, current);
      if (audit && reviewInput) await audit.observe(reviewInput());
      const newUsage = current.usage.filter((u: { id: string }) => !oldIds.has(u.id));
      const record = { audit: audit?.summary(), action, status: current.run.status, stage: current.run.stage, round: current.run.round, tasks: current.taskStatuses, counts: current.counts, savedReviewUnits: current.retainedReviews.length, elapsedMs: Date.now() - started, newUsage: aggregate(newUsage) };
      transitions.push(record); await save("progress.json", { caseId: arm.caseId, kind: manifest.kind, guardedCalls, ...record, transitions }); await save("new-usage.json", newUsage); await save("transport-diagnostics.json", diagnostics);
    };
    // Model HTTP must go through the bound SDK transport and its outbound guards.
    globalThis.fetch = async (input, init) => { const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url); if (["api.deepseek.com", "api.openai.com", "sytokens.cn"].includes(url.hostname)) throw Object.assign(Error("Direct model HTTP forbidden"), { code: "DIRECT_MODEL_HTTP_FORBIDDEN" }); return rawFetch(input, init); };
    try {
      const client = await vi.importActual<{ PrismaClient: new (options: { datasourceUrl: string }) => PrismaClient }>(path.join(root, "node_modules/@prisma/client/default.js"));
      db = new client.PrismaClient({ datasourceUrl: process.env.DATABASE_URL }); globalState.prisma = db;
      const actualDb = await vi.importActual<{ prisma: PrismaClient }>(path.join(sourceRoot, "src/lib/db.ts"));
      const databases = await actualDb.prisma.$queryRawUnsafe<Array<{ name: string; file: string }>>("PRAGMA database_list"); expect(path.resolve(databases.find(d => d.name === "main")!.file).toLowerCase()).toBe(database.toLowerCase());
      const providerPath = path.join(sourceRoot, "src/lib/ai/provider.ts"), provider = await vi.importActual<typeof import("../src/lib/ai/provider")>(providerPath);
      const secrets = Object.entries(process.env).filter(([key, value]) => (/(API_KEY|TOKEN|SECRET|COOKIE)$/i.test(key) || key === "STACKEXCHANGE_KEY") && value && value.length >= 8).map(([, value]) => value!);
      vi.doMock(providerPath, () => ({ ...provider, getAiClient: async (userId?: string) => bindClientTransport(await provider.getAiClient(userId), manifest.target, rawFetch, (code: number) => { gatewayStatus = code; }, secrets, (event: object) => diagnostics.push({ call: guardedCalls, elapsedMs: Date.now() - started, ...event })) }));
      const model = await vi.importActual<typeof import("../src/lib/research/model")>(path.join(sourceRoot, "src/lib/research/model.ts"));
      const evidence = await vi.importActual<typeof import("../src/lib/research/evidence")>(path.join(sourceRoot, "src/lib/research/evidence.ts"));
      const semantic = await vi.importActual<typeof import("../src/lib/research/v3/semantic-review")>(path.join(sourceRoot, "src/lib/research/v3/semantic-review.ts"));
      reviewInput = () => { const stored = readReviewInput(database); return { ...stored, evidence: evidence.readEvidence(stored.evidenceRows) }; };
      const ancestorStored = readReviewInput(arm.ancestorDatabase);
      audit = new VersionedReviewAudit(path.join(output, "review-audits"), semantic, { batch: manifest.batch, caseId: arm.caseId, sourceHashes: arm.sourceHashes });
      await save("retained-review-validation.json", await audit.seed({ ...ancestorStored, evidence: evidence.readEvidence(ancestorStored.evidenceRows) }, reviewInput()));
      controller = await vi.importActual<typeof import("../src/lib/research/v3/controller")>(path.join(sourceRoot, "src/lib/research/v3/controller.ts"));
      const guard = async (context: { userId: string; purpose: string }) => {
        if (context.userId !== owner || process.env.RESEARCH_MODEL_PRICES_JSON !== "{}" || process.env.RESEARCH_MODEL_TIMEOUT_MS !== String(manifest.timeoutMs)) throw Error("REPAIR_GUARD_CONTEXT");
        assertClientTarget(await provider.getAiClient(owner), manifest.target);
        if (context.purpose === "research_v3_semantic_review") try { await audit!.beforeSemanticCall(reviewInput!()); } catch (error) { diagnostics.push({phase:"audit_guard",failure:safeFailure(error)}); throw error; }
        gatewayStatus = undefined; guardedCalls++;
      };
      assertClientTarget(await provider.getAiClient(owner), manifest.target);
      last = await model.withResearchModelGuard(guard, () => controller!.controlResearch(arm.runId, "resume", {}));
      assertRetained(before, inspectDatabase(database), true); await checkpoint("resume_empty_body_no_failed_tasks");
      while (last.status !== "completed") {
        if (last.status === "failed") { status = "failed_not_accepted"; failure = { code: "RESEARCH_STAGE_FAILED", ...(gatewayStatus ? { httpStatus: gatewayStatus } : {}) }; break; }
        if (["clarifying", "awaiting_plan", "paused", "cancelled"].includes(last.status)) { status = "requires_operator_input"; break; }
        if (last.status === "awaiting_approval") {
          approvals.push({ actor: "isolated_test_operator", scope: "persist report only; not quality endorsement", snapshotId: last.research.snapshotId });
          last = await model.withResearchModelGuard(guard, () => controller!.approveResearchConclusion(arm.runId, { snapshotId: last!.research.snapshotId!, mode: "report", approved: true }));
        } else {
          const next = last.research.tasks.find(t => ["pending", "running"].includes(t.status));
          if (next?.nextAttemptAt && Date.parse(next.nextAttemptAt) > Date.now()) await new Promise(resolve => setTimeout(resolve, Math.min(1000, Date.parse(next.nextAttemptAt!) - Date.now())));
          last = await model.withResearchModelGuard(guard, () => controller!.advanceResearchRun(arm.runId));
        }
        await checkpoint("foreground_advance");
      }
      if (last.status === "completed") status = "completed_pending_semantic_review";
    } catch (error) { status = "failed_not_accepted"; failure = { ...safeFailure(error), ...(gatewayStatus ? { httpStatus: gatewayStatus } : {}) }; }
    finally { try {
      if (controller) last = await controller.getResearchRun(arm.runId).catch(() => last);
      try { await checkpoint("terminal"); } catch (error) { status = "failed_not_accepted"; failure = safeFailure(error); await save("integrity-failure.json", failure); }
      const current = inspectDatabase(database), newUsage = current.usage.filter((u: { id: string }) => !oldIds.has(u.id));
      await save("new-usage.json", newUsage); await save("transport-diagnostics.json", diagnostics);
      const auditClosure = audit ? await audit.close() : null;
      if (auditClosure && !auditClosure.integrityVerified) { status = "failed_not_accepted"; failure = {code:"REVIEW_ARCHIVE_CHANGED"}; }
      const blindId = sha(`${manifest.batch}:${arm.caseId}:repaired-runtime`).slice(0, 12), research = last?.research;
      const metrics = { auditClosure, audit: audit?.summary(), timeoutMs: manifest.timeoutMs, caseId: arm.caseId, engine: 3, kind: manifest.kind, status, failure, stage: current.run.stage, elapsedMs: Date.now() - started, model: manifest.target.adapterModelLabel, gatewayDeclaredModel: manifest.target.gatewayDeclaredModel, frozenSourceSha256: manifest.sourceSha256, semanticModuleSha256: manifest.semanticModuleSha256, sharedDependenciesNotIndependent: true, evidenceRecords: research?.evidence.length || 0, newUsage: aggregate(newUsage), historicalUsage: aggregate(before.usage), historicalProvenance: "Copied original DeepSeek, provider-continuation r5, and provider-repair r1 calls; new usage only by previously unseen IDs", guardedCalls, approvals, blindId, sufficiency: research?.evaluation?.sufficiency || null, opportunity: research?.evaluation?.opportunity || null, humanReview: "not_performed", semanticCitationAccuracy: "pending_review_not_acceptance" };
      await save("metrics.json", metrics); await save("final-checkpoint.json", current);
      await save(`blind-${blindId}.json`, { blindId, caseId: arm.caseId, objective: last?.objective, report: research?.artifacts?.report || "", evaluation: research?.evaluation || null, evidence: research?.evidence || [], scope: "Repaired runtime continuation; shared dependencies and mixed historical provider provenance. Not a fair same-configuration comparison or human quality acceptance." });
      console.log("VERSIONED_REPAIR_ARM_RESULT", JSON.stringify(metrics));
    } finally { try { await db?.$disconnect(); } finally { globalState.prisma = priorDb; globalThis.fetch = rawFetch; try { await readVersionedSource(arm.caseId, arm.sourceHashes); } finally { await verifyVersionedRuntime(manifest); } } }
    }
    expect(status).toBe("completed_pending_semantic_review");
  });
});
