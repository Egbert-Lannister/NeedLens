/** Synthetic protocol tests; these are not the live fixed-material comparison. */
import { beforeEach, describe, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({ json: vi.fn(), seal: vi.fn() }));
vi.mock("../model", async original => ({ ...await original<typeof import("../model")>(), researchJson: f.json }));
vi.mock("./bound-evaluation-compile", () => ({ assertBoundEvaluation: f.seal }));
import { assertDecisionBrief, decisionBriefBasis, generateDecisionBrief, renderDecisionBrief, DECISION_BRIEF_SYNTHESIS_REVISION } from "./decision-brief";
import { decisionFrameSchema, type DecisionBriefContent } from "../decision-contract";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan } from "../types";
import type { BoundStatement } from "./bound-evaluation-types";
import { boundHash } from "./bound-evaluation-identity";

function input() {
  const frame = decisionFrameSchema.parse({ protocol: "decision-frame-v1", question: "是否值得核对真实设计项目？", stage: "explore",
    scope: "小型设计团队的修改、确认和交付过程", investmentLimit: "先做项目过程核对",
    options: [{ id: "observe", label: "核对项目", action: "user_validation" }, { id: "hold", label: "暂缓", action: "hold" }, { id: "build", label: "开发", action: "build" }] });
  const plan: ResearchPlan = { objective: frame.question, targetUsers: "小型设计团队", hypotheses: [{ id: "h1", question: "是否有具体交付困难线索？", importance: "core", requiresDirectFeedback: false }],
    markets: [{ language: "zh", priority: 1 }], sourceIds: ["web"], tasks: [], assumptions: [], decisionFrame: frame };
  const evidence: EvidenceRecord[] = [0, 1].map(i => ({ id: "e" + i, sourceId: "web", url: "https://example.invalid/" + i,
    text: i ? "提供方文档说明已有版本对照功能。" : "作者自述一次发布用了旧图。", kind: i ? "product_description" : "discussion", language: "zh",
    retrievedAt: "2026-10-25T00:00:00.000Z", method: "synthetic-fixture", completeness: "full", contentHash: "hash" + i, independentKey: "thread" + i, hypothesisIds: ["h1"] }));
  const statements = evidence.map((e, i) => ({ id: "s" + i, hypothesisId: "h1", kind: "fact", role: i ? "oppose" : "support", market: { language: "zh" }, text: e.text,
    selectionRefs: ["q" + i], bindings: [{ ref: "q" + i, evidenceId: e.id, quote: e.text, contentHash: e.contentHash, context: { before: "", after: "" },
      source: { sourceId: e.sourceId, url: e.url, language: e.language, kind: e.kind, completeness: e.completeness, retrievedAt: e.retrievedAt } }] })) as BoundStatement[];
  const evaluation = { sufficiency: "partial", opportunity: "uncertain", hypotheses: [{ hypothesisId: "h1", status: "insufficient" }],
    conflicts: [], unknowns: ["缺少真实项目记录；未观察重复发生或付费。"], needsUserEvidence: true, needsPublicEvidence: false,
    boundEvaluation: { protocol: "bound-statements-v1", compileHash: "sealed", planHash: "plan-hash", evidenceHash: "evidence-hash", statements,
      reviews: statements.map(statement => ({ statementId: statement.id, status: "pass" })) } } as unknown as ResearchEvaluation;
  return { userId: "synthetic-owner", plan, evidence, evaluation };
}
function content(): DecisionBriefContent {
  return { recommendation: { optionId: "observe", headline: "先核对真实交付过程", rationale: "这些线索值得检查，但不足以决定开发。", statementIds: ["s0", "s1"] },
    findings: [{ title: "交付文件对应值得核对", statementIds: ["s0"], implication: "把设计修改和最终交付分开检查。" }],
    alternatives: [{ explanation: "已有办法可能够用", statementIds: ["s1"], implication: "先了解现有版本对照为何没有采用。" }],
    unknowns: [{ id: "frequency", question: "是否反复发生？", decisionImpact: "若只是偶发则暂缓开发。", method: "project_records", statementIds: ["s0"] }],
    nextStep: { title: "回看最近真实项目", method: "project_records", unknownIds: ["frequency"], materials: ["原始意见、素材版本、交付文件"],
      steps: ["对照意见、确认和最终导出文件"], observations: ["记录错误位置和额外工作"], changeConditions: [{ condition: "若已有流程足以解决则暂缓", optionId: "hold" }] },
    limitations: ["匿名自述没有独立核实，不能推算发生率。"] };
}
type ReviewPayload = { fragments: Array<{ id: string }>; globalChecks: string[] };
const usage = (purpose: string) => ({ purpose, model: "synthetic-model", inputTokens: 1, outputTokens: 1, totalTokens: 2, durationMs: 1, estimatedCostUsd: null, status: "success", createdAt: "2026-10-25T00:00:00.000Z" });
function install(draft = content(), verdict = "bounded") {
  f.json.mockImplementation(async (_u: string, purpose: string, _system: string, payload: ReviewPayload) => ({
    data: purpose.endsWith("_review") ? { checks: [...payload.fragments.map(item => item.id), ...payload.globalChecks].map(id => ({ id, verdict })) } : draft,
    usage: usage(purpose),
  }));
}
beforeEach(() => { f.json.mockReset(); f.seal.mockReset(); install(); });

