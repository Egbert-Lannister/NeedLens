import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { generateHypotheses } from "@/lib/ai/client";

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { project_id: projectId } = await req.json();
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId: session.user.id },
  });
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const { hypotheses, modelName, promptVersion } = await generateHypotheses(project);

  await prisma.hypothesis.deleteMany({ where: { projectId } });
  await prisma.hypothesis.createMany({
    data: hypotheses.map((h, i) => ({
      projectId,
      hypothesis: h.hypothesis,
      whyItMatters: h.why_it_matters ?? null,
      validationMethod: h.validation_method ?? null,
      riskLevel: h.risk_level ?? "medium",
      relatedQuestions: JSON.stringify(h.related_questions ?? []),
      orderIndex: i,
    })),
  });

  await prisma.aiOutput.create({
    data: {
      projectId,
      type: "hypotheses",
      content: JSON.stringify(hypotheses),
      modelName,
      promptVersion,
    },
  });

  await prisma.project.update({
    where: { id: projectId },
    data: { status: "hypotheses_generated" },
  });

  const saved = await prisma.hypothesis.findMany({
    where: { projectId },
    orderBy: { orderIndex: "asc" },
  });

  return NextResponse.json({ hypotheses: saved });
}
