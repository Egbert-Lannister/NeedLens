import { describe, expect, it } from "vitest";
import { extractFromHtml, htmlToMarkdown } from "./html-extract";

describe("html-extract", () => {
  it("removes nested navigation containers without dropping adjacent evidence or similarly named classes", () => {
    const html = `<title>Navigation</title><body><span class="pagetop"><span>TOP_NOISE</span></span><p>${"Relevant discussion. ".repeat(8)}</p><span class="yclinks"><a href="help">BOTTOM_NOISE</a></span><div class="footer-note">KEEP_EVIDENCE</div></body>`;
    const result = extractFromHtml(html);
    expect(result.content).toContain("Relevant discussion.");
    expect(result.content).toContain("KEEP_EVIDENCE");
    expect(result.content).not.toContain("TOP_NOISE");
    expect(result.content).not.toContain("BOTTOM_NOISE");
  });
  it("extracts title and main content from article HTML", () => {
    const html = `
      <html><head><title>Pain points in triage</title></head>
      <body>
        <nav>Home</nav>
        <article>
          <h1>Pain points in triage</h1>
          <p>Maintainers struggle with noisy GitHub issues every week.</p>
          <p>Roadmap planning takes too long without evidence.</p>
        </article>
      </body></html>
    `;
    const result = extractFromHtml(html);
    expect(result.title).toMatch(/Pain points/i);
    expect(result.content).toMatch(/Maintainers struggle/i);
    expect(result.content).toMatch(/Roadmap planning/i);
    expect(result.content).not.toMatch(/Home/);
  });

  it("converts basic structure to markdown-ish text", () => {
    const md = htmlToMarkdown(
      `<main><h2>Section</h2><ul><li>One</li><li>Two</li></ul></main>`
    );
    expect(md).toMatch(/Section/);
    expect(md).toMatch(/One/);
    expect(md).toMatch(/Two/);
  });
});
