import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { surveyToMarkdown, surveyToPlainText } from "@/lib/survey-export";

type Params = { params: Promise<{ surveyId: string }> };

export async function GET(req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { surveyId } = await params;
  const { searchParams } = new URL(req.url);
  const format = searchParams.get("format") || "markdown";

  const survey = await prisma.survey.findFirst({
    where: { id: surveyId, project: { userId: session.user.id } },
    include: { questions: { orderBy: { orderIndex: "asc" } } },
  });
  if (!survey) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const content =
    format === "text"
      ? surveyToPlainText(survey.title, survey.description, survey.questions)
      : surveyToMarkdown(survey.title, survey.description, survey.questions);

  const ext = format === "text" ? "txt" : "md";
  return new NextResponse(content, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="survey-${surveyId}.${ext}"`,
    },
  });
}
