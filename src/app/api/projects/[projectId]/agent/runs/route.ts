import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { assertProjectOwner } from "@/lib/project-access";
import {
  createValidationRun,
  serializeValidationRun,
} from "@/lib/agent/orchestrator";
import { GitHubUrlError } from "@/lib/discovery/github-provider";
import { parseGithubRepoUrlList } from "@/lib/discovery/github-url-list";
import { createResearchRun, getResearchRun, defaultResearchEngine } from "@/lib/research/dispatch";
import { researchApiError } from "@/lib/research/api";
import { ResearchError } from "@/lib/research/controller";
import { z } from "zod";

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
  return NextResponse.json({ default_engine: defaultResearchEngine(), runs: await Promise.all(runs.map(run => run.engineVersion >= 2 ? getResearchRun(run.id) : { ...serializeValidationRun(run), engine_version: 1 })) });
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
      engineVersion: defaultResearchEngine(),
      status: { notIn: ["completed", "cancelled"] },
    },
  });
  if (active && defaultResearchEngine() !== 3) {
    return NextResponse.json(
      { error: "An unfinished research run already exists", code: "ACTIVE_RUN", run_id: active.id },
      { status: 409 }
    );
  }

  const body = await req.json().catch(() => ({}));
  if (process.env.RESEARCH_AGENT_ENGINE !== "legacy") {
    try {
      const input = z.object({ objective: z.string().max(50_000).optional(), input_kind: z.enum(["idea", "question"]).optional(), markets: z.unknown().optional(), source_ids: z.array(z.string()).optional(), idempotencyKey: z.string().min(8).max(160).optional() }).parse(body);
      if(defaultResearchEngine()===3&&!input.idempotencyKey)throw new ResearchError("An idempotencyKey is required for new v3 runs","INVALID_INPUT",400);
      const run = await createResearchRun({ projectId, objective: input.objective?.trim() || project.ideaDescription || project.title, inputKind: input.input_kind, markets: input.markets, sourceIds: input.source_ids,ownerId:session.user.id,idempotencyKey:input.idempotencyKey });
      return NextResponse.json({ run }, { status: 201 });
    } catch (error) { return researchApiError(error); }
  }
  const multi =
    body.github_repo_urls ??
    body.githubRepoUrls ??
    body.github_repo_url ??
    body.githubRepoUrl ??
    "";

  let repoUrls: string[] = [];
  try {
    repoUrls = parseGithubRepoUrlList(multi);
  } catch (error) {
    if (error instanceof GitHubUrlError) {
      return NextResponse.json(
        {
          error:
            "Invalid GitHub repo URL. Example: https://github.com/org/repo (one per line)",
        },
        { status: 400 }
      );
    }
    throw error;
  }

  const run = await createValidationRun({
    projectId,
    objective:
      String(body.objective ?? "").trim() ||
      `Validate demand for ${project.title}`,
    githubRepoUrl: repoUrls.length > 0 ? repoUrls.join("\n") : null,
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
