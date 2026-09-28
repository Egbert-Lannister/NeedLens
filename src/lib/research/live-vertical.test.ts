/** Explicit opt-in; real model/network/SQLite, confined to an isolated verification database. */
import { describe, expect, it } from "vitest";
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ResearchRunView } from "./types";

const enabled = process.env.RESEARCH_VERTICAL_PROBE === "1";
const sourceUrl = "https://github.com/raycast/extensions/issues/31594";
const objective = `Using only the supplied GitHub issue ${sourceUrl} and replies within that same issue, answer: what concrete user problem is reported, what workaround or resolution is actually documented, and what remains uncertain? The audience is Raycast extension maintainers. Investigate English-language source material only. This is a narrowly scoped documented-case question, not a market-wide demand/payment study or a proposal to build a new product. Do not discover/search other issues, repositories, sites or URLs. If this one source cannot answer a question, report the unknown and suggest a human follow-up rather than expanding collection. Read the provided URL directly. Deliver only a research report and validation actions.`;

describe.skipIf(!enabled)("real isolated foreground research vertical acceptance", () => {
  it("collects a real issue, evaluates it and produces only a confirmed research report", async () => {
    loadEnvConfig(process.cwd());
    const originalDatabaseUrl = process.env.DATABASE_URL;
    const globalDb = globalThis as unknown as { prisma?: PrismaClient };
    const originalGlobalPrisma = globalDb.prisma;
    const startedAt = new Date();
    const deadline = startedAt.getTime() + 10 * 60_000;
    const transitions: Array<Record<string, unknown>> = [];
    let db: PrismaClient | undefined;
    let run: ResearchRunView | undefined;
    let passed = false;
    let failure: Record<string, unknown> | null = null;
    let database: string | undefined;
    let evaluationCitationCount = 0;
    let reportReferenceCount = 0;
    let controller: typeof import("./controller") | undefined;
    const checkpoint = (action: string, current: ResearchRunView) => {
      transitions.push({ action, status: current.status, stage: current.current_stage, revision: current.research.revision, round: current.research.round, tasks: current.research.tasks.length, evidence: current.research.evidence.length, elapsedMs: Date.now() - startedAt.getTime() });
    };
    try {
      const backupRoot = path.resolve("prisma", "backups");
      await mkdir(backupRoot, { recursive: true });
      const folder = await mkdtemp(path.join(backupRoot, "verification-live-"));
      database = path.join(folder, "test.db");
      const datasourceUrl = `file:./backups/${path.basename(folder)}/test.db`;
      // Set the actual datasource before importing any application DB consumer.
      process.env.DATABASE_URL = datasourceUrl;
      db = new PrismaClient({ datasourceUrl });
      await db.$executeRawUnsafe("PRAGMA user_version = 0");
      execFileSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], {
        env: { ...process.env, DATABASE_URL: datasourceUrl }, stdio: "pipe", encoding: "utf8", timeout: 60_000,
      });
      globalDb.prisma = db;
      controller = await import("./controller");
      const appDb = await import("@/lib/db");
      expect(appDb.prisma).toBe(db);
      const user = await db.user.create({ data: { email: `vertical-${Date.now()}@example.invalid`, passwordHash: "verification-only-not-a-real-login" } });
      const project = await db.project.create({ data: { userId: user.id, title: "Isolated real GitHub issue research acceptance", ideaDescription: objective, targetUsers: "Raycast extension maintainers" } });
      run = await controller.createResearchRun({ projectId: project.id, objective, inputKind: "question", markets: [{ language: "en", priority: 1 }], sourceIds: ["github"] });
      checkpoint("create", run);
      while (run.status !== "completed") {
        if (Date.now() > deadline) throw new Error("VERTICAL_PROBE_TIME_BUDGET_EXCEEDED");
        if (run.status === "failed") throw new Error("VERTICAL_RESEARCH_NODE_FAILED");
        if (run.status === "clarifying") {
          const answers = Object.fromEntries(run.research.questions.map((question) => [question.id, "Use only the supplied English-language issue and its replies. The audience is maintainers. Unknown details must remain explicit unknowns; proceed with this narrow documented-case question. Do not infer a new product or expand source URLs."]));
          run = await controller.clarifyResearch(run.id, { answers });
          checkpoint("test_user_clarification", run);
          continue;
        }
        if (run.status === "awaiting_plan") {
          expect(run.research.plan?.markets).toEqual([{ language: "en", priority: 1 }]);
          expect(run.research.plan?.sourceIds).toEqual(["github"]);
          expect(run.research.plan?.tasks.length).toBeGreaterThan(0);
          expect(run.research.plan?.tasks.every((task) => task.kind === "extract" && task.url?.replace(/\/$/, "") === sourceUrl && task.language === "en")).toBe(true);
          run = await controller.approveResearchPlan(run.id, run.research.planVersion);
          checkpoint("isolated_test_user_plan_approval", run);
          continue;
        }
        if (run.status === "awaiting_approval") {
          const evidenceById = new Map(run.research.evidence.map((item) => [item.id, item]));
          const citations = run.research.evaluation?.hypotheses.flatMap((finding) => finding.citations ?? []) ?? [];
          expect(citations.every((citation) => evidenceById.get(citation.evidenceId)?.text.includes(citation.quote))).toBe(true);
          evaluationCitationCount = citations.length;
          const references = [...(run.research.artifacts?.report || "").matchAll(/\[evidence:([^\]\r\n]+)\]/g)].map((match) => match[1]);
          expect(references.every((id) => evidenceById.has(id))).toBe(true);
          reportReferenceCount = references.length;
          expect(run.research.snapshotId).toBeTruthy();
          run = await controller.approveResearchConclusion(run.id, { snapshotId: run.research.snapshotId!, mode: "report", approved: true });
          checkpoint("isolated_test_user_report_approval", run);
          continue;
        }
        expect(run.status).toBe("running");
        // A future model must not turn this probe into open-ended repository search.
        const remainingTasks = run.research.tasks.filter((task) => ["pending", "running"].includes(task.status));
        expect(remainingTasks.every((task) => task.kind === "extract" && task.url?.replace(/\/$/, "") === sourceUrl && task.language === "en")).toBe(true);
        const delayedUntil = remainingTasks[0]?.nextAttemptAt;
        if (delayedUntil && Date.parse(delayedUntil) > Date.now()) await new Promise((resolve) => setTimeout(resolve, Math.min(Date.parse(delayedUntil) - Date.now(), 1000)));
        run = await controller.advanceResearchRun(run.id);
        checkpoint("foreground_advance", run);
      }
      expect(run.research.evidence.length).toBeGreaterThan(0);
      expect(evaluationCitationCount).toBeGreaterThan(0);
      expect(reportReferenceCount).toBeGreaterThan(0);
      expect(run.research.artifacts?.mode).toBe("report");
      expect(run.research.artifacts?.prd).toBeUndefined();
      expect(run.research.artifacts?.prompt).toBeUndefined();
      expect(await db.aiOutput.count({ where: { projectId: run.project_id, type: { in: ["prd", "coding_prompt"] } } })).toBe(0);
      expect((await db.validationRun.findUniqueOrThrow({ where: { id: run.id } })).serverAdvance).toBe(false);
      passed = true;
    } catch (error) {
      // Do not serialize raw provider exceptions; some APIs echo credentials/content.
      failure = { name: error instanceof Error ? error.name : "UnknownError", category: error instanceof Error && error.message.startsWith("VERTICAL_") ? error.message : "Acceptance assertion, configuration, source access or provider call failed; inspect the isolated DB locally." };
      throw new Error(`Live vertical acceptance did not complete: ${failure.category}`);
    } finally {
      if (run && controller) {
        try {
          if (!passed && run.status !== "completed") await controller.controlResearch(run.id, "cancel");
          run = await controller.getResearchRun(run.id);
        } catch { /* Report the known state even if cleanup cannot read it. */ }
      }
      const steps = run && db ? await db.agentStep.findMany({ where: { runId: run.id }, orderBy: { sequence: "asc" }, select: { stage: true, status: true, startedAt: true, completedAt: true } }).catch(() => []) : [];
      const destination = path.resolve("docs", "research-validation");
      await mkdir(destination, { recursive: true });
      await writeFile(path.join(destination, "live-vertical.json"), JSON.stringify({
        checkedAt: new Date().toISOString(), status: passed ? "passed" : "failed_or_blocked", sourceUrl, market: { language: "en", region: null }, mode: "report",
        database: database ? path.relative(process.cwd(), database).replace(/\\/g, "/") : null,
        isolation: "Fresh SQLite in prisma/backups, independent test user/project; no business database writes or real-user approval.",
        limits: "Ten-minute test harness deadline only; not a product research-run limit. Single supplied issue and its replies, no other URLs.",
        implementation: "Real controller + LangGraph.js + existing configured model + real GitHub connector; no mocks for model/network/database.",
        transitions, steps, totalDurationMs: Date.now() - startedAt.getTime(), finalStatus: run?.status, stopReason: run?.research.stopReason,
        tasks: run?.research.tasks.map((task) => ({ kind: task.kind, sourceId: task.sourceId, status: task.status, attempts: task.attempts, round: task.round })),
        evidenceCount: run?.research.evidence.length ?? 0, independentUpstreamCount: new Set(run?.research.evidence.map((item) => item.independentKey)).size,
        evidenceKinds: [...new Set(run?.research.evidence.map((item) => item.kind))], evaluationCitationCount, reportReferenceCount,
        exactOriginalQuoteValidation: passed ? "passed" : "not_confirmed", allReportReferencesExist: passed ? "passed" : "not_confirmed",
        sufficiency: run?.research.evaluation?.sufficiency, opportunity: run?.research.evaluation?.opportunity,
        usage: run?.research.usage, failure,
        note: "One real-source narrow-question acceptance case, not a market validation conclusion, whole-source availability claim or old-vs-new quality benchmark. Report contains no original source text, generated report prose, API keys or cookies.",
      }, null, 2) + "\n");
      if (db) await db.$disconnect();
      globalDb.prisma = originalGlobalPrisma;
      if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = originalDatabaseUrl;
    }
  }, 660_000);
});
