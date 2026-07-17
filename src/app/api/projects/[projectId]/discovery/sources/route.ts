import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(req: Request, { params }: Params) {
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

  const url = new URL(req.url);
  const queryId = url.searchParams.get("query_id");

  const sources = await prisma.discoveredSource.findMany({
    where: {
      projectId,
      ...(queryId ? { queryId } : {}),
    },
    orderBy: [{ relevanceScore: "desc" }, { createdAt: "desc" }],
  });

  return NextResponse.json({
    sources: sources.map((source) => ({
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
    })),
  });
}
