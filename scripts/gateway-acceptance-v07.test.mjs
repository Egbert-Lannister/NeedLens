import test from "node:test";
import assert from "node:assert/strict";
import { runAcceptance } from "./gateway-acceptance-v07.mjs";

test("unapproved orchestration performs no preparation or execution", async () => {
  await assert.rejects(runAcceptance({ pipeline: [{ prepare() { assert.fail(); } }] }), { code: "EXPLICIT_EXECUTION_APPROVAL_REQUIRED" });
});
test("existing artifacts are revalidated by execution and recoverable fields advance only once", async () => {
  const calls = [];
  const pipeline = [0, 1, 2].map(index => ({
    prepare: async () => { calls.push(`prepare-${index}`); throw Object.assign(new Error("exists"), { code: "EEXIST" }); },
    run: async options => { assert.equal(options.executeApproved, true); calls.push(`run-${index}`); return { schemaAndReferencesValid: index === 2, verdict: "needs_revision" }; },
    canContinue: () => true,
  }));
  const result = await runAcceptance({ executeApproved: true, pipeline });
  assert.equal(result.verdict, "needs_revision"); assert.equal(calls.length, 6);
});
test("a valid needs_revision stops immediately rather than retrying for a better grade", async () => {
  let calls = 0;
  const result = await runAcceptance({ executeApproved: true, pipeline: [0, 1].map(() => ({
    prepare: async () => {}, run: async () => { calls++; return { schemaAndReferencesValid: true, verdict: "needs_revision" }; }, canContinue: () => true,
  })) });
  assert.equal(calls, 1); assert.equal(result.verdict, "needs_revision");
});
test("terminal failures and preparation integrity errors never launch another stage", async () => {
  let calls = 0;
  const pipeline = [{ prepare: async () => {}, run: async () => { calls++; return { schemaAndReferencesValid: false }; }, canContinue: () => false }, { prepare: async () => assert.fail() }];
  await runAcceptance({ executeApproved: true, pipeline }); assert.equal(calls, 1);
  await assert.rejects(runAcceptance({ executeApproved: true, pipeline: [{ prepare: async () => { throw Object.assign(new Error("changed"), { code: "REPAIR_INPUTS_CHANGED" }); }, run: async () => assert.fail() }] }), { code: "REPAIR_INPUTS_CHANGED" });
});

test("known semantic-role gate is not skipped on structural validity", async () => {
  let calls = 0;
  const result = await runAcceptance({ executeApproved: true, pipeline: [
    { prepare: async () => {}, run: async () => { calls++; return { schemaAndReferencesValid: true }; }, requireNext: true, canContinue: () => true },
    { prepare: async () => {}, run: async () => { calls++; return { schemaAndReferencesValid: true, roleAudit: true }; }, canContinue: () => false },
  ] });
  assert.equal(calls, 2); assert.equal(result.roleAudit, true);
});
