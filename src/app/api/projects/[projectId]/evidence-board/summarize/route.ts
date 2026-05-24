import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import { summarizeEvidenceBoard } from "@/lib/ai/client";
import { parseJson } from "@/lib/utils";
import {
  EMPTY_PUBLIC_COMMENT_ANALYSIS,
  normalizePublicCommentAnalysis,
} from "@/lib/signals/analysis";

type Params = { params: Promise<{ projectId: string }> };

export async function POST(_req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { projectId } = await params;
  let project: Awaited<ReturnType<typeof assertProjectOwner>>;
  try {
    project = await assertProjectOwner(projectId, session.user.id);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const latestSurvey = await prisma.survey.findFirst({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { responses: true } } },
  });
  const surveyAnalysisOut = project.aiOutputs.find(
    (output) => output.type === "analysis_report"
  );
  const publicInsight = await prisma.validationInsight.findFirst({
    where: { projectId, type: "public_comment_analysis" },
    orderBy: { createdAt: "desc" },
    include: { source: { include: { _count: { select: { publicComments: true } } } } },
  });

  const surveySignal = {
    response_count: latestSurvey?._count.responses ?? 0,
    analysis: surveyAnalysisOut
      ? parseJson<Record<string, unknown>>(surveyAnalysisOut.content, {})
      : null,
  };
  const publicCommentSignal = publicInsight
    ? {
        comment_count: publicInsight.source?._count.publicComments ?? 0,
        source: publicInsight.source
          ? { type: publicInsight.source.type, name: publicInsight.source.name }
          : null,
        analysis: normalizePublicCommentAnalysis(
          parseJson(publicInsight.content, EMPTY_PUBLIC_COMMENT_ANALYSIS)
        ),
      }
    : null;

  const result = await summarizeEvidenceBoard({
    project,
    surveySignal,
    publicCommentSignal,
  });

  const insight = await prisma.validationInsight.create({
    data: {
      projectId,
      type: "evidence_board_summary",
      content: JSON.stringify(result.summary),
      rawOutput: result.rawOutput,
      summary: result.summary.summary,
      confidence: result.summary.demand_strength,
      modelName: result.modelName,
      promptVersion: result.promptVersion,
    },
  });

  return NextResponse.json({
    insight_id: insight.id,
    summary: result.summary,
  });
}
