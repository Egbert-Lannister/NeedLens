import { prisma } from "@/lib/db";
import { summarizeEvidenceBoard } from "@/lib/ai/client";
import { parseJson } from "@/lib/utils";
import {
  EMPTY_PUBLIC_COMMENT_ANALYSIS,
  normalizePublicCommentAnalysis,
} from "./analysis";
import { EMPTY_SEARCH_DEMAND_ANALYSIS } from "@/lib/discovery/discovery-types";
import { getLatestAlternativeAnalysis } from "@/lib/discovery/alternative-extractor";
import {
  buildGithubIssuesSignalForSummarize,
  buildGithubReposAggregation,
} from "./github-aggregation";
import { clampEvidenceDemandStrength } from "@/lib/agent/policy";
import { computeWorthScore } from "@/lib/signals/worth-score";
import { buildActionPlan } from "@/lib/signals/action-plan";

type ProjectForEvidenceSummary = {
  title: string;
  ideaDescription: string;
  targetUsers?: string | null;
  problemStatement?: string | null;
  currentAlternatives?: string | null;
  aiOutputs?: { type: string; content: string }[];
};

export async function summarizeProjectEvidence(
  projectId: string,
  project: ProjectForEvidenceSummary
) {
  const [
    latestSurvey,
    publicInsight,
    searchDemandInsight,
    searchDemandCount,
    extractedCount,
    alternativeCount,
    githubAggregation,
    alternativeAnalysis,
    aiOutputs,
  ] = await Promise.all([
    prisma.survey.findFirst({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { responses: true } } },
    }),
    prisma.validationInsight.findFirst({
      where: {
        projectId,
        type: "public_comment_analysis",
        source: { type: { not: "github_issue" } },
      },
      orderBy: { createdAt: "desc" },
      include: {
        source: { include: { _count: { select: { publicComments: true } } } },
      },
    }),
    prisma.validationInsight.findFirst({
      where: { projectId, type: "search_demand_analysis" },
      orderBy: { createdAt: "desc" },
    }),
    prisma.searchDemandSignal.count({ where: { projectId } }),
    prisma.extractedContent.count({ where: { projectId } }),
    prisma.alternativeSignal.count({ where: { projectId } }),
    buildGithubReposAggregation(projectId),
    getLatestAlternativeAnalysis(projectId),
    project.aiOutputs
      ? Promise.resolve(project.aiOutputs)
      : prisma.aiOutput.findMany({
          where: { projectId },
          orderBy: { createdAt: "desc" },
          select: { type: true, content: true },
        }),
  ]);

  const surveyAnalysisOut = aiOutputs.find(
    (output) => output.type === "analysis_report"
  );
  const surveySignal = {
    response_count: latestSurvey?._count.responses ?? 0,
    analysis: surveyAnalysisOut
      ? parseJson<Record<string, unknown>>(surveyAnalysisOut.content, {})
      : null,
  };
  const publicCommentSignal = publicInsight
    ? {
        comment_count: publicInsight.source?._count.publicComments ?? 0,
        source: publicInsight.source
          ? { type: publicInsight.source.type, name: publicInsight.source.name }
          : null,
        analysis: normalizePublicCommentAnalysis(
          parseJson(publicInsight.content, EMPTY_PUBLIC_COMMENT_ANALYSIS)
        ),
      }
    : null;
  const searchDemandSignal =
    searchDemandInsight || searchDemandCount > 0
      ? {
          signal_count: searchDemandCount,
          analysis: searchDemandInsight
            ? parseJson(
                searchDemandInsight.content,
                EMPTY_SEARCH_DEMAND_ANALYSIS
              )
            : null,
          disclaimer:
            "Search demand signals are preliminary market clues and should not outweigh survey or direct user feedback.",
        }
      : null;
  const extractedContentSignal =
    extractedCount > 0
      ? {
          page_count: extractedCount,
          disclaimer: "Marketing pages are not user pain proof.",
        }
      : null;
  const githubIssuesSignal = githubAggregation
    ? buildGithubIssuesSignalForSummarize(githubAggregation)
    : null;
  const alternativeSignal =
    alternativeCount > 0 || alternativeAnalysis
      ? {
          signal_count: alternativeCount,
          analysis: alternativeAnalysis,
        }
      : null;

  const result = await summarizeEvidenceBoard({
    project,
    surveySignal,
    publicCommentSignal,
    searchDemandSignal,
    extractedContentSignal,
    githubIssuesSignal,
    alternativeSignal,
  });

  const counts = {
    survey_responses: surveySignal.response_count,
    public_comments: publicCommentSignal?.comment_count ?? 0,
    search_signals: searchDemandCount,
    extracted_pages: extractedCount,
    github_repos: githubAggregation?.repo_count ?? 0,
    github_records: githubAggregation?.total_record_count ?? 0,
    alternatives: alternativeCount,
  };

  const clampedStrength = clampEvidenceDemandStrength(
    result.summary.demand_strength,
    counts
  );
  const summary =
    clampedStrength === result.summary.demand_strength
      ? result.summary
      : {
          ...result.summary,
          demand_strength: clampedStrength,
          risks: [
            ...(result.summary.risks ?? []),
            "Demand strength was capped because direct evidence volume is still thin (few survey/comments/issues).",
          ],
        };

  const worth_score = computeWorthScore({
    demand_strength: summary.demand_strength,
    counts,
  });

  const actionPlan = buildActionPlan({
    projectTitle: project.title,
    worth: worth_score,
    counts,
    mvpImplications: summary.mvp_implications ?? [],
    risks: summary.risks ?? [],
    mainEvidence: summary.main_evidence ?? [],
  });

  const summaryWithScore = {
    ...summary,
    worth_score,
  };

  const insight = await prisma.validationInsight.create({
    data: {
      projectId,
      type: "evidence_board_summary",
      content: JSON.stringify(summaryWithScore),
      rawOutput: result.rawOutput,
      summary: summary.summary,
      confidence: summary.demand_strength,
      modelName: result.modelName,
      promptVersion: result.promptVersion,
    },
  });

  await prisma.aiOutput.create({
    data: {
      projectId,
      type: "action_plan",
      content: JSON.stringify({
        markdown: actionPlan.markdown,
        kind: actionPlan.kind,
        grade: actionPlan.grade,
        score: actionPlan.score,
        this_week: actionPlan.this_week,
        not_doing: actionPlan.not_doing,
        evidence_gaps: actionPlan.evidence_gaps,
        mvp_slice: actionPlan.mvp_slice,
        allows_prd: actionPlan.allows_prd,
        allows_prompt: actionPlan.allows_prompt,
      }),
    },
  });

  return {
    insight_id: insight.id,
    summary: summaryWithScore,
    counts,
    worth_score,
    action_plan: actionPlan,
    demand_strength_clamped:
      clampedStrength !== result.summary.demand_strength,
  };
}
