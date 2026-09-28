import { describe, expect, it } from "vitest";
import { computeWorthScore } from "@/lib/signals/worth-score";
import { VALIDATION_AGENT_STAGES } from "@/lib/agent/types";
import type { EvidenceCountSnapshot } from "@/lib/agent/policy";
import { enforceEvidenceGuardrails, independentEvidenceCount } from "./evaluator";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan } from "./types";

/**
 * Controlled offline regression comparison, NOT a live-model quality benchmark.
 * Both policies receive the same synthetic corpus per case. The legacy column
 * executes its real count-based Worth Score; v2 executes its real reference,
 * independence, feedback and market guardrails against a supplied candidate
 * evaluation. Collection recall, model accuracy, operator clicks, latency and
 * API spend cannot be inferred from these fixtures and are intentionally absent.
 */
const record = (id: string, language: "zh" | "en", sourceId: string, text: string, kind: EvidenceRecord["kind"] = "user_statement"): EvidenceRecord => ({
  id, sourceId, text, language, kind, url: `https://example.org/${id}`, retrievedAt: "2026-09-28T00:00:00Z", method: "offline_synthetic_fixture",
  completeness: "full", independentKey: id, contentHash: id, hypothesisIds: ["h1"], metadata: { languageVerified: true },
});
const cases = [
  {
    name: "consumer", objective: "Can a household meal planner address recurring planning pain?", direct: true,
    records: [
      record("c1", "zh", "appstore", "每天想晚餐吃什么很费时间。"),
      { ...record("c2", "zh", "reddit", "每天想晚餐吃什么很费时间。"), contentHash: "c1" },
      { ...record("c3", "zh", "web", "每天想晚餐吃什么很费时间。"), contentHash: "c1" },
    ], expected: { sufficiency: "partial", opportunity: "promising", independent: 1, languages: 1 },
  },
  {
    name: "developer", objective: "Do maintainers across both language markets lose time to issue triage?", direct: true,
    records: [record("d1", "zh", "github", "我每天要花一小时给 issue 分类。"), record("d2", "zh", "v2ex", "我的项目每天分诊问题需要两小时。"), record("d3", "en", "github", "I spend an hour on issue triage every day."), record("d4", "en", "stackoverflow", "Manual issue classification takes me two hours daily.")],
    expected: { sufficiency: "sufficient", opportunity: "promising", independent: 4, languages: 2 },
  },
  {
    name: "question", objective: "Which documented export formats are supported by these note-taking tools?", direct: false,
    records: [record("q1", "zh", "web", "甲产品支持导出 Markdown。", "article"), record("q2", "zh", "web", "乙产品支持导出 CSV。", "article"), record("q3", "en", "web", "Product A supports Markdown export.", "article"), record("q4", "en", "web", "Product B supports CSV export.", "article")],
    expected: { sufficiency: "sufficient", opportunity: "uncertain", independent: 4, languages: 2 },
  },
  {
    name: "sparse", objective: "Do submarine gardeners need an automatic seed-sharing marketplace?", direct: true,
    records: [] as EvidenceRecord[], expected: { sufficiency: "insufficient", opportunity: "uncertain", independent: 0, languages: 0 },
  },
] as const;

function candidate(records: readonly EvidenceRecord[], questionOnly: boolean): ResearchEvaluation {
  return {
    hypotheses: [{ hypothesisId: "h1", status: "supported", supportingEvidenceIds: records.map((item) => item.id), opposingEvidenceIds: [], rationale: "Candidate claim provided by this synthetic test fixture", gaps: [], citations: records.map((item) => ({ evidenceId: item.id, quote: item.text })) }],
    sufficiency: "sufficient", opportunity: questionOnly ? "uncertain" : "promising", summary: "Synthetic candidate evaluation", conflicts: [], unknowns: [], nextActions: [], needsUserEvidence: false, suggestedTasks: [],
    marketFindings: (["zh", "en"] as const).map((language) => ({ language, summary: `Synthetic ${language} fixture evidence`, evidenceIds: records.filter((item) => item.language === language).map((item) => item.id) })),
  };
}
function legacyCounts(records: readonly EvidenceRecord[]): EvidenceCountSnapshot {
  return {
    survey_responses: 0, search_signals: 0, alternatives: 0,
    public_comments: records.filter((item) => item.kind === "user_statement" && item.sourceId !== "github").length,
    github_records: records.filter((item) => item.sourceId === "github").length,
    github_repos: new Set(records.filter((item) => item.sourceId === "github").map((item) => item.independentKey)).size,
    extracted_pages: records.filter((item) => item.kind === "article").length,
  };
}

describe("offline matched-corpus policy comparison (not live research performance)", () => {
  it.each(cases)("$name: preserves traceability and distinguishes answerability from a build score", (item) => {
    const records: EvidenceRecord[] = [...item.records];
    const plan: ResearchPlan = {
      objective: item.objective, targetUsers: "Synthetic fixture audience", markets: [{ language: "zh", priority: 1 }, { language: "en", priority: 1 }],
      hypotheses: [{ id: "h1", question: item.objective, importance: "core", requiresDirectFeedback: item.direct }],
      sourceIds: [...new Set(records.map((record) => record.sourceId)), "web"], tasks: [], assumptions: ["Synthetic inputs; no live collection or model call"],
    };
    const oldResult = computeWorthScore({ demand_strength: "high", counts: legacyCounts(records) });
    const newResult = enforceEvidenceGuardrails(candidate(records, item.name === "question"), plan, records);
    expect(newResult).toMatchObject({ sufficiency: item.expected.sufficiency, opportunity: item.expected.opportunity });
    expect(independentEvidenceCount(records)).toBe(item.expected.independent);
    expect(new Set(records.map((record) => record.language)).size).toBe(item.expected.languages);
    const citations = newResult.hypotheses.flatMap((finding) => finding.citations ?? []);
    expect(citations).toHaveLength(records.length);
    expect(citations.every((citation) => records.some((record) => record.id === citation.evidenceId && record.text.includes(citation.quote)))).toBe(true);
    if (item.name === "consumer") expect(newResult.unknowns.join(" ")).toContain("coverage is incomplete: en");
    if (item.name === "question" || item.name === "sparse") {
      expect(oldResult.grade).toBe("NO_GO");
      expect(newResult.opportunity).toBe("uncertain");
    }
    expect(VALIDATION_AGENT_STAGES).toContain("import_github");
    // A fixed legacy stage is not evidence that a GitHub call actually happened.
    if (item.name === "consumer" || item.name === "question") expect(records.every((record) => record.sourceId !== "github")).toBe(true);
  });

  it("detects repost dependence that the legacy count-only inputs cannot represent", () => {
    const repeated: EvidenceRecord[] = [...cases[0].records];
    const independent = repeated.map((item) => ({ ...item, contentHash: item.id }));
    expect(computeWorthScore({ demand_strength: "high", counts: legacyCounts(repeated) })).toEqual(computeWorthScore({ demand_strength: "high", counts: legacyCounts(independent) }));
    expect(independentEvidenceCount(repeated)).toBe(1);
    expect(independentEvidenceCount(independent)).toBe(3);
  });
});
