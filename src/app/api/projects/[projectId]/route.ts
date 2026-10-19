import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { getProjectForUser } from "@/lib/project-access";
import { z } from "zod";
import { guardSchema, memoryApiError } from "@/lib/research/memory/api";
import { deleteProjectWithMemory, previewProjectDeletion } from "@/lib/research/memory/deletion";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { projectId } = await params;
  if (new URL(req.url).searchParams.get("deletionPreview") === "true") {
    try { return NextResponse.json(await previewProjectDeletion(session.user.id, projectId)); }
    catch (error) { return memoryApiError(error); }
  }
  const project = await getProjectForUser(projectId, session.user.id);
  if (!project) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ project });
}

export async function PATCH(req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { projectId } = await params;
  const existing = await prisma.project.findFirst({
    where: { id: projectId, userId: session.user.id },
  });
  if (!existing) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await req.json();
  const project = await prisma.project.update({
    where: { id: projectId },
    data: {
      title: body.title,
      ideaDescription: body.idea_description ?? body.ideaDescription,
      targetUsers: body.target_users ?? body.targetUsers,
      problemStatement: body.problem_statement ?? body.problemStatement,
      currentAlternatives: body.current_alternatives ?? body.currentAlternatives,
      expectedSolution: body.expected_solution ?? body.expectedSolution,
      expectedPricing: body.expected_pricing ?? body.expectedPricing,
      keyQuestions: body.key_questions ?? body.keyQuestions,
      status: body.status,
    },
  });
  return NextResponse.json({ project });
}

export async function DELETE(req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { projectId } = await params;
  try {
    const input = guardSchema.extend({ impactToken: z.string().length(64), confirmed: z.literal(true),
      mode: z.enum(["retain_shared_public", "purge"]).default("retain_shared_public") }).parse(await req.json().catch(() => ({})));
    return NextResponse.json(await deleteProjectWithMemory(session.user.id, { ...input, projectId }));
  } catch (error) {
    return memoryApiError(error);
  }
}
