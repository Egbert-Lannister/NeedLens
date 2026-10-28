import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ResearchRunView } from "@/lib/research/types";
import type { DecisionBrief, DecisionFrame } from "@/lib/research/decision-contract";
import { researchResultView } from "./research-result-view";
import { LocaleProvider } from "@/components/locale-provider";
import { ResearchResultOverview } from "./ResearchResultOverview";

function fixture() {
  return { research: {
    stopReason: "no_new_evidence",
    plan: { markets: [{ language: "zh" }, { language: "en" }] },
    evidence: [{ id: "original", contentHash: "current", kind: "discussion", language: "en" }, { id: "snippet", kind: "search_snippet", language: "zh" }],
    tasks: [{ round: 1, status: "failed", sourceId: "v2ex" }, { round: 2, status: "completed", sourceId: "hackernews", checkpointId: "checkpoint" }],
    evaluation: { boundEvaluation: {
      selectedStatementIds: ["context", "rejected", "withdrawn", "changed"],
      statements: [
        { id: "context", role: "context", text: "A historical personal experience", bindings: [{ evidenceId: "original", contentHash: "current" }] },
        { id: "rejected", role: "support", bindings: [{ evidenceId: "original", contentHash: "current" }] },
        { id: "withdrawn", bindings: [{ evidenceId: "no-longer-available", contentHash: "current" }] },
        { id: "changed", bindings: [{ evidenceId: "original", contentHash: "old" }] },
        { id: "other", role: "oppose", bindings: [{ evidenceId: "original", contentHash: "current" }] },
      ],
      reviews: [{ statementId: "context", status: "pass" }, { statementId: "rejected", status: "uncertain" }, { statementId: "withdrawn", status: "pass" }, { statementId: "changed", status: "pass" }, { statementId: "other", status: "pass" }],
    } },
  } } as unknown as ResearchRunView;
}

describe("research result presentation", () => {
  it("keeps background roles and withholds rejected, withdrawn or changed sources", () => {
    const result = researchResultView(fixture());
    expect(result.featured.map(s => [s.id, s.role])).toEqual([["context", "context"]]);
    expect(result.additional.map(s => s.id)).toEqual(["other"]);
  });
  it("does not expose statements after source purge or ambiguous review records", () => {
    const run = fixture();
    run.research.evaluation!.boundEvaluation!.reviews.push({ statementId: "context", status: "uncertain" } as never);
    expect(researchResultView(run).featured).toEqual([]);
    run.research.stopReason = "source_purged";
    expect(researchResultView(run).additional).toEqual([]);
  });
  it("does not treat snippets as original language coverage or failed tasks as no demand", () => {
    const result = researchResultView(fixture());
    expect(result.missingLanguages).toEqual(["zh"]);
    expect(result.originals).toBe(1);
    expect(result.snippets).toBe(1);
    expect(result.failedSources).toEqual(["v2ex"]);
    expect(result.rounds).toEqual([{ round: 1, completed: 0, failed: 1, continuations: 0 }, { round: 2, completed: 1, failed: 0, continuations: 1 }]);
  });
});

function briefFixture() {
  const run = fixture();
  const frame: DecisionFrame = {
    protocol: "decision-frame-v1", question: "是否值得核对设计师的真实修改项目？", stage: "explore",
    scope: "制作品牌宣传材料的小型设计团队", investmentLimit: "本轮只决定是否进入项目核对",
    options: [{ id: "observe", action: "user_validation", label: "核对真实项目" }, { id: "hold", action: "hold", label: "暂缓" }],
  };
  const brief: DecisionBrief = {
    protocol: "decision-brief-v1", inputHash: "input-current", evaluationHash: "evaluation-current", frame,
    content: {
      recommendation: { optionId: "observe", headline: "先核对意见到交付的具体过程", rationale: "现有线索适合形成待验证问题。", statementIds: ["context"] },
      findings: [{ title: "存在历史经历线索", statementIds: ["context"], implication: "可用于确定观察问题，不能据此推算发生率。" }],
      alternatives: [{ explanation: "现有流程可能已经足够", statementIds: ["other"], implication: "保留顺利项目作为对照。" }],
      unknowns: [{ id: "u1", question: "错误在哪一步出现？", decisionImpact: "决定下一步验证的范围", method: "project_records", statementIds: [] }],
      nextStep: { title: "回看最近两个项目", method: "project_records", unknownIds: ["u1"], materials: ["原始意见和最终交付文件"], steps: ["把每条意见对应到素材版本"], observations: ["出现重复核对的环节"], changeConditions: [{ condition: "现有流程已经足够时", optionId: "hold" }] },
      limitations: ["当前材料不能代表国内设计师的发生率"],
    },
    basisStatementIds: ["context", "other"], counterEvidenceStatementIds: ["other"], sourceLimitations: ["历史作者自述"],
    review: { status: "pass", reviewer: "model", humanReview: false, model: "test", inputHash: "input-current", contentHash: "content-current", checks: [{ id: "recommendation", verdict: "bounded" }] },
    generatedAt: "2026-10-25T12:00:00.000Z",
  };
  run.research.plan!.decisionFrame = frame;
  run.research.evaluation!.boundEvaluation!.compileHash = brief.evaluationHash;
  run.research.artifacts = { report: "legacy report", actionPlan: "legacy action", decisionBrief: brief };
  return { run, brief };
}

