export type DiscoveryKeywordGroups = {
  problem_keywords: string[];
  tool_keywords: string[];
  alternative_keywords: string[];
  competitor_keywords: string[];
  community_keywords: string[];
  english_keywords: string[];
};

export type SourceType =
  | "competitor"
  | "discussion"
  | "article"
  | "issue"
  | "review_page"
  | "landing_page"
  | "search_result"
  | "unknown";

export type DiscoveredSourceRecord = {
  title: string;
  url: string;
  snippet?: string | null;
  platform?: string | null;
  source_type: SourceType;
  relevance_score?: number | null;
};

export type RankedSource = {
  url: string;
  relevance_score: number;
  source_type: SourceType;
  reason: string;
};

export type SearchDemandSignalItem = {
  keyword: string;
  intent?:
    | "learning"
    | "buying"
    | "tool"
    | "comparison"
    | "problem"
    | "alternative"
    | "workflow"
    | "migration";
  strength?: "low" | "medium" | "medium_high" | "high";
  source?: string;
  evidence?: string;
};

export type SearchDemandAnalysis = {
  search_demand_signals: SearchDemandSignalItem[];
  content_opportunities: string[];
  seo_opportunities: string[];
  summary: string;
};

export const EMPTY_KEYWORD_GROUPS: DiscoveryKeywordGroups = {
  problem_keywords: [],
  tool_keywords: [],
  alternative_keywords: [],
  competitor_keywords: [],
  community_keywords: [],
  english_keywords: [],
};

export const EMPTY_SEARCH_DEMAND_ANALYSIS: SearchDemandAnalysis = {
  search_demand_signals: [],
  content_opportunities: [],
  seo_opportunities: [],
  summary: "No search demand analysis available yet.",
};

export type AlternativeSignalItem = {
  description: string;
  tool_or_method?: string;
  pain_level?: "low" | "medium" | "high";
  evidence?: string;
  source?: string;
};

export type AlternativeSignalAnalysis = {
  alternative_signals: AlternativeSignalItem[];
  summary: string;
  risks: string[];
  next_steps: string[];
};

export const EMPTY_ALTERNATIVE_SIGNAL_ANALYSIS: AlternativeSignalAnalysis = {
  alternative_signals: [],
  summary: "No alternative signal analysis available yet.",
  risks: [],
  next_steps: [],
};

export function flattenKeywordGroups(groups: DiscoveryKeywordGroups): string[] {
  const all = [
    ...groups.problem_keywords,
    ...groups.tool_keywords,
    ...groups.alternative_keywords,
    ...groups.competitor_keywords,
    ...groups.community_keywords,
    ...groups.english_keywords,
  ];
  return [...new Set(all.map((k) => k.trim()).filter(Boolean))];
}

export function normalizeKeywordGroups(
  value: Partial<DiscoveryKeywordGroups>
): DiscoveryKeywordGroups {
  const pick = (key: keyof DiscoveryKeywordGroups) =>
    Array.isArray(value[key]) ? value[key].map(String).filter(Boolean) : [];
  return {
    problem_keywords: pick("problem_keywords"),
    tool_keywords: pick("tool_keywords"),
    alternative_keywords: pick("alternative_keywords"),
    competitor_keywords: pick("competitor_keywords"),
    community_keywords: pick("community_keywords"),
    english_keywords: pick("english_keywords"),
  };
}
