/** Explicit archived R6 integration gate. Missing pinned source is a failure, never skipped. */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { expect, it } from "vitest";
import { BOUND_REASSESSMENT_POLICIES, BOUND_REASSESSMENT_INHERITED_POLICY_KEYS } from "../src/lib/research/v3/execution-policy";
import { prepareBoundEvaluation } from "../src/lib/research/v3/bound-evaluation";
import { initialGaps } from "../src/lib/research/v3/planning";
import { hasCurrentClaimIdentity } from "../src/lib/research/v3/claims";
import { prepareBoundMaterialSession, REVIEW_COVERAGE_PROFILE, STATEMENT_SEMANTICS_PROFILE, assertSameMaterialEffectivePolicies } from "./research-same-material-driver-v07.mjs";
  it("prepares the actual frozen R6 input without rewriting any old claim or review", () => {
    const file = path.resolve("prisma/backups/verification/bench-v07/same-material-bound-20261016-r6-sparse/input.json");
    const bytes = readFileSync(file), registration = JSON.parse(bytes.toString("utf8"));
    const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
    expect(registration.inputSha256).toBe("a90b8f4e8916be36b0750cfe6404f7ff2a2dd4992e7891cd481756aab631d411");
    expect(hash(registration.input)).toBe(registration.inputSha256);
    const before = JSON.stringify(registration), runtime = { prepareBoundEvaluation, initialGaps, hasCurrentClaimIdentity };
    const prior = prepareBoundMaterialSession(registration, runtime, { evaluationPolicy: STATEMENT_SEMANTICS_PROFILE });
    const current = prepareBoundMaterialSession(registration, runtime, { evaluationPolicy: REVIEW_COVERAGE_PROFILE });
    expect(JSON.stringify(registration)).toBe(before);
    expect(readFileSync(file).equals(bytes)).toBe(true);
    expect(current.input.claims).toEqual(registration.input.claims);
    expect(current.input.evidence).toEqual(registration.input.evidence);
    expect(prior.input.reviewFailurePolicy).toBeUndefined();
    expect(prior.initialWork.reviewContractPolicy).toBeUndefined();
    for (const [key, value] of Object.entries(BOUND_REASSESSMENT_POLICIES)) {
      expect(current.input[key], key).toBe(value);
      expect(current.initialWork[key], key).toBe(value);
    }
    expect(current.initialWork.inputFingerprint).not.toBe(prior.initialWork.inputFingerprint);
    for (const key of BOUND_REASSESSMENT_INHERITED_POLICY_KEYS) {
      expect(current.input[key], key).toBe(registration.input[key]);
      expect(current.initialWork[key], key).toBe(prior.initialWork[key]);
      expect(current.evaluationPolicyTransition.effectivePolicies[key], key).toBe(null);
    }
    // Every prior original/role remains in the bound task: policy migration may
    // neither grant new permission nor silently drop unreviewable material.
    expect(current.initialWork.selections).toEqual(prior.initialWork.selections);
    expect(current.initialWork.selections.length).toBe(190);
    if (process.env.N2C_POLICY_RECEIPT) {
      expect([...process.execArgv, process.env.NODE_OPTIONS || ""].join(" ")).toContain("research-same-material-run-v07.preload.cjs");
      const destination = path.resolve(process.env.N2C_POLICY_RECEIPT), allowed = path.resolve("prisma/backups/verification");
      expect(path.dirname(destination)).toBe(allowed);
      writeFileSync(destination, JSON.stringify({ protocol: "same-material-effective-policy-offline-v1", checkedAt: new Date().toISOString(), sourceInputSha256: registration.inputSha256, profile: REVIEW_COVERAGE_PROFILE, transition: current.evaluationPolicyTransition, inputPolicies: Object.fromEntries(Object.keys(current.evaluationPolicyTransition.effectivePolicies).map(key => [key, current.input[key] ?? null])), workPolicies: Object.fromEntries(Object.keys(current.evaluationPolicyTransition.effectivePolicies).map(key => [key, current.initialWork[key] ?? null])), sourceClaimsSha256: hash(registration.input.claims), effectiveClaimsSha256: hash(current.input.claims), priorSelectionCount: prior.initialWork.selections.length, newSelectionCount: current.initialWork.selections.length, priorSelectionsSha256: hash(prior.initialWork.selections), newSelectionsSha256: hash(current.initialWork.selections), originalFileUnchanged: readFileSync(file).equals(bytes), networkCalls: 0, modelResponsesGenerated: 0, credentialsRead: false, researchAcceptance: false }, null, 2) + "\n", { flag: "wx" });
    }
    const altered = structuredClone(current.initialWork); delete altered.reviewFailurePolicy;
    expect(() => assertSameMaterialEffectivePolicies(current, altered)).toThrow("SAME_MATERIAL_EFFECTIVE_POLICY_BUNDLE_MISMATCH");
  }, 30_000);
