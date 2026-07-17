import { generateDiscoveryKeywords } from "@/lib/ai/client";
import {
  EMPTY_KEYWORD_GROUPS,
  normalizeKeywordGroups,
  type DiscoveryKeywordGroups,
} from "./discovery-types";

export async function generateKeywordsForProject(project: {
  title: string;
  ideaDescription: string;
  targetUsers?: string | null;
  problemStatement?: string | null;
  currentAlternatives?: string | null;
}) {
  const result = await generateDiscoveryKeywords(project);
  const keywords = normalizeKeywordGroups(result.keywords ?? EMPTY_KEYWORD_GROUPS);
  return {
    keywords,
    modelName: result.modelName,
    promptVersion: result.promptVersion,
  };
}

export type { DiscoveryKeywordGroups };
