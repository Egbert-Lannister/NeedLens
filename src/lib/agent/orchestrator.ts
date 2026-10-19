import { prisma } from "@/lib/db";
import { withCredentialUser } from "@/lib/credential-context";
import { withLegacyWriteFence, StaleRunLeaseError } from "./write-fence";
import { parseJson } from "@/lib/utils";
import {
  generateCodingPrompt,
  generateDiscoveryKeywords,
  generatePrd,
} from "@/lib/ai/client";
import {
  flattenKeywordGroups,
  normalizeKeywordGroups,
  type DiscoveryKeywordGroups,
  type SourceType,
} from "@/lib/discovery/discovery-types";
import {
  isWebSearchConfigured,
  searchWeb,
} from "@/lib/discovery/web-search-provider";
import { isWebScrapeConfigured } from "@/lib/discovery/web-scrape-provider";
import { rankSources } from "@/lib/discovery/source-ranker";
import { extractDiscoveredSources } from "@/lib/discovery/url-extractor";
import { importGithubEvidence } from "@/lib/discovery/github-importer";
import { generateSearchDemandAnalysis } from "@/lib/discovery/search-demand-generator";
import { runAlternativeSignalExtraction } from "@/lib/discovery/alternative-extractor";
import { analyzeEvidenceSource } from "@/lib/signals/public-analysis";
import { summarizeProjectEvidence } from "@/lib/signals/evidence-summary";
import { getPrdGenerationInputs } from "@/lib/signals/prd-inputs";
import { getLatestSignalContext } from "@/lib/signals/context";
import { enrichSignalContextWithRelevance } from "@/lib/signals/relevance";
import {
  buildActionPlan,
  shouldAllowBuildPrd,
  shouldAutoGeneratePrompt,
} from "@/lib/signals/action-plan";
import type { WorthScore } from "@/lib/signals/worth-score";
import { isWorthScore } from "@/lib/signals/worth-score";
import { isMaintainerScenario } from "@/lib/signals/scenario-detection";
import {
  decideEvidenceOutcome,
  discoverGithubRepoUrls,
  selectAgentSources,
  selectGithubReposForDemand,
} from "./policy";
import {
  buildGithubRepoSearchQueries,
  searchGithubRepositories,
  GitHubRateLimitError,
} from "@/lib/discovery/github-provider";
import {
  DEFAULT_VALIDATION_AGENT_CONFIG,
  normalizeValidationAgentConfig,
  type ValidationAgentConfig,
  type ValidationAgentStage,
} from "./types";

type ProjectForAgent = Awaited<
  ReturnType<typeof import("@/lib/project-access").assertProjectOwner>
>;

const NEXT_STAGE: Record<ValidationAgentStage, ValidationAgentStage> = {
  planning: "search_market",
  search_market: "select_sources",
  select_sources: "extract_urls",
  extract_urls: "import_github",
  import_github: "analyze_search",
  analyze_search: "extract_alternatives",
  extract_alternatives: "summarize_evidence",
  summarize_evidence: "awaiting_approval",
  awaiting_approval: "generate_action_plan",
  generate_action_plan: "generate_prd",
  generate_prd: "generate_prompt",
  generate_prompt: "complete",
  complete: "complete",
};

const TOOL_BY_STAGE: Record<ValidationAgentStage, string> = {
  planning: "generate_keywords",
  search_market: "search_market",
  select_sources: "select_sources",
  extract_urls: "extract_urls",
  import_github: "search_discover_and_import_github",
  analyze_search: "analyze_search_demand",
  extract_alternatives: "extract_alternatives",
  summarize_evidence: "summarize_evidence",
  awaiting_approval: "human_approval",
  generate_action_plan: "generate_action_plan",
  generate_prd: "generate_prd",
  generate_prompt: "generate_coding_prompt",
  complete: "complete",
};

function stepOutput<T>(
  steps: { tool: string; status: string; output: string | null }[],
  tool: string,
  fallback: T
) {
  const step = [...steps]
    .reverse()
    .find((item) => item.tool === tool && item.status === "completed");
  return step?.output ? parseJson<T>(step.output, fallback) : fallback;
}

function serializeJson(value: unknown) {
  return JSON.stringify(value);
}

