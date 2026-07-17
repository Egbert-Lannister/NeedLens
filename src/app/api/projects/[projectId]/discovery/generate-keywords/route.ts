import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { assertProjectOwner } from "@/lib/project-access";
import { generateKeywordsForProject } from "@/lib/discovery/keyword-generator";

type Params = { params: Promise<{ projectId: string }> };

export async function POST(_req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { projectId } = await params;
  try {
    const project = await assertProjectOwner(projectId, session.user.id);
    const result = await generateKeywordsForProject(project);
    return NextResponse.json({
      keywords: result.keywords,
      model_name: result.modelName,
      prompt_version: result.promptVersion,
    });
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
