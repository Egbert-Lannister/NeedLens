/** This harness never mocks sources, model output or the database. */
import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import type { ResearchRunView, EvidenceRecord } from "../src/lib/research/types";

const fixtures = {
  consumer: { title: "Saved content into review and action", audience: "Adults who save articles, videos or notes but rarely revisit or act on them", question: "Validate whether a tool that turns saved content into a review/action routine solves a recurrent painful problem. Identify concrete use cases, why existing alternatives are insufficient, counterexamples, switching costs, and which willingness-to-pay questions remain unproven." },
  developer: { title: "GitHub issue deduplication and triage assistant", audience: "Maintainers of small software teams and open-source projects", question: "Validate whether a GitHub issue deduplication and triage assistant meaningfully reduces maintenance workload. Find real duplicate/triage pain, existing approaches, false-merge risks, failed attempts and alternative explanations. Do not assume maintainers will pay or delegate decisions." },
  specific: { title: "Postman Bruno Insomnia selection and migration", audience: "Independent developers choosing API development/testing tools", question: "Research why independent developers select or migrate among Postman, Bruno and Insomnia, including triggering problems, switching costs, counterexamples, alternatives and migration failures. This is a question, not a predetermined product proposal." },
  sparse: { title: "Weekend market stall inventory planning", audience: "Individual vendors operating weekend market stalls", question: "Evaluate what publicly available evidence can and cannot establish about a stock-preparation recommendation tool for weekend market stall vendors. There are no supplied interviews, surveys, sales records or payment observations. Preserve unknowns and design practical first-hand follow-up; never invent behavior or payment evidence." },
};
const marketInstruction = "Investigate Chinese-language and English-language markets separately with equal priority; language does not imply a geographic region. Focus where relevant on Zhihu, Xiaohongshu, Reddit, App Store, Google Play, GitHub, V2EX, Stack Exchange and Hacker News, and retain explicitly labeled public web background if the engine naturally gathers it. Actively seek opposing evidence. This is an isolated benchmark; do not contact people, publish, purchase, or execute code. Report insufficiency honestly; no interview/payment material is supplied.";
const sources = ["zhihu", "xiaohongshu", "reddit", "appstore", "googleplay", "github", "v2ex", "stackoverflow", "hackernews"];
const enabled = process.env.NEED2CODE_BENCHMARK_V07 === "1";
const engine = Number(process.env.N2C_BENCH_ENGINE);
const caseId = (process.env.N2C_BENCH_CASE || "consumer") as keyof typeof fixtures;
const sourceRoot = path.resolve(process.env.N2C_BENCH_ROOT || ".");
const output = path.resolve(process.env.N2C_BENCH_OUTPUT || "prisma/backups/verification/bench-v07-invalid");
const safeError = (value: unknown) => {
  let message = value instanceof Error ? value.message : String(value);
  for (const [name, secret] of Object.entries(process.env)) if (/key|token|password|secret/i.test(name) && secret && secret.length >= 6) message = message.split(secret).join("[credential]");
  return message.replace(/https?:\/\/\S+/g, "[endpoint]").replace(/(?:sk-|Bearer\s+)[\w.-]+/gi, "[credential]").slice(0, 600);
};
type LegacyController = typeof import("../src/lib/agent/orchestrator");
type ResearchController = typeof import("../src/lib/research/controller");
type Json = Record<string, unknown>;

