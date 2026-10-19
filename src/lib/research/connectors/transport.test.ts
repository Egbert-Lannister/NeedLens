import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ lookup: vi.fn(), destroy: vi.fn(), fetch: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: mocks.lookup }));
vi.mock("undici", () => ({ Agent: class { destroy = mocks.destroy; } }));
import { responseText, safeFetch } from "./transport";

beforeEach(() => { vi.clearAllMocks(); mocks.fetch.mockReset(); mocks.lookup.mockResolvedValue([{ address: "140.82.112.5", family: 4 }]); vi.stubGlobal("fetch", mocks.fetch); });
afterEach(() => vi.unstubAllGlobals());

describe("explicit public-only transport redirect policy", () => {
  it.each([301, 302, 303, 307, 308])("does not follow same-origin redirect %i with the API credential", async status => {
    const response = new Response("PRIVATE_RESPONSE", { status, headers: { location: "https://api.github.com/repos/private/secret" } });
    const read = vi.spyOn(response, "text");
    mocks.fetch.mockResolvedValueOnce(response);
    await expect(safeFetch("https://api.github.com/repos/a/b", { userId: "u" }, { headers: { Authorization: "fixture" } }, { redirects: "reject" })).rejects.toMatchObject({ status: "access_denied", message: expect.not.stringContaining("PRIVATE_RESPONSE") });
    expect(mocks.fetch).toHaveBeenCalledTimes(1); expect(read).not.toHaveBeenCalled(); expect(mocks.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.fetch.mock.calls[0][1].redirect).toBe("manual");
  });

  it("refuses an unexpected effective target even if fetch reports successful status", async () => {
    const response = new Response("PRIVATE_RESPONSE"); Object.defineProperty(response, "url", { value: "https://api.github.com/repos/private/secret" });
    mocks.fetch.mockResolvedValueOnce(response);
    await expect(safeFetch("https://api.github.com/repos/a/b", { userId: "u" }, {}, { redirects: "reject" })).rejects.toMatchObject({ status: "access_denied" });
    expect(mocks.fetch).toHaveBeenCalledTimes(1); expect(mocks.destroy).toHaveBeenCalledTimes(1);
  });

  it("continues to allow existing same-origin redirects outside this explicit policy", async () => {
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: "/new" } })).mockResolvedValueOnce(new Response("public body"));
    const response = await safeFetch("https://public.example/old", { userId: "u" });
    expect(await responseText(response)).toBe("public body"); expect(mocks.fetch).toHaveBeenCalledTimes(2); expect(mocks.destroy).toHaveBeenCalledTimes(2);
  });

  it("does not leak GitHub error bodies when rejecting non-success status", async () => {
    mocks.fetch.mockResolvedValueOnce(new Response("PRIVATE_ERROR_BODY", { status: 403 }));
    await expect(safeFetch("https://api.github.com/repos/a/b", { userId: "u" }, {}, { redirects: "reject" })).rejects.toMatchObject({ status: "access_denied", message: "HTTP 403 from api.github.com" });
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
  });
});
