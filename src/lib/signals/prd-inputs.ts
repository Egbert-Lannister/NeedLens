import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/utils";
import { getLatestSignalContext } from "./context";
import { enrichSignalContextWithRelevance } from "./relevance";
import { shouldAllowBuildPrd } from "./action-plan";
import { computeWorthScore, isWorthScore, type WorthGrade } from "./worth-score";
import { buildGithubReposAggregation } from "./github-aggregation";

type ProjectForPrd = {
  title: string;
  ideaDescription: string;
  targetUsers?: string | null;
  problemStatement?: string | null;
  currentAlternatives?: string | null;
};

export function hasMeaningfulSignalContext(
  signalContext: Record<string, unknown> | null
) {
  if (!signalContext) return false;
  return Boolean(
    signalContext.public_comment_analysis ||
      signalContext.evidence_board_summary ||
      signalContext.search_demand_analysis ||
      signalContext.extracted_content_summary ||
      signalContext.github_repos_summary ||
      signalContext.github_issues_analysis ||
      signalContext.alternative_signal_analysis
  );
}

export function buildNoSurveyAnalysisStub(
  project: ProjectForPrd,
  signalContext: Record<string, unknown> | null
) {
  const evidenceSummary = signalContext?.evidence_board_summary as
    | { summary?: string; demand_strength?: string; risks?: string[]; main_evidence?: string[] }
    | undefined;

  return {
    executive_summary:
      evidenceSummary?.summary ??
      "No direct survey feedback is available. This PRD is based on public signals, discovery outputs, and evidence board synthesis.",
    sample_quality:
      "No survey responses. Conclusions rely on public comments, GitHub issues, search demand clues, extracted content, and/or alternative signals.",
    target_user_fit: "Directional only — validate with direct user interviews or survey responses.",
    demand_strength: evidenceSummary?.demand_strength ?? "medium",
    top_pains: [],
    alternatives: project.currentAlternatives ?? "See alternative_signal_analysis in signal context.",
    willingness_to_pay: "Unknown — no direct survey or payment behavior captured.",
    feature_priorities: [],
    risks: [
      "Missing direct survey feedback.",
      "Public/GitHub/search signals may be indirect or adjacent to the target problem.",
      ...(Array.isArray(evidenceSummary?.risks) ? evidenceSummary.risks : []),
    ],
    conclusion: "wait",
    next_steps: [
      "Collect direct survey or interview feedback from target users.",
      "Re-run PRD after stronger direct evidence is available.",
    ],
    full_markdown: `# Research Summary (No Survey Analysis)

## Important limitation
This project has **no questionnaire analysis**. The PRD below is based on public signals and evidence board synthesis only.

## Available evidence
${JSON.stringify(
  {
    main_evidence: evidenceSummary?.main_evidence ?? [],
    demand_strength: evidenceSummary?.demand_strength ?? "medium",
  },
  null,
  2
)}
`,
    no_survey_analysis: true,
  };
}

export function buildMvpFromEvidenceBoard(
  signalContext: Record<string, unknown> | null
) {
  const evidenceSummary = signalContext?.evidence_board_summary as
    | { mvp_implications?: string[] }
    | undefined;
  const implications = Array.isArray(evidenceSummary?.mvp_implications)
    ? evidenceSummary.mvp_implications
    : [];

  if (implications.length === 0) {
    return {
      must_have: [],
      should_have: [],
      could_have: [],
      not_now: [{ feature: "Scope expansion beyond validated signals", rationale: "No survey analysis available" }],
    };
  }

  return {
    must_have: implications.slice(0, 3).map((item) => ({
      feature: item,
      rationale: "Derived from evidence board synthesis (no survey analysis).",
    })),
    should_have: [],
    could_have: [],
    not_now: [
      {
        feature: "Features copied from adjacent AI coding tools",
        rationale: "Adjacent GitHub/repo signals must not drive MVP scope.",
      },
    ],
  };
}

