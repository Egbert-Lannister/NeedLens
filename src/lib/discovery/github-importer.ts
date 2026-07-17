import { prisma } from "@/lib/db";
import { analyzeEvidenceSource } from "@/lib/signals/public-analysis";
import { filterNewGithubComments } from "./github-dedupe";
import { fetchGitHubIssues } from "./github-provider";

type ProjectForAnalysis = {
  title: string;
  ideaDescription: string;
  targetUsers?: string | null;
  problemStatement?: string | null;
  currentAlternatives?: string | null;
};

async function getOrCreateGitHubEvidenceSource(
  projectId: string,
  owner: string,
  repo: string,
  repoUrl: string
) {
  const sourceName = `${owner}/${repo} Issues`;
  const existing = await prisma.evidenceSource.findFirst({
    where: { projectId, type: "github_issue", name: sourceName },
  });
  if (existing) return existing;
  return prisma.evidenceSource.create({
    data: {
      projectId,
      type: "github_issue",
      name: sourceName,
      description: `GitHub issues imported from ${repoUrl}`,
    },
  });
}

export async function importGithubEvidence(input: {
  projectId: string;
  project: ProjectForAnalysis;
  repoUrl: string;
  limit?: number;
  includeComments?: boolean;
  autoAnalyze?: boolean;
}) {
  const imported = await fetchGitHubIssues({
    repoUrl: input.repoUrl,
    limit: Math.min(Math.max(input.limit ?? 50, 1), 100),
    includeComments: input.includeComments !== false,
  });

  if (imported.comments.length === 0) {
    throw new Error("No GitHub issues or comments found");
  }

  const source = await getOrCreateGitHubEvidenceSource(
    input.projectId,
    imported.owner,
    imported.repo,
    input.repoUrl
  );
  const existingComments = await prisma.publicComment.findMany({
    where: { projectId: input.projectId, sourceId: source.id },
    select: { metadata: true, url: true },
  });
  const dedupeResult = filterNewGithubComments(
    existingComments.map((comment) => {
      let metadata: Record<string, unknown> = {};
      if (comment.metadata) {
        try {
          metadata = JSON.parse(comment.metadata) as Record<string, unknown>;
        } catch {
          metadata = {};
        }
      }
      return { metadata, url: comment.url };
    }),
    imported.comments
  );

  if (dedupeResult.comments.length > 0) {
    await prisma.publicComment.createMany({
      data: dedupeResult.comments.map((comment) => ({
        projectId: input.projectId,
        sourceId: source.id,
        sourceType: "github_issue",
        sourceName: source.name,
        content: comment.content,
        author: comment.author,
        url: comment.url,
        publishedAt: comment.publishedAt,
        metadata: JSON.stringify(comment.metadata),
      })),
    });
  }

  let analysis:
    | { status: "success"; insight_id: string; summary?: string }
    | { status: "failed"; warning: string }
    | { status: "skipped"; warning?: string }
    | null = null;

  if (input.autoAnalyze !== false && dedupeResult.comments.length > 0) {
    const result = await analyzeEvidenceSource(
      input.project,
      source.id,
      input.projectId
    );
    analysis = result.success
      ? {
          status: "success",
          insight_id: result.insight_id,
          summary: result.analysis.summary,
        }
      : {
          status: "failed",
          warning:
            result.error ??
            "Import succeeded but automatic pain analysis failed.",
        };
  } else if (
    dedupeResult.skipped > 0 &&
    dedupeResult.comments.length === 0
  ) {
    analysis = {
      status: "skipped",
      warning:
        "All issues and comments were already imported. Existing analysis remains available.",
    };
  }

  return {
    source_id: source.id,
    owner: imported.owner,
    repo: imported.repo,
    issues_imported: imported.issuesImported,
    comments_imported: dedupeResult.comments.length,
    skipped: dedupeResult.skipped,
    analysis,
  };
}