describe("decision brief is a separately reviewed interpretation over sealed evidence", () => {
  it("can recommend bounded user validation while research remains insufficient, preserving originals and limitations", async () => {
    const source = input(), before = boundHash(source.evaluation), result = await generateDecisionBrief(source);
    expect(result.brief.content.recommendation.optionId).toBe("observe");
    expect(result.brief.evaluationHash).toBe("sealed");
    expect(result.brief.counterEvidenceStatementIds).toEqual(["s1"]);
    expect(result.usage).toHaveLength(2);
    expect(f.json).toHaveBeenCalledTimes(2);
    expect(boundHash(source.evaluation)).toBe(before);
    const markdown = renderDecisionBrief(result.brief, source.plan, source.evaluation, source.evidence);
    for (const expected of ["作者自述一次发布用了旧图", "提供方文档说明已有版本对照功能", "综合判断（推断）", "尚未执行", "原始意见、素材版本、交付文件", "缺少真实项目记录"])
      expect(markdown).toContain(expected);
  });
  it("does not bypass the existing evaluation seal", async () => {
    f.seal.mockImplementation(() => { throw Error("BOUND_EVALUATION_COMPILE_CHANGED"); });
    await expect(generateDecisionBrief(input())).rejects.toThrow("BOUND_EVALUATION_COMPILE_CHANGED");
    expect(f.json).not.toHaveBeenCalled();
  });
  it.each(["unsupported", "uncertain"])("withholds a synthesis with %s semantic checks without regenerating", async verdict => {
    install(content(), verdict);
    await expect(generateDecisionBrief(input())).rejects.toMatchObject({ code: "DECISION_BRIEF_REVIEW_REJECTED" });
    expect(f.json).toHaveBeenCalledTimes(2);
  });
  it("rejects unregistered or unchecked statement IDs before semantic review", async () => {
    const draft = content(); draft.findings[0].statementIds = ["invented"]; install(draft);
    await expect(generateDecisionBrief(input())).rejects.toMatchObject({ code: "DECISION_BRIEF_UNREVIEWED_REFERENCE" });
    expect(f.json).toHaveBeenCalledOnce();
  });
  it.each(["excluded", "changed", "unreviewed"])("does not grant synthesis access to %s material", async condition => {
    const source = input();
    if (condition === "excluded") source.evidence[0].metadata = { excluded: true };
    if (condition === "changed") source.evidence[0].contentHash = "changed";
    if (condition === "unreviewed") source.evaluation.boundEvaluation!.reviews[0].status = "uncertain";
    expect(decisionBriefBasis(source).statements.map(s => s.id)).not.toContain("s0");
    await expect(generateDecisionBrief(source)).rejects.toMatchObject({ code: "DECISION_BRIEF_UNREVIEWED_REFERENCE" });
    const request = f.json.mock.calls[0][3];
    expect(request.sourceStatements.some((s: { id: string }) => s.id === "s0")).toBe(false);
  });
  it("requires opposition in reasoning, not merely an appended source list", async () => {
    const draft = content(); draft.recommendation.statementIds = ["s0"]; draft.alternatives = []; install(draft);
    await expect(generateDecisionBrief(input())).rejects.toMatchObject({ code: "DECISION_BRIEF_COUNTEREVIDENCE_OMITTED" });
  });
  it("keeps a context-only basis from becoming permission to build", async () => {
    const source = input(); source.evaluation.boundEvaluation!.statements.forEach(statement => { statement.role = "context"; });
    source.evaluation.sufficiency = "sufficient"; source.evaluation.opportunity = "promising";
    const draft = content(); draft.recommendation.optionId = "build"; install(draft);
    await expect(generateDecisionBrief(source)).rejects.toMatchObject({ code: "DECISION_BRIEF_BUILD_NOT_AUTHORIZED" });
  });
  it("requires the selected action and conditional choices to belong to the approved frame", async () => {
    const draft = content(); draft.nextStep.changeConditions[0].optionId = "foreign"; install(draft);
    await expect(generateDecisionBrief(input())).rejects.toMatchObject({ code: "DECISION_BRIEF_UNKNOWN_OPTION" });
  });
  it("allows an empty corpus to remain unknown without inventing source findings or a product recommendation", async () => {
    const source = input(); source.evidence = []; source.evaluation.boundEvaluation!.statements = []; source.evaluation.boundEvaluation!.reviews = [];
    const draft = content(); draft.recommendation.optionId = "hold"; draft.recommendation.statementIds = []; draft.findings = []; draft.alternatives = []; draft.unknowns[0].statementIds = [];
    install(draft); const result = await generateDecisionBrief(source);
    expect(result.brief.basisStatementIds).toEqual([]);
    expect(result.brief.sourceLimitations).toEqual(source.evaluation.unknowns);
  });
  it("rejects a saved brief after frame, evaluation or content changes", async () => {
    const source = input(), { brief } = await generateDecisionBrief(source);
    const changedFrame = structuredClone(source.plan); changedFrame.decisionFrame!.investmentLimit = "different";
    expect(() => assertDecisionBrief(brief, changedFrame, source.evaluation, source.evidence)).toThrow("DECISION_BRIEF_STALE_INPUT");
    const changedEvaluation = structuredClone(source.evaluation); changedEvaluation.boundEvaluation!.compileHash = "other";
    expect(() => assertDecisionBrief(brief, source.plan, changedEvaluation, source.evidence)).toThrow("DECISION_BRIEF_STALE_INPUT");
    const changedContent = structuredClone(brief); changedContent.content.recommendation.headline = "proven market";
    expect(() => assertDecisionBrief(changedContent, source.plan, source.evaluation, source.evidence)).toThrow("DECISION_BRIEF_CHANGED_CONTENT");
  });
  it("requires complete distinct review coverage, even if every received verdict says bounded", async () => {
    f.json.mockImplementation(async (_u: string, purpose: string, _system: string, payload: ReviewPayload) => ({
      data: purpose.endsWith("_review") ? { checks: [...payload.fragments, ...payload.globalChecks].map(() => ({ id: "decision_consistency", verdict: "bounded" })) } : content(),
      usage: usage(purpose),
    }));
    await expect(generateDecisionBrief(input())).rejects.toMatchObject({ code: "DECISION_BRIEF_INVALID_STRUCTURE" });
  });
  it("projects the same sealed scope gaps to drafting and review without exposing a non-passed candidate as evidence", async () => {
    const source = input(), seal = source.evaluation.boundEvaluation!;
    source.plan.markets.push({ language: "en", priority: 1 });
    source.evidence.forEach(item => { item.language = "en"; });
    seal.statements.forEach(statement => { statement.market = { language: "en" }; statement.bindings.forEach(binding => { binding.source.language = "en"; }); });
    const rejectedText = "Rejected synthetic source event must not become a brief premise.";
    const rejected = structuredClone(seal.statements[0]);
    rejected.id = "s-withheld"; rejected.text = rejectedText; rejected.market = { language: "zh" }; rejected.selectionRefs = ["q-withheld"];
    seal.statements.push(rejected);
    seal.reviews.push({ ...seal.reviews[0], statementId: rejected.id, status: "needs_revision", reason: "Rejected synthetic explanation must remain unavailable." });
    seal.scopes = ["zh", "en"].map(language => ({ id: "scope-" + language, hypothesisId: "h1", market: { language: language as "zh" | "en" },
      selectionRefs: language === "zh" ? ["q-withheld"] : ["q0", "q1"], pendingReviews: 0, technicalFailures: 0, withheldOpposition: 0, reviewedNonOpposition: [] }));
    seal.sufficiencyAudit = [{ scopeId: "scope-zh", unrepresentedSelectionRefs: ["q-withheld"], unresolvedStatementIds: [rejected.id], retainedRejected: [] },
      { scopeId: "scope-en", unrepresentedSelectionRefs: [], unresolvedStatementIds: [], retainedRejected: [] }];
    source.evaluation.unknowns = ["[hypothesis:h1] [market:zh] Some proposed statements were not verified; their scope is unresolved.", "This run has not established payment."];
    source.evaluation.hypotheses[0].gaps = [...source.evaluation.unknowns];
    const before = boundHash(source.evaluation);
    await generateDecisionBrief(source);
    const draft = f.json.mock.calls[0][3], review = f.json.mock.calls[1][3];
    expect(draft.synthesisRevision).toBe(DECISION_BRIEF_SYNTHESIS_REVISION);
    expect(review.synthesisRevision).toBe(DECISION_BRIEF_SYNTHESIS_REVISION);
    expect(review.assessment).toEqual(draft.assessment);
    expect(draft.assessment).toMatchObject({ evaluationHash: "sealed", sufficiency: "partial", opportunity: "uncertain",
      hypotheses: [{ hypothesisId: "h1", status: "insufficient", gaps: source.evaluation.unknowns }],
      scopes: [{ scopeId: "scope-zh", market: { language: "zh" }, acceptedStatementIds: [], registeredCandidateCount: 1, reviewRecordCount: 1,
        notPassedCandidateCount: 1, unrepresentedSelectionCount: 1, unresolvedStatementCount: 1 },
      { scopeId: "scope-en", market: { language: "en" }, acceptedStatementIds: ["s0", "s1"], notPassedCandidateCount: 0, unrepresentedSelectionCount: 0 }] });
    for (const payload of [draft, review]) {
      expect(payload.sourceLimitations).toEqual(source.evaluation.unknowns);
      expect(payload.sourceStatements.map((item: { id: string }) => item.id)).toEqual(["s0", "s1"]);
      expect(JSON.stringify(payload)).not.toContain(rejectedText);
      expect(JSON.stringify(payload)).not.toContain("Rejected synthetic explanation");
      expect(payload.assessment.scopes[0].market.region).toBeUndefined();
    }
    expect(boundHash(source.evaluation)).toBe(before);
  });
  it("instructs both model stages to distinguish run metadata, language scopes and selected-quote qualifications", async () => {
    await generateDecisionBrief(input());
    const draftSystem = f.json.mock.calls[0][2] as string, reviewSystem = f.json.mock.calls[1][2] as string;
    // These assert the transmitted contract, not a claim that a mocked model
    // can semantically validate prose. Live quality is assessed separately.
    for (const system of [draftSystem, reviewSystem]) {
      expect(system).toContain("Language is not geography");
      expect(system).toContain("selected_quote_only");
      expect(system).toContain("sourceLimitations");
      expect(system).toContain("assessment.scopes");
      expect(system).toContain("unrepresented selections");
    }
    expect(draftSystem).toContain("没有已审阅材料");
    expect(draftSystem).toContain("never an external factual assertion");
    expect(reviewSystem).toContain("Do not require one quoted source to prove the run-wide insufficient/uncertain status");
    expect(reviewSystem).toContain("Metadata cannot supply source events");
    expect(reviewSystem).toContain("each external premise to have its own valid source references");
    expect(reviewSystem).toContain("dropping distinct limits is not");
  });
  it.each(["bounded", "unsupported", "uncertain"])("retains an optional review reason without changing a %s verdict", async verdict => {
    const reason = "Synthetic assessment:sealed authorizes only this run's status, not external facts.";
    f.json.mockImplementation(async (_u: string, purpose: string, _system: string, payload: ReviewPayload) => ({
      data: purpose.endsWith("_review") ? { checks: [...payload.fragments.map(item => item.id), ...payload.globalChecks].map(id => ({ id, verdict, reason })) } : content(),
      usage: usage(purpose),
    }));
    const source = input();
    if (verdict !== "bounded") {
      await expect(generateDecisionBrief(source)).rejects.toMatchObject({ code: "DECISION_BRIEF_REVIEW_REJECTED" });
    } else {
      const { brief } = await generateDecisionBrief(source);
      expect(brief.review.checks.every(check => check.reason === reason)).toBe(true);
      expect(brief.protocol).toBe("decision-brief-v1");
      const priorFormat = structuredClone(brief);
      priorFormat.review.checks.forEach(check => { delete check.reason; });
      expect(() => assertDecisionBrief(priorFormat, source.plan, source.evaluation, source.evidence)).not.toThrow();
      expect(priorFormat.inputHash).toBe(brief.inputHash);
      expect(priorFormat.review.contentHash).toBe(brief.review.contentHash);
    }
    expect(f.json).toHaveBeenCalledTimes(2);
  });
});
