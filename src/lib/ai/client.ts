import {
  HYPOTHESES_SYSTEM,
  SURVEY_SYSTEM,
  ANALYSIS_SYSTEM,
  PRD_SYSTEM,
  CODING_PROMPT_SYSTEM,
  PUBLIC_COMMENT_ANALYSIS_SYSTEM,
  DISCOVERY_KEYWORD_GENERATION_SYSTEM,
  DISCOVERY_SOURCE_RANKING_SYSTEM,
  DISCOVERY_SEARCH_DEMAND_SYSTEM,
  ALTERNATIVE_SIGNAL_EXTRACTION_SYSTEM,
  MAINTAINER_HYPOTHESES_SYSTEM,
  hypothesesUserPrompt,
  surveyUserPrompt,
  analysisUserPrompt,
  mvpFeaturesUserPrompt,
  prdUserPrompt,
  codingPromptUserPrompt,
  publicCommentAnalysisUserPrompt,
  evidenceBoardSummaryPrompt,
  discoveryKeywordGenerationUserPrompt,
  discoverySourceRankingUserPrompt,
  discoverySearchDemandUserPrompt,
  alternativeSignalExtractionUserPrompt,
  PROMPT_VERSION,
} from "./prompts";
import {
  NEED2CODE_EXISTING_FILE_TREE,
  buildPatchExistingCodingPromptFallback,
  normalizePatchExistingPrompt,
} from "./codebase-context";
import {
  getGenericHypothesesFallback,
  getGenericEvidenceBoardNextStepsFallback,
  getMaintainerEvidenceBoardNextStepsFallback,
  getMaintainerHypothesesFallback,
  isMaintainerScenario,
} from "@/lib/signals/scenario-detection";
import {
  EMPTY_PUBLIC_COMMENT_ANALYSIS,
  normalizePublicCommentAnalysis,
  safeParseAiJson,
} from "@/lib/signals/analysis";
import type { PublicCommentAnalysis } from "@/lib/signals/types";
import {
  EMPTY_KEYWORD_GROUPS,
  EMPTY_SEARCH_DEMAND_ANALYSIS,
  EMPTY_ALTERNATIVE_SIGNAL_ANALYSIS,
  normalizeKeywordGroups,
  type DiscoveryKeywordGroups,
  type RankedSource,
  type SearchDemandAnalysis,
  type AlternativeSignalAnalysis,
} from "@/lib/discovery/discovery-types";
import { getAiClient } from "./provider";

async function chatJson<T>(
  system: string,
  user: string,
  fallback: T
): Promise<{ data: T; modelName: string }> {
  const { client, model, label } = await getAiClient();
  if (!client) {
    return { data: fallback, modelName: "mock" };
  }
  const res = await client.chat.completions.create({
    model,
    messages: [
      { role: "system", content: system + "\nRespond with valid JSON only." },
      { role: "user", content: user },
    ],
    response_format: { type: "json_object" },
    temperature: 0.4,
  });
  const text = res.choices[0]?.message?.content ?? "{}";
  const parsed = JSON.parse(text) as T;
  return { data: parsed, modelName: label };
}

