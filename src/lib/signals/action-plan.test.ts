import { describe, expect, it } from "vitest";
import { buildActionPlan, shouldAllowBuildPrd } from "./action-plan";
import { computeWorthScore } from "./worth-score";

describe("buildActionPlan", () => {
  it("builds collect-evidence plan for empty evidence (no MVP slice, no PRD)", () => {
    const worth = computeWorthScore({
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
    const plan = buildActionPlan({
      projectTitle: "Empty App",
      worth,
      counts: {
        survey_responses: 0,
        public_comments: 0,
        search_signals: 0,
        extracted_pages: 0,
        github_repos: 0,
        github_records: 0,
        alternatives: 0,
      },
      mvpImplications: ["Should not appear"],
    });

    expect(plan.kind).toBe("collect_evidence");
    expect(plan.allows_prd).toBe(false);
    expect(plan.allows_prompt).toBe(false);
    expect(plan.mvp_slice).toHaveLength(0);
    expect(plan.this_week).toHaveLength(3);
    expect(plan.markdown).toContain("What would change the score");
    expect(plan.markdown).not.toContain("## MVP slice");
    expect(shouldAllowBuildPrd(plan.grade)).toBe(false);
  });

  it("includes MVP slice for STRONG_GO multi-signal runs", () => {
    const counts = {
      survey_responses: 0,
      public_comments: 0,
      search_signals: 5,
      extracted_pages: 4,
      github_repos: 2,
      github_records: 80,
      alternatives: 4,
    };
    const worth = computeWorthScore({
      demand_strength: "high",
      counts,
    });
    const plan = buildActionPlan({
      projectTitle: "Strong App",
      worth,
      counts,
      mvpImplications: ["Triage inbox", "Cross-repo patterns", "Too many"],
    });

    expect(["WEAK_GO", "STRONG_GO"]).toContain(plan.grade);
    expect(plan.allows_prd).toBe(true);
    expect(plan.markdown).toContain("## MVP slice");
    expect(plan.mvp_slice.length).toBeGreaterThan(0);
    expect(plan.mvp_slice.length).toBeLessThanOrEqual(3);
  });
});
