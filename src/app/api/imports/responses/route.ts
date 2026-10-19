import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { parseImportTable, readImportForm, ImportLimitError } from "@/lib/imports/safe-table";

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let form: FormData;
  try { form = await readImportForm(req); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid upload" }, { status: error instanceof ImportLimitError ? 413 : 400 }); }
  const projectId = String(form.get("project_id") ?? "");
  const surveyId = form.get("survey_id") ? String(form.get("survey_id")) : null;
  const file = form.get("file") as File | null;

  if (!projectId || !(file instanceof File)) {
    return NextResponse.json({ error: "project_id and file required" }, { status: 400 });
  }

  const project = await prisma.project.findFirst({
    where: { id: projectId, userId: session.user.id },
  });
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const name = file.name.toLowerCase();
  if (surveyId && !(await prisma.survey.findFirst({ where: { id: surveyId, projectId } }))) return NextResponse.json({ error: "Survey not found for project" }, { status: 404 });
  let table;
  try { table = await parseImportTable(file); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid file" }, { status: error instanceof ImportLimitError ? 413 : 400 }); }
  const { rows, headers } = table;

  const previewRows = rows.slice(0, 10);
  const importRecord = await prisma.importedResponseFile.create({
    data: {
      projectId,
      surveyId,
      fileName: file.name,
      fileType: name.endsWith(".csv") ? "csv" : "xlsx",
      rowCount: rows.length,
      preview: JSON.stringify({
        headers,
        preview: previewRows,
        all_rows: rows,
      }),
      status: "preview",
    },
  });

  return NextResponse.json({
    import_id: importRecord.id,
    row_count: rows.length,
    preview: previewRows,
    headers,
  });
}
