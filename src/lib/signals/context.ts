import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/utils";
import {
  EMPTY_PUBLIC_COMMENT_ANALYSIS,
  normalizePublicCommentAnalysis,
} from "./analysis";
import {
  EMPTY_SEARCH_DEMAND_ANALYSIS,
  EMPTY_ALTERNATIVE_SIGNAL_ANALYSIS,
  type SearchDemandAnalysis,
  type AlternativeSignalAnalysis,
} from "@/lib/discovery/discovery-types";
import { getLatestAlternativeAnalysis } from "@/lib/discovery/alternative-extractor";
import { buildGithubReposAggregation } from "./github-aggregation";

export async function getLatestSignalContext(projectId: string) {
  const publicInsight = await prisma.validationInsight.findFirst({
    where: { projectId, type: "public_comment_analysis" },
    orderBy: { createdAt: "desc" },
    include: { source: true },
  });
  const evidenceSummary = await prisma.validationInsight.findFirst({
    where: { projectId, type: "evidence_board_summary" },
    orderBy: { createdAt: "desc" },
  });
  const searchDemandInsight = await prisma.validationInsight.findFirst({
    where: { projectId, type: "search_demand_analysis" },
    orderBy: { createdAt: "desc" },
  });
  const extractedInsight = await prisma.validationInsight.findFirst({
    where: { projectId, type: "public_comment_analysis", source: { type: "extracted_content" } },
    orderBy: { createdAt: "desc" },
    include: { source: true },
  });
  const searchDemandSignals = await prisma.searchDemandSignal.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const extractedContents = await prisma.extractedContent.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { title: true, url: true, content: true },
  });
  const alternativeAnalysis = await getLatestAlternativeAnalysis(projectId);
  const alternativeSignals = await prisma.alternativeSignal.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const githubAggregation = await buildGithubReposAggregation(projectId);

  if (
    !publicInsight &&
    !evidenceSummary &&
    !searchDemandInsight &&
    !githubAggregation &&
    !extractedInsight &&
    !alternativeAnalysis &&
    searchDemandSignals.length === 0 &&
    extractedContents.length === 0 &&
    alternativeSignals.length === 0
  ) {
    return null;
  }

  const searchDemandAnalysis = searchDemandInsight
    ? parseJson<SearchDemandAnalysis>(searchDemandInsight.content, EMPTY_SEARCH_DEMAND_ANALYSIS)
    : searchDemandSignals.length > 0
      ? {
          ...EMPTY_SEARCH_DEMAND_ANALYSIS,
          search_demand_signals: searchDemandSignals.map((signal) => ({
            keyword: signal.keyword,
            intent: signal.intent ?? undefined,
            strength: signal.strength ?? undefined,
            source: signal.source ?? undefined,
            evidence: signal.evidence ?? undefined,
          })),
          summary: "Search demand signals collected from market discovery.",
        }
      : null;

  const nonGithubPublicInsight =
    publicInsight?.source?.type && publicInsight.source.type !== "github_issue"
      ? publicInsight
      : publicInsight && !githubAggregation
        ? publicInsight
        : null;

  return {
    public_comment_analysis: nonGithubPublicInsight
      ? {
          source: nonGithubPublicInsight.source
            ? {
                type: nonGithubPublicInsight.source.type,
                name: nonGithubPublicInsight.source.name,
              }
            : null,
          ...normalizePublicCommentAnalysis(
            parseJson(nonGithubPublicInsight.content, EMPTY_PUBLIC_COMMENT_ANALYSIS)
          ),
        }
      : null,
    evidence_board_summary: evidenceSummary
      ? parseJson<Record<string, unknown>>(evidenceSummary.content, {})
      : null,
    search_demand_analysis: searchDemandAnalysis,
    extracted_content_summary:
      extractedContents.length > 0
        ? {
            page_count: extractedContents.length,
            pages: extractedContents.map((item) => ({
              title: item.title,
              url: item.url,
              excerpt: item.content.slice(0, 1200),
            })),
            analysis: extractedInsight
              ? normalizePublicCommentAnalysis(
                  parseJson(extractedInsight.content, EMPTY_PUBLIC_COMMENT_ANALYSIS)
                )
              : null,
            note: "Marketing pages are not user pain proof.",
          }
        : null,
    github_repos_summary: githubAggregation,
    github_issues_analysis: githubAggregation
      ? {
          deprecated_note:
            "Aggregated rollup only. Use github_repos_summary.per_repo for each repo and cross_repo_common_patterns for MVP evidence.",
          repo_count: githubAggregation.repo_count,
          total_record_count: githubAggregation.total_record_count,
          total_issue_body_count: githubAggregation.total_issue_body_count,
          total_comment_count: githubAggregation.total_comment_count,
          attribution: githubAggregation.attribution_line,
          cross_repo_common_patterns: githubAggregation.cross_repo_common_patterns,
          repo_specific_noise: githubAggregation.repo_specific_noise,
          bug_noise: githubAggregation.bug_noise,
          disclaimer: githubAggregation.disclaimer,
        }
      : null,
    alternative_signal_analysis:
      alternativeAnalysis || alternativeSignals.length > 0
        ? {
            ...(alternativeAnalysis ??
              parseJson<AlternativeSignalAnalysis>(
                JSON.stringify({ alternative_signals: [], summary: "", risks: [], next_steps: [] }),
                EMPTY_ALTERNATIVE_SIGNAL_ANALYSIS
              )),
            alternative_signals:
              alternativeAnalysis?.alternative_signals ??
              alternativeSignals.map((signal) => ({
                description: signal.description,
                tool_or_method: signal.toolOrMethod ?? undefined,
                pain_level: (signal.painLevel as "low" | "medium" | "high" | undefined) ?? undefined,
                evidence: signal.evidence ?? undefined,
              })),
          }
        : null,
  };
}
