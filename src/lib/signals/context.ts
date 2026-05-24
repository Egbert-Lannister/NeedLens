import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/utils";
import {
  EMPTY_PUBLIC_COMMENT_ANALYSIS,
  normalizePublicCommentAnalysis,
} from "./analysis";

export async function getLatestSignalContext(projectId: string) {
  const publicInsight = await prisma.validationInsight.findFirst({
    where: { projectId, type: "public_comment_analysis" },
    orderBy: { createdAt: "desc" },
    include: { source: true },
  });
  const evidenceSummary = await prisma.validationInsight.findFirst({
    where: { projectId, type: "evidence_board_summary" },
    orderBy: { createdAt: "desc" },
  });

  if (!publicInsight && !evidenceSummary) return null;

  return {
    public_comment_analysis: publicInsight
      ? {
          source: publicInsight.source
            ? { type: publicInsight.source.type, name: publicInsight.source.name }
            : null,
          ...normalizePublicCommentAnalysis(
            parseJson(publicInsight.content, EMPTY_PUBLIC_COMMENT_ANALYSIS)
          ),
        }
      : null,
    evidence_board_summary: evidenceSummary
      ? parseJson<Record<string, unknown>>(evidenceSummary.content, {})
      : null,
  };
}
