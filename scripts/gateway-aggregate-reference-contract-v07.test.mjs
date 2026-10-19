import test from "node:test";
import assert from "node:assert/strict";
import { buildAggregateReferenceRepair, validateAggregateReferenceRepair } from "./gateway-aggregate-reference-contract-v07.mjs";

const clone = value => JSON.parse(JSON.stringify(value));
const registry = { sourcePassages: {
  "p92-0": { ref: "p92-0", evidenceId: "r93", text: "完整原文\r\n 不改变空白", metadata: { completeness: "full", author: "A" } },
  "p101-0": { ref: "p101-0", evidenceId: "r102", text: "其他完整原文", metadata: { completeness: "full", author: "B" } },
  "p8-0": { ref: "p8-0", evidenceId: "r9", text: "搜索摘要", metadata: { completeness: "snippet" } },
}, reportPassages: {} };
const aggregateContext = { expectedHypothesisIds: ["h1", "h2", "h3", "h4", "h5", "h6"], expectedFindingIds: ["shard-1-f1"], aggregateScope: { selectedPassageCount: 3, allOriginalTextsProvidedToAggregate: false } };
const raw = {
  verdict: "needs_revision", summary: "原综合结论不能重写。", findingAssessments: [{ findingId: "shard-1-f1", disposition: "accept", explanation: "原处置保持。" }],
  hypotheses: aggregateContext.expectedHypothesisIds.map(hypothesisId => ({ hypothesisId, judgment: "insufficient", conclusion: "有限结论不可改写。", supportRefs: [], opposeRefs: [], contextRefs: [], unknowns: ["原未知项。"] })),
  marketDifferences: ["zh", "en"].map(market => ({ market, assessment: "原市场陈述。", sourceRefs: [], limitations: ["原限制。"] })),
  limitations: ["总限制。"], nextActions: ["原行动。"],
};
raw.hypotheses[2].opposeRefs = ["p4-0"];
raw.hypotheses[4].contextRefs = ["p145-0", "p13-0"];
raw.hypotheses[5].opposeRefs = ["p4-0"];
raw.marketDifferences[0].sourceRefs = ["p4-0"];
function resolved(context) { return { repairs: context.innerContext.fields.map(field => ({ path: field.path, status: "resolved", sourceRefs: ["p92-0"], explanation: "仅替换为与原结论相符的已选原文引用。" })) }; }

test("maps exactly four malformed aggregate arrays; unused empty arrays are valid", () => {
  const built = buildAggregateReferenceRepair(raw, aggregateContext, registry);
  assert.equal(built.context.innerContext.fields.length, 4);
  assert.deepEqual(built.context.innerContext.fields.map(field => built.context.pathMap.find(mapping => mapping.path === field.path).aggregatePath), ["hypotheses.2.opposeRefs", "hypotheses.4.contextRefs", "hypotheses.5.opposeRefs", "marketDifferences.0.sourceRefs"]);
  assert.deepEqual(built.context.innerContext.sourcePassages, Object.values(registry.sourcePassages));
  assert.equal(JSON.parse(built.bytes).model, "gpt-6-luna");
  assert.deepEqual(built.bytes, buildAggregateReferenceRepair(raw, aggregateContext, registry).bytes);
});

test("changes only source arrays, preserving every aggregate judgment, prose and assessment", () => {
  const before = clone(raw), built = buildAggregateReferenceRepair(raw, aggregateContext, registry);
  const fixed = validateAggregateReferenceRepair(resolved(built.context), raw, built.context, registry);
  const expected = clone(raw);
  expected.hypotheses[2].opposeRefs = ["p92-0"]; expected.hypotheses[4].contextRefs = ["p92-0"]; expected.hypotheses[5].opposeRefs = ["p92-0"]; expected.marketDifferences[0].sourceRefs = ["p92-0"];
  assert.deepEqual(fixed, expected); assert.deepEqual(raw, before); assert.deepEqual(fixed.findingAssessments, raw.findingAssessments);
});

test("unknown corpus refs and snippets cannot repair an opposition array", () => {
  const built = buildAggregateReferenceRepair(raw, aggregateContext, registry);
  for (const ref of ["p4-0", "p8-0"]) {
    const reply = resolved(built.context); reply.repairs[0].sourceRefs = [ref];
    assert.throws(() => validateAggregateReferenceRepair(reply, raw, built.context, registry), { code: "REFERENCE_REPAIR_REFS_STILL_INVALID" });
  }
  const reply = resolved(built.context); reply.repairs[1].sourceRefs = ["p8-0"];
  assert.doesNotThrow(() => validateAggregateReferenceRepair(reply, raw, built.context, registry));
});

test("unresolved correction aborts all changes and does not force-fit citations", () => {
  const built = buildAggregateReferenceRepair(raw, aggregateContext, registry), reply = resolved(built.context);
  reply.repairs[0].status = "unresolved"; reply.repairs[0].sourceRefs = [];
  assert.throws(() => validateAggregateReferenceRepair(reply, raw, built.context, registry), { code: "REFERENCE_REPAIR_UNRESOLVED" });
});

test("binds original aggregate, selected registry, context and path mapping", () => {
  const built = buildAggregateReferenceRepair(raw, aggregateContext, registry), reply = resolved(built.context);
  const changedRaw = clone(raw); changedRaw.verdict = "pass";
  assert.throws(() => validateAggregateReferenceRepair(reply, changedRaw, built.context, registry), { code: "AGGREGATE_REPAIR_RAW_OUTPUT_CHANGED" });
  const changedRegistry = clone(registry); changedRegistry.sourcePassages["p4-0"] = { text: "其他未送入综合的原文" };
  assert.throws(() => validateAggregateReferenceRepair(reply, raw, built.context, changedRegistry), { code: "AGGREGATE_REPAIR_REGISTRY_CHANGED" });
  const changedMap = clone(built.context); changedMap.pathMap[0].aggregatePath = "hypotheses.0.conclusion";
  assert.throws(() => validateAggregateReferenceRepair(reply, raw, changedMap, registry), { code: "AGGREGATE_REPAIR_CONTEXT_CHANGED" });
  const changedContext = clone(built.context); changedContext.aggregateContext.aggregateScope.selectedPassageCount = 195;
  assert.throws(() => validateAggregateReferenceRepair(reply, raw, changedContext, registry), { code: "AGGREGATE_REPAIR_CONTEXT_CHANGED" });
});

test("reply cannot write arbitrary aggregate paths or replace prose", () => {
  const built = buildAggregateReferenceRepair(raw, aggregateContext, registry), reply = resolved(built.context);
  reply.repairs[0].path = "hypotheses.2.opposeRefs";
  assert.throws(() => validateAggregateReferenceRepair(reply, raw, built.context, registry), { code: "REFERENCE_REPAIR_PATHS_INCOMPLETE_OR_UNEXPECTED" });
  const proseReply = resolved(built.context); proseReply.repairs[0].conclusion = "改写";
  assert.throws(() => validateAggregateReferenceRepair(proseReply, raw, built.context, registry), { code: "INVALID_REFERENCE_REPAIR_ITEM_KEYS" });
});
