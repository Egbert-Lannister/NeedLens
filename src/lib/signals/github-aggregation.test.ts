import { describe, expect, it } from "vitest";
import {
  buildGithubIssuesSignalForSummarize,
  detectCrossRepoPatterns,
  type GithubRepoSummaryEntry,
  type GithubReposAggregation,
} from "./github-aggregation";

function repo(
  name: string,
  summary: string,
  painPoints: unknown[]
): GithubRepoSummaryEntry {
  return {
    repo_name: name,
    repo_url: `https://github.com/${name}`,
    evidence_source_id: `source-${name}`,
    record_count: 10,
    issue_body_count: 4,
    comment_count: 6,
    confidence: "medium",
    summary,
    top_pain_points: painPoints,
    feature_requests: [],
    switching_signals: [],
    mvp_opportunities: [],
    low_priority_noise: [],
    risks_and_caveats: [],
  };
}

describe("GitHub evidence aggregation", () => {
  it("only promotes patterns corroborated by at least two repositories", () => {
    const repos = [
      repo("org/alpha", "Maintainers use manual triage and labels.", [
        { theme: "Manual triage with labels" },
      ]),
      repo("org/beta", "Roadmap prioritization relies on labels.", [
        { theme: "Labels and roadmap prioritization" },
      ]),
      repo("org/gamma", "A repo-specific keybind bug.", [
        { theme: "Keybind regression" },
      ]),
    ];

    const patterns = detectCrossRepoPatterns(repos);

    expect(patterns.some((item) => item.category === "common_maintainer_pain")).toBe(
      true
    );
    expect(
      patterns.find((item) => item.category === "common_maintainer_pain")?.repos
    ).toEqual(["org/alpha", "org/beta"]);
    expect(patterns.flatMap((item) => item.evidence).join(" ")).not.toContain(
      "Keybind regression"
    );
  });

  it("preserves per-repo attribution in the evidence-board signal", () => {
    const perRepo = [
      repo("org/alpha", "Manual triage", [{ theme: "Manual triage" }]),
      repo("org/beta", "Manual triage", [{ theme: "Manual triage" }]),
    ];
    const aggregation: GithubReposAggregation = {
      repo_count: 2,
      total_record_count: 20,
      total_issue_body_count: 8,
      total_comment_count: 12,
      attribution_line:
        "20 GitHub records across 2 repo(s) — org/alpha: 10 records; org/beta: 10 records",
      per_repo: perRepo,
      cross_repo_common_patterns: detectCrossRepoPatterns(perRepo),
      lazygit_signals: null,
      bruno_signals: null,
      repo_specific_noise: [],
      bug_noise: [],
      disclaimer: "Keep per-repo attribution.",
    };

    const signal = buildGithubIssuesSignalForSummarize(aggregation);

    expect(signal.record_count).toBe(20);
    expect(signal.repo_count).toBe(2);
    expect(signal.per_repo).toHaveLength(2);
    expect(signal.attribution).toContain("across 2 repo");
  });
});
