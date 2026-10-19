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
    if (!["status", "login", "logout", "reuse_cookie"].includes(action)) return NextResponse.json({ error: "Expected login, logout or explicit configured Cookie reuse action" }, { status: 400 });
    if (action === "reuse_cookie") {
      if (sourceId !== "xiaohongshu" || body?.confirmed !== true || Object.keys(body).some(key => !["action", "confirmed"].includes(key))) return NextResponse.json({ error: "Explicit confirmation is required for configured Xiaohongshu Cookie reuse; caller credentials or identity overrides are not accepted." }, { status: 400 });
      // A session cookie alone is insufficient authority for this credential migration.
      if (req.headers.get("origin") !== new URL(req.url).origin || !req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return NextResponse.json({ error: "Configured Cookie reuse requires a same-origin JSON request." }, { status: 403 });
    }
    const url = new URL(`/session/${action}`, base);
    if (action === "status") { url.searchParams.set("sourceId", sourceId); url.searchParams.set("userId", session.user.id); }
    const response = await fetch(url, { method: action === "status" ? "GET" : "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(action === "status" ? {} : { body: JSON.stringify({ sourceId, userId: session.user.id, ...(action === "reuse_cookie" ? { confirmed: true } : {}) }) }), signal: AbortSignal.timeout(45_000), cache: "no-store" });
    const data = await response.json();
    const cookieStatus = sourceId === "xiaohongshu" ? {
      configuredCookieAvailable: typeof data.configuredCookieAvailable === "boolean" ? data.configuredCookieAvailable : undefined,
      configuredCookieOwnerBound: typeof data.configuredCookieOwnerBound === "boolean" ? data.configuredCookieOwnerBound : undefined,
      configuredCookieReuseAllowed: typeof data.configuredCookieReuseAllowed === "boolean" ? data.configuredCookieReuseAllowed : undefined,
      configuredCookieImported: action === "reuse_cookie" ? data.configuredCookieImported === true : undefined,
    } : {};
    // Never proxy profile paths, cookies, tokens or arbitrary browser data to the client.
    return NextResponse.json({ ok: Boolean(data.ok), sourceId, status: data.status || (response.ok ? "unverified" : "blocked"), service: "reachable", session: ["authenticated", "needs_login", "unverified"].includes(data.session) ? data.session : data.status === "needs_login" ? "needs_login" : "unverified", qualification: "unverified", target: "unverified", checkedAt: typeof data.checkedAt === "string" ? data.checkedAt : new Date().toISOString(), sessionPresent: Boolean(data.sessionPresent), loginOpen: Boolean(data.loginOpen), ...cookieStatus, message: typeof data.message === "string" ? data.message : undefined, error: response.ok ? undefined : "Local session operation failed; check browser sidecar logs." }, { status: response.status });
  } catch {
    return NextResponse.json({ error: "Local browser service is unavailable. Start it on this machine, then retry.", status: "needs_configuration" }, { status: 503 });
  }
}
export const GET = (req: Request, { params }: Params) => proxy(req, params);
export const POST = (req: Request, { params }: Params) => proxy(req, params);
