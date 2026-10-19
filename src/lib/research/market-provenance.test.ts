import { describe, expect, it } from "vitest";
import { marketAttributionContext } from "./market-provenance";

describe("bounded market attribution", () => {
  it("preserves user attribution without publishing the private attestor audit", () => {
    const context = marketAttributionContext({ marketVerified: true, marketAttribution: "user_attested", marketIndependentlyVerified: true,
      marketAttestation: { attestedBy: "PRIVATE_OWNER", attestedAt: "PRIVATE_TIME", region: "US" }, arbitrary: "PRIVATE_BODY" });
    expect(context).toEqual({ marketAttribution: "user_attested", marketIndependentlyVerified: false });
    expect(JSON.stringify(context)).not.toContain("PRIVATE");
  });
  it("does not invent independent verification or change ordinary public projections", () => {
    expect(marketAttributionContext({ marketVerified: true })).toEqual({});
    expect(marketAttributionContext({ marketAttribution: "INJECTED_UNBOUNDED_TEXT" })).toEqual({});
    expect(marketAttributionContext(undefined)).toEqual({});
    expect(marketAttributionContext({ marketAttribution: "unknown" })).toEqual({ marketAttribution: "unknown", marketIndependentlyVerified: false });
  });
});
