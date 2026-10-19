/** Opt-in real production dispatch + request journal, with transport observation only. */
import { describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import type { ResearchRunView } from "../src/lib/research/types";
import { ROOT, OWNER, TARGET, FIXTURES, SOURCES, KIND, objectiveFor, safeFolder, verifyPrepared, assertNoSecrets, assertPlanScope, ensure, safeFailure, sha, treeDigest, writeNew } from "./current-agent-acceptance-v07.mjs";
import { assertClientTarget, bindClientTransport } from "./continue-benchmark-v07.mjs";

const enabled = process.env.NEED2CODE_CURRENT_ACCEPTANCE === "1";
type Json = Record<string, unknown>;
type Controller = typeof import("../src/lib/research/dispatch");
type GuardContext = { userId: string; purpose: string; memoryVersionIds: readonly string[] };
describe.skipIf(!enabled)("fresh current production agent acceptance", () => {
  it("runs actual dispatch/model/source/SQLite without replacing research outputs", async () => {
    ensure(process.env.DEBUG === "false" && process.env.RESEARCH_AGENT_ENGINE === "v3", "UNSAFE_EXECUTION_ENVIRONMENT");
    const batch = process.env.N2C_CURRENT_BATCH!, caseId = process.env.N2C_CURRENT_CASE as keyof typeof FIXTURES;
    const folder = await safeFolder(batch), manifest = JSON.parse(await readFile(path.join(folder, "manifest.json"), "utf8"));
    ensure(manifest.kind === KIND && manifest.arms.some((a: { caseId: string }) => a.caseId === caseId), "CASE_NOT_PREPARED");
    const { snapshot } = await verifyPrepared(manifest);
    ensure(process.env.WEB_SEARCH_PROVIDER === manifest.sourceConfiguration.searchProvider, "SOURCE_CONFIGURATION_CHANGED");
    ensure(process.env.N2C_CURRENT_SNAPSHOT === snapshot, "WRONG_RUNTIME_SNAPSHOT");
    const execution = process.env.N2C_CURRENT_EXECUTION!;
    ensure(/^[\w-]+$/.test(execution), "BAD_EXECUTION_ID");
    const arm = path.join(folder, `${caseId}-engine3`), output = path.join(arm, execution), database = path.join(arm, "research.db");
    const resume = process.env.N2C_CURRENT_RESUME === "1", started = Date.now();
    const secrets = Object.entries(process.env).filter(([key, value]) => (/(API_KEY|TOKEN|SECRET|COOKIE)$/i.test(key) || key === "STACKEXCHANGE_KEY") && value && value.length >= 8).map(([, value]) => value!);
    const bytes = (value: unknown) => { const data = Buffer.from(JSON.stringify(value, (_key, entry) => typeof entry === "bigint" ? entry.toString() : entry, 2) + "\n"); assertNoSecrets(data, secrets); return data; };
    const save = (name: string, value: unknown) => writeFile(path.join(output, name), bytes(value), { flag: "wx" });
    await mkdir(path.join(output, "calls")); await mkdir(path.join(output, "checkpoints"));
    const originalDatabase = process.env.DATABASE_URL; process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
    const globals = globalThis as unknown as { prisma?: PrismaClient }, previousDb = globals.prisma, realFetch = globalThis.fetch;
    let db: PrismaClient | undefined, controller: Controller | undefined, last: ResearchRunView | undefined;
    let status = "initializing", failure: ReturnType<typeof safeFailure> | undefined, lastGatewayStatus: number | undefined;
    let callSequence = 0, actionSequence = 0, checkpointSequence = 0, currentPurpose = "configuration";
    let runId: string | undefined, projectId: string | undefined;
    const approvals: Json[] = [], transitions: Json[] = [], callOutcomes: Json[] = [];
    const target = { endpoint: TARGET.endpoint, gatewayDeclaredModel: TARGET.model, adapterModelLabel: `openai/${TARGET.model}` };
    // Never fall back to the original provider; source tools keep their actual network transport.
    globalThis.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      ensure(!["api.deepseek.com", "api.openai.com"].includes(url.hostname), "FORBIDDEN_MODEL_FALLBACK");
      ensure(url.hostname !== "sytokens.cn", "UNOBSERVED_GATEWAY_CALL_FORBIDDEN");
      return realFetch(input, init);
    };
    const observedFetch: typeof fetch = async (input, init) => {
      const number = ++callSequence, stem = String(number).padStart(6, "0"), callStarted = Date.now();
      const request = Buffer.from(typeof init?.body === "string" ? init.body : "");
      assertNoSecrets(request, secrets);
      await writeFile(path.join(output, "calls", `${stem}.request.json`), request, { flag: "wx" });
      const attempt: Json = { number, purpose: currentPurpose, startedAt: new Date().toISOString(), requestSha256: sha(request), requestBytes: request.length, retries: "owned by unmodified production research/model.ts, maxRetries:0 at SDK", outcome: "started", costUsd: null };
      await save(`calls/${stem}.started.json`, attempt);
      try {
        const response = await realFetch(input, init);
        const data = Buffer.from(await response.arrayBuffer());
        assertNoSecrets(data, secrets);
        await writeFile(path.join(output, "calls", `${stem}.response.raw.json`), data, { flag: "wx" });
        Object.assign(attempt, { outcome: "http_response_not_semantic_acceptance", httpStatus: response.status, responseSha256: sha(data), responseBytes: data.length });
        try { const envelope = JSON.parse(data.toString("utf8")); Object.assign(attempt, { reportedModel: envelope.model || null, reportedUsage: envelope.usage || null, usageKnown: Boolean(envelope.usage), gatewayModelIdentityIndependentlyVerified: false }); } catch { attempt.usageKnown = false; }
        return new Response(data, { status: response.status, statusText: response.statusText, headers: response.headers });
      } catch (error) { Object.assign(attempt, { outcome: "transport_failed", failure: safeFailure(error), usageKnown: false }); throw error; }
      finally { Object.assign(attempt, { elapsedMs: Date.now() - callStarted, endedAt: new Date().toISOString() }); await save(`calls/${stem}.finished.json`, attempt); callOutcomes.push(attempt); }
    };
    const checkpoint = async (action: string) => {
      if (!last) return;
      const row = { action, status: last.status, stage: last.current_stage, revision: last.research.revision, round: last.research.round, evidence: last.research.evidence.length, tasks: last.research.tasks.reduce<Record<string, number>>((counts, task) => ({ ...counts, [task.status]: (counts[task.status] || 0) + 1 }), {}), usage: last.research.usage, elapsedMs: Date.now() - started };
      transitions.push(row);
      await save(`checkpoints/${String(++checkpointSequence).padStart(6, "0")}.json`, row);
      console.log("CURRENT_AGENT_PROGRESS", JSON.stringify({ caseId, action, status: row.status, stage: row.stage, round: row.round, evidence: row.evidence, modelCalls: row.usage.modelCalls, physicalRequests: callSequence }));
    };
    try {
      // The CLI receives an explicit snapshot schema and explicit isolated URL; no business DB is read.
      if (!resume) execFileSync(process.execPath, [path.join(ROOT, "node_modules/prisma/build/index.js"), "migrate", "deploy", "--schema", path.join(snapshot, "prisma/schema.prisma")], { cwd: output, env: { ...process.env }, stdio: "pipe", encoding: "utf8", timeout: 90_000, windowsHide: true });
      const client = await vi.importActual<{ PrismaClient: new (options: { datasourceUrl: string }) => PrismaClient }>(path.join(ROOT, "node_modules/@prisma/client/default.js"));
      db = new client.PrismaClient({ datasourceUrl: process.env.DATABASE_URL! }); globals.prisma = db;
      const actualDb = await vi.importActual<{ prisma: PrismaClient }>(path.join(snapshot, "src/lib/db.ts"));
      const targets = await actualDb.prisma.$queryRawUnsafe<Array<{ name: string; file: string }>>("PRAGMA database_list");
      ensure(path.resolve(targets.find(t => t.name === "main")!.file).toLowerCase() === database.toLowerCase(), "DATABASE_ISOLATION_FAILED");
      if (!resume) {
        ensure(await db.user.count() === 0 && await db.project.count() === 0 && await db.validationRun.count() === 0, "FRESH_DATABASE_REQUIRED");
        await db.user.create({ data: { id: OWNER, email: "benchmark-v07@example.invalid", passwordHash: "fixture-not-a-login" } });
        const project = await db.project.create({ data: { userId: OWNER, title: `CURRENT ACCEPTANCE ${FIXTURES[caseId].title}`, ideaDescription: objectiveFor(caseId), targetUsers: FIXTURES[caseId].audience } });
        projectId = project.id;
      } else {
        const projects = await db.project.findMany({ include: { user: true } }), runs = await db.validationRun.findMany();
        ensure(projects.length === 1 && runs.length === 1 && await db.user.count() === 1 && projects[0].userId === OWNER && projects[0].ideaDescription === objectiveFor(caseId), "RESUME_ISOLATION_OR_FIXTURE_FAILED");
        ensure(runs[0].engineVersion === 3 && !runs[0].serverAdvance && runs[0].objective === objectiveFor(caseId), "RESUME_RUN_MISMATCH");
        ensure(!runs[0].leaseUntil || runs[0].leaseUntil.getTime() <= Date.now(), "LIVE_EXECUTOR_STILL_HOLDS_LEASE");
        const user = projects[0].user;
        ensure(!user.llmApiKey && !user.tavilyApiKey && !user.firecrawlApiKey && !user.githubToken, "STORED_CREDENTIALS_FORBIDDEN");
        runId = runs[0].id; projectId = projects[0].id;
      }
      const providerPath = path.join(snapshot, "src/lib/ai/provider.ts");
      const provider = await vi.importActual<typeof import("../src/lib/ai/provider")>(providerPath);
      assertClientTarget(await provider.getAiClient(OWNER), target);
      // Observation wrapper only: actual provider, SDK, payload, response, errors and engine retries retained.
      vi.doMock(providerPath, () => ({ ...provider, getAiClient: async (userId?: string) => bindClientTransport(await provider.getAiClient(userId), target, observedFetch, (httpStatus: number) => { lastGatewayStatus = httpStatus; }, secrets) }));
      const model = await vi.importActual<typeof import("../src/lib/research/model")>(path.join(snapshot, "src/lib/research/model.ts"));
      controller = await vi.importActual<Controller>(path.join(snapshot, "src/lib/research/dispatch.ts"));
      const request = await vi.importActual<typeof import("../src/lib/research/v3/request")>(path.join(snapshot, "src/lib/research/v3/request.ts"));
      const guard = async (context: GuardContext) => {
        ensure(context.userId === OWNER && context.memoryVersionIds.length === 0, "NON_FIXTURE_OR_SHARED_MATERIAL_FORBIDDEN");
        assertClientTarget(await provider.getAiClient(OWNER), target); currentPurpose = context.purpose; lastGatewayStatus = undefined;
      };
      const operation = async (action: string, body: Json, fn: () => Promise<ResearchRunView>) => {
        ensure(db && runId && controller, "RUN_NOT_CREATED");
        const record = await db!.validationRun.findUniqueOrThrow({ where: { id: runId! } });
        const command = { ...body, expectedRevision: JSON.parse(record.researchState).revision, expectedUpdatedAt: record.updatedAt.toISOString(), idempotencyKey: `${execution}:${++actionSequence}:${randomUUID()}` };
        await save(`checkpoints/command-${String(actionSequence).padStart(6, "0")}.json`, { action, body: command });
        return model.withResearchModelGuard(guard, () => request.researchMutation(record, OWNER, action, command, fn, () => controller!.getResearchRun(runId!)));
      };
      if (!resume) {
        last = await model.withResearchModelGuard(guard, () => controller!.createResearchRun({ projectId: projectId!, ownerId: OWNER, idempotencyKey: `fresh-${caseId}-${manifest.batch}`, objective: objectiveFor(caseId), inputKind: ["specific", "sparse"].includes(caseId) ? "question" : "idea", markets: [{ language: "zh", priority: 1 }, { language: "en", priority: 1 }], sourceIds: SOURCES }));
        runId = last.id;
        await writeNew(path.join(arm, "identity.json"), { runId, projectId, caseId, objectiveSha256: sha(objectiveFor(caseId)), sourceSha256: manifest.sourceSha256 });
        await checkpoint("created_production_dispatch");
      } else {
        last = await controller.getResearchRun(runId!);
        if (["failed", "paused"].includes(last.status)) last = await operation("resume", {}, () => controller!.controlResearch(runId!, "resume", {}));
        await checkpoint("resumed_existing_checkpoint_no_output_edits");
      }
      while (last.status !== "completed") {
        if (last.status === "failed") { status = "failed_not_accepted"; failure = { code: "RESEARCH_STAGE_FAILED", ...(lastGatewayStatus ? { httpStatus: lastGatewayStatus } : {}) }; break; }
        if (["paused", "cancelled"].includes(last.status)) { status = "stopped_by_operator"; break; }
        let action = "advance";
        if (last.status === "clarifying") {
          const answers = Object.fromEntries(last.research.questions.map(q => [q.id, "Use the audience, task and equal-priority Chinese/English scopes in the supplied objective. No narrower geography, interviews, survey or payment records are available. Treat unspecified preferences as unknown; choose a scoped public research plan and disclose its assumptions. Do not invent user data."]));
          approvals.push({ kind: "clarification", actor: "isolated_test_operator", providedNewEvidence: false, questions: last.research.questions.length });
          action = "clarify"; last = await operation(action, { answers }, () => controller!.clarifyResearch(runId!, { answers }));
        } else if (last.status === "awaiting_plan") {
          assertPlanScope(last.research.plan);
          const version = last.research.planVersion;
          approvals.push({ kind: "initial_plan", actor: "isolated_test_operator", version, plan: last.research.plan, scope: "fixture-scoped measurement only; no real product decision" });
          action = "approve-plan"; last = await operation(action, { plan_version: version }, () => controller!.approveResearchPlan(runId!, version));
        } else if (last.status === "awaiting_approval") {
          const snapshotId = last.research.snapshotId!;
          approvals.push({ kind: "conclusion", actor: "isolated_test_operator", snapshotId, scope: "persist report for blind review; not endorse conclusion or generate validated MVP" });
          action = "approve"; last = await operation(action, { snapshot_id: snapshotId, mode: "report", approved: true }, () => controller!.approveResearchConclusion(runId!, { snapshotId, mode: "report", approved: true }));
        } else {
          const next = last.research.tasks.find(t => ["pending", "running"].includes(t.status));
          if (next?.nextAttemptAt && Date.parse(next.nextAttemptAt) > Date.now()) await new Promise(resolve => setTimeout(resolve, Math.min(1000, Date.parse(next.nextAttemptAt!) - Date.now())));
          last = await operation(action, {}, () => controller!.advanceResearchRun(runId!));
        }
        await checkpoint(action);
      }
      if (last.status === "completed") status = "completed_pending_independent_semantic_review";
    } catch (error) { status = "failed_not_accepted"; failure = { ...safeFailure(error), ...(lastGatewayStatus ? { httpStatus: lastGatewayStatus } : {}) }; }
    finally {
      try {
        if (controller && runId) last = await controller.getResearchRun(runId).catch(() => last);
        const evidence = last?.research.evidence || [], evaluation = last?.research.evaluation, report = last?.research.artifacts?.report || "";
        const byId = new Map(evidence.map(e => [e.id, e]));
        const citations = evaluation?.hypotheses.flatMap(h => [...(h.citations || []), ...(h.contextCitations || [])]) || [];
        const missing = citations.filter(c => !byId.has(c.evidenceId)), mismatched = citations.filter(c => !byId.get(c.evidenceId)?.text.includes(c.quote));
        const references = [...report.matchAll(/\[evidence:([^\]\r\n]+)\]/g)].map(m => m[1]);
        const missingReferences = references.filter(id => !byId.has(id));
        if (status === "completed_pending_independent_semantic_review" && (missing.length || mismatched.length || missingReferences.length)) { status = "failed_not_accepted"; failure = { code: "FINAL_CITATION_INTEGRITY_FAILED" }; }
        const metrics = { kind: KIND, caseId, engine: 3, status, failure, runId, projectId, stage: last?.current_stage, sourceSha256: manifest.sourceSha256, sourceSnapshotUnchanged: await treeDigest(snapshot) === manifest.sourceSha256, gateway: TARGET, elapsedMs: Date.now() - started, freshResearch: !resume, resumedExistingResearch: resume, physicalRequestsThisExecution: callSequence, unknownUsageRequests: callOutcomes.filter(c => c.usageKnown !== true).length, usage: last?.research.usage, costUsd: null, evidenceRecords: evidence.length, languageCoverage: { zh: evidence.filter(e => e.language === "zh").length, en: evidence.filter(e => e.language === "en").length, note: "Language is not geography; counts do not prove market questions answered" }, citationIntegrity: { citations: citations.length, missingIds: missing.length, nonExactQuotes: mismatched.length, reportReferences: references.length, missingReportReferences: missingReferences.length }, sufficiency: evaluation?.sufficiency, opportunity: evaluation?.opportunity, stopReason: last?.research.stopReason, sourceStatuses: last?.research.sourceStatuses, approvalActor: "isolated_test_operator_not_user_quality_confirmation", approvals, transitions, qualityAcceptance: false, humanReview: "not_performed", semanticCitationAccuracy: "pending_independent_review", browserUiAndHttpAuthenticationTested: false, reportsEditedByHarness: false };
        await save("metrics.json", metrics); await save("run.json", last || null);
        if (report) await writeFile(path.join(output, "report.md"), report, { flag: "wx" });
        const blindId = sha(`${batch}:${caseId}:${runId}`).slice(0, 12);
        await save(`blind-${blindId}.json`, { blindId, caseId, objective: objectiveFor(caseId), audience: FIXTURES[caseId].audience, plan: last?.research.plan, report, evaluation, evidence, reviewInstructions: "Read originals, decisive support/opposition and omissions; check semantic fidelity, audience, market, alternatives, duplicates, unknowns and unsupported payment inferences. Not human approval. Exact quotes alone do not establish judgment quality." });
        if (db && runId) {
          for (const table of ["ValidationRun", "ResearchPlan", "ResearchTask", "ResearchEvidence", "ResearchClaimV3", "ResearchProcessedEvidenceV3", "ResearchUsage", "ResearchSnapshot", "ResearchEvaluation", "CollectionCheckpointV3"]) {
            const rows = await db.$queryRawUnsafe(`SELECT * FROM ${table} WHERE ${table === "ValidationRun" ? "id" : "runId"} = ?`, runId);
            await save(`database-${table}.json`, rows);
          }
        }
        console.log("CURRENT_AGENT_RESULT", JSON.stringify({ caseId, status, failure, sourceSha256: manifest.sourceSha256, evidenceRecords: evidence.length, physicalRequestsThisExecution: callSequence, qualityAcceptance: false }));
      } finally { if (db) await db.$disconnect(); globals.prisma = previousDb; globalThis.fetch = realFetch; if (originalDatabase === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = originalDatabase; }
    }
    expect(status).toBe("completed_pending_independent_semantic_review");
  });
});
