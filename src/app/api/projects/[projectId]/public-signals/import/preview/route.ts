import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import { readImportForm, ImportLimitError } from "@/lib/imports/safe-table";
import {
  guessCommentMapping,
  normalizeCommentText,
  normalizeSourceType,
  parseCommentImportRows,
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
    const { headers, rows } = await parseCommentImportRows(file);
    if (headers.length === 0 || rows.length === 0) {
      return NextResponse.json({ error: "No rows found in file" }, { status: 400 });
    }

    const guessedMapping = guessCommentMapping(headers);
    const draft = await prisma.signalImportDraft.create({
      data: {
        projectId,
        sourceType,
        sourceName,
        fileName: file.name,
        headers: JSON.stringify(headers),
        previewRows: JSON.stringify(rows.slice(0, 10)),
        rows: JSON.stringify(rows),
        guessedMapping: JSON.stringify(guessedMapping),
      },
    });

    return NextResponse.json({
      draft_id: draft.id,
      headers,
      preview_rows: rows.slice(0, 10),
      guessed_mapping: guessedMapping,
      total_rows: rows.length,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Preview failed" },
      { status: 400 }
    );
  }
}
