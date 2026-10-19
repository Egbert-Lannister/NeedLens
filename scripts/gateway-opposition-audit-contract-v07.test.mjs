import test from "node:test";
import assert from "node:assert/strict";
import { buildOppositionAudit, validateOppositionAudit } from "./gateway-opposition-audit-contract-v07.mjs";
const clone = value => JSON.parse(JSON.stringify(value));
const registry = { sourcePassages: {
  "p55-0": { ref: "p55-0", evidenceId: "r56", text: "已有方案足够好。", metadata: { completeness: "full" } },
  "p92-0": { ref: "p92-0", evidenceId: "r93", text: "此工作流一直有用。", metadata: { completeness: "full", author: "one" } },
  "p8-0": { ref: "p8-0", evidenceId: "r9", text: "搜索摘要。", metadata: { completeness: "snippet" } },
  "p100-0": { ref: "p100-0", evidenceId: "r101", text: "只有抱怨，没有满意。", metadata: { completeness: "full" } },
}, reportPassages: {} };
const hypotheses = ["h1", "h2", "h3", "h4", "h5", "h6"].map(hypothesisId => ({ hypothesisId, judgment: "mixed", conclusion: "原混合结论保持。", supportRefs: ["p100-0"], opposeRefs: ["p100-0"], contextRefs: [], unknowns: ["未知保持。"] }));
const raw = { verdict: "needs_revision", summary: "不改原总结。", findingAssessments: Array.from({ length: 49 }, (_, i) => ({ findingId: `finding-${i}`, disposition: "accept", explanation: "原评估保持。" })), hypotheses, marketDifferences: [{ market: "zh", assessment: "原市场。", sourceRefs: ["p92-0"], limitations: [] }, { market: "en", assessment: "原市场。", sourceRefs: [], limitations: ["不足。"] }], limitations: ["原局限。"], nextActions: ["原行动。"] };
const pre = clone(raw); pre.hypotheses[2].opposeRefs = ["p55-0", "p92-0", "p4-0", "p8-0"]; pre.hypotheses[5].opposeRefs = ["p92-0", "p4-0"];
const accepted = clone(raw); accepted.qualityAcceptance = "schema_only"; accepted.aggregateScope = { originalCount: 195 }; accepted.hypotheses.forEach(h => { h.evidenceQuotes = [{ quote: "expanded" }]; }); accepted.marketDifferences.forEach(m => { m.evidenceQuotes = []; });
const aggregateContext = { objective: "验证问题。", audience: "保存内容的人。", hypotheses: hypotheses.map(h => ({ id: h.hypothesisId, question: h.hypothesisId === "h3" ? "Why are existing alternatives insufficient?" : h.hypothesisId === "h6" ? "What signals show unmet needs or satisfaction?" : "Other question" })) };
const reply = { hypotheses: [{ hypothesisId: "h3", opposeRefs: ["p55-0", "p92-0"], rationales: [{ ref: "p55-0", explanation: "明确称已有方案足够好，是不足的反例。" }, { ref: "p92-0", explanation: "有效工作流构成反例。" }], limitations: ["仅个人表达。"] }, { hypothesisId: "h6", opposeRefs: ["p92-0"], rationales: [{ ref: "p92-0", explanation: "工作流有用而不是未满足需求。" }], limitations: ["目标人群未核验。"] }] };

test("request uses only original valid non-snippet candidates per hypothesis and exact questions", () => {
  const built = buildOppositionAudit(pre, accepted, aggregateContext, registry);
  assert.deepEqual(built.context.modelContext.hypotheses.map(h => h.allowedRefs), [["p55-0", "p92-0"], ["p92-0"]]);
  assert.equal(built.context.modelContext.hypotheses[0].question, aggregateContext.hypotheses[2].question);
  assert.equal(built.context.modelContext.hypotheses[0].candidates[0].text, registry.sourcePassages["p55-0"].text);
  const request = JSON.parse(built.bytes); assert.equal(request.model, "gpt-6-luna");
  assert.equal(request.messages[1].content.includes("finding-48"), false);
});

test("normalizes server-added fields and changes ONLY h3/h6 opposeRefs", () => {
  const built = buildOppositionAudit(pre, accepted, aggregateContext, registry), before = clone(accepted);
  const result = validateOppositionAudit(reply, accepted, built.context, registry), expected = clone(raw);
  expected.hypotheses[2].opposeRefs = ["p55-0", "p92-0"]; expected.hypotheses[5].opposeRefs = ["p92-0"];
  assert.deepEqual(result, expected); assert.deepEqual(accepted, before); assert.equal(result.findingAssessments.length, 49);
});

test("disallows new registry refs, snippets, wrong-hypothesis borrowing and unmatched rationales", () => {
  const built = buildOppositionAudit(pre, accepted, aggregateContext, registry);
  for (const ref of ["p100-0", "p8-0", "p4-0", "p55-0"]) {
    const bad = clone(reply); bad.hypotheses[1].opposeRefs = [ref]; bad.hypotheses[1].rationales = [{ ref, explanation: "不能跨范围。" }];
    assert.throws(() => validateOppositionAudit(bad, accepted, built.context, registry), { code: "OPPOSITION_AUDIT_INVALID_OR_WRONG_ROLE_CANDIDATE_REF" });
  }
  const mismatch = clone(reply); mismatch.hypotheses[0].rationales.pop();
  assert.throws(() => validateOppositionAudit(mismatch, accepted, built.context, registry), { code: "OPPOSITION_AUDIT_RATIONALES_NOT_ALIGNED" });
});

test("empty role selection stops unresolved rather than forcing evidence", () => {
  const built = buildOppositionAudit(pre, accepted, aggregateContext, registry), unresolved = clone(reply);
  unresolved.hypotheses[0].opposeRefs = []; unresolved.hypotheses[0].rationales = []; unresolved.hypotheses[0].limitations = ["没有真正满意或足够好的原文。"];
  assert.throws(() => validateOppositionAudit(unresolved, accepted, built.context, registry), { code: "OPPOSITION_AUDIT_UNRESOLVED" });
});

test("hash binds accepted prose, original candidates, aggregate context and registry", () => {
  const built = buildOppositionAudit(pre, accepted, aggregateContext, registry);
  const changed = clone(accepted); changed.hypotheses[2].conclusion = "changed";
  assert.throws(() => validateOppositionAudit(reply, changed, built.context, registry), { code: "OPPOSITION_AUDIT_ACCEPTED_AGGREGATE_CHANGED" });
  const changedRegistry = clone(registry); changedRegistry.sourcePassages["p92-0"].text = "changed";
  assert.throws(() => validateOppositionAudit(reply, accepted, built.context, changedRegistry), { code: "OPPOSITION_AUDIT_REGISTRY_CHANGED" });
  const changedPre = clone(built.context); changedPre.preRepairRaw.hypotheses[2].opposeRefs.push("p100-0");
  assert.throws(() => validateOppositionAudit(reply, accepted, changedPre, registry), { code: "OPPOSITION_AUDIT_CONTEXT_CHANGED" });
  const changedMap = clone(built.context); changedMap.modelContext.hypotheses[0].allowedRefs.push("p100-0");
  assert.throws(() => validateOppositionAudit(reply, accepted, changedMap, registry), { code: "OPPOSITION_AUDIT_CONTEXT_CHANGED" });
});
