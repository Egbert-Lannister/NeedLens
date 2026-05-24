import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { DashboardClient } from "@/components/dashboard-client";

export default async function DashboardPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login");

  const projects = await prisma.project.findMany({
    where: { userId: session.user.id },
    orderBy: { updatedAt: "desc" },
    include: {
      surveys: { include: { _count: { select: { responses: true } } } },
    },
  });

  const items = projects.map((p) => ({
    id: p.id,
    title: p.title,
    ideaDescription: p.ideaDescription,
    status: p.status,
    updatedAt: p.updatedAt.toISOString(),
    responseCount: p.surveys.reduce((s, sv) => s + sv._count.responses, 0),
  }));

  return <DashboardClient projects={items} />;
}
