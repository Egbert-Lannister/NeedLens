import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const session = vi.hoisted(() => vi.fn());
vi.mock("next-auth", () => ({ getServerSession: session }));
vi.mock("@/lib/auth-options", () => ({ authOptions: {} }));
vi.mock("@/lib/research/connectors/catalog", () => ({ sourceCatalog: () => [{ id: "xiaohongshu", auth: "browser" }, { id: "zhihu", auth: "browser" }, { id: "github", auth: "optional_key" }] }));
import { GET, POST } from "./route";

const fetchMock = vi.fn();
const origin = "http://localhost:3000";
const params = (sourceId = "xiaohongshu") => ({ params: Promise.resolve({ sourceId }) });
const request = (body: unknown, headers: Record<string, string> = {}) => new Request(`${origin}/api/research/sources/xiaohongshu/session`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
describe("explicit configured Cookie migration proxy", () => {
  beforeEach(() => {
    session.mockResolvedValue({ user: { id: "authenticated-owner" } });
    vi.stubEnv("BROWSER_SIDECAR_URL", "http://127.0.0.1:8765"); vi.stubEnv("BROWSER_SIDECAR_TOKEN", "synthetic-local-bearer-token-at-least-24");
    vi.stubGlobal("fetch", fetchMock); fetchMock.mockResolvedValue(Response.json({ ok: true, session: "needs_login", status: "needs_login", configuredCookieAvailable: true, configuredCookieOwnerBound: true, configuredCookieReuseAllowed: true, configuredCookieImported: true, configuredCookieOwnerId: "NEVER_RETURN_SYNTHETIC", cookie: "NEVER_RETURN_SYNTHETIC", token: "NEVER_RETURN_SYNTHETIC", profilePath: "NEVER_RETURN_SYNTHETIC" }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.clearAllMocks(); });
  it("requires an authenticated owner before contacting sidecar", async () => {
    session.mockResolvedValue(null);
    expect((await POST(request({ action: "reuse_cookie", confirmed: true }), params())).status).toBe(401); expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([{ action: "reuse_cookie" }, { action: "reuse_cookie", confirmed: "true" }, { action: "reuse_cookie", confirmed: true, userId: "other-owner" }, { action: "reuse_cookie", confirmed: true, cookie: "synthetic" }])("rejects unconfirmed or caller-controlled migration inputs: %j", async body => {
    expect((await POST(request(body), params())).status).toBe(400); expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each(["https://evil.example", "null", ""]) ("rejects cross-origin or absent-origin credential migration: %s", async requestedOrigin => {
    expect((await POST(request({ action: "reuse_cookie", confirmed: true }, { Origin: requestedOrigin }), params())).status).toBe(403); expect(fetchMock).not.toHaveBeenCalled();
  });
  it("rejects other sources and non-JSON migration", async () => {
    expect((await POST(request({ action: "reuse_cookie", confirmed: true }), params("zhihu"))).status).toBe(400);
    expect((await POST(request({ action: "reuse_cookie", confirmed: true }, { "Content-Type": "text/plain" }), params())).status).toBe(403); expect(fetchMock).not.toHaveBeenCalled();
  });
  it("binds current owner, sends no cookie, and keeps imported distinct from valid login", async () => {
    const response = await POST(request({ action: "reuse_cookie", confirmed: true }), params());
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("http://127.0.0.1:8765/session/reuse_cookie");
    expect(JSON.parse(init.body)).toEqual({ sourceId: "xiaohongshu", userId: "authenticated-owner", confirmed: true });
    expect(init.headers.Authorization).toBe("Bearer synthetic-local-bearer-token-at-least-24");
    const text = await response.text(); const result = JSON.parse(text);
    expect(text).not.toContain("NEVER_RETURN_SYNTHETIC"); expect(text).not.toContain("bearer-token");
    expect(result).toMatchObject({ session: "needs_login", configuredCookieAvailable: true, configuredCookieOwnerBound: true, configuredCookieReuseAllowed: true, configuredCookieImported: true, qualification: "unverified", target: "unverified" });
  });
  it("GET only checks configuration/session and cannot trigger Cookie reuse", async () => {
    const response = await GET(new Request(`${origin}/api/research/sources/xiaohongshu/session?action=reuse_cookie&confirmed=true&userId=other-owner`), params());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url.pathname).toBe("/session/status"); expect(url.searchParams.get("userId")).toBe("authenticated-owner"); expect(init.method).toBe("GET");
    expect((await response.json()).configuredCookieImported).toBeUndefined();
  });
  it("rejects external sidecar addresses before forwarding local credentials", async () => {
    vi.stubEnv("BROWSER_SIDECAR_URL", "https://evil.example");
    expect((await POST(request({ action: "reuse_cookie", confirmed: true }), params())).status).toBe(503); expect(fetchMock).not.toHaveBeenCalled();
  });
});
