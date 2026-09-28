import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import { serializeValidationRun } from "@/lib/agent/orchestrator";
import { getResearchRun } from "@/lib/research/controller";

type Params = {
  params: Promise<{ projectId: string; runId: string }>;
};

export async function GET(_req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { projectId, runId } = await params;
  try {
    await assertProjectOwner(projectId, session.user.id);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const run = await prisma.validationRun.findFirst({
    where: { id: runId, projectId },
    include: {
      steps: { orderBy: { sequence: "asc" } },
      decisions: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!run) {
    return NextResponse.json({ error: "Validation run not found" }, { status: 404 });
  }
  return NextResponse.json({ run: run.engineVersion === 2 ? await getResearchRun(run.id) : { ...serializeValidationRun(run), engine_version: 1 } });
}
