import { analyzeSearchDemand } from "@/lib/ai/client";
import {
  EMPTY_SEARCH_DEMAND_ANALYSIS,
  type DiscoveredSourceRecord,
  type DiscoveryKeywordGroups,
  type SearchDemandAnalysis,
} from "./discovery-types";

export async function generateSearchDemandAnalysis(input: {
  project: {
    title: string;
    ideaDescription: string;
    targetUsers?: string | null;
    currentAlternatives?: string | null;
  };
  keywords: DiscoveryKeywordGroups | string[];
  sources: DiscoveredSourceRecord[];
}) {
  const result = await analyzeSearchDemand(input);
  const analysis: SearchDemandAnalysis = {
    ...EMPTY_SEARCH_DEMAND_ANALYSIS,
    ...result.analysis,
    search_demand_signals: Array.isArray(result.analysis.search_demand_signals)
      ? result.analysis.search_demand_signals
      : [],
    content_opportunities: Array.isArray(result.analysis.content_opportunities)
      ? result.analysis.content_opportunities.map(String)
      : [],
    seo_opportunities: Array.isArray(result.analysis.seo_opportunities)
      ? result.analysis.seo_opportunities.map(String)
      : [],
    summary: String(result.analysis.summary ?? EMPTY_SEARCH_DEMAND_ANALYSIS.summary),
  };

  return {
    analysis,
    modelName: result.modelName,
    promptVersion: result.promptVersion,
    rawOutput: result.rawOutput,
  };
}
