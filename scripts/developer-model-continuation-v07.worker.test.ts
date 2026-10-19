/** Live worker is opt-in. Normal offline test discovery cannot call a model. */
import { describe, it, expect, vi } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import type { ResearchRunView } from "../src/lib/research/types";
import { owner, root, sha, fileHash, readDeveloperSource, readReviewInput, assertVersionedHistory, verifyDeveloperRuntime, assertSavedReviews, assertControllerSelection, protocolDiagnostics, partitionDeveloperUsage, aggregateUsage, checkFreeSpace, KIND, TIMEOUT_MS, SAVED_REVIEWS } from "./developer-model-continuation-v07.mjs";
import { VersionedReviewAudit } from "./versioned-review-audit-v07.mjs";
import { verifyAuditLedger } from "./summarize-versioned-repair-v07.mjs";
import { inspectDatabase, assertRetained, assertClientTarget, bindClientTransport, safeFailure, safeTransportEnvironment } from "./continue-benchmark-v07.mjs";
const enabled = process.env.NEED2CODE_DEVELOPER_CONTINUATION === "1";
describe.skipIf(!enabled)("developer explicit model change continuation", () => {
  it("preserves all valid flash reviews and advances only an isolated new clone", async () => {
    if (process.env.DEBUG === "true" || process.env.RESEARCH_MODEL_PRICES_JSON !== "{}" || process.env.RESEARCH_MODEL_TIMEOUT_MS !== String(TIMEOUT_MS)) throw Error("UNSAFE_DEVELOPER_ENVIRONMENT");
    const output = path.resolve(process.env.N2C_DEVELOPER_OUTPUT || "."), manifest = JSON.parse(await readFile(path.join(path.dirname(output), "manifest.json"), "utf8"));
    if (manifest.kind !== KIND || manifest.directory !== "developer-engine3" || output !== path.join(path.dirname(output), manifest.directory)) throw Error("INVALID_DEVELOPER_SCOPE");
    const sourceRoot = await verifyDeveloperRuntime(manifest);
    if (sourceRoot !== process.env.N2C_DEVELOPER_ROOT) throw Error("INVALID_DEVELOPER_SNAPSHOT");
    await readDeveloperSource(manifest.sourceHashes); await checkFreeSpace();
    const database = path.join(output, "research.db"), before = JSON.parse(await readFile(path.join(output, "original-checkpoint.json"), "utf8"));
    assertRetained(before, inspectDatabase(database), true);
    process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
    const globalState = globalThis as unknown as { prisma?: PrismaClient }, priorDb = globalState.prisma, rawFetch = globalThis.fetch;
    const started = Date.now(), diagnostics: unknown[] = [{ phase: "environment", ...safeTransportEnvironment(process.env) }], transitions: unknown[] = [], approvals: unknown[] = [];
    let db: PrismaClient | undefined, last: ResearchRunView | undefined, controller: typeof import("../src/lib/research/v3/controller") | undefined;
    let status = "initializing", failure: { code: string; httpStatus?: number } | null = null, gatewayStatus: number | undefined, guardedCalls = 0;
    let audit: VersionedReviewAudit | undefined, reviewInput: (() => import("../src/lib/research/v3/semantic-review").SemanticReviewInput) | undefined, initialValidation: unknown;
    const save = (name: string, value: unknown) => writeFile(path.join(output, name), JSON.stringify(value, null, 2) + "\n");
    const checkpoint = async (action: string) => {
      const current = inspectDatabase(database); assertVersionedHistory(before, current);
      if (audit && reviewInput) await audit.observe(reviewInput());
      const usage = partitionDeveloperUsage(before.usage, current.usage);
      const record = { audit: audit?.summary(), action, status: current.run.status, stage: current.run.stage, round: current.run.round, tasks: current.taskStatuses, counts: current.counts, savedReviewUnits: current.retainedReviews.length, elapsedMs: Date.now() - started, newUsage: aggregateUsage(usage.additional) };
      transitions.push(record);
      await save("progress.json", { caseId: "developer", kind: manifest.kind, guardedCalls, ...record, transitions });
      await save("new-usage.json", usage.additional); await save("transport-diagnostics.json", diagnostics);
    };
    globalThis.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (["api.deepseek.com", "api.openai.com", "sytokens.cn"].includes(url.hostname)) throw Object.assign(Error("Direct model HTTP forbidden"), { code: "DIRECT_MODEL_HTTP_FORBIDDEN" });
      return rawFetch(input, init);
    };
    try {
      const client = await vi.importActual<{ PrismaClient: new (options: { datasourceUrl: string }) => PrismaClient }>(path.join(root, "node_modules/@prisma/client/default.js"));
      db = new client.PrismaClient({ datasourceUrl: process.env.DATABASE_URL }); globalState.prisma = db;
      const actualDb = await vi.importActual<{ prisma: PrismaClient }>(path.join(sourceRoot, "src/lib/db.ts"));
      const databases = await actualDb.prisma.$queryRawUnsafe<Array<{ name: string; file: string }>>("PRAGMA database_list");
      expect(path.resolve(databases.find(d => d.name === "main")!.file).toLowerCase()).toBe(database.toLowerCase());
      const providerPath = path.join(sourceRoot, "src/lib/ai/provider.ts"), provider = await vi.importActual<typeof import("../src/lib/ai/provider")>(providerPath);
      const secrets = Object.entries(process.env).filter(([key, value]) => (/(API_KEY|TOKEN|SECRET|COOKIE)$/i.test(key) || key === "STACKEXCHANGE_KEY") && value && value.length >= 8).map(([, value]) => value!);
      vi.doMock(providerPath, () => ({ ...provider, getAiClient: async (userId?: string) => bindClientTransport(await provider.getAiClient(userId), manifest.target, rawFetch, (code: number) => { gatewayStatus = code; }, secrets, (event: object) => diagnostics.push({ call: guardedCalls, elapsedMs: Date.now() - started, ...event })) }));
      const model = await vi.importActual<typeof import("../src/lib/research/model")>(path.join(sourceRoot, "src/lib/research/model.ts"));
      const evidence = await vi.importActual<typeof import("../src/lib/research/evidence")>(path.join(sourceRoot, "src/lib/research/evidence.ts"));
      const semantic = await vi.importActual<typeof import("../src/lib/research/v3/semantic-review")>(path.join(sourceRoot, "src/lib/research/v3/semantic-review.ts"));
      const types = await vi.importActual<typeof import("../src/lib/research/v3/types")>(path.join(sourceRoot, "src/lib/research/v3/types.ts"));
      reviewInput = () => { const stored = readReviewInput(database); return { plan: stored.plan, claims: stored.claims, corrections: stored.corrections, evidence: evidence.readEvidence(stored.evidenceRows).filter(e => !types.isExcluded(e)) }; };
      const controllerInput = async () => {
        const row = await db!.validationRun.findUniqueOrThrow({ where: { id: manifest.runId } }), state = JSON.parse(row.researchState), scope = { runId: row.id, revision: state.revision };
        const [plan, originals, claims] = await Promise.all([
          db!.researchPlan.findFirstOrThrow({ where: scope, orderBy: { version: "desc" } }),
          db!.researchEvidence.findMany({ where: scope }),
          db!.researchClaimV3.findMany({ where: scope, orderBy: { createdAt: "asc" } }),
        ]);
        return { plan: JSON.parse(plan.data), claims: claims.map(claim => ({ ...JSON.parse(claim.data), id: claim.id })), corrections: state.corrections, evidence: evidence.readEvidence(originals).filter(e => !types.isExcluded(e)) };
      };
      const initialInput = reviewInput();
      assertControllerSelection(initialInput, await controllerInput(), semantic);
      initialValidation = assertSavedReviews(before, initialInput, semantic);
      // Every saved unit is current-valid; no ancestor fallback or content migration is needed.
      audit = new VersionedReviewAudit(path.join(output, "review-audits"), semantic, { batch: manifest.batch, caseId: "developer", sourceHashes: manifest.sourceHashes, parentTarget: manifest.parentTarget, executionTarget: manifest.target });
      const seeded = await audit.seed(initialInput, initialInput);
      if (seeded.archivedReviewUnits !== SAVED_REVIEWS || seeded.pendingInvalidations !== 0 || seeded.writeOnceAuditFiles !== SAVED_REVIEWS) throw Error("DEVELOPER_AUDIT_SEED_MISMATCH");
      await save("retained-review-validation.json", { validation: initialValidation, audit: seeded });
      controller = await vi.importActual<typeof import("../src/lib/research/v3/controller")>(path.join(sourceRoot, "src/lib/research/v3/controller.ts"));
      const guard = async (context: { userId: string; purpose: string }) => {
        if (context.userId !== owner || process.env.RESEARCH_MODEL_PRICES_JSON !== "{}" || process.env.RESEARCH_MODEL_TIMEOUT_MS !== String(TIMEOUT_MS)) throw Error("DEVELOPER_GUARD_CONTEXT");
        assertClientTarget(await provider.getAiClient(owner), manifest.target);
        if (context.purpose === "research_v3_semantic_review") try {
          const currentInput = reviewInput!(); assertControllerSelection(currentInput, await controllerInput(), semantic);
          await audit!.beforeSemanticCall(currentInput);
        }
        catch (error) { diagnostics.push({ phase: "audit_guard", failure: safeFailure(error) }); throw error; }
        gatewayStatus = undefined; guardedCalls++;
      };
      assertClientTarget(await provider.getAiClient(owner), manifest.target);
      last = await model.withResearchModelGuard(guard, () => controller!.controlResearch(manifest.runId, "resume", {}));
      assertRetained(before, inspectDatabase(database), true); await checkpoint("resume_empty_body_no_failed_tasks");
      while (last.status !== "completed") {
        if (last.status === "failed") { status = "failed_not_accepted"; failure = { code: "RESEARCH_STAGE_FAILED", ...(gatewayStatus ? { httpStatus: gatewayStatus } : {}) }; break; }
        if (["clarifying", "awaiting_plan", "paused", "cancelled"].includes(last.status)) { status = "requires_operator_input"; break; }
        if (last.status === "awaiting_approval") {
          approvals.push({ actor: "isolated_test_operator", scope: "persist report only; not quality endorsement or human acceptance", snapshotId: last.research.snapshotId });
          last = await model.withResearchModelGuard(guard, () => controller!.approveResearchConclusion(manifest.runId, { snapshotId: last!.research.snapshotId!, mode: "report", approved: true }));
        } else {
          const next = last.research.tasks.find(t => ["pending", "running"].includes(t.status));
          if (next?.nextAttemptAt && Date.parse(next.nextAttemptAt) > Date.now()) await new Promise(resolve => setTimeout(resolve, Math.min(1000, Date.parse(next.nextAttemptAt!) - Date.now())));
          last = await model.withResearchModelGuard(guard, () => controller!.advanceResearchRun(manifest.runId));
        }
        await checkpoint("foreground_advance");
      }
      if (last.status === "completed") status = "completed_pending_semantic_review";
    } catch (error) { status = "failed_not_accepted"; failure = { ...safeFailure(error), ...(gatewayStatus ? { httpStatus: gatewayStatus } : {}) }; }
    finally { try {
      if (controller) last = await controller.getResearchRun(manifest.runId).catch(() => last);
      try { await checkpoint("terminal"); } catch (error) { status = "failed_not_accepted"; failure = safeFailure(error); await save("integrity-failure.json", failure); }
      let auditClosure = null;
      try { auditClosure = audit ? await audit.close() : null; }
      catch (error) { status = "failed_not_accepted"; failure = safeFailure(error); await save("audit-closure-failure.json", failure); }
      if (!auditClosure?.integrityVerified) { status = "failed_not_accepted"; failure ||= { code: "DEVELOPER_AUDIT_NOT_CLOSED" }; }
      let parentVerified = false, runtimeVerified = false;
      try { await readDeveloperSource(manifest.sourceHashes); parentVerified = true; await verifyDeveloperRuntime(manifest); runtimeVerified = true; }
      catch (error) { status = "failed_not_accepted"; failure = safeFailure(error); }
      const finalDatabaseSha256 = await fileHash(database), current = inspectDatabase(database);
      let ledgerChecks = null;
      if (audit && auditClosure?.integrityVerified) try {
        ledgerChecks = await verifyAuditLedger(path.join(output, "review-audits"), { lineage: audit.lineage, closure: auditClosure, initialReviews: before.retainedReviews, finalReviews: current.retainedReviews, expectedSummary: audit.summary() });
      } catch (error) { status = "failed_not_accepted"; failure = safeFailure(error); await save("audit-ledger-failure.json", failure); }
      if (!ledgerChecks?.allArchiveHashesVerified || !ledgerChecks?.lineageVerified || !ledgerChecks?.activeReviewsVerified) { status = "failed_not_accepted"; failure ||= { code: "DEVELOPER_AUDIT_LEDGER_UNVERIFIED" }; }
      if (await fileHash(database) !== finalDatabaseSha256) { status = "failed_not_accepted"; failure = { code: "DEVELOPER_FINAL_DATABASE_CHANGED" }; }
      let accountingValid = true, usage = { historical: before.usage, additional: current.usage.filter((row: { id: string }) => !before.usage.some((old: { id: string }) => old.id === row.id)) };
      try { usage = partitionDeveloperUsage(before.usage, current.usage); }
      catch (error) { accountingValid = false; status = "failed_not_accepted"; failure = safeFailure(error); }
      await save("new-usage.json", usage.additional); await save("transport-diagnostics.json", diagnostics);
      const blindId = sha(`${manifest.batch}:developer:model-change`).slice(0, 12), research = last?.research;
      const storedError = db ? (await db.validationRun.findUnique({ where: { id: manifest.runId }, select: { error: true } }))?.error : null;
      const metrics = { caseId: "developer", engine: 3, kind: KIND, status, failure, protocolDiagnostics: protocolDiagnostics(storedError), stage: current.run.stage, elapsedMs: Date.now() - started, model: manifest.target.adapterModelLabel, gatewayDeclaredModel: manifest.target.gatewayDeclaredModel, parentTarget: manifest.parentTarget, sourceHashes: manifest.sourceHashes, finalDatabaseSha256, frozenSourceSha256: manifest.snapshot.sourceSha256, semanticModuleSha256: manifest.snapshot.semanticModuleSha256, sharedDependenciesNotIndependent: true, fairSameConfigurationComparison: false, timeoutMs: TIMEOUT_MS, evidenceRecords: current.counts.ResearchEvidence, initialValidation, audit: audit?.summary(), auditClosure, ledgerChecks, integrity: { parentVerified, runtimeVerified, accountingValid, additionalUsageModelsVerified: accountingValid }, newUsage: aggregateUsage(usage.additional), historicalUsage: aggregateUsage(usage.historical), historicalProvenance: "Copied original DeepSeek, gateway r5 and 341 flash r1 calls. New gpt-5.5 usage is partitioned by previously unseen IDs; cached flash reviews keep their model/time.", guardedCalls, approvals, blindId, sufficiency: research?.evaluation?.sufficiency || null, opportunity: research?.evaluation?.opportunity || null, humanReview: "not_performed", semanticCitationAccuracy: "pending_review_not_acceptance" };
      await save("metrics.json", metrics); await save("final-checkpoint.json", current);
      await save(`blind-${blindId}.json`, { blindId, caseId: "developer", objective: last?.objective, report: research?.artifacts?.report || "", evaluation: research?.evaluation || null, evidence: research?.evidence || [], scope: "Model-changed continuation with preserved historical reviews, not fair same-model comparison or human acceptance" });
      console.log("DEVELOPER_MODEL_ARM_RESULT", JSON.stringify(metrics));
    } finally { try { await db?.$disconnect(); } finally { globalState.prisma = priorDb; globalThis.fetch = rawFetch; try { await readDeveloperSource(manifest.sourceHashes); } finally { await verifyDeveloperRuntime(manifest); } } } }
    expect(status).toBe("completed_pending_semantic_review");
  });
});
