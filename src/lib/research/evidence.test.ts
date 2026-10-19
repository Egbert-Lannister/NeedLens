import { describe, expect, it } from "vitest";
import { evidenceIdentity, productDescriptionGroup, readEvidence } from "./evidence";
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
  it("groups official product listings across locales but retains distinct apps",()=>{
    const a=fixture("appstore","https://apps.apple.com/us/app/tool/id123?uo=4",{kind:"product_description"});
    const b=fixture("appstore","https://apps.apple.com/cn/app/local-title/id123?l=zh",{kind:"product_description",language:"zh",text:"本地化商品说明"});
    expect(evidenceIdentity(a).independentKey).toBe(evidenceIdentity(b).independentKey);
    expect(productDescriptionGroup(fixture("appstore","https://apps.apple.com/us/app/tool/id456",{kind:"product_description"}))).not.toBe(productDescriptionGroup(a));
    const p=fixture("googleplay","https://play.google.com/store/apps/details?id=com.vendor.tool&hl=en_US",{kind:"product_description"});
    expect(productDescriptionGroup(p)).toBe(productDescriptionGroup({...p,canonicalUrl:p.url.replace("en_US","zh_CN")}));
    expect(productDescriptionGroup(p)).not.toBe(productDescriptionGroup(a));
  });
  it("does not infer product grouping from review text, a title or a spoofed host",()=>{
    expect(productDescriptionGroup(fixture("appstore","https://apps.apple.com/us/app/tool/id123",{kind:"review"}))).toBeUndefined();
    expect(productDescriptionGroup(fixture("appstore","https://apps.apple.com.evil.example/id123",{kind:"product_description",title:"Known brand"}))).toBeUndefined();
    expect(productDescriptionGroup(fixture("web","https://example.org",{kind:"product_description",title:"Known brand"}))).toBeUndefined();
  });
  it("normalizes old listing rows when read without modifying the saved row or content identity",()=>{
    const input=fixture("appstore","https://apps.apple.com/us/app/tool/id123",{kind:"product_description"});
    const row={id:"e",data:JSON.stringify(input),contentHash:"original-content-hash",independentKey:"legacy-locale-url",hypothesisIds:'["h1"]'};
    const result=readEvidence([row])[0];
    expect(result.independentKey).toBe("appstore:product:123");
    expect(result.contentHash).toBe(row.contentHash);expect(result.text).toBe(input.text);
    expect(row.independentKey).toBe("legacy-locale-url");
  });
});
