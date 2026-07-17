import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { assertProjectOwner } from "@/lib/project-access";
import {
  GitHubRateLimitError,
  GitHubUrlError,
} from "@/lib/discovery/github-provider";
import { importGithubEvidence } from "@/lib/discovery/github-importer";

type Params = { params: Promise<{ projectId: string }> };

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
    const result = await importGithubEvidence({
      projectId,
      project,
      repoUrl,
      limit,
      includeComments,
      autoAnalyze,
    });
    return NextResponse.json(result);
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
    if (message === "No GitHub issues or comments found") {
      return NextResponse.json({ error: message }, { status: 400 });
    }
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
