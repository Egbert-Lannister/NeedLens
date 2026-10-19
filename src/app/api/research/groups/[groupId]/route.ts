import { NextResponse } from "next/server";
import { z } from "zod";
import { memoryApiError, memoryUser, guardSchema } from "@/lib/research/memory/api";
import { moveProjectGroup, previewGroupMove, renameGroup } from "@/lib/research/memory/groups";

type Params = { params: Promise<{ groupId: string }> };
export async function GET(request: Request, { params }: Params) {
  try {
    const userId = await memoryUser();
    const { groupId } = await params;
    const projectId = z.string().min(1).parse(new URL(request.url).searchParams.get("projectId"));
    return NextResponse.json(await previewGroupMove(userId, projectId, groupId));
  } catch (error) { return memoryApiError(error); }
}
export async function POST(request: Request, { params }: Params) {
  try {
    const userId = await memoryUser();
    const { groupId } = await params;
    const body = z.discriminatedUnion("action", [
      guardSchema.extend({ action: z.literal("rename"), name: z.string().min(1).max(120) }),
      guardSchema.extend({ action: z.literal("join"), projectId: z.string().min(1) }),
    ]).parse(await request.json());
    return NextResponse.json(body.action === "rename" ? await renameGroup(userId, groupId, body) : await moveProjectGroup(userId, { ...body, groupId }));
  } catch (error) { return memoryApiError(error); }
}
