import { NextResponse } from "next/server";
import { authorizeResearchRun, researchApiError, type ResearchRouteParams } from "@/lib/research/api";
import { getResearchInsights, mutateResearchInsights } from "@/lib/research/v3/revisions";
import { ResearchError } from "@/lib/research/controller";

async function readEdit(req: Request) {
  const limit = 512_000;
  if (Number(req.headers.get("content-length") || 0) > limit) throw new ResearchError("Insight edit exceeds 512 KB", "INVALID_INPUT", 413);
  const reader = req.body?.getReader();
  if (!reader) throw new ResearchError("Missing JSON body", "INVALID_INPUT", 400);
  const chunks: Uint8Array[] = []; let size = 0;
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { void reader.cancel(); reject(new ResearchError("Insight request timed out", "INVALID_INPUT", 408)); }, 30_000); });
  try {
    while (true) {
      const chunk = await Promise.race([reader.read(), timeout]); if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > limit) throw new ResearchError("Insight edit exceeds 512 KB", "INVALID_INPUT", 413);
      chunks.push(chunk.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new ResearchError("Invalid JSON", "INVALID_INPUT", 400); }
  } finally { clearTimeout(timer!); void reader.cancel().catch(() => undefined); }
}

export async function GET(_req: Request, { params }: ResearchRouteParams) {
  try { const { userId, run } = await authorizeResearchRun(params); return NextResponse.json({ insights: await getResearchInsights(userId, run.id, run.projectId) }); }
  catch (error) { return researchApiError(error); }
}
export async function POST(req: Request, { params }: ResearchRouteParams) {
  try {
    const { userId, run } = await authorizeResearchRun(params);
    const body: unknown = await readEdit(req);
    return NextResponse.json(await mutateResearchInsights(userId, run.id, body, run.projectId));
  } catch (error) { return researchApiError(error); }
}
