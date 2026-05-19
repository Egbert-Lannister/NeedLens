import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { prisma } from "@/lib/db";
import { hashIp, generatePublicId } from "@/lib/utils";

type Params = { params: Promise<{ publicId: string }> };

export async function POST(req: Request, { params }: Params) {
  const { publicId } = await params;
  const survey = await prisma.survey.findFirst({
    where: { publicId, status: "published" },
  });

  if (!survey) {
    return NextResponse.json(
      { error: "Survey not available", closed: true },
      { status: 403 }
    );
  }

  const body = await req.json();
  const answers = body.answers ?? {};
  const respondentId = body.respondent_id ?? generatePublicId();

  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0] ?? "unknown";
  const userAgent = h.get("user-agent") ?? "";

  const recent = await prisma.surveyResponse.findFirst({
    where: {
      surveyId: survey.id,
      ipHash: hashIp(ip),
      userAgent,
      submittedAt: { gte: new Date(Date.now() - 60 * 1000) },
    },
  });

  if (recent) {
    return NextResponse.json(
      { error: "Please wait before submitting again" },
      { status: 429 }
    );
  }

  await prisma.surveyResponse.create({
    data: {
      surveyId: survey.id,
      respondentId,
      answers: JSON.stringify(answers),
      source: body.source ?? "h5",
      referrer: body.referrer ?? null,
      ipHash: hashIp(ip),
      userAgent,
    },
  });

  await prisma.project.update({
    where: { id: survey.projectId },
    data: { status: "responses_collected" },
  });

  return NextResponse.json({
    ok: true,
    thank_you_message: survey.thankYouMessage ?? "Thank you for your feedback!",
  });
}
