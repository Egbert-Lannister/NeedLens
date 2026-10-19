import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { assertProjectOwner } from "@/lib/project-access";
import { prisma } from "@/lib/db";
import { approveResearchConclusion, getResearchRun } from "@/lib/research/dispatch";
import { researchMutation } from "@/lib/research/v3/request";
import { researchApiError } from "@/lib/research/api";
import {
  approveValidationRun,
  serializeValidationRun,
} from "@/lib/agent/orchestrator";

type Params = {
  params: Promise<{ projectId: string; runId: string }>;
};

export async function POST(req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { projectId, runId } = await params;
  try {
    await assertProjectOwner(projectId, session.user.id);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const body = await req.json().catch(() => ({}));
  if (typeof body.approved !== "boolean") {
    return NextResponse.json(
      { error: "approved must be a boolean" },
      { status: 400 }
    );
  }
  try {
    const record = await prisma.validationRun.findFirst({ where: { id: runId, projectId } });
    if (!record) return NextResponse.json({ error: "Run not found", code: "NOT_FOUND" }, { status: 404 });
    if (record.engineVersion >= 2) {
      try { return NextResponse.json({ run: await researchMutation(record,session.user.id,"approve",body,()=>approveResearchConclusion(runId, { approved: body.approved, mode: body.mode || "report", snapshotId: body.snapshot_id }),()=>getResearchRun(runId)) }); }
      catch (error) { return researchApiError(error); }
    }
    const run = await approveValidationRun({
      runId,
      projectId,
      approved: body.approved,
      rationale: body.rationale,
      developmentMode:
        body.development_mode === "patch_existing" ||
        body.developmentMode === "patch_existing"
          ? "patch_existing"
          : body.development_mode === "greenfield" ||
              body.developmentMode === "greenfield"
            ? "greenfield"
            : undefined,
    });
    return NextResponse.json({ run: serializeValidationRun(run) });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Approval failed";
    return NextResponse.json({ error: message }, { status: 409 });
  }
}