export function serializeValidationRun(run: {
  id: string;
  projectId: string;
  status: string;
  currentStage: string;
  objective: string;
  githubRepoUrl: string | null;
  config: string;
  result: string | null;
  error: string | null;
  approvalStatus: string;
  serverAdvance?: boolean;
  leaseUntil?: Date | null;
  lastServerTickAt?: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  steps?: {
    id: string;
    sequence: number;
    stage: string;
    tool: string;
    status: string;
    input: string;
    output: string | null;
    error: string | null;
    retryCount: number;
    startedAt: Date | null;
    completedAt: Date | null;
  }[];
  decisions?: {
    id: string;
    decision: string;
    rationale: string;
    confidence: string | null;
    evidenceIds: string;
    requiresApproval: boolean;
    createdAt: Date;
  }[];
}) {
  return {
    id: run.id,
    project_id: run.projectId,
    status: run.status,
    current_stage: run.currentStage,
    objective: run.objective,
    github_repo_url: run.githubRepoUrl,
    config: parseJson(run.config, DEFAULT_VALIDATION_AGENT_CONFIG),
    result: run.result ? parseJson(run.result, null) : null,
    error: run.error,
    approval_status: run.approvalStatus,
    server_advance: run.serverAdvance ?? true,
    lease_until: run.leaseUntil?.toISOString() ?? null,
    last_server_tick_at: run.lastServerTickAt?.toISOString() ?? null,
    started_at: run.startedAt?.toISOString() ?? null,
    completed_at: run.completedAt?.toISOString() ?? null,
    created_at: run.createdAt.toISOString(),
    updated_at: run.updatedAt.toISOString(),
    steps: (run.steps ?? []).map((step) => ({
      id: step.id,
      sequence: step.sequence,
      stage: step.stage,
      tool: step.tool,
      status: step.status,
      input: parseJson(step.input, {}),
      output: step.output ? parseJson(step.output, null) : null,
      error: step.error,
      retry_count: step.retryCount,
      started_at: step.startedAt?.toISOString() ?? null,
      completed_at: step.completedAt?.toISOString() ?? null,
    })),
    decisions: (run.decisions ?? []).map((decision) => ({
      id: decision.id,
      decision: decision.decision,
      rationale: decision.rationale,
      confidence: decision.confidence,
      evidence_ids: parseJson<string[]>(decision.evidenceIds, []),
      requires_approval: decision.requiresApproval,
      created_at: decision.createdAt.toISOString(),
    })),
  };
}

export async function createValidationRun(input: {
  projectId: string;
  objective: string;
  githubRepoUrl?: string | null;
  config?: Partial<ValidationAgentConfig>;
}) {
  const config = normalizeValidationAgentConfig(input.config);
  return prisma.validationRun.create({
    data: {
      projectId: input.projectId,
      objective: input.objective,
      githubRepoUrl: input.githubRepoUrl?.trim() || null,
      config: serializeJson(config),
      status: "pending",
      currentStage: "planning",
      serverAdvance: true,
    },
    include: { steps: true, decisions: true },
  });
}

