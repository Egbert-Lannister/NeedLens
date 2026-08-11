import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import { parseJson } from "@/lib/utils";
import {
  EMPTY_PUBLIC_COMMENT_ANALYSIS,
  evidenceStrength,
  normalizePublicCommentAnalysis,
  pickEvidenceItems,
} from "@/lib/signals/analysis";
import {
  EMPTY_SEARCH_DEMAND_ANALYSIS,
  EMPTY_ALTERNATIVE_SIGNAL_ANALYSIS,
  type SearchDemandAnalysis,
  type AlternativeSignalAnalysis,
} from "@/lib/discovery/discovery-types";
import { buildGithubReposAggregation } from "@/lib/signals/github-aggregation";
import { computeWorthScore, isWorthScore } from "@/lib/signals/worth-score";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(_req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { projectId } = await params;
  let project: Awaited<ReturnType<typeof assertProjectOwner>>;
  try {
    project = await assertProjectOwner(projectId, session.user.id);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const latestSurvey = await prisma.survey.findFirst({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { responses: true } } },
  });

  const analysisOut = project.aiOutputs.find((output) => output.type === "analysis_report");
  const surveyAnalysis = analysisOut
    ? parseJson<Record<string, unknown>>(analysisOut.content, {})
    : null;
  const surveyEvidenceCount = latestSurvey?._count.responses ?? 0;
  const surveySignal = {
    type: "survey",
    label: "Survey feedback",
    evidence_count: surveyEvidenceCount,
    strength: evidenceStrength(
      surveyEvidenceCount,
      surveyEvidenceCount >= 30 ? "high" : surveyEvidenceCount >= 10 ? "medium" : "low"
    ),
    summary:
      String(surveyAnalysis?.executive_summary ?? surveyAnalysis?.summary ?? "") ||
      (surveyEvidenceCount > 0
        ? `${surveyEvidenceCount} survey responses collected.`
        : "No survey responses collected yet."),
  };

  const sources = await prisma.evidenceSource.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { publicComments: true } },
      validationInsights: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  const latestSummary = await prisma.validationInsight.findFirst({
    where: { projectId, type: "evidence_board_summary" },
    orderBy: { createdAt: "desc" },
  });
  const searchDemandInsight = await prisma.validationInsight.findFirst({
    where: { projectId, type: "search_demand_analysis" },
    orderBy: { createdAt: "desc" },
  });
  const searchDemandCount = await prisma.searchDemandSignal.count({ where: { projectId } });
  const extractedCount = await prisma.extractedContent.count({ where: { projectId } });
  const alternativeCount = await prisma.alternativeSignal.count({ where: { projectId } });
  const alternativeInsight = await prisma.validationInsight.findFirst({
    where: { projectId, type: "alternative_signal_analysis" },
    orderBy: { createdAt: "desc" },
  });

  const dedicatedSourceTypes = new Set(["github_issue", "extracted_content"]);

  const publicSignals = sources
    .filter((source) => !dedicatedSourceTypes.has(source.type))
    .map((source) => {
    const latestInsight = source.validationInsights[0];
    const analysis = normalizePublicCommentAnalysis(
      latestInsight
        ? parseJson(latestInsight.content, EMPTY_PUBLIC_COMMENT_ANALYSIS)
        : EMPTY_PUBLIC_COMMENT_ANALYSIS
    );
    return {
      type: source.type,
      label: source.name,
      source_id: source.id,
      evidence_count: source._count.publicComments,
      strength: evidenceStrength(source._count.publicComments, analysis.confidence),
      summary: latestInsight?.summary ?? analysis.summary,
      confidence: analysis.confidence,
      main_evidence: pickEvidenceItems(analysis),
      next_steps: analysis.next_steps,
    };
  });

  const githubAggregation = await buildGithubReposAggregation(projectId);
  const githubCommentCount = githubAggregation?.total_record_count ?? 0;

  const extractedSource = sources.find((source) => source.type === "extracted_content");
  const extractedInsight = extractedSource?.validationInsights[0];
  const extractedAnalysis = extractedInsight
    ? normalizePublicCommentAnalysis(parseJson(extractedInsight.content, EMPTY_PUBLIC_COMMENT_ANALYSIS))
    : null;

  const alternativeAnalysis = alternativeInsight
    ? parseJson<AlternativeSignalAnalysis>(alternativeInsight.content, EMPTY_ALTERNATIVE_SIGNAL_ANALYSIS)
    : null;

  const searchDemandAnalysis = searchDemandInsight
    ? parseJson<SearchDemandAnalysis>(searchDemandInsight.content, EMPTY_SEARCH_DEMAND_ANALYSIS)
    : null;
  const highIntentCount =
    searchDemandAnalysis?.search_demand_signals.filter(
      (signal) => signal.strength === "high" || signal.strength === "medium_high"
    ).length ?? 0;
  const searchDemandSignal =
    searchDemandCount > 0 || searchDemandAnalysis
      ? {
          type: "search_demand",
          label: "Search demand signals",
          evidence_count: searchDemandCount,
          strength:
            searchDemandCount >= 5 && highIntentCount >= 2
              ? ("medium_high" as const)
              : searchDemandCount >= 2 || highIntentCount >= 1
                ? ("medium" as const)
                : ("low" as const),
          summary:
            searchDemandInsight?.summary ??
            searchDemandAnalysis?.summary ??
            `${searchDemandCount} preliminary search demand signals collected.`,
          disclaimer:
            "Search signals indicate users may be actively looking for related information. This is not proof of payment intent.",
          main_evidence: (searchDemandAnalysis?.search_demand_signals ?? [])
            .slice(0, 5)
            .map(
              (signal) =>
                `${signal.keyword} (${signal.intent ?? "unknown"}, ${signal.strength ?? "low"})`
            ),
          risks: [
            "Search snippets are preliminary clues, not strong demand proof.",
            "Do not treat search activity as payment intent.",
          ],
          next_steps: searchDemandAnalysis?.content_opportunities?.slice(0, 4) ?? [],
        }
      : null;

  const extractedContentSignal =
    extractedCount > 0
      ? {
          type: "extracted_content",
          label: "Extracted URL content",
          evidence_count: extractedCount,
          strength:
            extractedCount >= 5
              ? ("medium_high" as const)
              : extractedCount >= 2
                ? ("medium" as const)
                : ("low" as const),
          summary:
            extractedInsight?.summary ??
            extractedAnalysis?.summary ??
            `${extractedCount} pages extracted (builtin scrape / Crawl4AI / optional Firecrawl).`,
          disclaimer:
            "Extracted page content is stronger than search snippets, but marketing pages are not user pain proof.",
          main_evidence: pickEvidenceItems(extractedAnalysis ?? EMPTY_PUBLIC_COMMENT_ANALYSIS).slice(0, 5),
          risks: [
            "Marketing or landing pages may look relevant but not prove user pain.",
            "Extracted content is still weaker than direct survey or payment signals.",
          ],
          next_steps: extractedAnalysis?.next_steps?.slice(0, 4) ?? [],
        }
      : null;

  const githubIssuesSignal =
    githubCommentCount > 0 && githubAggregation
      ? {
          type: "github_issues",
          repo_count: githubAggregation.repo_count,
          label:
            githubAggregation.repo_count > 1
              ? `GitHub issues (${githubAggregation.repo_count} repos)`
              : "GitHub issues",
          evidence_count: githubCommentCount,
          strength: evidenceStrength(
            githubCommentCount,
            githubAggregation.per_repo.some((r) => r.confidence === "high")
              ? "high"
              : githubAggregation.per_repo.some((r) => r.confidence === "medium_high")
                ? "medium_high"
                : "medium"
          ),
          summary: githubAggregation.attribution_line,
          disclaimer: githubAggregation.disclaimer,
          main_evidence: [
            githubAggregation.attribution_line,
            ...githubAggregation.cross_repo_common_patterns
              .slice(0, 4)
              .map((p) => `${p.pattern} (${p.repos.join(" + ")})`),
          ],
          per_repo: githubAggregation.per_repo.map((repo) => ({
            repo_name: repo.repo_name,
            record_count: repo.record_count,
            confidence: repo.confidence,
          })),
          risks: [
            "GitHub feedback may reflect developer-specific pain only.",
            "Do not attribute multi-repo totals to one repo.",
            "Do not treat records as proof of broad paid demand.",
          ],
          next_steps: [
            "Prioritize cross-repo common patterns over latest-repo narrative.",
            "Exclude repo-specific noise from MVP scope.",
          ],
        }
      : null;

  const highPainAlternatives =
    alternativeAnalysis?.alternative_signals.filter(
      (signal) => signal.pain_level === "high" || signal.pain_level === "medium"
    ).length ?? 0;
  const alternativeSignalsSignal = {
    type: "alternative_signals",
    label: "Existing workarounds",
    evidence_count: alternativeCount,
    strength:
      alternativeCount >= 4 && highPainAlternatives >= 2
        ? ("medium_high" as const)
        : alternativeCount >= 2 || highPainAlternatives >= 1
          ? ("medium" as const)
          : ("low" as const),
    summary:
      alternativeCount > 0 || alternativeAnalysis
        ? alternativeInsight?.summary ??
          alternativeAnalysis?.summary ??
          `${alternativeCount} alternative/workaround signals identified.`
        : "No existing workarounds detected yet — run alternative extraction or paste competitor workflows.",
    main_evidence: (alternativeAnalysis?.alternative_signals ?? [])
      .slice(0, 5)
      .map(
        (signal) =>
          `${signal.tool_or_method ?? "Workaround"}: ${signal.description} (${signal.pain_level ?? "medium"})`
      ),
    risks: alternativeAnalysis?.risks?.slice(0, 4) ?? [
      alternativeCount === 0
        ? "Missing workaround signals makes it harder to prove users already feel this pain."
        : "Workaround signals suggest pain, but switching cost may still be high.",
    ],
    next_steps: alternativeAnalysis?.next_steps?.slice(0, 4) ?? [
      "Extract alternatives from imported pages / GitHub, or document how users cope today.",
    ],
  };

  const mainEvidence = [
    ...(surveyAnalysis?.top_pains && Array.isArray(surveyAnalysis.top_pains)
      ? surveyAnalysis.top_pains.map(String).slice(0, 4)
      : []),
    ...publicSignals.flatMap((signal) => signal.main_evidence).slice(0, 6),
    ...(searchDemandSignal?.main_evidence ?? []).slice(0, 4),
    ...(extractedContentSignal?.main_evidence ?? []).slice(0, 4),
    ...(githubIssuesSignal?.main_evidence ?? []).slice(0, 4),
    ...(alternativeSignalsSignal.main_evidence ?? []).slice(0, 4),
  ];
  const risks = [
    ...(surveyAnalysis?.risks && Array.isArray(surveyAnalysis.risks)
      ? surveyAnalysis.risks.map(String).slice(0, 4)
      : []),
    ...(surveyEvidenceCount < 10 ? ["Survey sample is still small."] : []),
    ...(publicSignals.length === 0 ? ["No public or competitor comment signal yet."] : []),
    ...(searchDemandSignal ? searchDemandSignal.risks : []),
    ...(extractedContentSignal?.risks ?? []),
    ...(githubIssuesSignal?.risks ?? []),
    ...(alternativeSignalsSignal.risks ?? []),
  ];
  const nextSteps = [
    ...(surveyAnalysis?.next_steps && Array.isArray(surveyAnalysis.next_steps)
      ? surveyAnalysis.next_steps.map(String).slice(0, 4)
      : []),
    ...publicSignals.flatMap((signal) => signal.next_steps).slice(0, 6),
    ...(searchDemandSignal?.next_steps ?? []),
    ...(extractedContentSignal?.next_steps ?? []),
    ...(githubIssuesSignal?.next_steps ?? []),
    ...(alternativeSignalsSignal.next_steps ?? []),
  ];

  const signals = [
    surveySignal,
    ...publicSignals,
    ...(searchDemandSignal ? [searchDemandSignal] : []),
    ...(extractedContentSignal ? [extractedContentSignal] : []),
    ...(githubIssuesSignal ? [githubIssuesSignal] : []),
    alternativeSignalsSignal,
  ];

  const githubRepoCount = githubAggregation?.repo_count ?? 0;
  const biasWarnings: Array<{
    id: string;
    severity: "high" | "medium";
  }> = [];
  if (githubCommentCount === 0 && surveyEvidenceCount === 0 && publicSignals.every((s) => s.evidence_count === 0)) {
    biasWarnings.push({ id: "empty_evidence", severity: "high" });
  } else if (githubRepoCount === 1 && githubCommentCount > 0) {
    biasWarnings.push({ id: "single_repo", severity: "high" });
  }
  if (alternativeCount === 0) {
    biasWarnings.push({ id: "no_alternatives", severity: "medium" });
  }

  const publicCommentCount = publicSignals.reduce(
    (sum, signal) => sum + (signal.evidence_count ?? 0),
    0
  );
  const counts = {
    survey_responses: surveyEvidenceCount,
    public_comments: publicCommentCount,
    search_signals: searchDemandCount,
    extracted_pages: extractedCount,
    github_repos: githubRepoCount,
    github_records: githubCommentCount,
    alternatives: alternativeCount,
  };

  const aiSummary = latestSummary
    ? parseJson<Record<string, unknown>>(latestSummary.content, {})
    : null;
  const storedWorth = aiSummary?.worth_score;
  const worth_score = isWorthScore(storedWorth)
    ? storedWorth
    : computeWorthScore({
        demand_strength:
          (typeof aiSummary?.demand_strength === "string"
            ? (aiSummary.demand_strength as
                | "low"
                | "medium"
                | "medium_high"
                | "high")
            : "medium"),
        counts,
      });

  const actionPlanOut = await prisma.aiOutput.findFirst({
    where: { projectId, type: "action_plan" },
    orderBy: { createdAt: "desc" },
  });
  const action_plan = actionPlanOut
    ? parseJson<Record<string, unknown>>(actionPlanOut.content, {})
    : null;

  return NextResponse.json({
    project: {
      id: project.id,
      title: project.title,
      idea_description: project.ideaDescription,
    },
    signals,
    bias_warnings: biasWarnings,
    workarounds: {
      count: alternativeCount,
      items: alternativeSignalsSignal.main_evidence,
      empty: alternativeCount === 0,
    },
    main_evidence: mainEvidence,
    risks,
    next_steps: nextSteps.length > 0 ? nextSteps : ["Collect more evidence from non-friend target users."],
    worth_score,
    action_plan,
    ai_summary: aiSummary,
  });
}
