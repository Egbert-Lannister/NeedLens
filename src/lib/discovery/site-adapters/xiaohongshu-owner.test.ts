import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withCredentialUser, credentialUserId } from "@/lib/credential-context";
import { importXiaohongshu } from "./xiaohongshu";
import { fetchHtmlPage } from "./scrape-fallback";
import { adapterFetch } from "./request-context";

vi.mock("./scrape-fallback", async importOriginal => ({ ...await importOriginal<typeof import("./scrape-fallback")>(), fetchHtmlPage: vi.fn() }));
vi.mock("./request-context", () => ({ adapterFetch: vi.fn() }));
const noteId = "0123456789abcdef01234567";
const url = `https://www.xiaohongshu.com/explore/${noteId}`;
const detected = { site: "xiaohongshu" as const, noteId, url };
const html = '<title>Public fixture</title><meta property="og:description" content="A synthetic public note for an offline ownership test.">';
const page = vi.mocked(fetchHtmlPage), request = vi.mocked(adapterFetch);
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("BROWSER_COOKIE_OWNER_ID", "bound-owner");
  vi.stubEnv("XHS_COOKIE", "web_session=synthetic-owner-secret");
  vi.stubEnv("XIAOHONGSHU_COOKIE", "");
  vi.stubEnv("XHS_SIDECAR_URL", "http://127.0.0.1:8766");
  vi.stubEnv("XHS_SIDECAR_TOKEN", "synthetic-local-token-not-real");
  vi.stubEnv("BROWSER_SIDECAR_TOKEN", "");
  page.mockResolvedValue({ url, status: 200, html, contentType: "text/html" });
  request.mockResolvedValue(Response.json({ ok: true, texts: ["A synthetic owner-only sidecar note"], url, note_id: noteId }));
});
afterEach(() => vi.unstubAllEnvs());

describe("legacy XHS owner isolation", () => {
  it.each([undefined, "another-owner"])("no credential use for missing/unbound request identity: %s", async owner => {
    if (owner) await withCredentialUser(owner, () => importXiaohongshu(detected)); else await importXiaohongshu(detected);
    expect(request).not.toHaveBeenCalled();
    expect(page).toHaveBeenCalledWith(url, expect.objectContaining({ cookie: undefined, redirect: "follow" }));
  });
  it("missing local owner binding never grants the global Cookie", async () => {
    vi.stubEnv("BROWSER_COOKIE_OWNER_ID", "");
    await withCredentialUser("bound-owner", () => importXiaohongshu(detected));
    expect(request).not.toHaveBeenCalled(); expect(page.mock.calls[0][1]?.cookie).toBeUndefined();
  });
  it("authorized sidecar request supplies authenticated owner, never the global Cookie", async () => {
    await withCredentialUser("bound-owner", () => importXiaohongshu(detected));
    expect(request).toHaveBeenCalledTimes(1); expect(page).not.toHaveBeenCalled();
    const [endpoint, init] = request.mock.calls[0]; expect(endpoint).toBe("http://127.0.0.1:8766/extract");
    expect(JSON.parse(String(init?.body))).toEqual({ url, userId: "bound-owner" });
    expect(init?.redirect).toBe("error");
    expect(JSON.stringify(init)).not.toContain("synthetic-owner-secret");
  });
  it("authorized direct Cookie is restricted to exact platform HTTPS with redirects disabled", async () => {
    vi.stubEnv("XHS_SIDECAR_URL", "");
    await withCredentialUser("bound-owner", () => importXiaohongshu(detected));
    expect(page).toHaveBeenCalledWith(url, expect.objectContaining({ cookie: "web_session=synthetic-owner-secret", redirect: "error" }));
  });
  it.each([`https://xhslink.com/explore/${noteId}`, `http://www.xiaohongshu.com/explore/${noteId}`, `https://evilxiaohongshu.com/explore/${noteId}`, `https://www.xiaohongshu.com:8443/explore/${noteId}`, `https://user:password@www.xiaohongshu.com/explore/${noteId}`])("Cookie is not attached to alternate/unsecured URL %s", async target => {
    vi.stubEnv("XHS_SIDECAR_URL", ""); page.mockResolvedValue({ url: target, status: 200, html, contentType: "text/html" });
    await withCredentialUser("bound-owner", () => importXiaohongshu({ ...detected, url: target }));
    expect(page.mock.calls[0][1]?.cookie).toBeUndefined();
  });
  it("does not send the local bearer to a non-loopback sidecar URL", async () => {
    vi.stubEnv("XHS_SIDECAR_URL", "https://unrelated.example");
    await withCredentialUser("bound-owner", () => importXiaohongshu(detected));
    expect(request).not.toHaveBeenCalled();
  });
  it("parallel owners keep request-local credential authority", async () => {
    vi.stubEnv("XHS_SIDECAR_URL", "");
    const seen: Array<{ owner?: string; cookie?: string }> = [];
    page.mockImplementation(async (_url, options) => { await new Promise(resolve => setTimeout(resolve, 1)); seen.push({ owner: credentialUserId(), cookie: options?.cookie }); return { url, status: 200, html, contentType: "text/html" }; });
    await Promise.all([withCredentialUser("bound-owner", () => importXiaohongshu(detected)), withCredentialUser("another-owner", () => importXiaohongshu(detected))]);
    expect(seen).toEqual(expect.arrayContaining([{ owner: "bound-owner", cookie: "web_session=synthetic-owner-secret" }, { owner: "another-owner", cookie: undefined }]));
    expect(credentialUserId()).toBeUndefined();
  });
});
