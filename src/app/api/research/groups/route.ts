import { NextResponse } from "next/server";
import { z } from "zod";
import { memoryApiError, memoryUser, guardSchema } from "@/lib/research/memory/api";
import { createGroup, listGroups } from "@/lib/research/memory/groups";

export async function GET() {
  try { return NextResponse.json({ groups: await listGroups(await memoryUser()) }); }
  catch (error) { return memoryApiError(error); }
}
export async function POST(request: Request) {
  try {
    const userId = await memoryUser();
    const body = guardSchema.extend({ name: z.string().min(1).max(120) }).parse(await request.json());
    return NextResponse.json({ group: await createGroup(userId, body) }, { status: 201 });
  } catch (error) { return memoryApiError(error); }
}
