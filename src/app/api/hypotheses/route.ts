import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";

export async function PUT(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const projectId = body.project_id ?? body.projectId;
  const items = body.hypotheses as Array<{
    id?: string;
    hypothesis: string;
    why_it_matters?: string;
    validation_method?: string;
    risk_level?: string;
    related_questions?: string[];
    order_index?: number;
  }>;

  const project = await prisma.project.findFirst({
    where: { id: projectId, userId: session.user.id },
  });
  if (!project) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  await prisma.hypothesis.deleteMany({ where: { projectId } });
  await prisma.hypothesis.createMany({
    data: items.map((h, i) => ({
      projectId,
      hypothesis: h.hypothesis,
      whyItMatters: h.why_it_matters ?? null,
      validationMethod: h.validation_method ?? null,
      riskLevel: h.risk_level ?? "medium",
      relatedQuestions: JSON.stringify(h.related_questions ?? []),
      orderIndex: h.order_index ?? i,
    })),
  });

  const saved = await prisma.hypothesis.findMany({
    where: { projectId },
    orderBy: { orderIndex: "asc" },
  });

  return NextResponse.json({ hypotheses: saved });
}
