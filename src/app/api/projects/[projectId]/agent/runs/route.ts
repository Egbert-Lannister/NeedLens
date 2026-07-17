import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import {
  createValidationRun,
  serializeValidationRun,
} from "@/lib/agent/orchestrator";
import { parseGitHubRepoUrl } from "@/lib/discovery/github-provider";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(_req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { projectId } = await params;
  try {
    await assertProjectOwner(projectId, session.user.id);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const runs = await prisma.validationRun.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: 10,
    include: {
      steps: { orderBy: { sequence: "asc" } },
      decisions: { orderBy: { createdAt: "asc" } },
    },
  });
  return NextResponse.json({ runs: runs.map(serializeValidationRun) });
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
  const active = await prisma.validationRun.findFirst({
    where: {
      projectId,
      status: { in: ["pending", "running", "awaiting_approval"] },
    },
  });
  if (active) {
    return NextResponse.json(
      { error: "An active validation run already exists", run_id: active.id },
      { status: 409 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const githubRepoUrl = String(
    body.github_repo_url ?? body.githubRepoUrl ?? ""
  ).trim();
  if (githubRepoUrl) {
    try {
      parseGitHubRepoUrl(githubRepoUrl);
    } catch {
      return NextResponse.json(
        {
          error:
            "Invalid GitHub repo URL. Example: https://github.com/org/repo",
        },
        { status: 400 }
      );
    }
  }
  const run = await createValidationRun({
    projectId,
    objective:
      String(body.objective ?? "").trim() ||
      `Validate demand for ${project.title}`,
    githubRepoUrl: githubRepoUrl || null,
    config: {
      searchResultLimit:
        body.config?.search_result_limit ?? body.config?.searchResultLimit,
      maxSelectedSources:
        body.config?.max_selected_sources ?? body.config?.maxSelectedSources,
      maxGithubRepos:
        body.config?.max_github_repos ?? body.config?.maxGithubRepos,
      maxToolCalls:
        body.config?.max_tool_calls ?? body.config?.maxToolCalls,
      maxRetriesPerStage:
        body.config?.max_retries_per_stage ??
        body.config?.maxRetriesPerStage,
      minSourceRelevance:
        body.config?.min_source_relevance ??
        body.config?.minSourceRelevance,
    },
  });
  return NextResponse.json(
    { run: serializeValidationRun(run) },
    { status: 201 }
  );
}
