import { NextResponse } from "next/server";
import {
  assertCronAuthorized,
  tickAgentQueue,
} from "@/lib/agent/queue";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function handle(req: Request) {
  const auth = assertCronAuthorized(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const url = new URL(req.url);
  const limit = Number(url.searchParams.get("limit") || "2");
  const result = await tickAgentQueue({
    limit: Number.isFinite(limit) ? limit : 2,
  });

  return NextResponse.json({
    ok: true,
    ...result,
  });
}

/** Railway / external cron: GET or POST with Authorization: Bearer $CRON_SECRET */
export async function GET(req: Request) {
  return handle(req);
}

export async function POST(req: Request) {
  return handle(req);
}