async function executeStage(input: {
  stage: ValidationAgentStage;
  run: {
    id: string;
    projectId: string;
    githubRepoUrl: string | null;
    steps: { tool: string; status: string; output: string | null }[];
  };
  project: ProjectForAgent;
  config: ValidationAgentConfig;
}) {
  const { stage, run, project, config } = input;

  if (stage === "planning") {
    const result = await generateDiscoveryKeywords(project);
    return {
      keywords: result.keywords,
      model_name: result.modelName,
      prompt_version: result.promptVersion,
    };
  }

  if (stage === "search_market") {
    if (!(await isWebSearchConfigured())) {
      return { skipped: true, reason: "Web search is not configured" };
    }
    const planning = stepOutput<{ keywords?: DiscoveryKeywordGroups }>(
      run.steps,
      "generate_keywords",
      {}
    );
    const keywords = flattenKeywordGroups(
      normalizeKeywordGroups(planning.keywords ?? {})
    );
    if (keywords.length === 0) {
      return { skipped: true, reason: "No discovery keywords were generated" };
    }

    const query = await prisma.discoveryQuery.create({
      data: {
        projectId: run.projectId,
        query: keywords.slice(0, 8).join(" | "),
        provider: "pending",
        status: "pending",
      },
    });
    try {
      const { sources: rawSources, provider } = await searchWeb(
        keywords,
        config.searchResultLimit
      );
      const ranked = await rankSources(project, rawSources);
      const existingUrls = new Set(
        (
          await prisma.discoveredSource.findMany({
            where: { projectId: run.projectId },
            select: { url: true },
          })
        ).map((item) => item.url)
      );
      const created = [];
      for (const source of ranked.rankedSources) {
        if (existingUrls.has(source.url)) continue;
        existingUrls.add(source.url);
        created.push(
          await prisma.discoveredSource.create({
            data: {
              projectId: run.projectId,
              queryId: query.id,
              title: source.title,
              url: source.url,
              snippet: source.snippet ?? null,
              platform: source.platform ?? null,
              sourceType: source.source_type,
              relevanceScore: source.relevance_score ?? null,
            },
          })
        );
      }
      await prisma.discoveryQuery.update({
        where: { id: query.id },
        data: { status: "completed", provider },
      });
      return {
        query_id: query.id,
        provider,
        source_ids: created.map((source) => source.id),
        source_count: created.length,
        keywords,
      };
    } catch (error) {
      await prisma.discoveryQuery.update({
        where: { id: query.id },
        data: { status: "failed" },
      });
      throw error;
    }
  }

  if (stage === "select_sources") {
    const search = stepOutput<{ source_ids?: string[] }>(
      run.steps,
      "search_market",
      {}
    );
    const candidates = search.source_ids?.length
      ? await prisma.discoveredSource.findMany({
          where: { projectId: run.projectId, id: { in: search.source_ids } },
        })
      : [];
    const selected = selectAgentSources(
      candidates.map((source) => ({
        id: source.id,
        url: source.url,
        sourceType: source.sourceType,
        relevanceScore: source.relevanceScore,
      })),
      config
    );
    if (selected.length > 0) {
      await prisma.discoveredSource.updateMany({
        where: { id: { in: selected.map((source) => source.id) } },
        data: { selected: true },
      });
    }
    return {
      selected_source_ids: selected.map((source) => source.id),
      selected_urls: selected.map((source) => source.url),
      rejected_count: Math.max(candidates.length - selected.length, 0),
      policy: {
        min_relevance: config.minSourceRelevance,
        max_sources: config.maxSelectedSources,
      },
    };
  }

  if (stage === "extract_urls") {
    const selection = stepOutput<{ selected_source_ids?: string[] }>(
      run.steps,
      "select_sources",
      {}
    );
    const ids = selection.selected_source_ids ?? [];
    if (ids.length === 0) {
      return { skipped: true, reason: "No sources passed automatic selection" };
    }
    if (!(await isWebScrapeConfigured())) {
      return { skipped: true, reason: "Web scrape is not configured" };
    }
    const result = await extractDiscoveredSources(run.projectId, ids);
    const analyzeIds =
      result.analyze_source_ids?.length > 0
        ? result.analyze_source_ids
        : result.should_analyze && result.evidence_source_id
          ? [result.evidence_source_id]
          : [];
    const analyses = [];
    for (const sourceId of analyzeIds) {
      analyses.push(
        await analyzeEvidenceSource(project, sourceId, run.projectId)
      );
    }
    return {
      ...result,
      analysis: analyses[0] ?? null,
      analyses,
    };
  }

  if (stage === "import_github") {
    if (config.maxGithubRepos === 0) {
      return { skipped: true, reason: "GitHub import budget is zero" };
    }
    const selection = stepOutput<{ selected_urls?: string[] }>(
      run.steps,
      "select_sources",
      {}
    );
    const planning = stepOutput<{ keywords?: DiscoveryKeywordGroups }>(
      run.steps,
      "generate_keywords",
      {}
    );
    const keywords = flattenKeywordGroups(
      normalizeKeywordGroups(planning.keywords ?? {})
    );
    const fromWeb = discoverGithubRepoUrls(selection.selected_urls ?? []);
    const explicit = discoverGithubRepoUrls([], run.githubRepoUrl);

    const searchQueries = buildGithubRepoSearchQueries({
      keywords,
      title: project.title,
      ideaDescription: project.ideaDescription,
    });

    const searchedHits = [];
    const searchErrors: string[] = [];
    for (const query of searchQueries.slice(0, 3)) {
      try {
        const hits = await searchGithubRepositories({ query, perPage: 8 });
        searchedHits.push(
          ...hits.map((hit) => ({
            ...hit,
            query,
          }))
        );
      } catch (error) {
        if (error instanceof GitHubRateLimitError) {
          searchErrors.push(error.message);
          break;
        }
        searchErrors.push(
          error instanceof Error ? error.message : "GitHub search failed"
        );
      }
    }

    // Dedupe search hits by URL (keep highest stars)
    const searchedByUrl = new Map<
      string,
      (typeof searchedHits)[number]
    >();
    for (const hit of searchedHits) {
      const key = hit.url.toLowerCase();
      const existing = searchedByUrl.get(key);
      if (!existing || hit.stars > existing.stars) {
        searchedByUrl.set(key, hit);
      }
    }

    const selected = selectGithubReposForDemand({
      explicit,
      fromWeb,
      searched: [...searchedByUrl.values()],
      maxRepos: config.maxGithubRepos,
    });
    const repoUrls = selected.map((item) => item.url);

    if (repoUrls.length === 0) {
      return {
        skipped: true,
        reason:
          "No explicit, searched, or web-discovered GitHub repository matched the budget",
        search_queries: searchQueries,
        search_errors: searchErrors,
        searched_count: searchedByUrl.size,
      };
    }

    const imports = [];
    for (const repoUrl of repoUrls) {
      try {
        imports.push({
          repo_url: repoUrl,
          status: "completed",
          result: await importGithubEvidence({
            projectId: run.projectId,
            project,
            repoUrl,
            limit: 50,
            includeComments: true,
            autoAnalyze: true,
          }),
        });
      } catch (error) {
        imports.push({
          repo_url: repoUrl,
          status: "failed",
          error: error instanceof Error ? error.message : "GitHub import failed",
        });
      }
    }
    const issuesImported = imports.reduce((sum, item) => {
      if (item.status !== "completed" || !item.result) return sum;
      const result = item.result as {
        issues_imported?: number;
        comments_imported?: number;
      };
      return sum + (result.issues_imported ?? 0) + (result.comments_imported ?? 0);
    }, 0);
    const emptyImport =
      imports.every((item) => item.status !== "completed") || issuesImported === 0;
    return {
      repo_urls: repoUrls,
      selected_repos: selected,
      search_queries: searchQueries,
      search_errors: searchErrors,
      searched_count: searchedByUrl.size,
      empty_import: emptyImport,
      warning: emptyImport
        ? "GitHub import produced 0 issues/comments. Do not treat this as strong demand — add another repo or paste signals before approving a high-demand conclusion."
        : undefined,
      sources: {
        explicit_count: explicit.length,
        web_count: fromWeb.length,
        github_search_count: searchedByUrl.size,
      },
      imports,
    };
  }

  if (stage === "analyze_search") {
    const selection = stepOutput<{ selected_source_ids?: string[] }>(
      run.steps,
      "select_sources",
      {}
    );
    const sources = selection.selected_source_ids?.length
      ? await prisma.discoveredSource.findMany({
          where: {
            projectId: run.projectId,
            id: { in: selection.selected_source_ids },
          },
        })
      : [];
    if (sources.length === 0) {
      return { skipped: true, reason: "No selected search sources to analyze" };
    }
    const planning = stepOutput<{ keywords?: DiscoveryKeywordGroups }>(
      run.steps,
      "generate_keywords",
      {}
    );
    const allowedTypes = new Set<SourceType>([
      "competitor",
      "discussion",
      "article",
      "issue",
      "review_page",
      "landing_page",
      "search_result",
      "unknown",
    ]);
    const result = await generateSearchDemandAnalysis({
      project,
      keywords: normalizeKeywordGroups(planning.keywords ?? {}),
      sources: sources.map((source) => ({
        title: source.title,
        url: source.url,
        snippet: source.snippet,
        platform: source.platform,
        source_type: allowedTypes.has(source.sourceType as SourceType)
          ? (source.sourceType as SourceType)
          : "unknown",
        relevance_score: source.relevanceScore,
      })),
    });
    await prisma.$transaction(async (tx) => {
      await tx.searchDemandSignal.deleteMany({
        where: { projectId: run.projectId },
      });
      if (result.analysis.search_demand_signals.length > 0) {
        await tx.searchDemandSignal.createMany({
          data: result.analysis.search_demand_signals.map((signal) => ({
            projectId: run.projectId,
            keyword: signal.keyword,
            intent: signal.intent ?? null,
            strength: signal.strength ?? null,
            source: signal.source ?? null,
            evidence: signal.evidence ?? null,
          })),
        });
      }
      await tx.validationInsight.create({
        data: {
          projectId: run.projectId,
          type: "search_demand_analysis",
          content: serializeJson(result.analysis),
          rawOutput: result.rawOutput,
          summary: result.analysis.summary,
          confidence: result.analysis.search_demand_signals.some(
            (signal) =>
              signal.strength === "high" ||
              signal.strength === "medium_high"
          )
            ? "medium"
            : "low",
          modelName: result.modelName,
          promptVersion: result.promptVersion,
        },
      });
    });
    return result.analysis;
  }

  if (stage === "extract_alternatives") {
    try {
      return await runAlternativeSignalExtraction(run.projectId, project);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Alternative extraction failed";
      if (message.startsWith("No extracted content")) {
        return { skipped: true, reason: message };
      }
      throw error;
    }
  }

  if (stage === "summarize_evidence") {
    return summarizeProjectEvidence(run.projectId, project);
  }

  if (stage === "generate_action_plan") {
    const prior = parseJson<{
      worth_score?: WorthScore;
      summary?: {
        demand_strength?: string;
        mvp_implications?: string[];
        risks?: string[];
        main_evidence?: string[];
        summary?: string;
      };
      counts?: {
        survey_responses?: number;
        public_comments?: number;
        search_signals?: number;
        extracted_pages?: number;
        github_repos?: number;
        github_records?: number;
        alternatives?: number;
      };
    }>(
      (
        await prisma.validationRun.findUnique({
          where: { id: run.id },
          select: { result: true },
        })
      )?.result ?? "{}",
      {}
    );

    const counts = {
      survey_responses: prior.counts?.survey_responses ?? 0,
      public_comments: prior.counts?.public_comments ?? 0,
      search_signals: prior.counts?.search_signals ?? 0,
      extracted_pages: prior.counts?.extracted_pages ?? 0,
      github_repos: prior.counts?.github_repos ?? 0,
      github_records: prior.counts?.github_records ?? 0,
      alternatives: prior.counts?.alternatives ?? 0,
    };

    const worth: WorthScore = isWorthScore(prior.worth_score)
      ? prior.worth_score
      : {
          score: 0,
          grade: "NO_GO",
          caps_applied: ["missing_worth_score"],
          breakdown: [],
          one_liner: "Worth score missing — treat as no-go until re-summarized.",
          decision: "COLLECT_MORE_EVIDENCE",
        };

    const plan = buildActionPlan({
      projectTitle: project.title,
      worth,
      counts,
      mvpImplications: prior.summary?.mvp_implications ?? [],
      risks: prior.summary?.risks ?? [],
      mainEvidence: prior.summary?.main_evidence ?? [],
    });

    const output = await prisma.aiOutput.create({
      data: {
        projectId: run.projectId,
        type: "action_plan",
        content: serializeJson({
          markdown: plan.markdown,
          kind: plan.kind,
          grade: plan.grade,
          score: plan.score,
          this_week: plan.this_week,
          not_doing: plan.not_doing,
          evidence_gaps: plan.evidence_gaps,
          mvp_slice: plan.mvp_slice,
          allows_prd: plan.allows_prd,
          allows_prompt: plan.allows_prompt,
        }),
      },
    });

    return {
      ai_output_id: output.id,
      ...plan,
    };
  }

  if (stage === "generate_prd") {
    const runRow = await prisma.validationRun.findUnique({
      where: { id: run.id },
      select: { result: true },
    });
    const prior = parseJson<{ worth_score?: WorthScore }>(runRow?.result ?? "{}", {});
    const grade = prior.worth_score?.grade;
    if (!shouldAllowBuildPrd(grade)) {
      throw new Error(
        `Build PRD blocked for worth grade ${grade ?? "unknown"}. Use the action plan to collect more evidence first.`
      );
    }
    const inputs = await getPrdGenerationInputs(run.projectId, project);
    if (!inputs) throw new Error("No meaningful evidence is available for PRD");
    const actionPlanOut = await prisma.aiOutput.findFirst({
      where: { projectId: run.projectId, type: "action_plan" },
      orderBy: { createdAt: "desc" },
    });
    const actionPlan = actionPlanOut
      ? parseJson<{ markdown?: string }>(actionPlanOut.content, {})
      : null;
    const generated = await generatePrd(
      project,
      inputs.analysis,
      inputs.mvpFeatures,
      inputs.signalContext ?? undefined,
      {
        hasSurveyAnalysis: inputs.hasSurveyAnalysis,
        worthGrade: grade,
        actionPlanMarkdown: actionPlan?.markdown,
      }
    );
    const output = await prisma.aiOutput.create({
      data: {
        projectId: run.projectId,
        type: "prd",
        content: serializeJson({ markdown: generated.prd, worth_grade: grade }),
        modelName: generated.modelName,
        promptVersion: generated.promptVersion,
      },
    });
    await prisma.project.update({
      where: { id: run.projectId },
      data: { status: "prd_generated" },
    });
    return {
      ai_output_id: output.id,
      has_survey_analysis: inputs.hasSurveyAnalysis,
      markdown: generated.prd,
      worth_grade: grade,
    };
  }

  if (stage === "generate_prompt") {
    const runRow = await prisma.validationRun.findUnique({
      where: { id: run.id },
      select: { result: true, config: true },
    });
    const prior = parseJson<{ worth_score?: WorthScore }>(runRow?.result ?? "{}", {});
    const grade = prior.worth_score?.grade;
    if (!shouldAutoGeneratePrompt(grade) && !shouldAllowBuildPrd(grade)) {
      throw new Error(
        `Coding prompt blocked for worth grade ${grade ?? "unknown"}.`
      );
    }
    const cfg = normalizeValidationAgentConfig(
      parseJson(runRow?.config ?? "{}", DEFAULT_VALIDATION_AGENT_CONFIG)
    );
    const developmentMode = cfg.developmentMode;
    const prdOut = await prisma.aiOutput.findFirst({
      where: { projectId: run.projectId, type: "prd" },
      orderBy: { createdAt: "desc" },
    });
    if (!prdOut) throw new Error("Generate PRD first");
    const prdData = parseJson<{ markdown?: string }>(prdOut.content, {});
    const rawContext = await getLatestSignalContext(run.projectId);
    const signalContext = rawContext
      ? enrichSignalContextWithRelevance(
          project,
          rawContext as Record<string, unknown>
        )
      : null;
    const generated = await generateCodingPrompt(
      prdData.markdown ?? prdOut.content,
      signalContext ?? undefined,
      { developmentMode }
    );
    const markdown = `# Cursor — Development Prompt\n\n${generated.prompt}`;
    const output = await prisma.aiOutput.create({
      data: {
        projectId: run.projectId,
        type: "coding_prompt",
        content: serializeJson({
          tool: "cursor",
          markdown,
          development_mode: developmentMode,
          worth_grade: grade,
        }),
        modelName: generated.modelName,
        promptVersion: generated.promptVersion,
      },
    });
    return { ai_output_id: output.id, markdown, development_mode: developmentMode };
  }

  return { completed: true };
}

