import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import {
  rowsToCommentsWithMapping,
  validateComments,
  type CommentImportMapping,
} from "@/lib/signals/comments";
import { parseJson } from "@/lib/utils";

type Params = { params: Promise<{ projectId: string }> };

export async function POST(req: Request, { params }: Params) {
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

  const body = await req.json().catch(() => ({}));
  const draftId = String(body.draft_id ?? body.draftId ?? "");
  const mapping = (body.mapping ?? {}) as CommentImportMapping;
  if (!draftId) {
    return NextResponse.json({ error: "draft_id is required" }, { status: 400 });
  }
  if (!mapping.content) {
    return NextResponse.json({ error: "content mapping is required" }, { status: 400 });
  }

  const draft = await prisma.signalImportDraft.findFirst({
    where: { id: draftId, projectId, status: "preview" },
  });
  if (!draft) {
    return NextResponse.json({ error: "Import draft not found" }, { status: 404 });
  }

  const rows = parseJson<Record<string, unknown>[]>(draft.rows, []);
  const comments = rowsToCommentsWithMapping(rows, mapping);
  const validationError = validateComments(comments);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const source = await prisma.evidenceSource.create({
    data: {
      projectId,
      type: draft.sourceType,
      name: draft.sourceName,
      description: draft.fileName ? `Imported from ${draft.fileName}` : null,
      publicComments: {
        create: comments.map((comment) => ({
          projectId,
          sourceType: draft.sourceType,
          sourceName: draft.sourceName,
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

  await prisma.signalImportDraft.update({
    where: { id: draft.id },
    data: { status: "confirmed" },
  });

  return NextResponse.json({
    source_id: source.id,
    imported: source._count.publicComments,
  });
}
