import { prisma } from "@/lib/db";

export async function getProjectForUser(projectId: string, userId: string) {
  return prisma.project.findFirst({
    where: { id: projectId, userId },
    include: {
      hypotheses: { orderBy: { orderIndex: "asc" } },
      surveys: {
        include: {
          questions: { orderBy: { orderIndex: "asc" } },
          _count: { select: { responses: true } },
        },
        orderBy: { createdAt: "desc" },
      },
      aiOutputs: { orderBy: { createdAt: "desc" } },
    },
  });
}

export async function assertProjectOwner(projectId: string, userId: string) {
  const project = await getProjectForUser(projectId, userId);
  if (!project) throw new Error("Project not found");
  return project;
}
