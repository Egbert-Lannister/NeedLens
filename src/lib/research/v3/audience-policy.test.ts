import { describe, expect, it } from "vitest";
import { audienceAllowsFactualRole, LEGACY_AUDIENCE_ROLE_POLICY, PROPOSITION_AUDIENCE_ROLE_POLICY, type AudienceFit } from "./audience-policy";
import { constrainedQuoteRole } from "./quote-fidelity-policy";
import type { QuoteApplicability } from "./types";

describe("versioned proposition-specific audience permission (synthetic engineering tests)", () => {
  it.each([true, false])("keeps legacy not_required withheld when requiresDirectFeedback=%s", requiresDirectFeedback => {
    expect(audienceAllowsFactualRole({ policy: LEGACY_AUDIENCE_ROLE_POLICY, requiresDirectFeedback, audienceFit: "not_required" })).toBe(false);
  });
  it.each([true, false])("preserves positively matched audiences when requiresDirectFeedback=%s", requiresDirectFeedback => {
    for (const policy of [LEGACY_AUDIENCE_ROLE_POLICY, PROPOSITION_AUDIENCE_ROLE_POLICY])
      expect(audienceAllowsFactualRole({ policy, requiresDirectFeedback, audienceFit: "match" })).toBe(true);
  });
  it("allows an explicit non-population proposition without claiming real user behavior", () => {
    expect(audienceAllowsFactualRole({ policy: PROPOSITION_AUDIENCE_ROLE_POLICY, requiresDirectFeedback: false, audienceFit: "not_required" })).toBe(true);
    expect(audienceAllowsFactualRole({ policy: PROPOSITION_AUDIENCE_ROLE_POLICY, requiresDirectFeedback: true, audienceFit: "not_required" })).toBe(false);
  });
  it.each(["uncertain", "mismatch"] as const)("never promotes %s even when direct feedback is not required", audienceFit => {
    expect(audienceAllowsFactualRole({ policy: PROPOSITION_AUDIENCE_ROLE_POLICY, requiresDirectFeedback: false, audienceFit })).toBe(false);
  });
  it.each([undefined, null, 0, "false"])("requires an explicit server boolean, not %j", requiresDirectFeedback => {
    expect(audienceAllowsFactualRole({ policy: PROPOSITION_AUDIENCE_ROLE_POLICY, requiresDirectFeedback: requiresDirectFeedback as boolean, audienceFit: "not_required" })).toBe(false);
  });
  it("rejects an unknown policy instead of guessing its semantics", () => {
    expect(audienceAllowsFactualRole({ policy: "unregistered" as typeof PROPOSITION_AUDIENCE_ROLE_POLICY, requiresDirectFeedback: false, audienceFit: "match" })).toBe(false);
  });
  it.each(["support", "oppose"] as const)("agrees with existing phase-two %s upper-bound permission without modifying it", role => {
    for (const requiresDirectFeedback of [true, false]) for (const audienceFit of ["match", "mismatch", "uncertain", "not_required"] as AudienceFit[]) {
      const application: QuoteApplicability = { audienceFit, hypothesisFit: "direct", proposedRole: role,
        reason: "Synthetic permission check, not a semantic approval", quoteSpans: [{ start: 0, end: 1, text: "x" }] };
      expect(audienceAllowsFactualRole({ policy: PROPOSITION_AUDIENCE_ROLE_POLICY, requiresDirectFeedback, audienceFit }))
        .toBe(constrainedQuoteRole(role, application, requiresDirectFeedback) === role);
    }
  });
  it("does not upgrade, flip, remove grounding or authorize contextual phase-two material", () => {
    const application: QuoteApplicability = { audienceFit: "not_required", hypothesisFit: "direct", proposedRole: "support",
      reason: "Synthetic permission check", quoteSpans: [{ start: 0, end: 1, text: "x" }] };
    expect(constrainedQuoteRole("context", application, false)).toBe("context");
    expect(constrainedQuoteRole("oppose", application, false)).toBe("context");
    expect(constrainedQuoteRole("support", { ...application, quoteSpans: [] }, false)).toBe("context");
    expect(constrainedQuoteRole("support", { ...application, hypothesisFit: "contextual" }, false)).toBe("context");
  });
});
