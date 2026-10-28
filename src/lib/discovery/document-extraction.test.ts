import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { extractDocument } from "./document-extraction";

const fixtures = [
  { name: "nested-main", html: `<title>Nested</title><body><div role="main"><div><p>${"Opening evidence. ".repeat(8)}</p></div><div data-label="a > b"><p>TAIL_EVIDENCE</p></div></div><footer>IGNORE_FOOTER</footer></body>`, title: "Nested", evidence: "TAIL_EVIDENCE" },
  { name: "unclosed-main-synthetic", html: `<title>Incomplete</title><body><main><div>${"Visible evidence remains available. ".repeat(4)}</div><p>TAIL_EVIDENCE`, title: "Incomplete", evidence: "TAIL_EVIDENCE" },
  { name: "english", html: `<head><title>Feedback</title></head><body><nav>IGNORE_NAV</nav><article><h1>Feedback</h1><p>${"Users struggle with repeated manual imports. ".repeat(4)}</p><script>IGNORE_SCRIPT</script></article></body>`, title: "Feedback", evidence: "Users struggle with repeated manual imports." },
  { name: "chinese", html: `<head><title>用户反馈</title></head><body><nav>IGNORE_NAV</nav><main><p>${"每次导入都需要手动修改列名，希望保留上次的映射设置。".repeat(6)}</p><style>IGNORE_SCRIPT</style></main></body>`, title: "用户反馈", evidence: "希望保留上次的映射设置" },
  { name: "entities", html: `<title>Tom &amp; Jerry</title><p>Price &lt; 10 &amp; support included.</p>`, title: "Tom & Jerry", evidence: "Price < 10 & support included." },
];

describe("document processing boundary", () => {
  it("Python preserves inline text and safe relative links while removing footer markup", () => {
    const html = `<title>Links</title><main><p>${"Evidence text. ".repeat(8)}<a href="../source?q=one&amp;x=two">原文<span>出处</span></a></p><footer>FOOTER_NOISE</footer><a href="javascript:alert(1)">Unsafe target</a></main>`;
    const child = spawnSync("python", ["sidecars/document-extract/extract.py"], { input: JSON.stringify({ html }), encoding: "utf8", timeout: 10000 });
    expect(child.status, child.stderr).toBe(0);
    const result = JSON.parse(child.stdout);
    expect(result.content).toContain("[原文出处](../source?q=one&x=two)");
    expect(result.content).not.toContain("FOOTER_NOISE");
    expect(result.content).not.toContain("javascript:");
    expect(result.content).toContain("Unsafe target");
  });
  it("propagates processing failure without returning fabricated content", () => {
    expect(() => extractDocument("x", () => { throw new Error("unavailable"); })).toThrow("unavailable");
  });
  for (const fixture of fixtures) {
    it(`compares the same ${fixture.name} material with Python`, () => {
      const started = performance.now();
      const current = extractDocument(fixture.html);
      const tsMs = performance.now() - started;
      const pythonStarted = performance.now();
      const process = spawnSync("python", ["sidecars/document-extract/extract.py"], { input: JSON.stringify({ html: fixture.html }), encoding: "utf8", timeout: 10000 });
      expect(process.error).toBeUndefined();
      expect(process.status, process.stderr).toBe(0);
      const candidate = JSON.parse(process.stdout);
      for (const result of [current, candidate]) {
        expect(result.title).toBe(fixture.title);
        expect(result.content).toContain(fixture.evidence);
        expect(result.content).not.toContain("IGNORE_");
      }
      console.info(JSON.stringify({ fixture: fixture.name, tsMs, pythonProcessMs: performance.now() - pythonStarted, exactContentMatch: current.content === candidate.content }));
    });
  }
});