async function chatJsonSafe<T>(
  system: string,
  user: string,
  fallback: T
): Promise<{ data: T; modelName: string; rawOutput: string }> {
  const { client, model, label } = await getAiClient();
  if (!client) {
    return { data: fallback, modelName: "mock", rawOutput: JSON.stringify(fallback) };
  }
  try {
    const res = await client.chat.completions.create({
      model,
      messages: [
        { role: "system", content: system + "\nRespond with valid JSON only." },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
      temperature: 0.4,
    });
    const rawOutput = res.choices[0]?.message?.content ?? "{}";
    return {
      data: safeParseAiJson<T>(rawOutput, fallback),
      modelName: label,
      rawOutput,
    };
  } catch (error) {
    const rawOutput = error instanceof Error ? error.message : "AI request failed";
    return { data: fallback, modelName: `${label}:fallback`, rawOutput };
  }
}

async function chatMarkdown(
  system: string,
  user: string,
  fallback: string
): Promise<{ data: string; modelName: string }> {
  const { client, model, label } = await getAiClient();
  if (!client) {
    return { data: fallback, modelName: "mock" };
  }
  const res = await client.chat.completions.create({
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature: 0.4,
  });
  return {
    data: res.choices[0]?.message?.content ?? fallback,
    modelName: label,
  };
}

export type HypothesisItem = {
  hypothesis: string;
  why_it_matters?: string;
  validation_method?: string;
  risk_level?: string;
  related_questions?: string[];
};

export async function generateHypotheses(project: Parameters<typeof hypothesesUserPrompt>[0]) {
  const maintainer = isMaintainerScenario(project);
  const fallback: { hypotheses: HypothesisItem[] } = {
    hypotheses: maintainer ? getMaintainerHypothesesFallback() : getGenericHypothesesFallback(),
  };
  const result = await chatJson<{ hypotheses?: HypothesisItem[] } & { items?: HypothesisItem[] }>(
    maintainer ? MAINTAINER_HYPOTHESES_SYSTEM : HYPOTHESES_SYSTEM,
    hypothesesUserPrompt(project),
    fallback
  );
  const list = result.data.hypotheses ?? result.data.items ?? fallback.hypotheses;
  return { hypotheses: list, modelName: result.modelName, promptVersion: PROMPT_VERSION };
}

export type SurveyQuestionInput = {
  type: string;
  title: string;
  description?: string;
  required?: boolean;
  options?: string[];
  validation_goal?: string;
  analysis_hint?: string;
  order_index?: number;
};

export async function generateSurvey(
  project: Parameters<typeof surveyUserPrompt>[0],
  hypotheses: { hypothesis: string }[]
) {
  const fallback = {
    title: `${project.ideaDescription.slice(0, 40)} — Validation Survey`,
    description: "Help us understand whether this problem is real and worth solving. Takes about 3 minutes.",
    questions: [
      { type: "single_choice", title: "Which best describes you?", required: true, options: ["Target user A", "Target user B", "Other"], validation_goal: "Screen target users", order_index: 0 },
      { type: "number", title: "How many times in the past 30 days did you face this problem?", required: true, options: [], validation_goal: "Pain frequency", order_index: 1 },
      { type: "single_choice", title: "How painful is this problem when it happens?", required: true, options: ["Not painful", "Mild", "Moderate", "Severe"], validation_goal: "Pain intensity", order_index: 2 },
      { type: "multiple_choice", title: "What do you currently use to solve this?", required: true, options: ["Manual workaround", "Free tool", "Paid tool", "Ask friends", "Nothing"], validation_goal: "Alternatives", order_index: 3 },
      { type: "rating", title: "How satisfied are you with your current solution? (1-5)", required: true, options: ["1", "2", "3", "4", "5"], validation_goal: "Gap in market", order_index: 4 },
      { type: "single_choice", title: "Have you paid money to solve this in the past year?", required: true, options: ["Yes", "No"], validation_goal: "Willingness to pay", order_index: 5 },
      { type: "single_choice", title: "What price feels reasonable for a focused solution?", required: true, options: ["Free only", "Under $10", "$10–30", "$30–100", "$100+"], validation_goal: "Price sensitivity", order_index: 6 },
      { type: "multiple_choice", title: "Which capability would matter most in a first version?", required: true, options: ["Core outcome A", "Core outcome B", "Reporting", "Collaboration"], validation_goal: "MVP scope", order_index: 7 },
      { type: "text", title: "What is the hardest part about your current approach?", required: true, options: [], validation_goal: "Open pain", order_index: 8 },
      { type: "text", title: "Anything else we should know?", required: false, options: [], validation_goal: "Additional insights", order_index: 9 },
    ] as SurveyQuestionInput[],
  };
  const result = await chatJson<typeof fallback>(
    SURVEY_SYSTEM,
    surveyUserPrompt(project, hypotheses),
    fallback
  );
  return {
    survey: result.data,
    modelName: result.modelName,
    promptVersion: PROMPT_VERSION,
  };
}

export async function analyzeResponses(
  project: Parameters<typeof analysisUserPrompt>[0],
  hypotheses: unknown[],
  questions: unknown[],
  responses: unknown[]
) {
  const fallback = {
    executive_summary: "Based on limited sample data, there are signals of recurring pain but payment intent needs more validation.",
    sample_quality: "Small sample; treat conclusions as directional only.",
    target_user_fit: "Mixed — verify screening questions.",
    demand_strength: "Moderate based on frequency and severity responses.",
    top_pains: ["Inefficient current workflow", "Lack of clear feedback"],
    alternatives: ["Manual workarounds", "Generic free tools"],
    willingness_to_pay: "Some respondents indicated prior spending; price sensitivity varies.",
    feature_priorities: ["Core diagnostic outcome", "Actionable next steps"],
    risks: ["Small sample size", "Possible friend bias"],
    conclusion: "weak_go",
    next_steps: ["Collect 20+ responses from true target users", "Run 3 user interviews"],
    full_markdown: "## Executive Summary\n\nModerate demand signals. Proceed with a narrow MVP focused on the highest-frequency pain.\n\n## Recommendation\n\n**weak_go** — worth a scoped MVP after more validation.",
  };
  const result = await chatJson<typeof fallback>(
    ANALYSIS_SYSTEM,
    analysisUserPrompt(project, hypotheses, questions, responses),
    fallback
  );
  return { analysis: result.data, modelName: result.modelName, promptVersion: PROMPT_VERSION };
}

export async function generateMvpFeatures(analysis: unknown) {
  const fallback = {
    must_have: [
      { feature: "Core value delivery for top pain", rationale: "Highest frequency pain in responses" },
    ],
    should_have: [
      { feature: "Simple onboarding", rationale: "Reduces time-to-value" },
    ],
    could_have: [
      { feature: "Export / share results", rationale: "Nice-to-have for early users" },
    ],
    not_now: [
      { feature: "Team collaboration", rationale: "Low signal in MVP validation" },
      { feature: "Advanced analytics dashboard", rationale: "Defer until core loop proven" },
    ],
  };
  const result = await chatJson<typeof fallback>(
    ANALYSIS_SYSTEM,
    mvpFeaturesUserPrompt(analysis),
    fallback
  );
  return { mvpFeatures: result.data, modelName: result.modelName, promptVersion: PROMPT_VERSION };
}

export async function generatePrd(
  project: { title: string; ideaDescription: string },
  analysis: unknown,
  mvpFeatures: unknown,
  signalContext?: unknown,
  options?: {
    hasSurveyAnalysis?: boolean;
    worthGrade?: string;
    actionPlanMarkdown?: string;
  }
) {
  const fallback = `# PRD: ${project.title}

## Background
${project.ideaDescription}

## MVP Goal
Validate core value with the smallest feature set.

## User Stories
- As a target user, I want to solve the core pain quickly.
- As a user, I want clear next steps after using the product.

## Scope
See MVP priority lists from research.

## Out of Scope
Collaboration, enterprise features, complex analytics.

## Acceptance Criteria
- User completes core flow in under 5 minutes
- Core pain is addressed end-to-end
`;
  const result = await chatMarkdown(
    PRD_SYSTEM,
    prdUserPrompt(project, analysis, mvpFeatures, signalContext, options),
    fallback
  );
  return { prd: result.data, modelName: result.modelName, promptVersion: PROMPT_VERSION };
}

export async function generateCodingPrompt(
  prd: string,
  signalContext?: unknown,
  options?: { developmentMode?: "greenfield" | "patch_existing" }
) {
  const developmentMode = options?.developmentMode ?? "greenfield";
  const fallback =
    developmentMode === "patch_existing"
      ? buildPatchExistingCodingPromptFallback(prd)
      : `# Cursor / Claude Code — Development Prompt

development_mode: greenfield

## Project Goal
Build MVP per PRD below.

## Tech Stack
Next.js, TypeScript, Tailwind CSS, Prisma, SQLite

## Build Order
1. Auth + data models
2. Core user flow
3. Polish UI

## Do Not Build
Team features, payments, complex admin

## PRD
${prd}
`;
  const result = await chatMarkdown(
    CODING_PROMPT_SYSTEM,
    codingPromptUserPrompt(
      prd,
      "Next.js 15 App Router, TypeScript, Tailwind CSS 4, Prisma, SQLite, NextAuth",
      signalContext,
      {
        developmentMode,
        existingFileTree: NEED2CODE_EXISTING_FILE_TREE,
      }
    ),
    fallback
  );
  const prompt =
    developmentMode === "patch_existing"
      ? normalizePatchExistingPrompt(result.data)
      : result.data;
  return { prompt, modelName: result.modelName, promptVersion: PROMPT_VERSION };
}

export async function analyzePublicComments(
  project: Parameters<typeof publicCommentAnalysisUserPrompt>[0],
  source: Parameters<typeof publicCommentAnalysisUserPrompt>[1],
  comments: Parameters<typeof publicCommentAnalysisUserPrompt>[2]
) {
  const fallback: PublicCommentAnalysis = {
    ...EMPTY_PUBLIC_COMMENT_ANALYSIS,
    summary:
      comments.length > 0
        ? `Imported ${comments.length} comments. Configure an AI provider to extract pain patterns.`
        : EMPTY_PUBLIC_COMMENT_ANALYSIS.summary,
    confidence: comments.length >= 20 ? "medium" : "low",
  };
  const result = await chatJsonSafe<PublicCommentAnalysis>(
    PUBLIC_COMMENT_ANALYSIS_SYSTEM,
    publicCommentAnalysisUserPrompt(project, source, comments),
    fallback
  );
  return {
    analysis: normalizePublicCommentAnalysis(result.data),
    rawOutput: result.rawOutput,
    modelName: result.modelName,
    promptVersion: PROMPT_VERSION,
  };
}

export type EvidenceBoardSummary = {
  demand_strength: "low" | "medium" | "medium_high" | "high";
  main_evidence: string[];
  risks: string[];
  conflicts: string[];
  recommended_next_steps: string[];
  mvp_implications: string[];
  summary: string;
};

export async function summarizeEvidenceBoard(input: Parameters<typeof evidenceBoardSummaryPrompt>[0]) {
  const maintainer = isMaintainerScenario(input.project);
  const nextStepsFallback = maintainer
    ? getMaintainerEvidenceBoardNextStepsFallback()
    : getGenericEvidenceBoardNextStepsFallback();
  const fallback: EvidenceBoardSummary = {
    demand_strength: "medium",
    main_evidence: [],
    risks: ["Evidence is still directional; collect more target-user signals."],
    conflicts: [],
    recommended_next_steps: nextStepsFallback,
    mvp_implications: maintainer
      ? [
          "Directional signal only — validate with maintainers before expanding GitHub/triage scope.",
          "Prefer incremental improvements to existing import, evidence board, and PRD/Prompt flows.",
        ]
      : ["Keep MVP scope narrow until stronger evidence appears."],
    summary: maintainer
      ? "Evidence is directional for a GitHub/maintainer validation workflow. Treat this as a validation summary — not a build-go decision."
      : "Evidence is not sufficient for a definitive conclusion. Treat this as a directional validation summary.",
  };
  const result = await chatJsonSafe<EvidenceBoardSummary>(
    PUBLIC_COMMENT_ANALYSIS_SYSTEM,
    evidenceBoardSummaryPrompt(input),
    fallback
  );
  return {
    summary: {
      ...fallback,
      ...result.data,
      main_evidence: Array.isArray(result.data.main_evidence)
        ? result.data.main_evidence.map(String)
        : [],
      risks: Array.isArray(result.data.risks) ? result.data.risks.map(String) : fallback.risks,
      conflicts: Array.isArray(result.data.conflicts)
        ? result.data.conflicts.map(String)
        : [],
      recommended_next_steps: Array.isArray(result.data.recommended_next_steps)
        ? result.data.recommended_next_steps.map(String)
        : fallback.recommended_next_steps,
      mvp_implications: Array.isArray(result.data.mvp_implications)
        ? result.data.mvp_implications.map(String)
        : fallback.mvp_implications,
    },
    rawOutput: result.rawOutput,
    modelName: result.modelName,
    promptVersion: PROMPT_VERSION,
  };
}

export async function generateDiscoveryKeywords(
  project: Parameters<typeof discoveryKeywordGenerationUserPrompt>[0]
) {
  const fallback = {
    ...EMPTY_KEYWORD_GROUPS,
    problem_keywords: ["how to solve this problem", "常见痛点"],
    tool_keywords: [`${project.title} tool`, "AI tool for this problem"],
    alternative_keywords: ["alternative solution", "现有替代方案"],
    competitor_keywords: ["competitor product", "similar product"],
    community_keywords: ["reddit recommendation", "社区讨论"],
    english_keywords: ["best tool for", "how to fix"],
  };
  const result = await chatJsonSafe<DiscoveryKeywordGroups>(
    DISCOVERY_KEYWORD_GENERATION_SYSTEM,
    discoveryKeywordGenerationUserPrompt(project),
    fallback
  );
  return {
    keywords: normalizeKeywordGroups(result.data),
    modelName: result.modelName,
    promptVersion: PROMPT_VERSION,
  };
}

export async function rankDiscoveredSources(
  project: Parameters<typeof discoverySourceRankingUserPrompt>[0],
  sources: Parameters<typeof discoverySourceRankingUserPrompt>[1]
) {
  const fallback = {
    ranked_sources: sources.slice(0, 20).map((source, index) => ({
      url: source.url,
      relevance_score: Math.max(0.2, 0.85 - index * 0.03),
      source_type: "search_result" as const,
      reason: "Fallback ranking based on search order.",
    })),
  };
  const result = await chatJsonSafe<{ ranked_sources?: RankedSource[] }>(
    DISCOVERY_SOURCE_RANKING_SYSTEM,
    discoverySourceRankingUserPrompt(project, sources),
    fallback
  );
  const rankedSources = Array.isArray(result.data.ranked_sources)
    ? result.data.ranked_sources
    : fallback.ranked_sources;
  return {
    rankedSources,
    modelName: result.modelName,
    promptVersion: PROMPT_VERSION,
    rawOutput: result.rawOutput,
  };
}

export async function analyzeSearchDemand(
  input: Parameters<typeof discoverySearchDemandUserPrompt>[0]
) {
  const fallback: SearchDemandAnalysis = {
    ...EMPTY_SEARCH_DEMAND_ANALYSIS,
    summary:
      "Search demand analysis fallback. Configure AI provider for richer keyword intent analysis.",
    search_demand_signals: [
      {
        keyword: "related problem search",
        intent: "problem",
        strength: "low",
        source: "fallback",
        evidence: "Preliminary clue only; not proof of demand.",
      },
    ],
  };
  const result = await chatJsonSafe<SearchDemandAnalysis>(
    DISCOVERY_SEARCH_DEMAND_SYSTEM,
    discoverySearchDemandUserPrompt(input),
    fallback
  );
  return {
    analysis: {
      ...fallback,
      ...result.data,
      search_demand_signals: Array.isArray(result.data.search_demand_signals)
        ? result.data.search_demand_signals
        : fallback.search_demand_signals,
      content_opportunities: Array.isArray(result.data.content_opportunities)
        ? result.data.content_opportunities.map(String)
        : [],
      seo_opportunities: Array.isArray(result.data.seo_opportunities)
        ? result.data.seo_opportunities.map(String)
        : [],
      summary: String(result.data.summary ?? fallback.summary),
    },
    modelName: result.modelName,
    promptVersion: PROMPT_VERSION,
    rawOutput: result.rawOutput,
  };
}

export async function extractAlternativeSignals(
  input: Parameters<typeof alternativeSignalExtractionUserPrompt>[0]
) {
  const fallback: AlternativeSignalAnalysis = {
    ...EMPTY_ALTERNATIVE_SIGNAL_ANALYSIS,
    summary: "Alternative signal extraction fallback. Configure AI provider for richer analysis.",
    alternative_signals: [
      {
        description: "Users may be solving this with manual workarounds or generic tools.",
        tool_or_method: "Manual process / generic tool",
        pain_level: "medium",
        evidence: "Fallback signal from limited evidence.",
        source: "fallback",
      },
    ],
  };
  const result = await chatJsonSafe<AlternativeSignalAnalysis>(
    ALTERNATIVE_SIGNAL_EXTRACTION_SYSTEM,
    alternativeSignalExtractionUserPrompt(input),
    fallback
  );
  return {
    analysis: {
      ...fallback,
      ...result.data,
      alternative_signals: Array.isArray(result.data.alternative_signals)
        ? result.data.alternative_signals
        : fallback.alternative_signals,
      risks: Array.isArray(result.data.risks) ? result.data.risks.map(String) : [],
      next_steps: Array.isArray(result.data.next_steps)
        ? result.data.next_steps.map(String)
        : [],
      summary: String(result.data.summary ?? fallback.summary),
    },
    modelName: result.modelName,
    promptVersion: PROMPT_VERSION,
    rawOutput: result.rawOutput,
  };
}
