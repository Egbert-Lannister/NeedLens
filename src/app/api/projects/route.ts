import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { z } from "zod";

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

  const body = await req.json().catch(() => ({}));
  const idea = z.string().trim().min(1).max(50_000).safeParse(body.idea_description ?? body.ideaDescription);
  if (!idea.success) return NextResponse.json({ error: "Provide a product idea or research question (1–50,000 characters)." }, { status: 400 });
  const optional = (value: unknown) => typeof value === "string" ? value.slice(0, 50_000) : "";
  const project = await prisma.project.create({
    data: {
      userId: session.user.id,
      title: optional(body.title).trim().slice(0, 200) || idea.data.slice(0, 60),
      ideaDescription: idea.data,
      targetUsers: optional(body.target_users ?? body.targetUsers),
      problemStatement: optional(body.problem_statement ?? body.problemStatement),
      currentAlternatives: optional(body.current_alternatives ?? body.currentAlternatives),
      expectedSolution: optional(body.expected_solution ?? body.expectedSolution),
      expectedPricing: optional(body.expected_pricing ?? body.expectedPricing),
      keyQuestions: optional(body.key_questions ?? body.keyQuestions),
      status: "draft",
    },
  });

  return NextResponse.json({ id: project.id, status: project.status });
}
