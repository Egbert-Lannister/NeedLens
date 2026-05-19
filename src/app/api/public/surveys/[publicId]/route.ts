import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/utils";

type Params = { params: Promise<{ publicId: string }> };

export async function GET(_req: Request, { params }: Params) {
  const { publicId } = await params;
  const survey = await prisma.survey.findFirst({
    where: { publicId, status: { in: ["published", "closed"] } },
    include: { questions: { orderBy: { orderIndex: "asc" } } },
  });

  if (!survey) {
    return NextResponse.json({ error: "Survey not found" }, { status: 404 });
  }

  return NextResponse.json({
    survey: {
      id: survey.id,
      title: survey.title,
      description: survey.description,
      status: survey.status,
      thank_you_message: survey.thankYouMessage,
      questions: survey.questions.map((q) => ({
        id: q.id,
        type: q.type,
        title: q.title,
        description: q.description,
        required: q.required,
        options: parseJson<string[]>(q.options, []),
        order_index: q.orderIndex,
      })),
    },
  });
}
