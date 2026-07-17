import { extractAlternativeSignals } from "@/lib/ai/client";
import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/utils";
import {
  EMPTY_ALTERNATIVE_SIGNAL_ANALYSIS,
  type AlternativeSignalAnalysis,
} from "./discovery-types";

export async function runAlternativeSignalExtraction(projectId: string, project: {
  title: string;
  ideaDescription: string;
  targetUsers?: string | null;
  currentAlternatives?: string | null;
}) {
  const [extractedContents, publicComments, searchDemandSignals] = await Promise.all([
    prisma.extractedContent.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.publicComment.findMany({
      where: {
        projectId,
        sourceType: { in: ["github_issue", "extracted_content", "public_comment", "competitor_review"] },
      },
      orderBy: { createdAt: "desc" },
      take: 120,
    }),
    prisma.searchDemandSignal.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
  ]);

  if (
    extractedContents.length === 0 &&
    publicComments.length === 0 &&
    searchDemandSignals.length === 0
  ) {
    throw new Error("No extracted content, GitHub issues, or public comments available for alternative analysis");
  }

  const result = await extractAlternativeSignals({
    project,
    extractedContents: extractedContents.map((item) => ({
      title: item.title,
      url: item.url,
      content: item.content.slice(0, 4000),
    })),
    publicComments: publicComments.map((comment) => ({
      source_type: comment.sourceType,
      source_name: comment.sourceName,
      content: comment.content.slice(0, 2000),
      author: comment.author,
      url: comment.url,
    })),
    searchDemandSignals,
  });

  await prisma.$transaction(async (tx) => {
    await tx.alternativeSignal.deleteMany({ where: { projectId } });
    if (result.analysis.alternative_signals.length > 0) {
      await tx.alternativeSignal.createMany({
        data: result.analysis.alternative_signals.map((signal) => ({
          projectId,
          description: signal.description,
          toolOrMethod: signal.tool_or_method ?? null,
          painLevel: signal.pain_level ?? null,
          evidence: signal.evidence ?? null,
        })),
      });
    }

    await tx.validationInsight.create({
      data: {
        projectId,
        type: "alternative_signal_analysis",
        content: JSON.stringify(result.analysis),
        rawOutput: result.rawOutput,
        summary: result.analysis.summary,
        confidence:
          result.analysis.alternative_signals.filter(
            (signal) => signal.pain_level === "high" || signal.pain_level === "medium"
          ).length >= 2
            ? "medium_high"
            : "medium",
        modelName: result.modelName,
        promptVersion: result.promptVersion,
      },
    });
  });

  return result.analysis;
}

export function normalizeAlternativeAnalysis(value: unknown): AlternativeSignalAnalysis {
  const record = (value ?? {}) as Partial<AlternativeSignalAnalysis>;
  return {
    ...EMPTY_ALTERNATIVE_SIGNAL_ANALYSIS,
    ...record,
    alternative_signals: Array.isArray(record.alternative_signals)
      ? record.alternative_signals
      : [],
    risks: Array.isArray(record.risks) ? record.risks.map(String) : [],
    next_steps: Array.isArray(record.next_steps) ? record.next_steps.map(String) : [],
    summary: String(record.summary ?? EMPTY_ALTERNATIVE_SIGNAL_ANALYSIS.summary),
  };
}

export async function getLatestAlternativeAnalysis(projectId: string) {
  const insight = await prisma.validationInsight.findFirst({
    where: { projectId, type: "alternative_signal_analysis" },
    orderBy: { createdAt: "desc" },
  });
  if (!insight) return null;
  return normalizeAlternativeAnalysis(parseJson(insight.content, EMPTY_ALTERNATIVE_SIGNAL_ANALYSIS));
}
