import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DecisionBrief, DecisionFrame } from "@/lib/research/decision-contract";
import { DecisionBriefView } from "./DecisionBriefView";
import { DecisionFrameEditor } from "./DecisionFrameEditor";

const frame: DecisionFrame = {
  protocol: "decision-frame-v1", question: "是否进入真实设计项目核对？", stage: "explore",
  scope: "商业设计团队最近完成的项目", investmentLimit: "先核对项目，不投入开发",
  options: [{ id: "review", action: "user_validation", label: "核对真实项目" }, { id: "hold", action: "hold", label: "暂缓投入" }],
};
const brief: DecisionBrief = {
  protocol: "decision-brief-v1", frame, inputHash: "input", evaluationHash: "evaluation",
  content: {
    recommendation: { optionId: "review", headline: "先检查意见和版本如何对应", rationale: "需要区分遗漏和方向理解偏差。", statementIds: ["s1"] },
    findings: [{ title: "旧版审批线索", statementIds: ["s1"], implication: "查清确认指向的文件。" }],
    alternatives: [{ explanation: "已有审批流程可能足够", statementIds: ["s2"], implication: "同时检查顺利交付的项目。" }],
    unknowns: [{ id: "u1", question: "误批发生在哪一步？", decisionImpact: "影响原型是否值得做。", method: "project_records", statementIds: [] }],
    nextStep: { title: "回看最近的设计交付", method: "project_records", unknownIds: ["u1"], materials: ["原始修改意见、导出文件及批准记录"], steps: ["将意见、版本、导出和客户确认逐项对应"], observations: ["记录额外核对次数和具体后果"], changeConditions: [{ condition: "清楚的确认模板已能解决时", optionId: "hold" }] },
    limitations: ["不能推算发生率"],
  },
  basisStatementIds: ["s1", "s2"], counterEvidenceStatementIds: ["s2"], sourceLimitations: ["来源身份未独立核验"],
  review: { status: "pass", reviewer: "model", humanReview: false, model: "test", inputHash: "input", contentHash: "content", checks: [{ id: "recommendation", verdict: "bounded" }] },
  generatedAt: "2026-10-25T12:00:00.000Z",
};

describe("decision UI rendering", () => {
  it("renders the actual recommendation, decision impact, procedure and conditional choice", () => {
    const html = renderToStaticMarkup(createElement(DecisionBriefView, { brief, zh: true, revision: 2, onStatement: () => {} }));
    for (const text of ["先检查意见和版本如何对应", "影响原型是否值得做", "将意见、版本、导出和客户确认逐项对应", "清楚的确认模板已能解决时", "暂缓投入", "来源身份未独立核验", "尚未执行"])
      expect(html).toContain(text);
    expect(html).toContain("依据 1");
    expect(html).toContain("依据 2");
    expect(html).not.toContain("已有支持依据，可进入下一步产品验证");
  });
  it("leaves an old plan without an implicit decision frame and offers an explicit add action", () => {
    const html = renderToStaticMarkup(createElement(DecisionFrameEditor, { objective: "旧研究目标", editable: true, zh: true, onChange: () => {} }));
    expect(html).toContain("添加决策对象");
    expect(html).toContain("尚未记录待选行动与投入边界");
    expect(html).not.toContain("<textarea");
  });
  it("shows the approved decision boundary read-only without remove or add actions", () => {
    const html = renderToStaticMarkup(createElement(DecisionFrameEditor, { value: frame, objective: frame.question, editable: false, zh: true, onChange: () => {} }));
    expect(html).toContain("商业设计团队最近完成的项目");
    expect(html).toContain("先核对项目，不投入开发");
    expect(html).toContain("disabled");
    expect(html).not.toContain("移除本轮决策对象");
  });
});
