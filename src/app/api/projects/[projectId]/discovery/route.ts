import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import { parseJson } from "@/lib/utils";
import {
  EMPTY_SEARCH_DEMAND_ANALYSIS,
  type SearchDemandAnalysis,
} from "@/lib/discovery/discovery-types";
import {
  isWebScrapeConfigured,
  resolveWebScrapeProvider,
} from "@/lib/discovery/web-scrape-provider";
import {
  isWebSearchConfigured,
  resolveWebSearchProvider,
} from "@/lib/discovery/web-search-provider";
import { isGitHubTokenConfigured } from "@/lib/discovery/github-provider";
import { getLatestAlternativeAnalysis } from "@/lib/discovery/alternative-extractor";

type Params = { params: Promise<{ projectId: string }> };

function serializeSource(source: {
  id: string;
  queryId: string | null;
  title: string;
  url: string;
  snippet: string | null;
  platform: string | null;
  sourceType: string;
  relevanceScore: number | null;
  selected: boolean;
  extracted: boolean;
  createdAt: Date;
}) {
  return {
    id: source.id,
    query_id: source.queryId,
    title: source.title,
    url: source.url,
    snippet: source.snippet,
    platform: source.platform,
    source_type: source.sourceType,
    relevance_score: source.relevanceScore,
    selected: source.selected,
    extracted: source.extracted,
    created_at: source.createdAt.toISOString(),
  };
}

export async function GET(_req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { projectId } = await params;
  try {
    await assertProjectOwner(projectId, session.user.id);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const [queries, sources, latestAnalysis, alternativeAnalysis, extractedCount, alternativeCount] =
    await Promise.all([
    prisma.discoveryQuery.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { sources: true } } },
    }),
    prisma.discoveredSource.findMany({
      where: { projectId },
      orderBy: [{ relevanceScore: "desc" }, { createdAt: "desc" }],
    }),
    prisma.validationInsight.findFirst({
      where: { projectId, type: "search_demand_analysis" },
      orderBy: { createdAt: "desc" },
    }),
    getLatestAlternativeAnalysis(projectId),
    prisma.extractedContent.count({ where: { projectId } }),
    prisma.alternativeSignal.count({ where: { projectId } }),
  ]);

  const analysis = latestAnalysis
    ? parseJson<SearchDemandAnalysis>(latestAnalysis.content, EMPTY_SEARCH_DEMAND_ANALYSIS)
    : null;

  return NextResponse.json({
    queries: queries.map((query) => ({
      id: query.id,
      query: query.query,
      provider: query.provider,
      status: query.status,
      source_count: query._count.sources,
      created_at: query.createdAt.toISOString(),
    })),
    sources: sources.map(serializeSource),
    analysis,
    analysis_updated_at: latestAnalysis?.createdAt.toISOString() ?? null,
    alternative_analysis: alternativeAnalysis,
    extracted_count: extractedCount,
    alternative_count: alternativeCount,
    providers: {
      web_search_configured: await isWebSearchConfigured(),
      web_search_provider: await resolveWebSearchProvider().catch(() => null),
      web_scrape_configured: await isWebScrapeConfigured(),
      web_scrape_provider: await resolveWebScrapeProvider().catch(() => null),
      // Backward-compatible aliases for older clients
      tavily_configured: await isWebSearchConfigured(),
      firecrawl_configured: await isWebScrapeConfigured(),
      github_token_configured: await isGitHubTokenConfigured(),
    },
  });
}
