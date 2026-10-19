import { describe, expect, it } from "vitest";
import { BOUND_REASSESSMENT_POLICIES, BOUND_REASSESSMENT_INHERITED_POLICY_KEYS, RESEARCH_EXECUTION_POLICIES, assertExecutionPolicyBundle, hasCurrentExecutionPolicy } from "./execution-policy";
import { REVIEW_COVERAGE_POLICIES, REVIEW_COVERAGE_INHERITED_POLICY_KEYS } from "../../../../scripts/research-same-material-driver-v07.mjs";

describe("explicit execution and reassessment policy bundle", () => {
  it("requires every policy of a marked bundle and leaves unmarked history alone", () => {
    expect(hasCurrentExecutionPolicy(RESEARCH_EXECUTION_POLICIES)).toBe(true);
    expect(() => assertExecutionPolicyBundle({})).not.toThrow();
    for (const key of Object.keys(RESEARCH_EXECUTION_POLICIES).filter(key => key !== "executionPolicyBundle")) {
      const incomplete: Record<string, unknown> = { ...RESEARCH_EXECUTION_POLICIES };
      delete incomplete[key];
      expect(hasCurrentExecutionPolicy(incomplete), key).toBe(false);
      expect(() => assertExecutionPolicyBundle(incomplete), key).toThrow("RESEARCH_EXECUTION_POLICY_BUNDLE_MISMATCH");
    }
    expect(() => assertExecutionPolicyBundle({ executionPolicyBundle: "unregistered" })).toThrow("RESEARCH_EXECUTION_POLICY_BUNDLE_MISMATCH");
    expect(REVIEW_COVERAGE_POLICIES).toEqual(BOUND_REASSESSMENT_POLICIES);
    expect(REVIEW_COVERAGE_INHERITED_POLICY_KEYS).toEqual(BOUND_REASSESSMENT_INHERITED_POLICY_KEYS);
  });

});
