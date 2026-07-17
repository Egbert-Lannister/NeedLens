import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { generatePrd } from "@/lib/ai/client";
import { getPrdGenerationInputs } from "@/lib/signals/prd-inputs";

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const projectId = body.project_id ?? body.projectId;

  const project = await prisma.project.findFirst({
    where: { id: projectId, userId: session.user.id },
  });
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const inputs = await getPrdGenerationInputs(projectId, project);
  if (!inputs) {
    return NextResponse.json(
      {
        error:
          "Generate survey analysis first, or collect public/discovery signals on the evidence board before generating PRD.",
      },
      { status: 400 }
    );
  }

  const { analysis, mvpFeatures, signalContext, hasSurveyAnalysis } = inputs;

  const { prd, modelName, promptVersion } = await generatePrd(
    project,
    analysis,
    mvpFeatures,
    signalContext ?? undefined,
    { hasSurveyAnalysis }
  );

  await prisma.aiOutput.create({
    data: {
      projectId,
      type: "prd",
      content: JSON.stringify({ markdown: prd }),
      modelName,
      promptVersion,
    },
  });

  await prisma.project.update({
    where: { id: projectId },
    data: { status: "prd_generated" },
  });

  return NextResponse.json({ prd, has_survey_analysis: hasSurveyAnalysis });
}
