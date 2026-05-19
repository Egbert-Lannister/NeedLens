import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/utils";

type Params = { params: Promise<{ importId: string }> };

export async function POST(req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { importId } = await params;
  const body = await req.json().catch(() => ({}));
  const rows = body.rows as Record<string, unknown>[] | undefined;

  const importRecord = await prisma.importedResponseFile.findFirst({
    where: { id: importId, project: { userId: session.user.id } },
  });
  if (!importRecord) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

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

  const preview = parseJson<{
    all_rows?: Record<string, unknown>[];
    preview?: Record<string, unknown>[];
  }>(importRecord.preview ?? "{}", {});
  const dataRows = rows ?? preview.all_rows ?? preview.preview ?? [];

  for (const row of dataRows) {
    await prisma.surveyResponse.create({
      data: {
        surveyId: surveyId!,
        answers: JSON.stringify(row),
        source: "import",
      },
    });
  }

  await prisma.importedResponseFile.update({
    where: { id: importId },
    data: { status: "confirmed", rowCount: dataRows.length },
  });

  await prisma.project.update({
    where: { id: importRecord.projectId },
    data: { status: "responses_collected" },
  });

  return NextResponse.json({ imported: dataRows.length });
}
