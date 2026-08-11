export const VALIDATION_AGENT_STAGES = [
  "planning",
  "search_market",
  "select_sources",
  "extract_urls",
  "import_github",
  "analyze_search",
  "extract_alternatives",
  "summarize_evidence",
  "awaiting_approval",
  "generate_action_plan",
  "generate_prd",
  "generate_prompt",
  "complete",
] as const;

export type ValidationAgentStage =
  (typeof VALIDATION_AGENT_STAGES)[number];

export type DevelopmentMode = "greenfield" | "patch_existing";

export type ValidationAgentConfig = {
  searchResultLimit: number;
  maxSelectedSources: number;
  maxGithubRepos: number;
  maxToolCalls: number;
  maxRetriesPerStage: number;
  minSourceRelevance: number;
  developmentMode: DevelopmentMode;
};

export const DEFAULT_VALIDATION_AGENT_CONFIG: ValidationAgentConfig = {
  searchResultLimit: 20,
  maxSelectedSources: 6,
  maxGithubRepos: 2,
  maxToolCalls: 14,
  maxRetriesPerStage: 2,
  minSourceRelevance: 0.55,
  developmentMode: "greenfield",
};

export function normalizeValidationAgentConfig(
  value: Partial<ValidationAgentConfig> | null | undefined
): ValidationAgentConfig {
  const input = value ?? {};
  const clamp = (n: unknown, fallback: number, min: number, max: number) => {
    const parsed = Number(n);
    return Number.isFinite(parsed)
      ? Math.min(Math.max(parsed, min), max)
      : fallback;
  };
  const mode = input.developmentMode;
  return {
    searchResultLimit: Math.round(
      clamp(input.searchResultLimit, 20, 1, 40)
    ),
    maxSelectedSources: Math.round(
      clamp(input.maxSelectedSources, 6, 1, 10)
    ),
    maxGithubRepos: Math.round(clamp(input.maxGithubRepos, 2, 0, 3)),
    maxToolCalls: Math.round(clamp(input.maxToolCalls, 14, 8, 20)),
    maxRetriesPerStage: Math.round(
      clamp(input.maxRetriesPerStage, 2, 0, 3)
    ),
    minSourceRelevance: clamp(input.minSourceRelevance, 0.55, 0.35, 0.9),
    developmentMode:
      mode === "patch_existing" ? "patch_existing" : "greenfield",
  };
}
