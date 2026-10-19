import test from "node:test";
import assert from "node:assert/strict";
import { repairAccounting, assertWritableSummary, renderRepairSummary, REPAIR_KIND } from "./summarize-repair-continuation-v07.mjs";
import { usageSummary, sumUsage } from "./summarize-provider-continuation-v07.mjs";
const row = (id, tokens, model) => ({ id, model, status: "success", inputTokens: tokens - 2, outputTokens: 2, totalTokens: tokens, durationMs: 1, estimatedCostUsd: null });
const original = row("o", 10, "deepseek/deepseek-chat"), r5 = row("r5", 20, "openai/gateway"), fresh = row("new", 30, "openai/gateway");
test("three lineage phases are partitioned by IDs, not provider labels", () => {
  const value = repairAccounting({ metrics: { kind: REPAIR_KIND, newUsage: usageSummary([fresh]), historicalUsage: usageSummary([original, r5]) }, originalBase: { usage: [original] }, initial: { usage: [original, r5] }, final: { usage: [original, r5, fresh] } });
  assert.equal(value.originalBase.totalTokens, 10); assert.equal(value.r5Additional.totalTokens, 20); assert.equal(value.historicalCopiedTotal.totalTokens, 30); assert.equal(value.repairAdditional.totalTokens, 30); assert.equal(value.repairAdditional.calls, 1); assert.equal(value.repairAdditional.estimatedCostUsd, null);
});
test("rewritten old model provenance or fabricated new usage fails", () => {
  assert.throws(() => repairAccounting({ originalBase: { usage: [original] }, initial: { usage: [{ ...original, model: "new" }] }, final: null }));
  assert.throws(() => repairAccounting({ metrics: { kind: REPAIR_KIND, newUsage: usageSummary([]), historicalUsage: usageSummary([original, r5]) }, originalBase: { usage: [original] }, initial: { usage: [original, r5] }, final: { usage: [original, r5, fresh] } }));
});
test("wrong kinds or final metrics without final checkpoint fail", () => {
  assert.throws(() => repairAccounting({ metrics: { kind: "provider_changed_continuation" }, originalBase: { usage: [original] }, initial: { usage: [original, r5] }, final: null }));
});
test("final write requires child closure, source and runtime checks even for failed outcomes", () => {
  const valid = { terminal: true, integrity: { runtimeVerified: true }, arms: [{ status: "failed_not_accepted", sourceR5Verified: true, childClosed: true, finalDatabaseVerified: true }] };
  assert.doesNotThrow(() => assertWritableSummary(valid));
  assert.throws(() => assertWritableSummary({ ...valid, terminal: false }));
  assert.throws(() => assertWritableSummary({ ...valid, arms: [{ ...valid.arms[0], childClosed: false }] }));
  assert.throws(() => assertWritableSummary({ ...valid, arms: [{ ...valid.arms[0], finalDatabaseVerified: false }] }));
});
test("report states shared dependencies, mixed lineage, unknown cost and nonacceptance", () => {
  const usage = usageSummary([fresh]);
  const report = renderRepairSummary({ batch: "offline", runtime: { sourceSha256: "fake", semanticModuleSha256: "same" }, sourceBatch: "r5", arms: [], accounting: { repairAdditional: usage, originalBase: usageSummary([original]), r5Additional: usageSummary([r5]) } });
  assert.match(report, /shared root dependencies/); assert.match(report, /not an independently installed or same-configuration fair comparison/); assert.match(report, /unknown, not zero/); assert.match(report, /Completion does not imply semantic acceptance/);
  assert.equal(sumUsage([usage]).totalTokens, 30);
});
