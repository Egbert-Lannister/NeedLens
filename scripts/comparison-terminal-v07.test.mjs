import test from "node:test";
import assert from "node:assert/strict";
import { settleComparisonTerminal, persistComparisonTerminal } from "./comparison-terminal-v07.mjs";
test("read/verify/disconnect failures retain primary failure, restore globals and collect all diagnostics", async () => {
  const visited = [];
  const r = await settleComparisonTerminal({ status: "failed_not_accepted", failure: "ORIGINAL_MODEL_FAILURE", run: { id: "original" }, readRun: async () => { visited.push("read"); throw Error("READ_FAILED"); }, disconnect: async () => { visited.push("disconnect"); throw Error("DISCONNECT_FAILED"); }, restore: () => { visited.push("restore"); }, verify: async () => { visited.push("verify"); throw Error("VERIFY_FAILED"); }, hashDatabase: async () => "a".repeat(64) });
  assert.equal(r.failure, "ORIGINAL_MODEL_FAILURE"); assert.deepEqual(r.run, { id: "original" }); assert.equal(r.sourceAndDependenciesUnchanged, false); assert.equal(r.terminalDiagnostics.length, 3); assert.deepEqual(visited, ["read", "disconnect", "restore", "verify"]);
});
test("successful research with failed terminal verification is not reported accepted/completed", async () => {
  const r = await settleComparisonTerminal({ status: "completed_pending_independent_review", run: {}, verify: async () => { throw Error("changed secret URL"); } });
  assert.equal(r.status, "failed_terminal_capture_not_accepted"); assert.equal(r.failure, "COMPARISON_TERMINAL_CAPTURE_FAILED"); assert.equal(r.terminalDiagnostics[0].code, "COMPARISON_TERMINAL_OPERATION_FAILED");
});
test("one terminal file write failure does not prevent the metrics/audit writes", async () => {
  const visited = [], failures = await persistComparisonTerminal(async file => { visited.push(file); if (file === "run.json") throw Error("WRITE_FAILED"); }, [["run.json", {}], ["metrics.json", {}]]);
  assert.deepEqual(visited, ["run.json", "metrics.json"]); assert.deepEqual(failures, [{ file: "run.json", code: "WRITE_FAILED" }]);
});
