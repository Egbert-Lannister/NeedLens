import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { appUrl } from "@/lib/utils";
import { buildShareCopy, getShareCopyLabel, type ShareCopyType } from "@/lib/share-templates";
import type { Locale } from "@/i18n";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { projectId } = await params;
  const { searchParams } = new URL(req.url);
  const type = (searchParams.get("type") || "moments") as ShareCopyType;
  const lang = (searchParams.get("lang") === "en" ? "en" : "zh") as Locale;

  const project = await prisma.project.findFirst({
    where: { id: projectId, userId: session.user.id },
    include: { surveys: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
  if (!project) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const survey = project.surveys[0];
  const surveyUrl = survey?.publicId
    ? appUrl(`/s/${survey.publicId}`)
    : lang === "zh"
      ? "（请先发布 H5 问卷以获取链接）"
      : "(publish H5 survey first to get a link)";

  const copy = buildShareCopy(type, lang, {
    productDirection: project.title,
    targetUsers: project.targetUsers ?? (lang === "zh" ? "目标用户" : "target users"),
    coreProblem: project.problemStatement ?? project.ideaDescription,
    surveyUrl,
    userScenario: project.targetUsers ?? undefined,
  });

  return NextResponse.json({
    type,
    label: getShareCopyLabel(type, lang),
    copy,
    survey_url: surveyUrl,
  });
}
