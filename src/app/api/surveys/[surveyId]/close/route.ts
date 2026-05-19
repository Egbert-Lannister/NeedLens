import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";

type Params = { params: Promise<{ surveyId: string }> };

export async function POST(_req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { surveyId } = await params;
  const survey = await prisma.survey.findFirst({
    where: { id: surveyId, project: { userId: session.user.id } },
  });
  if (!survey) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const updated = await prisma.survey.update({
    where: { id: surveyId },
    data: { status: "closed", closedAt: new Date() },
  });

  return NextResponse.json({ survey: updated });
}
