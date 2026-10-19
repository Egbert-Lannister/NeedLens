import test from "node:test";
import assert from "node:assert/strict";
import { buildReferenceRepair, validateReferenceRepair } from "./gateway-reference-repair-contract-v07.mjs";

const clone = value => JSON.parse(JSON.stringify(value));
const registry = { shardId: "shard-2", sourcePassages: {
  "p92-0": { ref: "p92-0", evidenceId: "r93", text: "原文一\r\n  空白保留", start: 0, end: 12, metadata: { author: "author-one", completeness: "full" } },
  "p101-0": { ref: "p101-0", evidenceId: "r102", text: "原文二", start: 0, end: 3, metadata: { author: "author-two", completeness: "full" } },
  "p8-0": { ref: "p8-0", evidenceId: "r9", text: "搜索摘要", start: 0, end: 4, metadata: { completeness: "snippet" } },
}, reportPassages: { t0: { text: "报告主文" } } };
const context = { shardId: "shard-2", partialCorpus: true };
const raw = {
  findings: [{ priority: "P2", kind: "claim", hypothesisIds: ["h1"], sourceRefs: ["p92-0"], reportRefs: ["t0"], explanation: "原有问题及其语气不得修改。" }],
  observations: [{ hypothesisId: "h1", status: "support", sourceRefs: ["p92-0", "p101-0", "p76-0", "p139-0"], statement: "原有观察不得重写。", limitations: ["原限制不得删除。"] }],
  coverage: { reviewedEvidenceIds: ["r93", "r102", "r9"], limitations: ["覆盖自报。"] },
};
const response = { repairs: [{ path: "observations.0.sourceRefs", status: "resolved", sourceRefs: ["p92-0", "p101-0"], explanation: "删除不属于分片的引用，仅保留相符的本片原文。" }] };

test("repair request includes full exact source registry and only malformed fields", () => {
  const built = buildReferenceRepair(raw, context, registry);
  assert.deepEqual(built.context.fields.map(field => field.path), ["observations.0.sourceRefs"]);
  assert.deepEqual(built.context.sourcePassages, Object.values(registry.sourcePassages));
  assert.deepEqual(built.context.allowedRefs, Object.keys(registry.sourcePassages));
  assert.deepEqual(built.context.fields[0].affectedItem, raw.observations[0]);
  assert.equal(JSON.parse(built.bytes).model, "gpt-6-luna");
  assert.equal(built.bytes.toString().includes("报告主文"), false);
  assert.deepEqual(built.bytes, buildReferenceRepair(raw, context, registry).bytes);
});

test("only registered sourceRefs fields change; original value is never mutated", () => {
  const before = clone(raw), built = buildReferenceRepair(raw, context, registry);
  const fixed = validateReferenceRepair(response, raw, built.context, registry);
  const expected = clone(raw); expected.observations[0].sourceRefs = ["p92-0", "p101-0"];
  assert.deepEqual(fixed, expected); assert.deepEqual(raw, before);
  assert.deepEqual(fixed.findings, raw.findings); assert.deepEqual(fixed.coverage, raw.coverage);
});

test("rejects unexpected/missing/duplicate paths, unknown refs and extra prose edits", () => {
  const built = buildReferenceRepair(raw, context, registry);
  const run = value => validateReferenceRepair(value, raw, built.context, registry);
  for (const value of [{ repairs: [] }, { repairs: [response.repairs[0], response.repairs[0]] }, { repairs: [{ ...response.repairs[0], path: "findings.0.sourceRefs" }] }]) assert.throws(() => run(value), { code: "REFERENCE_REPAIR_PATHS_INCOMPLETE_OR_UNEXPECTED" });
  assert.throws(() => run({ repairs: [{ ...response.repairs[0], sourceRefs: ["p76-0"] }] }), { code: "REFERENCE_REPAIR_REFS_STILL_INVALID" });
  assert.throws(() => run({ repairs: [{ ...response.repairs[0], statement: "偷改观察" }] }), { code: "INVALID_REFERENCE_REPAIR_ITEM_KEYS" });
  assert.throws(() => run({ repairs: [{ ...response.repairs[0], sourceRefs: ["p92-0", "p92-0"] }] }), { code: "REFERENCE_REPAIR_REFS_STILL_INVALID" });
});

