import test from "node:test";
import assert from "node:assert/strict";
import { projectRegisteredOpposition } from "./gateway-review-display-v07.mjs";
const context = { modelContext: { hypotheses: [{ hypothesisId: "h3", allowedRefs: ["a", "b"] }, { hypothesisId: "h6", allowedRefs: ["a", "c"] }] } };
const fixture = () => ({ hypotheses: [{ hypothesisId: "h3", opposeRefs: ["a", "b"], rationales: [{ ref: "a", explanation: "A" }, { ref: "b", explanation: "B" }] }, { hypothesisId: "h6", opposeRefs: ["a", "b"], rationales: [{ ref: "a", explanation: "A" }, { ref: "b", explanation: "B" }] }] });
test("one cross-field extra is explicitly omitted; valid model choices and input remain unchanged", () => {
  const raw = fixture(), before = JSON.stringify(raw), result = projectRegisteredOpposition(raw, context);
  assert.equal(JSON.stringify(raw), before); assert.deepEqual(result.projected.hypotheses[1].opposeRefs, ["a"]);
  assert.deepEqual(result.projected.hypotheses[0], raw.hypotheses[0]); assert.equal(result.omissions.length, 1); assert.equal(result.omissions[0].ref, "b");
});
test("unknown corpus refs, empty remaining role and multiple omissions cannot be silently pruned", () => {
  const unknown = fixture(); unknown.hypotheses[1].opposeRefs.push("z"); assert.throws(() => projectRegisteredOpposition(unknown, context), /UNKNOWN_REFERENCE/);
  const empty = fixture(); empty.hypotheses[1].opposeRefs = ["b"]; assert.throws(() => projectRegisteredOpposition(empty, context), /NO_REGISTERED/);
  const multiple = fixture(); multiple.hypotheses[0].opposeRefs.push("c"); assert.throws(() => projectRegisteredOpposition(multiple, context), /EXPECTED_SINGLE/);
});
