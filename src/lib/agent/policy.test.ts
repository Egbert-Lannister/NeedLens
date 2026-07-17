import { describe, expect, it } from "vitest";
import {
  decideEvidenceOutcome,
  discoverGithubRepoUrls,
  selectAgentSources,
} from "./policy";
import { normalizeValidationAgentConfig } from "./types";

describe("Validation Agent policy", () => {
  it("clamps run budgets to safe hard limits", () => {
    expect(
      normalizeValidationAgentConfig({
        maxSelectedSources: 99,
        maxGithubRepos: 12,
        maxToolCalls: 100,
        minSourceRelevance: 0.1,
      })
    ).toMatchObject({
      maxSelectedSources: 10,
      maxGithubRepos: 3,
      maxToolCalls: 20,
      minSourceRelevance: 0.35,
    });
  });

  it("selects bounded relevant sources and filters duplicate/low-value hosts", () => {
    const selected = selectAgentSources(
      [
        {
          id: "discussion",
          url: "https://example.com/discussion",
          sourceType: "discussion",
          relevanceScore: 0.7,
        },
        {
          id: "duplicate",
          url: "https://example.com/discussion/",
          sourceType: "article",
          relevanceScore: 0.9,
        },
        {
          id: "seo",
          url: "https://medium.com/generic-post",
          sourceType: "article",
          relevanceScore: 0.95,
        },
        {
          id: "weak",
          url: "https://example.org/weak",
          sourceType: "discussion",
          relevanceScore: 0.2,
        },
      ],
      { minSourceRelevance: 0.55, maxSelectedSources: 2 }
    );

    expect(selected.map((source) => source.id)).toEqual(["discussion"]);
  });

  it("discovers unique repository roots from explicit and issue URLs", () => {
    expect(
      discoverGithubRepoUrls(
        [
          "https://github.com/openai/codex/issues/123",
          "https://github.com/openai/codex/discussions/50",
          "https://example.com/not-github",
        ],
        "https://github.com/vercel/next.js"
      )
    ).toEqual([
      "https://github.com/vercel/next.js",
      "https://github.com/openai/codex",
    ]);
  });

  it("requires more evidence for a single-repository-only run", () => {
    const outcome = decideEvidenceOutcome(
      {
        demand_strength: "high",
        main_evidence: [],
        risks: [],
        conflicts: [],
        recommended_next_steps: [],
        mvp_implications: [],
        summary: "One repository shows strong pain.",
      },
      {
        survey_responses: 0,
        public_comments: 0,
        search_signals: 0,
        extracted_pages: 0,
        github_repos: 1,
        github_records: 100,
        alternatives: 0,
      }
    );

    expect(outcome.decision).toBe("COLLECT_MORE_EVIDENCE");
    expect(outcome.rationale).toContain("one repository");
  });

  it("allows a bounded build recommendation with multiple strong signals", () => {
    const outcome = decideEvidenceOutcome(
      {
        demand_strength: "high",
        main_evidence: [],
        risks: [],
        conflicts: [],
        recommended_next_steps: [],
        mvp_implications: [],
        summary: "Cross-signal support.",
      },
      {
        survey_responses: 0,
        public_comments: 0,
        search_signals: 5,
        extracted_pages: 3,
        github_repos: 2,
        github_records: 80,
        alternatives: 4,
      }
    );

    expect(outcome.decision).toBe("BUILD");
    expect(outcome.confidence).toBe("medium_high");
  });
});
