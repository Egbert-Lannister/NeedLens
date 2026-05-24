import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import {
  commentsFromPastedText,
  normalizeCommentText,
  normalizeSourceType,
  validateComments,
} from "@/lib/signals/comments";
import type { NormalizedComment } from "@/lib/signals/types";

type Params = { params: Promise<{ projectId: string }> };

async function requireProject(projectId: string) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  try {
    const project = await assertProjectOwner(projectId, session.user.id);
    return { project };
  } catch {
    return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  }
}

export async function GET(_req: Request, { params }: Params) {
  const { projectId } = await params;
  const guard = await requireProject(projectId);
  if (guard.error) return guard.error;

  const sources = await prisma.evidenceSource.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { publicComments: true } },
      validationInsights: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });

  return NextResponse.json({ sources });
}

export async function POST(req: Request, { params }: Params) {
  const { projectId } = await params;
  const guard = await requireProject(projectId);
  if (guard.error) return guard.error;

  const body = await req.json().catch(() => ({}));
  const sourceType = normalizeSourceType(body.source_type ?? body.sourceType);
  const sourceName = normalizeCommentText(body.source_name ?? body.sourceName);
  const pastedText = String(body.text ?? body.pasted_text ?? "");
  const bodyComments: Record<string, unknown>[] = Array.isArray(body.comments)
    ? body.comments
    : [];

  const comments: NormalizedComment[] = [
    ...commentsFromPastedText(pastedText),
    ...bodyComments.map((comment) => ({
      content: normalizeCommentText(comment.content ?? comment.text ?? comment.review),
      author: comment.author ? String(comment.author) : null,
      rating: Number.isFinite(Number(comment.rating)) ? Number(comment.rating) : null,
      url: comment.url ? String(comment.url) : null,
      publishedAt:
        comment.published_at && !Number.isNaN(Date.parse(String(comment.published_at)))
          ? new Date(String(comment.published_at))
          : null,
      metadata: comment,
    })),
  ].filter((comment) => comment.content);

  const validationError = validateComments(comments);
  if (!sourceName) {
    return NextResponse.json({ error: "source_name is required" }, { status: 400 });
  }
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const source = await prisma.evidenceSource.create({
    data: {
      projectId,
      type: sourceType,
      name: sourceName,
      description: body.description ? String(body.description) : null,
      publicComments: {
        create: comments.map((comment) => ({
          projectId,
          sourceType,
          sourceName,
          content: comment.content,
          author: comment.author,
          rating: comment.rating,
          url: comment.url,
          publishedAt: comment.publishedAt,
          metadata: comment.metadata ? JSON.stringify(comment.metadata) : null,
        })),
      },
    },
    include: { _count: { select: { publicComments: true } } },
  });

  return NextResponse.json({
    source_id: source.id,
    imported: source._count.publicComments,
  });
}
