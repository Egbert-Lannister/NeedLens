import { describe, expect, it } from "vitest";
import {
  extractAssignedJson,
  looksBlocked,
  uniqueTexts,
} from "./scrape-fallback";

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
});
