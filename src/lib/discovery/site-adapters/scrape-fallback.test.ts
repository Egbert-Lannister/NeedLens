import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractAssignedJson,
  looksBlocked,
  uniqueTexts,
  fetchHtmlPage,
} from "./scrape-fallback";

afterEach(() => vi.unstubAllGlobals());

describe("scrape-fallback helpers", () => {
  it("extracts assigned JSON objects", () => {
    const html = `<script>window.__INITIAL_STATE__={"a":1,"b":{"c":"hi"}};</script>`;
    expect(extractAssignedJson(html, "__INITIAL_STATE__")).toEqual({
      a: 1,
      b: { c: "hi" },
    });
  });

  it("detects common bot walls", () => {
    expect(looksBlocked("cf-browser-verification", 200)).toBe(true);
    expect(looksBlocked("<html>ok</html>", 200)).toBe(false);
    expect(looksBlocked("ok", 403)).toBe(true);
    // SPA bundles often mention captcha without being a wall
    expect(looksBlocked("function showCaptcha(){}", 200)).toBe(false);
    expect(looksBlocked("你似乎来到了没有知识存在的荒原", 200)).toBe(true);
  });

  it("dedupes short texts", () => {
    expect(
      uniqueTexts(["same text here again", "same text here again", "another distinct review body"])
    ).toHaveLength(2);
  });
  it("preserves default redirects but honors a credential caller's no-redirect policy", async () => {
    const request = vi.fn().mockImplementation(async () => new Response("public fixture", { status: 200 }));
    vi.stubGlobal("fetch", request);
    const url = "https://www.xiaohongshu.com/explore/0123456789abcdef01234567";
    await fetchHtmlPage(url);
    expect(request.mock.calls[0][1].redirect).toBe("follow");
    await fetchHtmlPage(url, { cookie: "web_session=synthetic", redirect: "error" });
    expect(request.mock.calls[1][1].redirect).toBe("error");
    expect(request.mock.calls[1][1].headers.Cookie).toBe("web_session=synthetic");
  });
});
