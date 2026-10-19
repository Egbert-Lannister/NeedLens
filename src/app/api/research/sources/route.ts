import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { deepSourceCatalog, getDeepSourceReadiness } from "@/lib/research/deep-connectors";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ sources: deepSourceCatalog(), statuses: await getDeepSourceReadiness({ userId: session.user.id }) });
}
