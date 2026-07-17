import { prisma } from "@/lib/db";
import { analyzePublicComments } from "@/lib/ai/client";

export async function analyzeEvidenceSource(
  project: {
    title: string;
    ideaDescription: string;
    targetUsers?: string | null;
    problemStatement?: string | null;
    currentAlternatives?: string | null;
  },
  sourceId: string,
  projectId: string
) {
  const source = await prisma.evidenceSource.findFirst({
    where: { id: sourceId, projectId },
  });
  if (!source) {
    return { success: false as const, error: "Evidence source not found" };
  }

  const comments = await prisma.publicComment.findMany({
    where: { projectId, sourceId: source.id },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  if (comments.length === 0) {
    return { success: false as const, error: "No comments to analyze" };
  }

  try {
    const result = await analyzePublicComments(
      project,
      { type: source.type, name: source.name },
      comments.map((comment) => ({
        content: comment.content,
        author: comment.author,
        rating: comment.rating,
        sourceName: comment.sourceName,
      }))
    );

    const insight = await prisma.validationInsight.create({
      data: {
        projectId,
        sourceId: source.id,
        type: "public_comment_analysis",
        content: JSON.stringify(result.analysis),
        rawOutput: result.rawOutput,
        summary: result.analysis.summary,
        confidence: result.analysis.confidence,
        modelName: result.modelName,
        promptVersion: result.promptVersion,
      },
    });

    return {
      success: true as const,
      insight_id: insight.id,
      analysis: result.analysis,
    };
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "Analysis failed",
    };
  }
}
