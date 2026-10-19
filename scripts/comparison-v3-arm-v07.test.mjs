import test from "node:test";
import assert from "node:assert/strict";
import { v3ArmArguments } from "./comparison-v3-arm-v07.mjs";
test("v3 fresh arm preparation separately binds plan, verified runtime and seal, without execute authorization", () => {
  const args = ["--prepare-arm", "--batch=fresh-comparison-20261004-r1", "--case=consumer", ...["plan", "runtime", "seal"].map(k => "--expected-" + k + "-sha256=" + "a".repeat(64))];
  assert.equal(v3ArmArguments(args).mode, "prepare"); assert.equal(v3ArmArguments(args).engine, 3);
  for (const changed of [args.filter(a => !a.startsWith("--expected-seal-")), [...args, "--execute-authorized"], [...args, "--engine=2"], args.map(a => a.startsWith("--case=") ? "--case=arbitrary" : a), args.map(a => a.startsWith("--batch=") ? "--batch=current-production-20261004-r5" : a)]) assert.throws(() => v3ArmArguments(changed));
});
test("v3 execution and plan-only continuation are separate, explicit actions and cannot reinitialize an arm", () => {
  const args = ["--execute-arm", "--execute-authorized", "--batch=fresh-comparison-20261004-r1", "--case=consumer", "--expected-arm-sha256=" + "a".repeat(64)];
  assert.equal(v3ArmArguments(args).mode, "execute");
  const resume = [args[0].replace("--execute-arm", "--resume-reviewed-plan"), ...args.slice(1), "--review=operator-reviews/review-test.json", "--expected-review-sha256=" + "b".repeat(64)];
  assert.equal(v3ArmArguments(resume).mode, "resume_plan");
  for (const changed of [args.filter(a => a !== "--execute-authorized"), [...args, "--expected-seal-sha256=" + "b".repeat(64)], resume.filter(a => !a.startsWith("--expected-review-")), resume.map(a => a.startsWith("--review=") ? "--review=../private.json" : a), [...args, "--resume"]]) assert.throws(() => v3ArmArguments(changed));
});
