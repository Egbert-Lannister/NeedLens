/** Opt-in real semantic-only comparison. No mocked model output, collection, evaluator or historical writes. */
/* eslint-disable @typescript-eslint/no-explicit-any -- Frozen modules are imported dynamically and bounded by source/request/database checks. */
import { describe, it, vi, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { PrismaClient } from "@prisma/client";
import { root, owner, KIND, TIMEOUT_MS, OLD_POLICY, POLICY, MODULE, TARGET, ensure, verifyPrepared, verifyArchivedFingerprints, fileHash, writeNew, summarizeUsage, validateModelRequest, treeHashes } from "./semantic-fidelity-probe-v07.mjs";
import { assertClientTarget, bindClientTransport, safeFailure } from "./continue-benchmark-v07.mjs";
const enabled = process.env.NEED2CODE_SEMANTIC_FIDELITY === "1";

describe.skipIf(!enabled)("isolated known-regression semantic policy comparison", () => {
  it("executes each registered group once and preserves every failed, repair and successful call", async () => {
    ensure(process.env.RESEARCH_MODEL_TIMEOUT_MS === String(TIMEOUT_MS) && process.env.RESEARCH_MODEL_PRICES_JSON === "{}" && process.env.DEBUG === "false", "FIDELITY_UNSAFE_WORKER_ENVIRONMENT");
    const folder = path.resolve(process.env.N2C_FIDELITY_FOLDER || "."), arm = process.env.N2C_FIDELITY_ARM!;
    ensure(["old", "new"].includes(arm), "FIDELITY_INVALID_ARM");
    const manifest = JSON.parse(await readFile(path.join(folder, "manifest.json"), "utf8")), verified = await verifyPrepared(manifest);
    const runtime = path.join(folder, "runtime", arm), output = path.join(folder, arm);
    ensure(folder === verified.folder && process.env.N2C_FIDELITY_RUNTIME === runtime, "FIDELITY_WORKER_PATH_CHANGED");
    const launch = JSON.parse(await readFile(path.join(output, "launch.json"), "utf8"));
    const exclusive = JSON.parse(await readFile(path.join(folder, "execution-exclusive.json"), "utf8"));
    ensure(launch.arm === arm && launch.inputSha256 === manifest.inputSha256 && exclusive.arms?.join() === "old,new", "FIDELITY_WORKER_NOT_LAUNCHED");
    await writeNew(path.join(output, "worker-exclusive.json"), { arm, startedAt: new Date().toISOString(), inputSha256: manifest.inputSha256 });
    const database = path.join(output, "research.db"), runId = `semantic-fidelity-${arm}`, projectId = `semantic-fidelity-project-${arm}`;
    await writeFile(database, new Uint8Array(), { flag: "wx" });
    process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
    const globals = globalThis as unknown as { prisma?: PrismaClient }, priorDb = globals.prisma, rawFetch = globalThis.fetch;
    const corpus = verified.corpus, started = Date.now(), attempts: any[] = [], completed: any[] = [];
    let db: PrismaClient | undefined, claims = structuredClone(corpus.input.claims), semantic: any, activeGroup: number[] | undefined, groupNumber = 0, networkRequests = 0, currentAttempt = 0;
    let status = "failed_not_accepted", failure: any = null, integrityFailure: any = null, diagnostics: any = null;
    globalThis.fetch = async () => { throw Object.assign(new Error("Direct network is not permitted by this semantic-only worker"), { code: "FIDELITY_DIRECT_NETWORK_FORBIDDEN" }); };
    await mkdir(path.join(output, "attempts")); await mkdir(path.join(output, "groups"));
    try {
      execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "deploy"], { cwd: runtime, env: process.env, stdio: "pipe", windowsHide: true, timeout: 90000 });
      const client = await vi.importActual<{ PrismaClient: new (options: any) => PrismaClient }>(path.join(root, "node_modules/@prisma/client/default.js"));
      db = new client.PrismaClient({ datasourceUrl: process.env.DATABASE_URL }); globals.prisma = db;
      const actualDb = await vi.importActual<{ prisma: PrismaClient }>(path.join(runtime, "src/lib/db.ts"));
      const databaseList = await actualDb.prisma.$queryRawUnsafe<Array<{ name: string; file: string }>>("PRAGMA database_list");
      ensure(path.resolve(databaseList.find(d => d.name === "main")!.file).toLowerCase() === database.toLowerCase(), "FIDELITY_DATABASE_NOT_ISOLATED");
      await db.user.create({ data: { id: owner, email: "benchmark-v07@example.invalid", passwordHash: "fixture-not-a-login" } });
      await db.project.create({ data: { id: projectId, userId: owner, title: "Known-regression semantic policy probe", ideaDescription: corpus.input.plan.objective } });
      await db.validationRun.create({ data: { id: runId, projectId, objective: corpus.input.plan.objective, engineVersion: 3, serverAdvance: false, status: "running", currentStage: "analyzing", researchState: JSON.stringify({ revision: 1, probeOnly: true }) } });
      ensure(await db.researchUsage.count() === 0 && await db.researchClaimV3.count() === 0, "FIDELITY_DATABASE_NOT_EMPTY");
      const providerPath = path.join(runtime, "src/lib/ai/provider.ts"), provider = await vi.importActual<any>(providerPath);
      const secrets = [process.env.OPENAI_API_KEY!];
      const checkedTransport = async (input: any, init: any) => {
        ensure(activeGroup && currentAttempt > 0, "FIDELITY_UNREGISTERED_NETWORK_CALL");
        const request = validateModelRequest(JSON.parse(init.body), corpus, activeGroup, arm);
        const attempt = attempts[currentAttempt - 1]; ensure(!attempt.networkStarted, "FIDELITY_MULTIPLE_REQUESTS_PER_ATTEMPT");
        await writeNew(path.join(output, "attempts", `${String(currentAttempt).padStart(4, "0")}-request.json`), { attempt: currentAttempt, groupNumber, ...request });
        attempt.networkStarted = true; networkRequests++;
        try {
          const response = await rawFetch(input, init); attempt.httpStatus = response.status; return response;
        } catch (error) { attempt.transportFailure = safeFailure(error); throw error; }
      };
      // A transport wrapper, not a model mock: only the declared gateway/model can reach the real network.
      vi.doMock(providerPath, () => ({ ...provider, getAiClient: async (userId?: string) => bindClientTransport(await provider.getAiClient(userId), TARGET, checkedTransport, () => {}, secrets) }));
      const model = await vi.importActual<any>(path.join(runtime, "src/lib/research/model.ts")), credentials = await vi.importActual<any>(path.join(runtime, "src/lib/credential-context.ts"));
      semantic = await vi.importActual<any>(path.join(runtime, MODULE));
      ensure(semantic.SEMANTIC_POLICY_REVISION === (arm === "old" ? OLD_POLICY : POLICY), "FIDELITY_WORKER_POLICY_CHANGED");
      const oldSemantic = arm === "old" ? semantic : await vi.importActual<any>(path.join(folder, "runtime/old", MODULE));
      await writeNew(path.join(output, "original-fingerprint-check.json"), verifyArchivedFingerprints(corpus, oldSemantic));
      assertClientTarget(await provider.getAiClient(owner), TARGET);
      const semanticInput = () => ({ ...corpus.input, claims });
      const initial = semantic.semanticReviewSummary(semanticInput());
      ensure(initial.totalCitationUnits === 23 && initial.pendingCitationUnits === 23 && initial.reviewedCitationUnits === 0, "FIDELITY_CACHE_INHERITANCE_FORBIDDEN");
      const guard = async (context: any) => {
        ensure(context.userId === owner && context.purpose === "research_v3_semantic_review" && context.memoryVersionIds.length === 0 && activeGroup, "FIDELITY_MODEL_PURPOSE_REJECTED");
        ensure(process.env.RESEARCH_MODEL_TIMEOUT_MS === String(TIMEOUT_MS) && process.env.RESEARCH_MODEL_PRICES_JSON === "{}", "FIDELITY_CALL_POLICY_CHANGED");
        assertClientTarget(await provider.getAiClient(owner), TARGET);
        ensure(await fileHash(path.join(runtime, MODULE)) === manifest.runtimeFiles[arm][MODULE] && await fileHash(path.join(folder, "input.json")) === manifest.inputSha256, "FIDELITY_CALL_SOURCE_CHANGED");
        currentAttempt = attempts.length + 1;
        const attempt = { attempt: currentAttempt, groupNumber, registeredIndices: [...activeGroup], startedAt: new Date().toISOString(), networkStarted: false };
        await writeNew(path.join(output, "attempts", `${String(currentAttempt).padStart(4, "0")}-guard.json`), attempt); attempts.push(attempt);
      };
      for (const [index, group] of corpus.groups.entries()) {
        groupNumber = index + 1; activeGroup = group;
        const batch = semantic.selectSemanticReviewBatch(semanticInput());
        ensure(isDeepStrictEqual(batch.map((unit: any) => unit.claimIndex), group) && batch.every((unit: any) => !unit.review && unit.citationIndex === 0), "FIDELITY_SELECTOR_DIVERGED");
        const before = new Set((await db.researchUsage.findMany({ select: { id: true } })).map(row => row.id)), beforeAttempts = attempts.length;
        await writeNew(path.join(output, "groups", `${String(groupNumber).padStart(3, "0")}-dispatch.json`), { groupNumber, registeredIndices: group, registeredAuditIds: group.map((i: number) => corpus.units[i].auditId), sourceInputSha256: manifest.inputSha256 });
        try {
          const result = await credentials.withCredentialUser(owner, () => model.withResearchUsage(runId, 1, () => model.withResearchModelGuard(guard, () => semantic.reviewClaimBatch({ ...semanticInput(), userId: owner }))));
          const strip = (values: any[]) => values.map(({ semanticReview: _review, ...claim }) => { void _review; return claim; });
          ensure(isDeepStrictEqual(strip(result.claims), corpus.input.claims) && result.reviewedUnits === group.length, "FIDELITY_ORIGINAL_CLAIM_CHANGED");
          claims = result.claims;
          const rows = (await db.researchUsage.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).filter(row => !before.has(row.id));
          ensure(rows.length === attempts.length - beforeAttempts, "FIDELITY_CALL_ACCOUNTING_MISMATCH");
          const stored = { groupNumber, registeredIndices: group, status: "ai_reviewed_pending_independent_check", reviews: group.map((i: number) => ({ auditId: corpus.units[i].auditId, claim: claims[i] })), usage: rows, returnedUsage: result.usage, attempts: attempts.slice(beforeAttempts) };
          await writeNew(path.join(output, "groups", `${String(groupNumber).padStart(3, "0")}-result.json`), stored); completed.push(stored);
        } catch (error) {
          const rows = (await db.researchUsage.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).filter(row => !before.has(row.id));
          // ResearchModelError diagnostics are server-generated, bounded and omit raw response text.
          diagnostics = model.ResearchModelError && error instanceof model.ResearchModelError ? (error as any).diagnostics || null : null;
          await writeNew(path.join(output, "groups", `${String(groupNumber).padStart(3, "0")}-failed.json`), { groupNumber, registeredIndices: group, failure: safeFailure(error), diagnostics, usage: rows, attempts: attempts.slice(beforeAttempts) }); throw error;
        } finally { activeGroup = undefined; }
      }
      const final = semantic.semanticReviewSummary(semanticInput());
      ensure(final.reviewedCitationUnits === 23 && final.pendingCitationUnits === 0 && semantic.selectSemanticReviewBatch(semanticInput()).length === 0, "FIDELITY_REVIEW_INCOMPLETE");
      status = "complete_pending_independent_semantic_review";
    } catch (error) { failure = safeFailure(error); }
    finally {
      activeGroup = undefined;
      const closureFailures: any[] = [];
      const safely = async <T,>(phase: string, operation: () => T | Promise<T>): Promise<T | null> => {
        try { return await operation(); } catch (error) { integrityFailure = safeFailure(error); closureFailures.push({ phase, failure: integrityFailure }); status = "failed_not_accepted"; return null; }
      };
      const rows = await safely("read_usage", () => db ? db.researchUsage.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] }) : Promise.resolve([]));
      const usage = await safely("validate_usage", () => {
        ensure(rows && rows.every(row => row.runId === runId && row.revision === 1) && rows.length === attempts.length, "FIDELITY_FINAL_USAGE_MISMATCH"); return summarizeUsage(rows!);
      });
      await safely("verify_runtime", () => verifyPrepared(manifest));
      try { await safely("disconnect", () => db?.$disconnect()); } finally { globals.prisma = priorDb; globalThis.fetch = rawFetch; }
      const summary = await safely("semantic_summary", () => semantic ? semantic.semanticReviewSummary({ ...corpus.input, claims }) : null);
      await safely("write_claims", () => writeNew(path.join(output, "reviewed-claims.json"), claims));
      await safely("write_summary", () => writeNew(path.join(output, "semantic-review.json"), summary));
      await safely("write_usage", () => writeNew(path.join(output, "usage.json"), rows));
      await safely("write_attempts", () => writeNew(path.join(output, "attempts.json"), attempts));
      const finalDatabaseSha256 = await safely("hash_database", () => fileHash(database));
      const metrics = { kind: KIND, arm, status, failure, integrityFailure, closureFailures, diagnostics, policy: arm === "old" ? OLD_POLICY : POLICY, inputSha256: manifest.inputSha256, semanticModuleSha256: manifest.runtimeFiles[arm][MODULE], sourceHashes: manifest.sourceHashes, finalDatabaseSha256, groupsCompleted: completed.length, groupsRegistered: corpus.groups.length, reviewedUnits: summary?.reviewedCitationUnits || 0, pendingUnits: summary?.pendingCitationUnits ?? 23, guardedCalls: attempts.length, networkRequests, usage, elapsedMs: Date.now() - started, historicalCacheUnits: 0, historicalUsageRows: 0, semanticAcceptance: false, scope: corpus.scope };
      await safely("write_metrics", () => writeNew(path.join(output, "metrics.json"), metrics));
      const files = await safely("hash_arm_artifacts", () => treeHashes(output));
      await safely("write_closure", () => writeNew(path.join(output, "arm-closure.json"), { files, status, closureFailures, integrityVerified: !integrityFailure, semanticAcceptance: false }));
      console.log("FIDELITY_ARM_RESULT", JSON.stringify({ arm, status, failure, integrityFailure, groupsCompleted: completed.length, reviewedUnits: metrics.reviewedUnits, newUsage: metrics.usage }));
    }
    expect(status).toBe("complete_pending_independent_semantic_review");
  });
});
