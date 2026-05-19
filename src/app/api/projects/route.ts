import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const projects = await prisma.project.findMany({
    where: { userId: session.user.id },
    orderBy: { updatedAt: "desc" },
    include: {
      surveys: {
        include: { _count: { select: { responses: true } } },
      },
    },
  });

  const data = projects.map((p) => ({
    ...p,
    responseCount: p.surveys.reduce((s, sv) => s + sv._count.responses, 0),
  }));

  return NextResponse.json({ projects: data });
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const project = await prisma.project.create({
    data: {
      userId: session.user.id,
      title: body.title,
      ideaDescription: body.idea_description ?? body.ideaDescription,
      targetUsers: body.target_users ?? body.targetUsers,
      problemStatement: body.problem_statement ?? body.problemStatement,
      currentAlternatives: body.current_alternatives ?? body.currentAlternatives,
      expectedSolution: body.expected_solution ?? body.expectedSolution,
      expectedPricing: body.expected_pricing ?? body.expectedPricing,
      keyQuestions: body.key_questions ?? body.keyQuestions,
      status: "draft",
    },
  });

  return NextResponse.json({ id: project.id, status: project.status });
}