export async function advanceValidationRun(input: {
  runId: string;
  project: ProjectForAgent;
  /** When true, caller already holds the soft lease (cron queue). */
  skipLease?: boolean;
  leaseToken?: string;
}) {
  const run = await prisma.validationRun.findFirst({
    where: { id: input.runId, projectId: input.project.id },
    include: {
      steps: { orderBy: { sequence: "asc" } },
      decisions: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!run) throw new Error("Validation run not found");
  if (run.currentStage === "awaiting_approval") {
    throw new Error("Evidence approval is required before continuing");
  }
  if (run.currentStage === "complete" || run.status === "completed") {
    return run;
  }

  let leaseHeld: string | null = input.skipLease ? input.leaseToken ?? null : null;
  if (!input.skipLease) {
    const { tryAcquireRunLease } = await import("@/lib/agent/lease");
    leaseHeld = await tryAcquireRunLease(run.id);
    if (!leaseHeld) {
      throw new Error(
        "This run is already being advanced (client or server queue holds the lease)"
      );
    }
  }

  if (!leaseHeld) throw new Error("A valid lease token is required");
  const { maintainRunLease } = await import("@/lib/agent/lease");
  const stopHeartbeat = maintainRunLease(run.id, leaseHeld);
  try {
    const freshRun = await prisma.validationRun.findFirstOrThrow({
      where: { id: run.id, leaseToken: leaseHeld, leaseUntil: { gt: new Date() }, status: { in: ["pending", "running", "failed"] } },
      include: { steps: { orderBy: { sequence: "asc" } }, decisions: { orderBy: { createdAt: "asc" } } },
    });
    return await withLegacyWriteFence(run.id, leaseHeld, () => withCredentialUser(input.project.userId, () => advanceValidationRunLocked({
      run: freshRun,
      project: input.project,
    })));
  } finally {
    stopHeartbeat();
    if (leaseHeld && !input.skipLease) {
      const { releaseRunLease } = await import("@/lib/agent/lease");
      await releaseRunLease(run.id, leaseHeld, false).catch(() => undefined);
    }
  }
}

async function advanceValidationRunLocked(input: {
  run: {
    id: string;
    projectId: string;
    status: string;
    currentStage: string;
    githubRepoUrl: string | null;
    config: string;
    startedAt: Date | null;
    steps: {
      id: string;
      sequence: number;
      stage: string;
      tool: string;
      status: string;
      output: string | null;
    }[];
    decisions: unknown[];
  };
  project: ProjectForAgent;
}) {
  const run = input.run;

  const config = normalizeValidationAgentConfig(
    parseJson(run.config, DEFAULT_VALIDATION_AGENT_CONFIG)
  );
  if (run.steps.length >= config.maxToolCalls) {
    return prisma.validationRun.update({
      where: { id: run.id },
      data: {
        status: "failed",
        error: `Tool-call budget exhausted (${config.maxToolCalls})`,
      },
      include: {
        steps: { orderBy: { sequence: "asc" } },
        decisions: { orderBy: { createdAt: "asc" } },
      },
    });
  }

  const stage = run.currentStage as ValidationAgentStage;
  const previousAttempts = run.steps.filter(
    (step) => step.stage === stage && step.status === "failed"
  ).length;
  if (previousAttempts >= config.maxRetriesPerStage + 1) {
    throw new Error(`Retry budget exhausted for stage ${stage}`);
  }
  const sequence = (run.steps.at(-1)?.sequence ?? 0) + 1;
  const step = await prisma.agentStep.create({
    data: {
      runId: run.id,
      sequence,
      stage,
      tool: TOOL_BY_STAGE[stage],
      status: "running",
      input: serializeJson({
        project_id: run.projectId,
        config,
      }),
      retryCount: previousAttempts,
      startedAt: new Date(),
    },
  });
  await prisma.validationRun.update({
    where: { id: run.id },
    data: {
      status: "running",
      error: null,
      startedAt: run.startedAt ?? new Date(),
    },
  });

  try {
    const output = await executeStage({
      stage,
      run,
      project: input.project,
      config,
    });
    await prisma.agentStep.update({
      where: { id: step.id },
      data: {
        status: "completed",
        output: serializeJson(output),
        completedAt: new Date(),
      },
    });

    let nextStage = NEXT_STAGE[stage];
    if (stage === "generate_action_plan") {
      const plan = output as { allows_prd?: boolean; grade?: string };
      nextStage = plan.allows_prd ? "generate_prd" : "complete";
    } else if (stage === "generate_prd") {
      const runRow = await prisma.validationRun.findUnique({
        where: { id: run.id },
        select: { result: true },
      });
      const prior = parseJson<{ worth_score?: { grade?: string } }>(
        runRow?.result ?? "{}",
        {}
      );
      nextStage = shouldAutoGeneratePrompt(prior.worth_score?.grade)
        ? "generate_prompt"
        : "complete";
    }

    const updateData: {
      currentStage: string;
      status: string;
      approvalStatus?: string;
      result?: string;
      completedAt?: Date;
    } = {
      currentStage: nextStage,
      status: nextStage === "awaiting_approval" ? "awaiting_approval" : "running",
    };

    if (stage === "generate_action_plan") {
      const plan = output as {
        markdown?: string;
        grade?: string;
        score?: number;
        allows_prd?: boolean;
        allows_prompt?: boolean;
      };
      const existing = parseJson<Record<string, unknown>>(
        (
          await prisma.validationRun.findUnique({
            where: { id: run.id },
            select: { result: true },
          })
        )?.result ?? "{}",
        {}
      );
      updateData.result = serializeJson({
        ...existing,
        action_plan: plan,
      });
    }

    if (stage === "summarize_evidence") {
      const evidence = output as Awaited<
        ReturnType<typeof summarizeProjectEvidence>
      >;
      const outcome = decideEvidenceOutcome(evidence.summary, evidence.counts);
      const { computeWorthScore } = await import("@/lib/signals/worth-score");
      const worth_score =
        evidence.worth_score ??
        computeWorthScore({
          demand_strength: evidence.summary.demand_strength,
          counts: evidence.counts,
          decision: outcome.decision,
        });
      // Align grade with the decision persisted on this checkpoint.
      const alignedWorth =
        worth_score.decision === outcome.decision
          ? worth_score
          : computeWorthScore({
              demand_strength: evidence.summary.demand_strength,
              counts: evidence.counts,
              decision: outcome.decision,
            });
      await prisma.agentDecision.create({
        data: {
          runId: run.id,
          decision: outcome.decision,
          rationale: outcome.rationale,
          confidence: outcome.confidence,
          evidenceIds: serializeJson([evidence.insight_id]),
          requiresApproval: true,
        },
      });
      updateData.approvalStatus = "requested";
      updateData.result = serializeJson({
        evidence_insight_id: evidence.insight_id,
        summary: evidence.summary,
        counts: evidence.counts,
        worth_score: alignedWorth,
        recommendation: {
          ...outcome,
          worth_score: alignedWorth,
        },
      });
    }
    if (nextStage === "complete") {
      updateData.status = "completed";
      updateData.completedAt = new Date();
    }

    return prisma.validationRun.update({
      where: { id: run.id },
      data: updateData,
      include: {
        steps: { orderBy: { sequence: "asc" } },
        decisions: { orderBy: { createdAt: "asc" } },
      },
    });
  } catch (error) {
    if (error instanceof StaleRunLeaseError) throw error;
    const message =
      error instanceof Error ? error.message : "Validation Agent step failed";
    await prisma.agentStep.update({
      where: { id: step.id },
      data: { status: "failed", error: message, completedAt: new Date() },
    });
    return prisma.validationRun.update({
      where: { id: run.id },
      data: { status: "failed", error: message },
      include: {
        steps: { orderBy: { sequence: "asc" } },
        decisions: { orderBy: { createdAt: "asc" } },
      },
    });
  }
}

export async function approveValidationRun(input: {
  runId: string;
  projectId: string;
  approved: boolean;
  rationale?: string;
  developmentMode?: "greenfield" | "patch_existing";
}) {
  const { tryAcquireRunLease, releaseRunLease } = await import("./lease");
  const token = await tryAcquireRunLease(input.runId, undefined, ["awaiting_approval"]);
  if (!token) throw new Error("This run is not waiting for approval or is already being advanced");
  try {
    return await withLegacyWriteFence(input.runId, token, () => approveValidationRunLocked(input));
  } finally {
    await releaseRunLease(input.runId, token, false);
  }
}

async function approveValidationRunLocked(input: {
  runId: string;
  projectId: string;
  approved: boolean;
  rationale?: string;
  developmentMode?: "greenfield" | "patch_existing";
}) {
  const run = await prisma.validationRun.findFirst({
    where: { id: input.runId, projectId: input.projectId },
  });
  if (!run) throw new Error("Validation run not found");
  if (run.currentStage !== "awaiting_approval") {
    throw new Error("This run is not waiting for evidence approval");
  }
  await prisma.agentDecision.create({
    data: {
      runId: run.id,
      decision: input.approved ? "APPROVED" : "REJECTED",
      rationale:
        input.rationale?.trim() ||
        (input.approved
          ? "User approved the evidence checkpoint."
          : "User rejected PRD generation at the evidence checkpoint."),
      confidence: "user_confirmed",
      requiresApproval: false,
    },
  });

  if (!input.approved) {
    return prisma.validationRun.update({
      where: { id: run.id },
      data: {
        approvalStatus: "rejected",
        status: "paused",
        error: null,
      },
      include: {
        steps: { orderBy: { sequence: "asc" } },
        decisions: { orderBy: { createdAt: "asc" } },
      },
    });
  }

  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
  });
  const existingConfig = normalizeValidationAgentConfig(
    parseJson(run.config, DEFAULT_VALIDATION_AGENT_CONFIG)
  );
  const developmentMode =
    input.developmentMode ??
    (project && isMaintainerScenario(project)
      ? "patch_existing"
      : existingConfig.developmentMode);

  return prisma.validationRun.update({
    where: { id: run.id },
    data: {
      approvalStatus: "approved",
      currentStage: "generate_action_plan",
      status: "running",
      error: null,
      config: serializeJson({
        ...existingConfig,
        developmentMode,
      }),
    },
    include: {
      steps: { orderBy: { sequence: "asc" } },
      decisions: { orderBy: { createdAt: "asc" } },
    },
  });
}
