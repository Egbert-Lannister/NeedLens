import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";

type Params = { params: Promise<{ projectId: string; sourceId: string }> };

export async function PATCH(req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { projectId, sourceId } = await params;
  try {
    await assertProjectOwner(projectId, session.user.id);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await req.json().catch(() => ({}));
  if (typeof body.selected !== "boolean") {
    return NextResponse.json({ error: "selected must be a boolean" }, { status: 400 });
  }

  const existing = await prisma.discoveredSource.findFirst({
    where: { id: sourceId, projectId },
  });
  if (!existing) {
    return NextResponse.json({ error: "Source not found" }, { status: 404 });
  }

  const updated = await prisma.discoveredSource.update({
    where: { id: sourceId },
    data: { selected: body.selected },
  });

  return NextResponse.json({
    source: {
      id: updated.id,
      query_id: updated.queryId,
      title: updated.title,
      url: updated.url,
      snippet: updated.snippet,
      platform: updated.platform,
      source_type: updated.sourceType,
      relevance_score: updated.relevanceScore,
      selected: updated.selected,
      created_at: updated.createdAt.toISOString(),
    },
  });
}
