import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import { analyzePublicComments } from "@/lib/ai/client";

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
  const sourceId = body.source_id ? String(body.source_id) : null;
  const limit = Math.min(Math.max(Number(body.limit ?? 200), 1), 200);

  const source = sourceId
    ? await prisma.evidenceSource.findFirst({ where: { id: sourceId, projectId } })
    : await prisma.evidenceSource.findFirst({
        where: { projectId },
        orderBy: { createdAt: "desc" },
      });

  if (!source) {
    return NextResponse.json({ error: "No public signal source found" }, { status: 400 });
  }

  const comments = await prisma.publicComment.findMany({
    where: { projectId, sourceId: source.id },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  if (comments.length === 0) {
    return NextResponse.json({ error: "No comments to analyze" }, { status: 400 });
  }

  const result = await analyzePublicComments(
    project,
    { type: source.type, name: source.name },
    comments.map((comment) => ({
      content: comment.content,
      author: comment.author,
      rating: comment.rating,
      sourceName: comment.sourceName,
    }))
  );

  const insight = await prisma.validationInsight.create({
    data: {
      projectId,
      sourceId: source.id,
      type: "public_comment_analysis",
      content: JSON.stringify(result.analysis),
      rawOutput: result.rawOutput,
      summary: result.analysis.summary,
      confidence: result.analysis.confidence,
      modelName: result.modelName,
      promptVersion: result.promptVersion,
    },
  });

  return NextResponse.json({
    insight_id: insight.id,
    source_id: source.id,
    analysis: result.analysis,
  });
}