describe("decision brief visibility", () => {
  it("presents the server decision without promoting contextual basis", () => {
    const { run, brief } = briefFixture();
    const result = researchResultView(run);
    expect(result.decisionBrief).toEqual(brief);
    expect(result.statements.find(statement => statement.id === "context")?.role).toBe("context");
    expect(result.briefWithheld).toBe(false);
  });
  it("does not fabricate a brief for historical results", () => {
    expect(researchResultView(fixture()).decisionBrief).toBeNull();
    expect(researchResultView(fixture()).briefWithheld).toBe(false);
  });
  it("does not treat a framed result with a server-withheld brief as a legacy verdict", () => {
    const { run } = briefFixture();
    delete run.research.artifacts!.decisionBrief;
    expect(researchResultView(run).decisionBrief).toBeNull();
    expect(researchResultView(run).briefWithheld).toBe(true);
  });
  it("withholds the whole brief after a referenced source is removed or excluded", () => {
    const { run } = briefFixture();
    run.research.evidence[0].metadata = { excluded: true };
    expect(researchResultView(run).decisionBrief).toBeNull();
    expect(researchResultView(run).briefWithheld).toBe(true);
    run.research.evidence = [];
    expect(researchResultView(run).decisionBrief).toBeNull();
  });
  it("withholds a stale evaluation or changed decision boundary", () => {
    const { run } = briefFixture();
    run.research.evaluation!.boundEvaluation!.compileHash = "another-evaluation";
    expect(researchResultView(run).decisionBrief).toBeNull();
    run.research.evaluation!.boundEvaluation!.compileHash = "evaluation-current";
    run.research.plan = { ...run.research.plan!, decisionFrame: { ...run.research.plan!.decisionFrame!, investmentLimit: "A different boundary" } };
    expect(researchResultView(run).decisionBrief).toBeNull();
  });
  it("checks nested references and review results, not just the basis list", () => {
    const { run, brief } = briefFixture();
    brief.content.unknowns[0].statementIds = ["withdrawn"];
    expect(researchResultView(run).decisionBrief).toBeNull();
    brief.content.unknowns[0].statementIds = [];
    brief.review.checks[0].verdict = "uncertain";
    expect(researchResultView(run).decisionBrief).toBeNull();
  });
  it("withholds a brief after source purge even if cached references remain", () => {
    const { run } = briefFixture();
    run.research.stopReason = "source_purged";
    expect(researchResultView(run).decisionBrief).toBeNull();
  });
  it("exposes source anchors and download only while the brief basis is visible", () => {
    const { run, brief } = briefFixture();
    run.research.artifacts!.decisionBriefMarkdown = "fixture-only export";
    run.research.evaluation!.hypotheses = [];
    run.research.evaluation!.sufficiency = "sufficient";
    run.research.evaluation!.opportunity = "promising";
    for (const statement of run.research.evaluation!.boundEvaluation!.statements) {
      statement.bindings = statement.bindings.map(binding => ({ ...binding, ref: "test-ref", quote: "原文固定测试片段", source: { sourceId: "web", language: "en", url: "https://example.test/source", publishedAt: null } } as typeof binding));
    }
    const render = () => renderToStaticMarkup(createElement(LocaleProvider, null, createElement(ResearchResultOverview, { run, onEvidence: () => {} })));
    const visible = render();
    expect(visible).toContain('id="research-statement-context"');
    expect(visible).toContain("原文固定测试片段");
    expect(visible).toContain("下载判断简报");
    run.research.evidence[0].metadata = { excluded: true };
    const withheld = render();
    expect(withheld).not.toContain(brief.content.recommendation.headline);
    expect(withheld).not.toContain("原文固定测试片段");
    expect(withheld).not.toContain("下载判断简报");
    expect(withheld).not.toContain("已有支持依据，可进入下一步产品验证");
  });
});
