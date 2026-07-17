import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import {
  fetchGitHubIssues,
  GitHubRateLimitError,
  GitHubUrlError,
} from "@/lib/discovery/github-provider";
import { filterNewGithubComments } from "@/lib/discovery/github-dedupe";
import { analyzeEvidenceSource } from "@/lib/signals/public-analysis";

type Params = { params: Promise<{ projectId: string }> };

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

export async function POST(req: Request, { params }: Params) {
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

  const body = await req.json().catch(() => ({}));
  const repoUrl = String(body.repo_url ?? body.repoUrl ?? "").trim();
  const limit = Math.min(Math.max(Number(body.limit ?? 50), 1), 100);
  const includeComments = body.include_comments ?? body.includeComments;
  const autoAnalyze = body.auto_analyze ?? body.autoAnalyze ?? true;

  if (!repoUrl) {
    return NextResponse.json({ error: "repo_url is required" }, { status: 400 });
  }

  try {
    const imported = await fetchGitHubIssues({
      repoUrl,
      limit,
      includeComments: includeComments !== false,
    });

    if (imported.comments.length === 0) {
      return NextResponse.json({ error: "No GitHub issues or comments found" }, { status: 400 });
    }

    const source = await getOrCreateGitHubEvidenceSource(
      projectId,
      imported.owner,
      imported.repo,
      repoUrl
    );

    const existingComments = await prisma.publicComment.findMany({
      where: { projectId, sourceId: source.id },
      select: { metadata: true, url: true },
    });

    const sourceName = source.name;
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
    const newComments = dedupeResult.comments;
    const skipped = dedupeResult.skipped;

    if (newComments.length > 0) {
      await prisma.publicComment.createMany({
        data: newComments.map((comment) => ({
          projectId,
          sourceId: source.id,
          sourceType: "github_issue",
          sourceName,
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

    if (autoAnalyze && newComments.length > 0) {
      const analysisResult = await analyzeEvidenceSource(project, source.id, projectId);
      if (analysisResult.success) {
        analysis = {
          status: "success",
          insight_id: analysisResult.insight_id,
          summary: analysisResult.analysis.summary,
        };
      } else {
        analysis = {
          status: "failed",
          warning:
            analysisResult.error ??
            "Import succeeded but automatic pain analysis failed. Analyze manually in Public pains.",
        };
      }
    } else if (skipped > 0 && newComments.length === 0) {
      analysis = {
        status: "skipped",
        warning: "All issues and comments were already imported. Existing analysis remains available.",
      };
    }

    return NextResponse.json({
      source_id: source.id,
      issues_imported: imported.issuesImported,
      comments_imported: newComments.length,
      skipped,
      analysis,
    });
  } catch (error) {
    if (error instanceof GitHubUrlError) {
      return NextResponse.json({ error: error.message, code: "INVALID_GITHUB_URL" }, { status: 400 });
    }
    if (error instanceof GitHubRateLimitError) {
      return NextResponse.json(
        { error: error.message, code: "GITHUB_RATE_LIMIT" },
        { status: 429 }
      );
    }
    const message = error instanceof Error ? error.message : "GitHub import failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
