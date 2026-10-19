import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import { readImportForm, ImportLimitError } from "@/lib/imports/safe-table";
import {
  normalizeCommentText,
  normalizeSourceType,
  parseCommentImportFile,
  validateComments,
} from "@/lib/signals/comments";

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

  let form: FormData;
  try { form = await readImportForm(req); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid upload" }, { status: error instanceof ImportLimitError ? 413 : 400 }); }
  const file = form.get("file") as File | null;
  const sourceType = normalizeSourceType(form.get("source_type"));
  const sourceName = normalizeCommentText(form.get("source_name"));

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "file is required" }, { status: 400 });
  }
  if (!sourceName) {
    return NextResponse.json({ error: "source_name is required" }, { status: 400 });
  }

  try {
    const comments = await parseCommentImportFile(file);
    const validationError = validateComments(comments);
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }

    const source = await prisma.evidenceSource.create({
      data: {
        projectId,
        type: sourceType,
        name: sourceName,
        description: `Imported from ${file.name}`,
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
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Import failed" },
      { status: 400 }
    );
  }
}
