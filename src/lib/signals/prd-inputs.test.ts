import { describe, expect, it } from "vitest";
import {
  buildMvpFromEvidenceBoard,
  buildNoSurveyAnalysisStub,
  hasMeaningfulSignalContext,
} from "./prd-inputs";

const project = {
  title: "Maintainer roadmap assistant",
  ideaDescription: "Turn GitHub issues into an evidence-backed roadmap.",
  targetUsers: "Open-source maintainers",
  currentAlternatives: "Labels and GitHub Projects",
};

describe("PRD generation without survey analysis", () => {
  it("accepts multi-signal evidence without a questionnaire report", () => {
    expect(
      hasMeaningfulSignalContext({
        github_repos_summary: { repo_count: 2, total_record_count: 40 },
      })
    ).toBe(true);
    expect(hasMeaningfulSignalContext({})).toBe(false);
  });

  it("creates an explicit no-survey analysis with lower-confidence risks", () => {
    const analysis = buildNoSurveyAnalysisStub(project, {
      evidence_board_summary: {
        summary: "Two repositories show recurring triage friction.",
        demand_strength: "medium_high",
        main_evidence: ["40 GitHub records across 2 repos"],
        risks: ["No payment evidence."],
      },
    });

    expect(analysis.no_survey_analysis).toBe(true);
    expect(analysis.demand_strength).toBe("medium_high");
    expect(analysis.willingness_to_pay).toContain("Unknown");
    expect(analysis.risks).toContain("Missing direct survey feedback.");
    expect(analysis.full_markdown).toContain("no questionnaire analysis");
  });

  it("derives a narrow MVP and keeps unsupported scope out", () => {
    const mvp = buildMvpFromEvidenceBoard({
      evidence_board_summary: {
        mvp_implications: [
          "Cluster repeated issue themes",
          "Show per-repo attribution",
          "Draft a narrow roadmap",
          "Build billing",
        ],
      },
    });

    expect(mvp.must_have).toHaveLength(3);
    expect(mvp.not_now[0].feature.toLowerCase()).toContain("adjacent");
  });
});
