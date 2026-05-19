import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/utils";

type Params = { params: Promise<{ surveyId: string }> };

async function getOwnedSurvey(surveyId: string, userId: string) {
  return prisma.survey.findFirst({
    where: {
      id: surveyId,
      project: { userId },
    },
    include: { questions: { orderBy: { orderIndex: "asc" } } },
  });
}

export async function PATCH(req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { surveyId } = await params;
  const survey = await getOwnedSurvey(surveyId, session.user.id);
  if (!survey) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await req.json();

  if (body.title || body.description !== undefined) {
    await prisma.survey.update({
      where: { id: surveyId },
      data: {
        title: body.title,
        description: body.description,
        thankYouMessage: body.thank_you_message ?? body.thankYouMessage,
      },
    });
  }

  if (body.questions) {
    await prisma.surveyQuestion.deleteMany({ where: { surveyId } });
    const questions = body.questions as Array<{
      type: string;
      title: string;
      description?: string;
      required?: boolean;
      options?: string[];
      validation_goal?: string;
      analysis_hint?: string;
      order_index?: number;
    }>;
    await prisma.surveyQuestion.createMany({
      data: questions.map((q, i) => ({
        surveyId,
        type: q.type,
        title: q.title,
        description: q.description ?? null,
        required: q.required ?? false,
        options: JSON.stringify(q.options ?? []),
        validationGoal: q.validation_goal ?? null,
        analysisHint: q.analysis_hint ?? null,
        orderIndex: q.order_index ?? i,
      })),
    });
  }

  const updated = await getOwnedSurvey(surveyId, session.user.id);
  return NextResponse.json({ survey: updated });
}

export async function GET(_req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { surveyId } = await params;
  const survey = await getOwnedSurvey(surveyId, session.user.id);
  if (!survey) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const responses = await prisma.surveyResponse.findMany({
    where: { surveyId },
    orderBy: { submittedAt: "desc" },
    take: 100,
  });

  return NextResponse.json({
    survey,
    responses: responses.map((r) => ({
      ...r,
      answers: parseJson(r.answers, {}),
    })),
  });
}
