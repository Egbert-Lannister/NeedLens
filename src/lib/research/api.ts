import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { ZodError } from "zod";
import { authOptions } from "@/lib/auth-options";
import { assertProjectOwner } from "@/lib/project-access";
import { prisma } from "@/lib/db";
import { ResearchError } from "./controller";
import { researchMutation } from "./v3/request";
import { getResearchRun } from "./dispatch";
import { MemoryError } from "./memory/policy";

export type ResearchRouteParams = { params: Promise<{ projectId: string; runId: string }> };
export function researchApiError(error: unknown) {
  if (error instanceof ResearchError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof MemoryError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof ZodError) return NextResponse.json({ error: error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; "), code: "INVALID_INPUT" }, { status: 400 });
  console.error("Research API failed", error instanceof Error ? error.message : "Unknown failure");
  return NextResponse.json({ error: "Research operation failed. Check the local server logs.", code: "INTERNAL_ERROR" }, { status: 500 });
}

export async function authorizeResearchRun(params: ResearchRouteParams["params"]) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) throw new ResearchError("Unauthorized", "UNAUTHORIZED", 401);
  const { projectId, runId } = await params;
  let project;
  try { project = await assertProjectOwner(projectId, session.user.id); }
  catch { throw new ResearchError("Not found", "NOT_FOUND", 404); }
  const run = await prisma.validationRun.findFirst({ where: { id: runId, projectId } });
  if (!run) throw new ResearchError("Run not found", "NOT_FOUND", 404);
  return { project, run, userId: session.user.id };
}

export function researchAction(handler: (runId: string, body: Record<string, unknown>) => Promise<unknown>) {
  return async (req: Request, { params }: ResearchRouteParams) => {
    try {
      const { run, userId } = await authorizeResearchRun(params);
      if (![2, 3].includes(run.engineVersion)) throw new ResearchError("This action requires research engine v2 or v3.", "LEGACY_RUN");
      const body = await req.json().catch(() => ({}));
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new ResearchError("Expected a JSON object", "INVALID_INPUT", 400);
      return NextResponse.json({ run: await researchMutation(run,userId,new URL(req.url).pathname,body,()=>handler(run.id,body),()=>getResearchRun(run.id)) });
    } catch (error) { return researchApiError(error); }
  };
}
