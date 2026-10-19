/** Explicit fresh v3 arm launcher. Same worker/transport as native baseline; never changes old engines. */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FIXTURES, ensure, safeFailure } from "./current-agent-acceptance-v07.mjs";
import { prepareV3Arm } from "./comparison-v3-runtime-v07.mjs";
import { executeBaselineArm } from "./baseline-arm-runner-v07.mjs";
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export function v3ArmArguments(args) {
  const values = {}, flags = new Set();
  for (const arg of args) {
    const m = /^--([a-z0-9-]+)(?:=(.*))?$/.exec(arg); ensure(m && !flags.has(m[1]), "V3_ARM_ARGUMENT_INVALID"); flags.add(m[1]);
    if (["prepare-arm", "execute-arm", "resume-reviewed-plan", "execute-authorized"].includes(m[1])) ensure(m[2] === undefined, "V3_ARM_FLAG_VALUE");
    else { ensure(["batch", "case", "expected-plan-sha256", "expected-runtime-sha256", "expected-seal-sha256", "expected-arm-sha256", "review", "expected-review-sha256"].includes(m[1]) && m[2], "V3_ARM_ARGUMENT_NOT_ALLOWED"); values[m[1]] = m[2]; }
  }
  ensure(["prepare-arm", "execute-arm", "resume-reviewed-plan"].filter(f => flags.has(f)).length === 1 && /^fresh-comparison-\d{8}-r[1-9]\d*$/.test(values.batch || "") && Object.hasOwn(FIXTURES, values.case), "V3_FRESH_ARM_SELECTION_REQUIRED");
  const mode = flags.has("prepare-arm") ? "prepare" : flags.has("resume-reviewed-plan") ? "resume_plan" : "execute";
  if (mode === "prepare") ensure(!flags.has("execute-authorized") && ["plan", "runtime", "seal"].every(k => hash(values["expected-" + k + "-sha256"])) && !values["expected-arm-sha256"], "V3_ARM_PREPARE_SEALED_RUNTIME_REQUIRED");
  else ensure(flags.has("execute-authorized") && hash(values["expected-arm-sha256"]) && ["plan", "runtime", "seal"].every(k => !values["expected-" + k + "-sha256"]), "V3_ARM_EXECUTION_AUTHORIZATION_REQUIRED");
  ensure(mode === "resume_plan" ? /^operator-reviews\/review-[\w-]+\.json$/.test(values.review || "") && hash(values["expected-review-sha256"]) : !values.review && !values["expected-review-sha256"], "V3_ARM_REVIEW_RESUME_BINDING_REQUIRED");
  return { mode, engine: 3, batch: values.batch, caseId: values.case, expectedHash: values[mode === "prepare" ? "expected-plan-sha256" : "expected-arm-sha256"], runtimeManifestSha256: values["expected-runtime-sha256"], verificationSealSha256: values["expected-seal-sha256"], review: values.review, reviewSha256: values["expected-review-sha256"] };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = v3ArmArguments(process.argv.slice(2));
  (options.mode === "prepare" ? prepareV3Arm(options) : executeBaselineArm(options)).then(result => console.log(JSON.stringify(result))).catch(error => { console.error(JSON.stringify(safeFailure(error))); process.exitCode = 1; });
}
