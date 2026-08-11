import { describe, expect, it } from "vitest";
import { computeWorthScore } from "./worth-score";

describe("computeWorthScore", () => {
  it("scores empty evidence as NO_GO with hard cap", () => {
    const result = computeWorthScore({
      demand_strength: "high",
      counts: {
        survey_responses: 0,
        public_comments: 0,
        search_signals: 0,
        extracted_pages: 0,
        github_repos: 0,
        github_records: 0,
        alternatives: 0,
      },
    });

    expect(result.score).toBeLessThanOrEqual(25);
    expect(result.grade).toBe("NO_GO");
    expect(result.decision).toBe("COLLECT_MORE_EVIDENCE");
    expect(result.caps_applied.length).toBeGreaterThan(0);
  });

  it("caps single-repo-only runs below STRONG_GO", () => {
    const result = computeWorthScore({
      demand_strength: "high",
      counts: {
        survey_responses: 0,
        public_comments: 0,
        search_signals: 0,
        extracted_pages: 0,
        github_repos: 1,
        github_records: 100,
        alternatives: 0,
      },
    });

    expect(result.score).toBeLessThanOrEqual(55);
    expect(["WAIT", "NO_GO"]).toContain(result.grade);
    expect(result.decision).toBe("COLLECT_MORE_EVIDENCE");
  });

  it("can reach WEAK_GO or STRONG_GO with multi-signal corroboration", () => {
    const result = computeWorthScore({
      demand_strength: "high",
      counts: {
        survey_responses: 0,
        public_comments: 0,
        search_signals: 5,
        extracted_pages: 4,
        github_repos: 2,
        github_records: 80,
        alternatives: 4,
      },
    });

    expect(result.score).toBeGreaterThanOrEqual(55);
    expect(["WEAK_GO", "STRONG_GO"]).toContain(result.grade);
    expect(result.decision).toBe("BUILD");
  });

  it("forces WAIT when decision is COLLECT_MORE_EVIDENCE even if raw points are high", () => {
    const result = computeWorthScore({
      demand_strength: "high",
      decision: "COLLECT_MORE_EVIDENCE",
      counts: {
        survey_responses: 12,
        public_comments: 20,
        search_signals: 5,
        extracted_pages: 4,
        github_repos: 2,
        github_records: 40,
        alternatives: 3,
      },
    });

    expect(result.grade).toBe("WAIT");
    expect(result.score).toBeLessThanOrEqual(54);
    expect(result.caps_applied).toContain("collect_more_blocks_go");
  });
});
