import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { analyzeResponses, generateMvpFeatures } from "@/lib/ai/client";
import { parseJson } from "@/lib/utils";

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const projectId = body.project_id ?? body.projectId;
  const surveyId = body.survey_id ?? body.surveyId;

  const project = await prisma.project.findFirst({
    where: { id: projectId, userId: session.user.id },
    include: { hypotheses: true },
  });
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const survey = await prisma.survey.findFirst({
    where: { id: surveyId, projectId },
    include: {
      questions: { orderBy: { orderIndex: "asc" } },
      responses: { orderBy: { submittedAt: "desc" } },
    },
  });
  if (!survey) {
    return NextResponse.json({ error: "Survey not found" }, { status: 404 });
  }

  if (survey.responses.length === 0) {
    return NextResponse.json({ error: "No responses to analyze" }, { status: 400 });
  }

  const questions = survey.questions.map((q) => ({
    id: q.id,
    title: q.title,
    type: q.type,
    validation_goal: q.validationGoal,
  }));
  const responses = survey.responses.map((r) => parseJson(r.answers, {}));

  const { analysis, modelName, promptVersion } = await analyzeResponses(
    project,
    project.hypotheses,
    questions,
    responses
  );

  const mvpResult = await generateMvpFeatures(analysis);

  await prisma.aiOutput.create({
    data: {
      projectId,
      type: "analysis_report",
      content: JSON.stringify(analysis),
      modelName,
      promptVersion,
    },
  });

  await prisma.aiOutput.create({
    data: {
      projectId,
      type: "mvp_features",
      content: JSON.stringify(mvpResult.mvpFeatures),
      modelName: mvpResult.modelName,
      promptVersion: mvpResult.promptVersion,
    },
  });

  await prisma.project.update({
    where: { id: projectId },
    data: { status: "analysis_generated" },
  });

  return NextResponse.json({
    analysis,
    mvp_features: mvpResult.mvpFeatures,
  });
}
