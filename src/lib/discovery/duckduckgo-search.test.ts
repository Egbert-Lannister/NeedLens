import { describe, expect, it } from "vitest";
import { parseDuckDuckGoHtml, unwrapDuckDuckGoUrl } from "./duckduckgo-search";

describe("duckduckgo-search helpers", () => {
  it("unwraps uddg redirect URLs", () => {
    const href =
      "//duckduckgo.com/l/?uddg=https%3A%2F%2Fgithub.com%2Fexample%2Frepo&rut=abc";
    expect(unwrapDuckDuckGoUrl(href)).toBe("https://github.com/example/repo");
  });

  it("parses classic HTML result blocks", () => {
    const html = `
      <div class="results">
        <div class="result results_links results_links_deep web-result">
          <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnews.ycombinator.com%2Fitem%3Fid%3D1">HN discussion</a>
          <a class="result__snippet">People talk about triage tools</a>
        </div>
        <div class="result results_links">
          <a class="result__a" href="https://example.com/blog">Example blog</a>
          <a class="result__snippet">A blog post</a>
        </div>
      </div>
    `;
    const results = parseDuckDuckGoHtml(html, 10);
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0].url).toContain("http");
    expect(results[0].title.length).toBeGreaterThan(0);
  });
});
