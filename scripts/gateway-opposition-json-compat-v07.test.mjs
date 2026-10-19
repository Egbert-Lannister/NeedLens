import test from "node:test";
import assert from "node:assert/strict";
import { requireExplicitJson, runJsonCompat } from "./gateway-opposition-json-compat-v07.mjs";
import { MODEL } from "./gateway-report-review-v07.mjs";
test("JSON compatibility changes only the explicit system-format instruction", () => {
  const original = { model: MODEL, temperature: 0.2, response_format: { type: "json_object" }, messages: [{ role: "system", content: "Audit references." }, { role: "user", content: "Exact unmodified public data." }] };
  const fixed = JSON.parse(requireExplicitJson(Buffer.from(JSON.stringify(original))));
  assert.match(fixed.messages[0].content, /JSON/);
  fixed.messages[0].content = original.messages[0].content;
  assert.deepEqual(fixed, original);
});
test("wrong model and unapproved execution fail closed", async () => {
  assert.throws(() => requireExplicitJson(Buffer.from('{"model":"other"}')), { code: "JSON_COMPAT_TARGET_INVALID" });
  await assert.rejects(runJsonCompat({ workspaceRoot: "must-not-read" }), { code: "EXPLICIT_EXECUTION_APPROVAL_REQUIRED" });
});
