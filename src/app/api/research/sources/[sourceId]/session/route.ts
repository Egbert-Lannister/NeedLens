import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { sourceCatalog } from "@/lib/research/connectors/catalog";

type Params = { params: Promise<{ sourceId: string }> };
async function proxy(req: Request, params: Params["params"]) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { sourceId } = await params;
  if (!sourceCatalog().some(source => source.id === sourceId && source.auth === "browser")) return NextResponse.json({ error: "No local login session is supported for this source" }, { status: 400 });
  const token = process.env.BROWSER_SIDECAR_TOKEN;
  if (!process.env.BROWSER_SIDECAR_URL || !token || token.length < 24) return NextResponse.json({ error: "Start the local browser sidecar and configure matching BROWSER_SIDECAR_URL and BROWSER_SIDECAR_TOKEN in the root .env (or both process environments).", status: "needs_configuration" }, { status: 503 });
  try {
    const base = new URL(process.env.BROWSER_SIDECAR_URL);
    if (base.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) throw new Error("Invalid local sidecar address");
    const body = req.method === "POST" ? await req.json() : null;
    const action = req.method === "GET" ? "status" : body?.action;
    if (!["status", "login", "logout"].includes(action)) return NextResponse.json({ error: "Expected login or logout action" }, { status: 400 });
    const url = new URL(`/session/${action}`, base);
    if (action === "status") { url.searchParams.set("sourceId", sourceId); url.searchParams.set("userId", session.user.id); }
    const response = await fetch(url, { method: action === "status" ? "GET" : "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(action === "status" ? {} : { body: JSON.stringify({ sourceId, userId: session.user.id }) }), signal: AbortSignal.timeout(45_000), cache: "no-store" });
    const data = await response.json();
    // Never proxy profile paths, cookies, tokens or arbitrary browser data to the client.
    return NextResponse.json({ ok: Boolean(data.ok), sourceId, status: data.status || (response.ok ? "unverified" : "blocked"), sessionPresent: Boolean(data.sessionPresent), loginOpen: Boolean(data.loginOpen), message: typeof data.message === "string" ? data.message : undefined, error: response.ok ? undefined : "Local session operation failed; check browser sidecar logs." }, { status: response.status });
  } catch {
    return NextResponse.json({ error: "Local browser service is unavailable. Start it on this machine, then retry.", status: "needs_configuration" }, { status: 503 });
  }
}
export const GET = (req: Request, { params }: Params) => proxy(req, params);
export const POST = (req: Request, { params }: Params) => proxy(req, params);