export async function resolveProjectWorthGrade(projectId: string): Promise<{
  grade: WorthGrade | null;
  score: number | null;
  action_plan_markdown: string | null;
  source: "action_plan" | "evidence_summary" | "recomputed" | "none";
}> {
  const actionPlan = await prisma.aiOutput.findFirst({
    where: { projectId, type: "action_plan" },
    orderBy: { createdAt: "desc" },
  });
  if (actionPlan) {
    const data = parseJson<{
      grade?: WorthGrade;
      score?: number;
      markdown?: string;
    }>(actionPlan.content, {});
    if (data.grade) {
      return {
        grade: data.grade,
        score: typeof data.score === "number" ? data.score : null,
        action_plan_markdown: data.markdown ?? null,
        source: "action_plan",
      };
    }
  }

  const summaryInsight = await prisma.validationInsight.findFirst({
    where: { projectId, type: "evidence_board_summary" },
    orderBy: { createdAt: "desc" },
  });
  if (summaryInsight) {
    const content = parseJson<{
      worth_score?: unknown;
      demand_strength?: "low" | "medium" | "medium_high" | "high";
    }>(summaryInsight.content, {});
    if (isWorthScore(content.worth_score)) {
      return {
        grade: content.worth_score.grade,
        score: content.worth_score.score,
        action_plan_markdown: null,
        source: "evidence_summary",
      };
    }
  }

  const [
    surveyCount,
    publicComments,
    searchSignals,
    extractedPages,
    alternatives,
    githubAggregation,
  ] = await Promise.all([
    prisma.survey
      .findFirst({
        where: { projectId },
        orderBy: { createdAt: "desc" },
        include: { _count: { select: { responses: true } } },
      })
      .then((s) => s?._count.responses ?? 0),
    prisma.publicComment.count({
      where: {
        projectId,
        NOT: { sourceType: "github_issue" },
      },
    }),
    prisma.searchDemandSignal.count({ where: { projectId } }),
    prisma.extractedContent.count({ where: { projectId } }),
    prisma.alternativeSignal.count({ where: { projectId } }),
    buildGithubReposAggregation(projectId),
  ]);

  const counts = {
    survey_responses: surveyCount,
    public_comments: publicComments,
    search_signals: searchSignals,
    extracted_pages: extractedPages,
    github_repos: githubAggregation?.repo_count ?? 0,
    github_records: githubAggregation?.total_record_count ?? 0,
    alternatives,
  };
  const worth = computeWorthScore({
    demand_strength:
      (summaryInsight
        ? parseJson<{ demand_strength?: "low" | "medium" | "medium_high" | "high" }>(
            summaryInsight.content,
            {}
          ).demand_strength
        : undefined) ?? "medium",
    counts,
  });

  return {
    grade: worth.grade,
    score: worth.score,
    action_plan_markdown: null,
    source: "recomputed",
  };
}

export function assertBuildPrdAllowed(grade: WorthGrade | null) {
  if (!shouldAllowBuildPrd(grade)) {
    return {
      ok: false as const,
      error: `Build PRD is blocked for worth grade ${grade ?? "unknown"} (WAIT/NO_GO). Open the Action plan and collect more evidence first.`,
    };
  }
  return { ok: true as const };
}

export async function getPrdGenerationInputs(projectId: string, project: ProjectForPrd) {
  const analysisOut = await prisma.aiOutput.findFirst({
    where: { projectId, type: "analysis_report" },
    orderBy: { createdAt: "desc" },
  });
  const mvpOut = await prisma.aiOutput.findFirst({
    where: { projectId, type: "mvp_features" },
    orderBy: { createdAt: "desc" },
  });

  const rawContext = await getLatestSignalContext(projectId);
  const hasSurveyAnalysis = Boolean(analysisOut);
  const hasMultiSignal = hasMeaningfulSignalContext(
    rawContext as Record<string, unknown> | null
  );

  if (!hasSurveyAnalysis && !hasMultiSignal) {
    return null;
  }

  const signalContext = rawContext
    ? enrichSignalContextWithRelevance(project, rawContext as Record<string, unknown>)
    : null;

  const analysis = hasSurveyAnalysis
    ? parseJson(analysisOut!.content, {})
    : buildNoSurveyAnalysisStub(project, signalContext);

  const mvpFeatures = mvpOut
    ? parseJson(mvpOut.content, {})
    : buildMvpFromEvidenceBoard(signalContext);

  return {
    analysis,
    mvpFeatures,
    signalContext,
    hasSurveyAnalysis,
  };
}
