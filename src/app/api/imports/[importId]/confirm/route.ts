import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/utils";
import { readImportJson, ImportLimitError } from "@/lib/imports/safe-table";

type Params = { params: Promise<{ importId: string }> };

export async function POST(req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { importId } = await params;
  let body: Record<string, unknown>;
  try { body = await readImportJson(req); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid import data" }, { status: error instanceof ImportLimitError ? 413 : 400 }); }
  const rows = body.rows as Record<string, unknown>[] | undefined;

  const importRecord = await prisma.importedResponseFile.findFirst({
    where: { id: importId, project: { userId: session.user.id } },
  });
  if (!importRecord) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (importRecord.status === "confirmed") return NextResponse.json({ imported: importRecord.rowCount, already_confirmed: true });

  let surveyId = importRecord.surveyId;
  if (!surveyId) {
    const survey = await prisma.survey.findFirst({
      where: { projectId: importRecord.projectId },
      orderBy: { createdAt: "desc" },
    });
    if (!survey) {
      return NextResponse.json({ error: "No survey for project" }, { status: 400 });
    }
    surveyId = survey.id;
  }
  if (!(await prisma.survey.findFirst({ where: { id: surveyId, projectId: importRecord.projectId } }))) return NextResponse.json({ error: "Survey not found for project" }, { status: 404 });

  const preview = parseJson<{
    all_rows?: Record<string, unknown>[];
    preview?: Record<string, unknown>[];
  }>(importRecord.preview ?? "{}", {});
  const dataRows = rows ?? preview.all_rows ?? preview.preview ?? [];
  if (!Array.isArray(dataRows) || dataRows.length > 10000 || dataRows.some(row => !row || typeof row !== "object" || Array.isArray(row) || Object.keys(row).length > 200 || Object.values(row).some(value => String(value).length > 64000)) || JSON.stringify(dataRows).length > 8 * 1024 * 1024) return NextResponse.json({ error: "Import data exceeds row, column or cell limits" }, { status: 413 });
  const changed = await prisma.$transaction(async tx => {
    const claimed = await tx.importedResponseFile.updateMany({ where: { id: importId, status: "preview" }, data: { status: "confirmed", rowCount: dataRows.length } });
    if (claimed.count !== 1) return false;
    if (dataRows.length) await tx.surveyResponse.createMany({ data: dataRows.map(row => ({ surveyId: surveyId!, answers: JSON.stringify(row), source: "import" })) });
    await tx.project.update({ where: { id: importRecord.projectId }, data: { status: "responses_collected" } });
    return true;
  });
  if (!changed) return NextResponse.json({ error: "Import already confirmed or changed; refresh before retrying" }, { status: 409 });

  return NextResponse.json({ imported: dataRows.length });
}
