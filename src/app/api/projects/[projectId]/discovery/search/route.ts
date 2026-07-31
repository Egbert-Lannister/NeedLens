import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import { flattenKeywordGroups } from "@/lib/discovery/discovery-types";
import { rankSources } from "@/lib/discovery/source-ranker";
import {
  isWebSearchConfigured,
  searchWeb,
  WebSearchConfigError,
} from "@/lib/discovery/web-search-provider";

type Params = { params: Promise<{ projectId: string }> };

function serializeSource(source: {
  id: string;
  title: string;
  url: string;
  snippet: string | null;
  platform: string | null;
  sourceType: string;
  relevanceScore: number | null;
  selected: boolean;
  queryId: string | null;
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
    created_at: source.createdAt.toISOString(),
  };
}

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

  if (!(await isWebSearchConfigured())) {
    return NextResponse.json(
      {
        error: "Web search is not configured on this server.",
        code: "WEB_SEARCH_NOT_CONFIGURED",
      },
      { status: 503 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const keywordsInput = body.keywords ?? body.keyword_list;
  const limit = Math.min(Math.max(Number(body.limit ?? 20), 1), 40);

  let keywords: string[] = [];
  if (Array.isArray(keywordsInput)) {
    keywords = keywordsInput.map(String).map((k) => k.trim()).filter(Boolean);
  } else if (keywordsInput && typeof keywordsInput === "object") {
    keywords = flattenKeywordGroups(keywordsInput);
  }

  if (keywords.length === 0) {
    return NextResponse.json({ error: "At least one keyword is required" }, { status: 400 });
  }

  const queryText = keywords.slice(0, 8).join(" | ");

  const query = await prisma.discoveryQuery.create({
    data: {
      projectId,
      query: queryText,
      provider: "pending",
      status: "pending",
    },
  });

  try {
    const { sources: rawSources, provider } = await searchWeb(keywords, limit);
    const ranked = await rankSources(project, rawSources);

    const created = await prisma.$transaction(
      ranked.rankedSources.map((source) =>
        prisma.discoveredSource.create({
          data: {
            projectId,
            queryId: query.id,
            title: source.title,
            url: source.url,
            snippet: source.snippet ?? null,
            platform: source.platform ?? null,
            sourceType: source.source_type,
            relevanceScore: source.relevance_score ?? null,
            selected: false,
            extracted: false,
          },
        })
      )
    );

    await prisma.discoveryQuery.update({
      where: { id: query.id },
      data: { status: "completed", provider },
    });

    return NextResponse.json({
      query_id: query.id,
      provider,
      sources: created.map(serializeSource),
    });
  } catch (error) {
    await prisma.discoveryQuery.update({
      where: { id: query.id },
      data: { status: "failed" },
    });

    if (error instanceof WebSearchConfigError) {
      return NextResponse.json(
        { error: error.message, code: "WEB_SEARCH_NOT_CONFIGURED" },
        { status: 503 }
      );
    }

    const message = error instanceof Error ? error.message : "Discovery search failed";
    return NextResponse.json({ error: message, query_id: query.id }, { status: 502 });
  }
}
