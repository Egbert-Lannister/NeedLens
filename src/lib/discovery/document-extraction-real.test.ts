import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { expect, it } from "vitest";
import { extractDocument } from "./document-extraction";

const root = "docs/artifacts/extraction-corpus";
const checks: Record<string, { phrases: string[]; coverage: string[]; noise: string[]; link: string }> = {
  "rfc-json": { phrases: ["JavaScript Object Notation", "UTF-8"], coverage: ["Contributors", "Tim Bray"], noise: [], link: "./rfc7159" },
  "sqlite-transactions": { phrases: ["SQLITE_BUSY", "COMMIT"], coverage: ["Response To Errors Within A Transaction", "SQLITE_NOMEM"], noise: [], link: "c3ref/get_autocommit.html" },
  "python-html-zh": { phrases: ["HTMLParser", "convert_charrefs"], coverage: ["HTML 解析器的示例程序", "解析无效的 HTML", "可以将不完整的块喂给"], noise: ["Please donate."], link: "html.entities.html#module-html.entities" },
  "hn-discussion": { phrases: ["Is there anywhere to eat on Sandhill Road?", "the rising star of venture capital"], coverage: ["Is there anywhere to eat on Sandhill Road?"], noise: ["Guidelines", "Apply to YC", "](newest)", "](shownew)"], link: "https://www.ycombinator.com" },
  "python-html": { phrases: ["HTMLParser", "convert_charrefs"], coverage: ["Parsing invalid HTML", "Feeding incomplete chunks", "Example HTML Parser Application"], noise: ["Report a bug", "Please donate."], link: "html.entities.html" },
};

it("evaluates immutable real HTML without equating extraction with clean evidence", () => {
  const manifest = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as Array<{ name: string; sha256: string; url: string }>;
  const report = [];
  for (const entry of manifest) {
    const bytes = readFileSync(`${root}/${entry.name}.html`);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(entry.sha256);
    const html = bytes.toString("utf8");
    const started = performance.now();
    const ts = extractDocument(html);
    const tsMs = performance.now() - started;
    const pyStarted = performance.now();
    const child = spawnSync("python", ["sidecars/document-extract/extract.py"], { input: JSON.stringify({ html }), encoding: "utf8", timeout: 10000, maxBuffer: 4_000_000 });
    expect(child.error).toBeUndefined();
    expect(child.status, child.stderr).toBe(0);
    const pythonProcessMs = performance.now() - pyStarted;
    const python = JSON.parse(child.stdout) as typeof ts;
    const check = checks[entry.name === "python-html-unquoted" ? "python-html" : entry.name];
    const metrics = (result: typeof ts) => ({
      characters: result.content.length,
      retainedPhrases: check.phrases.filter(p => result.content.includes(p)).length,
      expectedPhrases: check.phrases.length,
      coverage: check.coverage.map(phrase => ({ phrase, retained: result.content.includes(phrase) })),
      remainingNoise: check.noise.filter(p => result.content.includes(p)),
      retainedLink: result.content.includes(check.link),
    });
    for (const result of [ts, python]) {
      expect(result.title.length).toBeGreaterThan(0);
      for (const phrase of check.phrases) expect(result.content).toContain(phrase);
      for (const phrase of check.coverage) expect(result.content).toContain(phrase);
      expect(result.content).toContain(check.link);
    }
    for (const noise of check.noise) for (const result of [ts, python]) expect(result.content).not.toContain(noise);
    report.push({ ...entry, ts: metrics(ts), python: metrics(python), tsMs, pythonProcessMs });
  }
  if (process.env.WRITE_EXTRACTION_REPORT === "1") writeFileSync(`${root}/comparison.json`, JSON.stringify({ timingScope: "Single TS call versus Python cold process including startup; not a throughput comparison", report }, null, 2));
});
