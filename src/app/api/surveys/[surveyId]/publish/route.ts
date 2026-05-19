import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { appUrl, generatePublicId } from "@/lib/utils";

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

  const publicId = survey.publicId ?? generatePublicId();
  const updated = await prisma.survey.update({
    where: { id: surveyId },
    data: {
      publicId,
      status: "published",
      publishedAt: new Date(),
      closedAt: null,
    },
  });

  await prisma.project.update({
    where: { id: survey.projectId },
    data: { status: "survey_published" },
  });

  return NextResponse.json({
    public_id: publicId,
    public_url: appUrl(`/s/${publicId}`),
    survey: updated,
  });
}
