import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { assertProjectOwner } from "@/lib/project-access";
import {
  advanceValidationRun,
  serializeValidationRun,
} from "@/lib/agent/orchestrator";

type Params = {
  params: Promise<{ projectId: string; runId: string }>;
};

export async function POST(_req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { projectId, runId } = await params;
  let project: Awaited<ReturnType<typeof assertProjectOwner>>;
  try {
    project = await assertProjectOwner(projectId, session.user.id);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  try {
    const run = await advanceValidationRun({ runId, project });
    return NextResponse.json({ run: serializeValidationRun(run) });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Validation Agent failed";
    return NextResponse.json(
      { error: message },
      {
        status: message.includes("approval")
          ? 409
          : message.includes("lease")
            ? 409
            : message.includes("not found")
              ? 404
              : 400,
      }
    );
  }
}
