/** Explicit opt-in: exercises real configured models, never publishes business results. */
import { afterAll, describe, expect, it } from "vitest";
import { loadEnvConfig } from "@next/env";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { planResearch } from "./planner";
import { evaluateResearch } from "./evaluator";
import { generateResearchArtifacts } from "./artifacts";
import { initialMarkets } from "./markets";
import type { UsageRecord } from "./types";

const enabled = process.env.RESEARCH_MODEL_PROBE === "1";
if (enabled) loadEnvConfig(process.cwd());
const cases = [
  { id: "consumer", objective: "研究双职工家庭是否需要一个每周备餐规划工具，目标用户是需要兼顾工作和做饭的家庭，优先中文市场。", audience: "双职工家庭" },
  { id: "developer", objective: "Evaluate whether maintainers of public TypeScript libraries need a tool to group duplicate bug reports. Study Chinese and English language users separately.", audience: "Open source maintainers" },
  { id: "question", objective: "只研究中文市场：自由职业设计师管理客户修改意见时，最常遇到哪些问题、已有替代方法是什么？本次先回答问题，不预设要做产品。", audience: "自由职业设计师" },
  { id: "sparse", objective: "Does a Quarkblossom quantum poetry subscription solve a real need? The intended audience is experimental poets, but no customer evidence currently exists.", audience: "Experimental poets (provisional)" },
];
const results: unknown[] = [];
describe.skipIf(!enabled)("real model protocol acceptance (not market validation)", () => {
  for (const fixture of cases) it(fixture.id, async () => {
    const start = Date.now();
    const userId = process.env.RESEARCH_PROBE_USER_ID || "source-probe";
    const usage: UsageRecord[] = [];
    const input = { userId, project: { title: fixture.id, ideaDescription: fixture.objective, targetUsers: fixture.audience }, objective: fixture.objective, answers: {}, markets: initialMarkets(fixture.objective), sourceIds: ["web", "github", "hackernews", "v2ex"] };
    let planned = await planResearch(input);
    usage.push(...planned.usage);
    if (!planned.plan) {
      const answers = Object.fromEntries(planned.questions.map(q => [q.id, "未知；请基于已给出的目标人群制定公开资料研究计划，将其余信息记录为假设。不要扩大目标。"]));
      planned = await planResearch({ ...input, answers, history: [{ role: "user", content: "Proceed with explicit assumptions for unknowns; public evidence only." }] });
      usage.push(...planned.usage);
    }
    expect(planned.plan).not.toBeNull();
    const plan = planned.plan!;
    // Empty evidence is an intentional fixture, not a failed source call or a no-demand finding.
    const evaluated = await evaluateResearch({ userId, plan, evidence: [] });
    usage.push(...evaluated.usage);
    expect(evaluated.evaluation.sufficiency).toBe("insufficient");
    expect(evaluated.evaluation.opportunity).toBe("uncertain");
    const artifacts = await generateResearchArtifacts({ userId, plan, evaluation: evaluated.evaluation, evidence: [], mode: fixture.id === "sparse" ? "experiment" : "report" });
    usage.push(...artifacts.usage);
    if (fixture.id === "sparse") expect(artifacts.prd).toContain("UNVALIDATED");
    else expect(artifacts.prd).toBeUndefined();
    results.push({ case: fixture.id, status: "passed", markets: plan.markets, hypotheses: plan.hypotheses.length, tasks: plan.tasks.length, sufficiency: evaluated.evaluation.sufficiency, opportunity: evaluated.evaluation.opportunity, mode: fixture.id === "sparse" ? "experiment" : "report", durationMs: Date.now()-start, usage, note: "Real configured LLM; intentionally empty evidence fixture. Not a research finding or old-vs-new quality benchmark." });
  }, 900_000);
  afterAll(async () => {
    if (!enabled) return;
    const directory = resolve("docs", "research-validation");
    await mkdir(directory, { recursive: true });
    await writeFile(resolve(directory, "model-protocol.json"), JSON.stringify({ checkedAt: new Date().toISOString(), totalCases: cases.length, completedCases: results.length, results }, null, 2)+"\n");
  });
});
