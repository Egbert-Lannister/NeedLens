import { rankDiscoveredSources } from "@/lib/ai/client";
import type { DiscoveredSourceRecord, RankedSource } from "./discovery-types";

export type RankedDiscoveredSource = DiscoveredSourceRecord & {
  reason?: string;
};

export async function rankSources(
  project: {
    title: string;
    ideaDescription: string;
    targetUsers?: string | null;
  },
  sources: DiscoveredSourceRecord[]
) {
  if (sources.length === 0) {
    return { rankedSources: [] as RankedDiscoveredSource[], modelName: "none", promptVersion: "none" };
  }

  const result = await rankDiscoveredSources(project, sources);
  const rankedByUrl = new Map<string, RankedSource>(
    result.rankedSources.map((item) => [item.url, item])
  );

  const merged: RankedDiscoveredSource[] = sources.map((source) => {
    const ranked = rankedByUrl.get(source.url);
    return {
      ...source,
      source_type: ranked?.source_type ?? source.source_type,
      relevance_score: ranked?.relevance_score ?? source.relevance_score ?? 0,
      reason: ranked?.reason ?? "",
    };
  });

  merged.sort((a, b) => (b.relevance_score ?? 0) - (a.relevance_score ?? 0));

  return {
    rankedSources: merged,
    modelName: result.modelName,
    promptVersion: result.promptVersion,
  };
}