test("binds raw output, registry and repair context without accepting changed prose", () => {
  const built = buildReferenceRepair(raw, context, registry);
  const changedRaw = clone(raw); changedRaw.observations[0].statement = "changed";
  assert.throws(() => validateReferenceRepair(response, changedRaw, built.context, registry), { code: "REFERENCE_REPAIR_RAW_OUTPUT_CHANGED" });
  const changedRegistry = clone(registry); changedRegistry.sourcePassages["p92-0"].text = "changed";
  assert.throws(() => validateReferenceRepair(response, raw, built.context, changedRegistry), { code: "REFERENCE_REPAIR_REGISTRY_CHANGED" });
  const changedContext = clone(built.context); changedContext.fields[0].minimumRefs = 0;
  assert.throws(() => validateReferenceRepair(response, raw, changedContext, registry), { code: "REFERENCE_REPAIR_CONTEXT_CHANGED" });
});

test("unresolved is explicit and aborts all repairs, never forces citations", () => {
  const built = buildReferenceRepair(raw, context, registry);
  const unresolved = { repairs: [{ ...response.repairs[0], status: "unresolved", sourceRefs: [], explanation: "本分片无相应支持，保持原结果失败。" }] };
  assert.throws(() => validateReferenceRepair(unresolved, raw, built.context, registry), { code: "REFERENCE_REPAIR_UNRESOLVED" });
  unresolved.repairs[0].sourceRefs = ["p92-0"];
  assert.throws(() => validateReferenceRepair(unresolved, raw, built.context, registry), { code: "UNRESOLVED_REFERENCE_REPAIR_MUST_NOT_FORCE_REFS" });
});

test("detects duplicate, missing, excessive and snippet support refs but allows snippet context", () => {
  for (const refs of [["p92-0", "p92-0"], null, [], ["p8-0"], Array.from({ length: 13 }, (_, i) => `p${i}-0`)]) {
    const malformed = clone(raw); malformed.observations[0].sourceRefs = refs;
    const built = buildReferenceRepair(malformed, context, registry);
    assert.equal(built.context.fields.length, 1);
    assert.throws(() => validateReferenceRepair({ repairs: [{ ...response.repairs[0], sourceRefs: ["p8-0"] }] }, malformed, built.context, registry), { code: "REFERENCE_REPAIR_REFS_STILL_INVALID" });
  }
  const valid = clone(raw); valid.observations[0].status = "context"; valid.observations[0].sourceRefs = ["p8-0"];
  assert.throws(() => buildReferenceRepair(valid, context, registry), { code: "NO_REPAIRABLE_SOURCE_REFERENCE_FIELDS" });
  valid.observations[0].status = "unknown"; valid.observations[0].sourceRefs = [];
  assert.throws(() => buildReferenceRepair(valid, context, registry), { code: "NO_REPAIRABLE_SOURCE_REFERENCE_FIELDS" });
});

test("multiple affected arrays are repaired atomically without dropping findings", () => {
  const malformed = clone(raw); malformed.findings[0].sourceRefs = ["p999-0"];
  const built = buildReferenceRepair(malformed, context, registry);
  assert.deepEqual(built.context.fields.map(f => f.path), ["findings.0.sourceRefs", "observations.0.sourceRefs"]);
  const value = { repairs: [{ path: "findings.0.sourceRefs", status: "resolved", sourceRefs: ["p101-0"], explanation: "本分片原文对应。" }, response.repairs[0]] };
  const fixed = validateReferenceRepair(value, malformed, built.context, registry);
  assert.equal(fixed.findings.length, malformed.findings.length); assert.equal(fixed.findings[0].explanation, malformed.findings[0].explanation);
  assert.deepEqual(fixed.findings[0].sourceRefs, ["p101-0"]);
});