describe.skipIf(!enabled)("isolated real v0.7 benchmark arm", () => {
  it(`${caseId} engine ${engine}`, async () => {
    if (!output.includes(`${path.sep}prisma${path.sep}backups${path.sep}verification${path.sep}bench-v07${path.sep}`)) throw new Error("Benchmark output must stay inside ignored verification storage");
    await mkdir(output, { recursive: true });
    const control = await readFile(path.join(path.dirname(output), "benchmark-control.json"), "utf8").then(value => JSON.parse(value) as { skipEngines?: number[]; reason?: string; status?: "not_executed_pending_code_freeze" | "blocked_model_balance" }).catch(() => null);
    if (control?.skipEngines?.includes(engine)) {
      await writeFile(path.join(output, "metrics.json"), JSON.stringify({ caseId, engine, status: control.status || "not_executed_pending_code_freeze", reason: control.reason || "Explicit benchmark operator control", humanReview: "not_performed" }, null, 2) + "\n");
      console.log("BENCH_ARM_SKIPPED", caseId, engine, control.reason);
      return;
    }
    const started = Date.now(); const originalUrl = process.env.DATABASE_URL;
    const database = path.join(output, "research.db"); process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
    const globalState = globalThis as unknown as { prisma?: PrismaClient }; const previousDb = globalState.prisma;
    let db: PrismaClient | undefined; let modelLabel = "unverified"; let runId: string | undefined; let status = "initializing";
    const transitions: Json[] = []; const approvals: Json[] = []; let projectId: string | undefined; let failure: string | undefined;
    let last: ResearchRunView | undefined; let legacyRaw: Json | undefined;
    const checkpoint = async (action: string, current: { status: string; current_stage?: string; currentStage?: string; research?: ResearchRunView["research"] }) => {
      transitions.push({ action, status: current.status, stage: current.current_stage || current.currentStage, elapsedMs: Date.now() - started, tasks: current.research?.tasks.length, evidence: current.research?.evidence.length, round: current.research?.round });
      await writeFile(path.join(output, "progress.json"), JSON.stringify({ caseId, engine, runId, projectId, transitions }, null, 2));
    };
    try {
      const clientModule = await vi.importActual<{ PrismaClient: new (options: { datasourceUrl: string }) => PrismaClient }>(path.join(sourceRoot, "node_modules", "@prisma", "client", "default.js"));
      db = new clientModule.PrismaClient({ datasourceUrl: process.env.DATABASE_URL! });
      await db.$executeRawUnsafe("PRAGMA user_version = 0");
      execFileSync(process.execPath, [path.join(sourceRoot, "node_modules", "prisma", "build", "index.js"), "migrate", "deploy"], { cwd: sourceRoot, env: { ...process.env }, stdio: "pipe", encoding: "utf8", timeout: 90_000, windowsHide: true });
      globalState.prisma = db;
      const actualDb = await vi.importActual<{ prisma: PrismaClient }>(path.join(sourceRoot, "src/lib/db.ts"));
      // v0.7 intentionally wraps Prisma for legacy write fencing, so verify the
      // actual SQLite target rather than object identity (proxy !== base client).
      const targets = await actualDb.prisma.$queryRawUnsafe<Array<{ name: string; file: string }>>("PRAGMA database_list");
      expect(path.resolve(targets.find(target => target.name === "main")!.file).toLowerCase()).toBe(database.toLowerCase());
      const userId = "benchmark-v07-isolated-owner";
      await db.user.upsert({ where: { id: userId }, create: { id: userId, email: "benchmark-v07@example.invalid", passwordHash: "fixture-not-a-login" }, update: {} });
      const provider = await vi.importActual<typeof import("../src/lib/ai/provider")>(path.join(sourceRoot, "src/lib/ai/provider.ts"));
      const config = await provider.getAiClient(userId); modelLabel = config.label;
      if (!config.client || config.provider === "mock") throw new Error("REAL_MODEL_CONFIGURATION_REQUIRED");
      const fixture = fixtures[caseId];
      const objective = `${fixture.question}\n\nAudience: ${fixture.audience}\n\n${marketInstruction}`;
      const project = await db.project.create({ data: { userId, title: `BENCHMARK ${fixture.title}`, ideaDescription: objective, targetUsers: fixture.audience } });
      projectId = project.id;
      const credentials = await vi.importActual<typeof import("../src/lib/credential-context")>(path.join(sourceRoot, "src/lib/credential-context.ts"));
      const legacy = engine === 1 ? await vi.importActual<LegacyController>(path.join(sourceRoot, "src/lib/agent/orchestrator.ts")) : null;
      const controller = engine !== 1 ? await vi.importActual<ResearchController>(path.join(sourceRoot, `src/lib/research/${engine === 3 ? "v3/" : ""}controller.ts`)) : null;
      if (process.env.N2C_BENCH_SMOKE === "1") { status = "smoke_passed_no_research_executed"; return; }
      if (legacy) {
        let run = await legacy.createValidationRun({ projectId: project.id, objective }); runId = run.id;
        await db.validationRun.update({ where: { id: run.id }, data: { serverAdvance: false } }); // Harness has no background scheduler.
        await checkpoint("created", run);
        while (run.status !== "completed" && run.currentStage !== "complete") {
          if (run.status === "failed") throw new Error("LEGACY_STAGE_FAILED: " + (run.error || "unknown"));
          if (run.currentStage === "awaiting_approval") {
            approvals.push({ kind: "conclusion", actor: "isolated_test_operator", scope: "continue measurement only", at: new Date().toISOString() });
            await credentials.withCredentialUser(userId, () => legacy.approveValidationRun({ runId: run.id, projectId: project.id, approved: true, rationale: "Isolated benchmark continuation; not a real product, spending or build approval." }));
          } else await credentials.withCredentialUser(userId, () => legacy.advanceValidationRun({ runId: run.id, project }));
          run = await db.validationRun.findUniqueOrThrow({ where: { id: run.id }, include: { steps: true, decisions: true } });
          await checkpoint("foreground_advance", run);
        }
        legacyRaw = run as unknown as Json; status = "completed_pending_semantic_review";
      } else if (controller) {
        last = await controller.createResearchRun({ projectId: project.id, objective, inputKind: ["specific", "sparse"].includes(caseId) ? "question" : "idea", markets: [{ language: "zh", priority: 1 }, { language: "en", priority: 1 }], sourceIds: sources }); runId = last.id;
        await checkpoint("created", last);
        while (last.status !== "completed") {
          if (last.status === "failed") throw new Error("RESEARCH_STAGE_FAILED: " + (last.error || "unknown"));
          if (last.status === "clarifying") {
            const answers = Object.fromEntries(last.research.questions.map(question => [question.id, `Use the audience, task and equal-priority Chinese/English scopes in the supplied objective. No narrower geography, interviews, survey or payment records are available. Treat unspecified preferences as unknown; choose a scoped public research plan and disclose its assumptions. Do not invent user data.`]));
            approvals.push({ kind: "clarification", actor: "isolated_test_operator", providedNewEvidence: false, questions: last.research.questions.length });
            last = await controller.clarifyResearch(last.id, { answers });
          } else if (last.status === "awaiting_plan") {
            approvals.push({ kind: "initial_plan", actor: "isolated_test_operator", planVersion: last.research.planVersion, scope: "approved fixture goal and markets; no real product decision" });
            last = await controller.approveResearchPlan(last.id, last.research.planVersion);
          } else if (last.status === "awaiting_approval") {
            approvals.push({ kind: "conclusion", actor: "isolated_test_operator", snapshotId: last.research.snapshotId, scope: "persist report for blind assessment, not endorsement" });
            last = await controller.approveResearchConclusion(last.id, { snapshotId: last.research.snapshotId!, mode: "report", approved: true });
          } else {
            const next = last.research.tasks.find(task => ["pending", "running"].includes(task.status));
            if (next?.nextAttemptAt && Date.parse(next.nextAttemptAt) > Date.now()) await new Promise(resolve => setTimeout(resolve, Math.min(1000, Date.parse(next.nextAttemptAt!) - Date.now())));
            last = await controller.advanceResearchRun(last.id);
          }
          await checkpoint("foreground_advance", last);
        }
        status = "completed_pending_semantic_review";
      }
    } catch (error) { failure = safeError(error); status = "failed_not_accepted"; await writeFile(path.join(output, "failure-stack.txt"), safeError(error instanceof Error ? (error.stack || error.message).slice(-5000) : error)); }
    finally {
      let evidence: EvidenceRecord[] = last?.research.evidence || []; let report = last?.research.artifacts?.report || ""; let outputs: unknown[] = [];
      if (db && projectId && engine === 1) {
        const [comments, pages, generated] = await Promise.all([db.publicComment.findMany({ where: { projectId } }), db.extractedContent.findMany({ where: { projectId } }), db.aiOutput.findMany({ where: { projectId } })]);
        // Legacy shape is preserved, not promoted to structured v3 citation support.
        outputs = generated; report = generated.map(value => value.content).join("\n\n");
        evidence = [...comments.map(value => ({ id: value.id, text: value.content, url: value.url || "", kind: "manual", language: /[\u3400-\u9fff]/.test(value.content) ? "zh" : "en", sourceId: value.sourceType, independentKey: value.url || value.id })), ...pages.map(value => ({ id: value.id, text: value.content, url: value.url, kind: "article", language: /[\u3400-\u9fff]/.test(value.content) ? "zh" : "en", sourceId: "web", independentKey: value.url }))] as EvidenceRecord[];
      }
      const citations = last?.research.evaluation?.hypotheses.flatMap(hypothesis => hypothesis.citations || []) || [];
      const byId = new Map(evidence.map(item => [item.id, item])); const missing = citations.filter(citation => !byId.has(citation.evidenceId)); const mismatched = citations.filter(citation => !byId.get(citation.evidenceId)?.text.includes(citation.quote));
      const reportRefs = [...report.matchAll(/\[evidence:([^\]\r\n]+)\]/g)].map(match => match[1]);
      const blindId = createHash("sha256").update(`${path.dirname(output)}:${caseId}:${engine}`).digest("hex").slice(0, 12);
      const metrics = { caseId, engine, status, model: modelLabel, sourceCode: engine < 3 ? "1008d3af2a14a1338d3f3d3520b52d7cf21f951f" : "working-tree-v0.7", baselineRuntimeSeparate: engine < 3, elapsedMs: Date.now() - started, failure, evidenceRecords: evidence.length, exactTextUnique: new Set(evidence.map(item => createHash("sha256").update(item.text.normalize("NFKC").replace(/\s+/g, " ")).digest("hex"))).size, independentUpstreams: new Set(evidence.map(item => item.independentKey)).size, nonSnippetRecords: evidence.filter(item => item.kind !== "search_snippet").length, languageCoverage: { zh: evidence.filter(item => item.language === "zh").length, en: evidence.filter(item => item.language === "en").length, note: "Record language counts are not proof that either market's question is answered" }, structuredCitationCheck: engine === 1 ? { status: "legacy_not_supported", legacyQuoteReviewRequired: true } : { citations: citations.length, missingEvidenceIds: missing.length, nonExactQuotes: mismatched.length, reportReferences: reportRefs.length, missingReportReferences: reportRefs.filter(value => !byId.has(value)).length }, usage: last?.research.usage || { calls: null, totalTokens: null, estimatedCostUsd: null, note: "Legacy does not persist equivalent research usage; unknown is not zero" }, fixtureInterventions: approvals.length, approvals, sourceStatuses: last?.research.sourceStatuses || [], sufficiency: last?.research.evaluation?.sufficiency || null, opportunity: last?.research.evaluation?.opportunity || null, stopReason: last?.research.stopReason || null, effectiveInformation: "pending_semantic_review", questionAnswering: "pending_semantic_review", semanticCitationAccuracy: "pending_semantic_review", humanReview: "not_performed", blindId, transitions };
      await writeFile(path.join(output, "metrics.json"), JSON.stringify(metrics, null, 2) + "\n");
      // Detailed research content stays in ignored verification storage, not committed docs.
      await writeFile(path.join(output, `blind-${blindId}.json`), JSON.stringify({ blindId, caseId, objective: fixtures[caseId].question, audience: fixtures[caseId].audience, report, evaluation: last?.research.evaluation || legacyRaw?.result || null, evidence, legacyOutputs: outputs, reviewInstructions: "Review support AND opposition, audience/market applicability, semantic quote interpretation, answered versus unknown questions, duplicates, and unsupported payment inferences. Engine mapping is not included in this file. No model review may be labeled human verification." }, null, 2));
      if (db) await db.$disconnect(); globalState.prisma = previousDb; if (originalUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = originalUrl;
      console.log("BENCH_ARM_RESULT", JSON.stringify({ caseId, engine, status, evidence: evidence.length, citations: citations.length, elapsedMs: metrics.elapsedMs, failure }));
    }
    expect(status).toBe("completed_pending_semantic_review");
  });
});
