import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { generatePrd } from "@/lib/ai/client";
import { parseJson } from "@/lib/utils";
import { getLatestSignalContext } from "@/lib/signals/context";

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

  const analysisOut = await prisma.aiOutput.findFirst({
    where: { projectId, type: "analysis_report" },
    orderBy: { createdAt: "desc" },
  });
  const mvpOut = await prisma.aiOutput.findFirst({
    where: { projectId, type: "mvp_features" },
    orderBy: { createdAt: "desc" },
  });

  if (!analysisOut) {
    return NextResponse.json({ error: "Generate analysis first" }, { status: 400 });
  }

  const analysis = parseJson(analysisOut.content, {});
  const mvpFeatures = mvpOut ? parseJson(mvpOut.content, {}) : {};
  const signalContext = await getLatestSignalContext(projectId);

  const { prd, modelName, promptVersion } = await generatePrd(
    project,
    analysis,
    mvpFeatures,
    signalContext ?? undefined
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

  return NextResponse.json({ prd });
}
