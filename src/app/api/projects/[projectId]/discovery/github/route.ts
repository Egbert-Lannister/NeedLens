import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { assertProjectOwner } from "@/lib/project-access";
import {
  GitHubRateLimitError,
  GitHubUrlError,
} from "@/lib/discovery/github-provider";
import { parseGithubRepoUrlList } from "@/lib/discovery/github-url-list";
import { importGithubEvidence } from "@/lib/discovery/github-importer";

type Params = { params: Promise<{ projectId: string }> };

function collectRepoInputs(body: Record<string, unknown>): string[] {
  const multi =
    body.repo_urls ??
    body.repoUrls ??
    body.github_repo_urls ??
    body.githubRepoUrls;
  if (Array.isArray(multi) && multi.length > 0) {
    return multi.map(String);
  }
  const single = String(body.repo_url ?? body.repoUrl ?? "").trim();
  if (single) return [single];
  return [];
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

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const limit = Math.min(Math.max(Number(body.limit ?? 50), 1), 100);
  const includeComments = body.include_comments ?? body.includeComments;
  const autoAnalyze = body.auto_analyze ?? body.autoAnalyze ?? true;

  let repoUrls: string[];
  try {
    repoUrls = parseGithubRepoUrlList(collectRepoInputs(body));
  } catch (error) {
    if (error instanceof GitHubUrlError) {
      return NextResponse.json(
        { error: error.message, code: "INVALID_GITHUB_URL" },
        { status: 400 }
      );
    }
    throw error;
  }

  if (repoUrls.length === 0) {
    return NextResponse.json(
      { error: "repo_url or repo_urls is required" },
      { status: 400 }
    );
  }

  // Cap batch size to keep free-trial imports bounded
  repoUrls = repoUrls.slice(0, 3);

  const imports: Array<Record<string, unknown>> = [];
  let issuesImported = 0;
  let commentsImported = 0;
  let skipped = 0;

  try {
    for (const repoUrl of repoUrls) {
      try {
        const result = await importGithubEvidence({
          projectId,
          project,
          repoUrl,
          limit,
          includeComments: includeComments !== false,
          autoAnalyze: autoAnalyze !== false,
        });
        imports.push({
          repo_url: repoUrl,
          status: "completed",
          ...result,
        });
        issuesImported += result.issues_imported;
        commentsImported += result.comments_imported;
        skipped += result.skipped;
      } catch (error) {
        if (error instanceof GitHubRateLimitError) {
          throw error;
        }
        if (error instanceof GitHubUrlError) {
          imports.push({
            repo_url: repoUrl,
            status: "failed",
            error: error.message,
            code: "INVALID_GITHUB_URL",
          });
          continue;
        }
        const message =
          error instanceof Error ? error.message : "GitHub import failed";
        imports.push({
          repo_url: repoUrl,
          status: "failed",
          error: message,
        });
      }
    }
  } catch (error) {
    if (error instanceof GitHubRateLimitError) {
      return NextResponse.json(
        {
          error: error.message,
          code: "GITHUB_RATE_LIMIT",
          imports,
          repo_urls: repoUrls,
        },
        { status: 429 }
      );
    }
    const message = error instanceof Error ? error.message : "GitHub import failed";
    return NextResponse.json({ error: message, imports }, { status: 502 });
  }

  const completed = imports.filter((item) => item.status === "completed");
  if (completed.length === 0) {
    const firstError = String(imports[0]?.error ?? "GitHub import failed");
    const status = firstError === "No GitHub issues or comments found" ? 400 : 502;
    return NextResponse.json(
      { error: firstError, imports, repo_urls: repoUrls },
      { status }
    );
  }

  // Backward-compatible singular fields = first successful import
  const first = completed[0] as {
    source_id?: string;
    owner?: string;
    repo?: string;
    analysis?: unknown;
  };

  const emptyImport = issuesImported + commentsImported === 0;

  return NextResponse.json({
    repo_urls: repoUrls,
    repo_count: repoUrls.length,
    imported_repo_count: completed.length,
    issues_imported: issuesImported,
    comments_imported: commentsImported,
    skipped,
    empty_import: emptyImport,
    warning: emptyImport
      ? "GitHub import finished but found 0 issues/comments. Do not treat this as strong demand evidence — try another repo or paste signals manually."
      : undefined,
    source_id: first.source_id,
    owner: first.owner,
    repo: first.repo,
    analysis: first.analysis,
    imports,
  });
}
