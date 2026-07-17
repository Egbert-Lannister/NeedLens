import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import { generateSearchDemandAnalysis } from "@/lib/discovery/search-demand-generator";
import {
  normalizeKeywordGroups,
  type DiscoveryKeywordGroups,
  type SourceType,
} from "@/lib/discovery/discovery-types";

type Params = { params: Promise<{ projectId: string }> };

export async function POST(req: Request, { params }: Params) {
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

  const body = await req.json().catch(() => ({}));
  const keywordsRaw = body.keywords ?? body.keyword_groups;
  const keywords: DiscoveryKeywordGroups | string[] = Array.isArray(keywordsRaw)
    ? keywordsRaw.map(String).filter(Boolean)
    : normalizeKeywordGroups(keywordsRaw ?? {});

  const selectedSources = await prisma.discoveredSource.findMany({
    where: { projectId, selected: true },
    orderBy: [{ relevanceScore: "desc" }, { createdAt: "desc" }],
  });

  if (selectedSources.length === 0) {
    return NextResponse.json(
      { error: "Select at least one discovered source before analysis" },
      { status: 400 }
    );
  }

  const sourceTypes = new Set<SourceType>([
    "competitor",
    "discussion",
    "article",
    "issue",
    "review_page",
    "landing_page",
    "search_result",
    "unknown",
  ]);

  const sourcePayload = selectedSources.map((source) => ({
    title: source.title,
    url: source.url,
    snippet: source.snippet,
    platform: source.platform,
    source_type: sourceTypes.has(source.sourceType as SourceType)
      ? (source.sourceType as SourceType)
      : ("unknown" as const),
    relevance_score: source.relevanceScore,
  }));

  try {
    const result = await generateSearchDemandAnalysis({
      project,
      keywords,
      sources: sourcePayload,
    });

    await prisma.$transaction(async (tx) => {
      await tx.searchDemandSignal.deleteMany({ where: { projectId } });
      if (result.analysis.search_demand_signals.length > 0) {
        await tx.searchDemandSignal.createMany({
          data: result.analysis.search_demand_signals.map((signal) => ({
            projectId,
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
          projectId,
          type: "search_demand_analysis",
          content: JSON.stringify(result.analysis),
          rawOutput: result.rawOutput,
          summary: result.analysis.summary,
          confidence: result.analysis.search_demand_signals.some(
            (s) => s.strength === "high" || s.strength === "medium_high"
          )
            ? "medium"
            : "low",
          modelName: result.modelName,
          promptVersion: result.promptVersion,
        },
      });
    });

    return NextResponse.json({
      search_demand_signals: result.analysis.search_demand_signals,
      content_opportunities: result.analysis.content_opportunities,
      seo_opportunities: result.analysis.seo_opportunities,
      summary: result.analysis.summary,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Search demand analysis failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
