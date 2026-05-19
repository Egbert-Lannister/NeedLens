import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { generateSurvey } from "@/lib/ai/client";

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const projectId = body.project_id ?? body.projectId;

  const project = await prisma.project.findFirst({
    where: { id: projectId, userId: session.user.id },
    include: { hypotheses: { orderBy: { orderIndex: "asc" } } },
  });
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const { survey, modelName, promptVersion } = await generateSurvey(
    project,
    project.hypotheses.map((h) => ({ hypothesis: h.hypothesis }))
  );

  let existing = await prisma.survey.findFirst({
    where: { projectId },
    orderBy: { createdAt: "desc" },
  });

  if (existing) {
    await prisma.surveyQuestion.deleteMany({ where: { surveyId: existing.id } });
    existing = await prisma.survey.update({
      where: { id: existing.id },
      data: {
        title: survey.title,
        description: survey.description ?? null,
        status: "draft",
      },
    });
  } else {
    existing = await prisma.survey.create({
      data: {
        projectId,
        title: survey.title,
        description: survey.description ?? null,
        status: "draft",
      },
    });
  }

  const questions = survey.questions ?? [];
  await prisma.surveyQuestion.createMany({
    data: questions.map((q, i) => ({
      surveyId: existing!.id,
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

  await prisma.aiOutput.create({
    data: {
      projectId,
      type: "survey",
      content: JSON.stringify(survey),
      modelName,
      promptVersion,
    },
  });

  await prisma.project.update({
    where: { id: projectId },
    data: { status: "survey_generated" },
  });

  const full = await prisma.survey.findUnique({
    where: { id: existing.id },
    include: { questions: { orderBy: { orderIndex: "asc" } } },
  });

  return NextResponse.json({ survey: full });
}
