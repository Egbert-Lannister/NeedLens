/** Opt-in foreground recovery, against the unchanged r4 runtime and a fresh isolated DB. */
import { describe, it, expect, vi } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import type { ResearchRunView } from "../src/lib/research/types";
import { FROZEN_ROOT, FROZEN_SHA, owner, sha, sourceDigest, inspectDatabase, assertRetained, assertClientTarget, bindClientTransport, verifyOriginal, safeFailure, safeTransportEnvironment } from "./continue-benchmark-v07.mjs";

const enabled = process.env.NEED2CODE_PROVIDER_CONTINUATION === "1";
describe.skipIf(!enabled)("explicit provider-changed continuation", () => {
  it("resumes the saved logical stage without retry_failed", async () => {
    if (process.env.DEBUG === "true") throw Error("SDK_DEBUG_LOGGING_FORBIDDEN");
    const output = path.resolve(process.env.N2C_CONTINUATION_OUTPUT || ".");
    const manifest = JSON.parse(await readFile(path.join(path.dirname(output), "manifest.json"), "utf8"));
    const arm = manifest.arms.find((a: { directory: string }) => path.join(path.dirname(output), a.directory) === output);
    if (!arm || manifest.kind !== "provider_changed_continuation" || process.env.N2C_CONTINUATION_ROOT !== FROZEN_ROOT || await sourceDigest(FROZEN_ROOT) !== FROZEN_SHA) throw Error("INVALID_CONTINUATION_SCOPE");
    const database = path.join(output, "research.db");
    const before = JSON.parse(await readFile(path.join(output, "original-checkpoint.json"), "utf8"));
    assertRetained(before, inspectDatabase(database), true);
    await verifyOriginal(arm.caseId);
    process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
    const state = globalThis as unknown as { prisma?: PrismaClient }, previous = state.prisma;
    const started = Date.now(), transitions: unknown[] = [], approvals: unknown[] = [], transportDiagnostics: unknown[] = [{ phase: "environment", ...safeTransportEnvironment(process.env) }];
    let db: PrismaClient | undefined, last: ResearchRunView | undefined, controller: typeof import("../src/lib/research/v3/controller") | undefined;
    let status = "initializing", failure: { code: string; httpStatus?: number } | null = null, gatewayStatus: number | undefined, guardedCalls = 0;
    const oldFetch = globalThis.fetch;
    // Additional default-endpoint prohibition for non-SDK fetch users.
    globalThis.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (["api.deepseek.com", "api.openai.com"].includes(url.hostname)) throw Object.assign(Error("Forbidden model endpoint"), { code: "OLD_MODEL_ENDPOINT_FORBIDDEN" });
      if (url.hostname === "sytokens.cn") {
        if (!url.href.startsWith(`${manifest.target.endpoint}/`) || url.username || url.password || url.search || url.hash) throw Object.assign(Error("Unexpected gateway request"), { code: "GATEWAY_URL_MISMATCH" });
        const payload = typeof init?.body === "string" ? JSON.parse(init.body) : null;
        if (payload?.model !== manifest.target.gatewayDeclaredModel) throw Object.assign(Error("Unexpected gateway model"), { code: "GATEWAY_MODEL_MISMATCH" });
        let response: Response;
        try { response = await oldFetch(input, init); } catch { throw Object.assign(Error("Gateway network failure"), { name: "APIConnectionError", code: "GATEWAY_NETWORK_ERROR" }); }
        if (!response.ok) {
          gatewayStatus = response.status;
          await response.body?.cancel();
          return new Response(JSON.stringify({ error: { message: "Gateway request failed; raw response omitted", code: "GATEWAY_HTTP_ERROR" } }), { status: response.status, headers: { "content-type": "application/json" } });
        }
        return response;
      }
      return oldFetch(input, init);
    };
    const save = async (name: string, value: unknown) => writeFile(path.join(output, name), JSON.stringify(value, null, 2) + "\n");
    const aggregate = (rows: Array<{ model: string; inputTokens: number; outputTokens: number; totalTokens: number; durationMs: number; estimatedCostUsd: number | null }>) => ({ calls: rows.length, modelCalls: rows.filter(r => !r.model.startsWith("source/")).length, toolCalls: rows.filter(r => r.model.startsWith("source/")).length, inputTokens: rows.reduce((n, r) => n + r.inputTokens, 0), outputTokens: rows.reduce((n, r) => n + r.outputTokens, 0), totalTokens: rows.reduce((n, r) => n + r.totalTokens, 0), durationMs: rows.reduce((n, r) => n + r.durationMs, 0), estimatedCostUsd: null, unpricedCalls: rows.filter(r => r.estimatedCostUsd === null).length });
    const historicalIds = new Set(before.usage.map((r: { id: string }) => r.id));
    const checkpoint = async (action: string) => {
      const current = inspectDatabase(database);
      assertRetained(before, current);
      const newUsage = current.usage.filter((u: { id: string }) => !historicalIds.has(u.id));
      const counts = { stage: current.run.stage, status: current.run.status, round: current.run.round, tasks: current.taskStatuses, evidence: current.counts.ResearchEvidence, processedBodyChunks: current.counts.ResearchProcessedEvidenceV3, claims: current.counts.ResearchClaimV3, savedReviewedUnits: current.retainedReviews.length };
      transitions.push({ action, ...counts, elapsedMs: Date.now() - started, newUsage: aggregate(newUsage) });
      await save("progress.json", { caseId: arm.caseId, kind: manifest.kind, guardedCalls, ...counts, newUsage: aggregate(newUsage), transitions });
      await save("new-usage.json", newUsage);
      await save("transport-diagnostics.json", transportDiagnostics);
    };
    try {
      const module = await vi.importActual<{ PrismaClient: new (options: { datasourceUrl: string }) => PrismaClient }>(path.join(FROZEN_ROOT, "node_modules/@prisma/client/default.js"));
      db = new module.PrismaClient({ datasourceUrl: process.env.DATABASE_URL }); state.prisma = db;
      const actualDb = await vi.importActual<{ prisma: PrismaClient }>(path.join(FROZEN_ROOT, "src/lib/db.ts"));
      const targets = await actualDb.prisma.$queryRawUnsafe<Array<{ name: string; file: string }>>("PRAGMA database_list");
      expect(path.resolve(targets.find(t => t.name === "main")!.file).toLowerCase()).toBe(database.toLowerCase());
      const providerPath = path.join(FROZEN_ROOT, "src/lib/ai/provider.ts");
      const provider = await vi.importActual<typeof import("../src/lib/ai/provider")>(providerPath);
      const outboundSecrets = Object.entries(process.env).filter(([key, value]) => (/(API_KEY|TOKEN|SECRET|COOKIE)$/i.test(key) || key === "STACKEXCHANGE_KEY") && value && value.length >= 8).map(([, value]) => value!);
      // Wrap the actual provider and actual SDK transport. No model/source outputs are mocked.
      vi.doMock(providerPath, () => ({ ...provider, getAiClient: async (userId?: string) => bindClientTransport(await provider.getAiClient(userId), manifest.target, oldFetch, (code: number) => { gatewayStatus = code; }, outboundSecrets, (event: object) => { transportDiagnostics.push({ guardedCall: guardedCalls, elapsedMs: Date.now() - started, ...event }); }) }));
      const model = await vi.importActual<typeof import("../src/lib/research/model")>(path.join(FROZEN_ROOT, "src/lib/research/model.ts"));
      controller = await vi.importActual<typeof import("../src/lib/research/v3/controller")>(path.join(FROZEN_ROOT, "src/lib/research/v3/controller.ts"));
      const guard = async (context: { userId: string }) => {
        if (context.userId !== owner || process.env.RESEARCH_MODEL_PRICES_JSON !== "{}") throw Object.assign(Error("Guard context mismatch"), { code: "CONTINUATION_GUARD_CONTEXT" });
        assertClientTarget(await provider.getAiClient(owner), manifest.target);
        gatewayStatus = undefined;
        guardedCalls++;
      };
      await guard({ userId: owner });
      last = await controller.getResearchRun(arm.runId);
      if (last.status !== "failed" || last.current_stage !== arm.stage) throw Error("CLONE_CHECKPOINT_CHANGED");
      last = await model.withResearchModelGuard(guard, () => controller!.controlResearch(arm.runId, "resume", {}));
      assertRetained(before, inspectDatabase(database), true);
      await checkpoint("resume_empty_body_no_failed_task_retry");
      while (last.status !== "completed") {
        if (last.status === "failed") { status = "failed_not_accepted"; failure = { code: "RESEARCH_STAGE_FAILED", ...(gatewayStatus ? { httpStatus: gatewayStatus } : {}) }; break; }
        if (["clarifying", "awaiting_plan", "paused", "cancelled"].includes(last.status)) { status = "requires_operator_input"; break; }
        if (last.status === "awaiting_approval") {
          approvals.push({ actor: "isolated_test_operator", scope: "persist report for review; not conclusion endorsement", snapshotId: last.research.snapshotId });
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
      await checkpoint("terminal");
      const current = inspectDatabase(database), newUsage = current.usage.filter((u: { id: string }) => !historicalIds.has(u.id));
      const evidence = last?.research.evidence || [], evaluation = last?.research.evaluation || null, report = last?.research.artifacts?.report || "";
      const blindId = sha(`${manifest.batch}:${arm.caseId}:provider_changed`).slice(0, 12);
      const metrics = { caseId: arm.caseId, engine: 3, kind: manifest.kind, status, failure, stage: current.run.stage, elapsedMs: Date.now() - started, model: manifest.target.adapterModelLabel, gatewayDeclaredModel: manifest.target.gatewayDeclaredModel, historicalModel: manifest.historicalModel, frozenSourceSha256: FROZEN_SHA, evidenceRecords: evidence.length, newUsage: aggregate(newUsage), historicalUsage: aggregate(before.usage), usageAttribution: "new usage excludes copied row IDs; historical content and reviews retain original attribution", guardedCalls, approvals, blindId, sufficiency: evaluation?.sufficiency || null, opportunity: evaluation?.opportunity || null, humanReview: "not_performed", semanticCitationAccuracy: "pending_review_not_acceptance" };
      await save("metrics.json", metrics);
      await save(`blind-${blindId}.json`, { blindId, caseId: arm.caseId, objective: last?.objective, report, evaluation, evidence, scope: "Previously collected material continued under a changed model provider; not a same-configuration benchmark. Raw evidence and previous successful reviews retained.", reviewInstructions: "Check original support/opposition, audience/market, semantic accuracy and unknowns; mechanical completion is not acceptance." });
      await save("final-checkpoint.json", current);
      console.log("CONTINUATION_ARM_RESULT", JSON.stringify(metrics));
    } finally {
      try { if (db) await db.$disconnect(); } finally { state.prisma = previous; globalThis.fetch = oldFetch; }
    }
      await verifyOriginal(arm.caseId);
      expect(await sourceDigest(FROZEN_ROOT)).toBe(FROZEN_SHA);
    }
    expect(status).toBe("completed_pending_semantic_review");
  });
});
