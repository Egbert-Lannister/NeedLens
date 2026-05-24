import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/utils";
import Papa from "papaparse";

type Params = { params: Promise<{ surveyId: string }> };

export async function GET(_req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { surveyId } = await params;
  const survey = await prisma.survey.findFirst({
    where: { id: surveyId, project: { userId: session.user.id } },
    include: {
      questions: { orderBy: { orderIndex: "asc" } },
      responses: { orderBy: { submittedAt: "asc" } },
    },
  });
  if (!survey) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const headers = [
    "response_id",
    "submitted_at",
    "source",
    ...survey.questions.map((q) => q.title),
  ];

  const rows = survey.responses.map((r) => {
    const answers = parseJson<Record<string, unknown>>(r.answers, {});
    const row: string[] = [
      r.id,
      r.submittedAt.toISOString(),
      r.source ?? "",
    ];
    for (const q of survey.questions) {
      const val = answers[q.id] ?? answers[q.title];
      row.push(Array.isArray(val) ? val.join("; ") : String(val ?? ""));
    }
    return row;
  });

  const csv = Papa.unparse([headers, ...rows]);

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="responses-${surveyId}.csv"`,
    },
  });
}
