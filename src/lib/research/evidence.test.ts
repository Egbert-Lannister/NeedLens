import { describe, expect, it } from "vitest";
import { evidenceIdentity } from "./evidence";
import type { EvidenceInput } from "./types";
const fixture = (sourceId: string, url: string, patch: Partial<EvidenceInput> = {}): EvidenceInput => ({ sourceId, url, canonicalUrl: url, text: "An original user statement", kind: "discussion", retrievedAt: new Date().toISOString(), language: "en", method: "test", completeness: "full", ...patch });
describe("original-source independence", () => {
  for (const [source, url] of [
    ["github", "https://github.com/a/b/issues/1"],
    ["v2ex", "https://www.v2ex.com/t/123"],
    ["discourse", "https://forum.example.org/t/interesting-topic/123"],
    ["hackernews", "https://news.ycombinator.com/item?id=123"],
    ["youtube", "https://www.youtube.com/watch?v=abc123"],
    ["reddit", "https://www.reddit.com/r/software/comments/abc/title/"],
  ]) it(`${source}: root and replies remain one upstream`, () => {
    const root = fixture(source, url);
    const reply = fixture(source, `${url}#reply`, { canonicalUrl: url, text: "A different reply in the same discussion", parentId: "numeric-parent" });
    expect(evidenceIdentity(root).independentKey).toBe(evidenceIdentity(reply).independentKey);
  });
  it("tracks copies by content hash independent of URL/source", () => {
    const original = evidenceIdentity(fixture("web", "https://a.example/x", { text: "  User FEEDBACK\nwith whitespace " }));
    const copy = evidenceIdentity(fixture("manual", "https://b.example/y", { text: "user feedback with whitespace" }));
    expect(original.contentHash).toBe(copy.contentHash);
  });
});
