import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { baselineArmArguments, assertComparisonPlan, RUNNER_FILES } from "./baseline-arm-runner-v07.mjs";
import { ACCESS_PROFILE, PLAN_KIND, BASELINE_COMMIT, comparisonArms } from "./prepare-baseline-comparison-v07.mjs";
import { ROOT, sha } from "./current-agent-acceptance-v07.mjs";
const prepare = () => ["--prepare-arm", "--batch=fresh-comparison-20261004-r1", "--case=specific", "--engine=2", "--expected-plan-sha256=" + "a".repeat(64)];
test("runner only accepts explicitly pinned fresh fixed cases and engine1/2; execution is a separate authorization", () => {
  assert.equal(baselineArmArguments(prepare()).mode, "prepare");
  const execute = ["--execute-arm", "--execute-authorized", "--batch=fresh-comparison-20261004-r1", "--case=sparse", "--engine=1", "--expected-arm-sha256=" + "b".repeat(64)];
  assert.equal(baselineArmArguments(execute).mode, "execute");
  for (const args of [[...prepare(), "--execute-authorized"], [...prepare(), "--resume"], [...prepare(), "--api-key=private"], prepare().map(a => a === "--engine=2" ? "--engine=3" : a), prepare().map(a => a.startsWith("--batch=") ? "--batch=current-production-20261004-r5" : a), execute.filter(a => a !== "--execute-authorized"), [...execute, "--expected-plan-sha256=" + "a".repeat(64)]]) assert.throws(() => baselineArmArguments(args));
});
test("reviewed plan must use identical fresh inputs, access profile and fixed commit; no old evidence inheritance", () => {
  const options = baselineArmArguments(prepare());
  const plan = { kind: PLAN_KIND, batch: options.batch, baseline: { commit: BASELINE_COMMIT }, fairness: { completedArms: 0, priorR5R6Included: false }, accessProfile: ACCESS_PROFILE, accessProfileSha256: sha(JSON.stringify(ACCESS_PROFILE)), arms: comparisonArms() };
  assert.equal(assertComparisonPlan(plan, options).engine, 2);
  for (const changed of [{ ...plan, baseline: { commit: "other" } }, { ...plan, fairness: { ...plan.fairness, priorR5R6Included: true } }, { ...plan, accessProfile: { ...ACCESS_PROFILE, publicMaterialsOnly: false } }, { ...plan, arms: plan.arms.map(a => ({ ...a, archivedEvidenceAllowed: true })) }]) assert.throws(() => assertComparisonPlan(changed, options));
});
test("frozen helper closure exists and runner does not use legacy inherited-env harness", async () => {
  for (const file of RUNNER_FILES) assert((await readFile(path.join(ROOT, "scripts", file))).length > 0);
  const worker = await readFile(path.join(ROOT, "scripts/baseline-arm-runner-v07.worker.test.ts"), "utf8");
  assert(!worker.includes("benchmark-v07.worker.test")); assert(!worker.includes("loadEnvConfig")); assert(worker.includes("node_modules/openai/shims/web.mjs")); assert(worker.includes("createPinnedDispatch"));
});
