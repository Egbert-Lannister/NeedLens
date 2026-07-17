import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { generateCodingPrompt } from "@/lib/ai/client";
import { parseJson } from "@/lib/utils";
import { getLatestSignalContext } from "@/lib/signals/context";
import { enrichSignalContextWithRelevance } from "@/lib/signals/relevance";

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const projectId = body.project_id ?? body.projectId;
  const tool = body.tool ?? "cursor";
  const developmentMode =
    body.development_mode ?? body.developmentMode ?? "patch_existing";

  const project = await prisma.project.findFirst({
    where: { id: projectId, userId: session.user.id },
  });
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const prdOut = await prisma.aiOutput.findFirst({
    where: { projectId, type: "prd" },
    orderBy: { createdAt: "desc" },
  });
  if (!prdOut) {
    return NextResponse.json({ error: "Generate PRD first" }, { status: 400 });
  }

  const prdData = parseJson<{ markdown?: string }>(prdOut.content, {});
  const prdMarkdown = prdData.markdown ?? prdOut.content;
  const rawContext = await getLatestSignalContext(projectId);
  const signalContext = rawContext
    ? enrichSignalContextWithRelevance(project, rawContext as Record<string, unknown>)
    : null;

  const { prompt, modelName, promptVersion } = await generateCodingPrompt(
    prdMarkdown,
    signalContext ?? undefined,
    {
      developmentMode:
        developmentMode === "greenfield" ? "greenfield" : "patch_existing",
    }
  );

  const header =
    tool === "claude"
      ? "# Claude Code — Development Prompt\n\n"
      : "# Cursor — Development Prompt\n\n";

  const full = header + prompt;

  await prisma.aiOutput.create({
    data: {
      projectId,
      type: "coding_prompt",
      content: JSON.stringify({ tool, markdown: full, development_mode: developmentMode }),
      modelName,
      promptVersion,
    },
  });

  return NextResponse.json({ prompt: full, tool, development_mode: developmentMode });
}
