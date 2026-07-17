import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";

type Params = { params: Promise<{ projectId: string; queryId: string }> };

export async function DELETE(_req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { projectId, queryId } = await params;
  try {
    await assertProjectOwner(projectId, session.user.id);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const query = await prisma.discoveryQuery.findFirst({
    where: { id: queryId, projectId },
  });
  if (!query) {
    return NextResponse.json({ error: "Query batch not found" }, { status: 404 });
  }

  const deleted = await prisma.$transaction(async (tx) => {
    const removedSources = await tx.discoveredSource.deleteMany({
      where: { projectId, queryId },
    });
    await tx.discoveryQuery.delete({ where: { id: queryId } });
    return removedSources.count;
  });

  return NextResponse.json({
    query_id: queryId,
    deleted_source_count: deleted,
  });
}
