import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import { parseJson } from "@/lib/utils";
import {
  EMPTY_PUBLIC_COMMENT_ANALYSIS,
  evidenceStrength,
  normalizePublicCommentAnalysis,
  pickEvidenceItems,
} from "@/lib/signals/analysis";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(_req: Request, { params }: Params) {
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

  const analysisOut = project.aiOutputs.find((output) => output.type === "analysis_report");
  const surveyAnalysis = analysisOut
    ? parseJson<Record<string, unknown>>(analysisOut.content, {})
    : null;
  const surveyEvidenceCount = latestSurvey?._count.responses ?? 0;
  const surveySignal = {
    type: "survey",
    label: "Survey feedback",
    evidence_count: surveyEvidenceCount,
    strength: evidenceStrength(
      surveyEvidenceCount,
      surveyEvidenceCount >= 30 ? "high" : surveyEvidenceCount >= 10 ? "medium" : "low"
    ),
    summary:
      String(surveyAnalysis?.executive_summary ?? surveyAnalysis?.summary ?? "") ||
      (surveyEvidenceCount > 0
        ? `${surveyEvidenceCount} survey responses collected.`
        : "No survey responses collected yet."),
  };

  const sources = await prisma.evidenceSource.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { publicComments: true } },
      validationInsights: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  const latestSummary = await prisma.validationInsight.findFirst({
    where: { projectId, type: "evidence_board_summary" },
    orderBy: { createdAt: "desc" },
  });

  const publicSignals = sources.map((source) => {
    const latestInsight = source.validationInsights[0];
    const analysis = normalizePublicCommentAnalysis(
      latestInsight
        ? parseJson(latestInsight.content, EMPTY_PUBLIC_COMMENT_ANALYSIS)
        : EMPTY_PUBLIC_COMMENT_ANALYSIS
    );
    return {
      type: source.type,
      label: source.name,
      source_id: source.id,
      evidence_count: source._count.publicComments,
      strength: evidenceStrength(source._count.publicComments, analysis.confidence),
      summary: latestInsight?.summary ?? analysis.summary,
      confidence: analysis.confidence,
      main_evidence: pickEvidenceItems(analysis),
      next_steps: analysis.next_steps,
    };
  });

  const mainEvidence = [
    ...(surveyAnalysis?.top_pains && Array.isArray(surveyAnalysis.top_pains)
      ? surveyAnalysis.top_pains.map(String).slice(0, 4)
      : []),
    ...publicSignals.flatMap((signal) => signal.main_evidence).slice(0, 6),
  ];
  const risks = [
    ...(surveyAnalysis?.risks && Array.isArray(surveyAnalysis.risks)
      ? surveyAnalysis.risks.map(String).slice(0, 4)
      : []),
    ...(surveyEvidenceCount < 10 ? ["Survey sample is still small."] : []),
    ...(publicSignals.length === 0 ? ["No public or competitor comment signal yet."] : []),
  ];
  const nextSteps = [
    ...(surveyAnalysis?.next_steps && Array.isArray(surveyAnalysis.next_steps)
      ? surveyAnalysis.next_steps.map(String).slice(0, 4)
      : []),
    ...publicSignals.flatMap((signal) => signal.next_steps).slice(0, 6),
  ];

  return NextResponse.json({
    project: {
      id: project.id,
      title: project.title,
      idea_description: project.ideaDescription,
    },
    signals: [surveySignal, ...publicSignals],
    main_evidence: mainEvidence,
    risks,
    next_steps: nextSteps.length > 0 ? nextSteps : ["Collect more evidence from non-friend target users."],
    ai_summary: latestSummary
      ? parseJson<Record<string, unknown>>(latestSummary.content, {})
      : null,
  });
}
