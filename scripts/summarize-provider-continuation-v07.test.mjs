import test from "node:test";
import assert from "node:assert/strict";
import { partitionUsage, usageSummary, sumUsage, validateArm, renderSummary } from "./summarize-provider-continuation-v07.mjs";
const row = (id, model = "deepseek/deepseek-chat", tokens = 12) => ({ id, model, status: "success", inputTokens: tokens - 2, outputTokens: 2, totalTokens: tokens, durationMs: 1, estimatedCostUsd: null });
test("new usage excludes historical rows and preserves unknown cost", () => {
  const old = row("old"), fresh = row("new", "openai/new-gateway-model", 20);
  const split = partitionUsage([old], [old, fresh]);
  assert.equal(split.historical.totalTokens, 12); assert.equal(split.new.totalTokens, 20); assert.equal(split.new.calls, 1); assert.equal(split.new.estimatedCostUsd, null);
});
test("changed or duplicate historical usage is rejected", () => {
  const old = row("old");
  assert.throws(() => partitionUsage([old], [{ ...old, model: "openai/new" }]));
  assert.throws(() => partitionUsage([old], [old, old]));
});
test("source calls and historical totals are not merged into new model consumption", () => {
  const summary = sumUsage([usageSummary([row("m")]), usageSummary([row("s", "source/github", 0)])]);
  assert.equal(summary.calls, 2); assert.equal(summary.modelCalls, 1); assert.equal(summary.toolCalls, 1); assert.equal(summary.totalTokens, 12);
});
test("failed and completed terminal arms remain unaccepted and validate checkpoint totals", () => {
  const old = row("old"), fresh = row("new", "openai/new", 20), initial = { usage: [old], retainedReviews: [], taskStatuses: { failed: 1 } };
  const final = { usage: [old, fresh], run: { stage: "evaluating", round: 1 }, counts: { ResearchEvidence: 2, ResearchClaimV3: 3, ResearchProcessedEvidenceV3: 4 }, retainedReviews: [], taskStatuses: { failed: 1 } };
  for (const status of ["failed_not_accepted", "completed_pending_semantic_review"]) {
    const metrics = { caseId: "sparse", kind: "provider_changed_continuation", status, newUsage: usageSummary([fresh]), model: "openai/new" };
    const result = validateArm({ arm: { caseId: "sparse", stage: "analyzing" }, metrics, initial, final, progress: null, childExitCode: status.startsWith("completed") ? 0 : 1, transport: [{ phase: "response", httpStatus: 200 }] });
    assert.equal(result.terminal, true); assert.equal(result.accepted, false); assert.equal(result.httpResponses[200], 1);
    assert.throws(() => validateArm({ arm: { caseId: "sparse" }, metrics: { ...metrics, newUsage: { ...metrics.newUsage, totalTokens: 900 } }, initial, final, transport: [] }));
  }
});
test("unstarted arm is pending rather than inheriting original failure as new failure", () => {
  const result = validateArm({ arm: { caseId: "developer", stage: "analyzing" }, metrics: null, initial: { usage: [], retainedReviews: [], taskStatuses: {} }, final: null, progress: null, transport: [] });
  assert.equal(result.status, "not_terminal"); assert.equal(result.terminal, false); assert.equal(result.newUsage, null);
});
test("rendered report preserves changed-provider and cost limitations", () => {
  const text = renderSummary({ batch: "offline", runtime: { sourceSha256: "fake", unchanged: true }, arms: [], newUsage: { calls: 0, totalTokens: 0, estimatedCostUsd: null }, priorHarnessAttempts: [] });
  assert.match(text, /not a same-configuration fair benchmark/); assert.match(text, /unknown \(not zero\)/); assert.match(text, /Completion is not semantic acceptance/);
});
