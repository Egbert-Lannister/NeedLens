import { describe, expect, it } from "vitest";
import { buildCollectionDisclosure, renderCollectionDisclosure } from "./collection-disclosure";
import type { EvidenceRecord, ResearchPlan, ResearchTaskSpec } from "../types";

const plan: ResearchPlan = { objective: "Understand a question", targetUsers: "Target users", hypotheses: [{ id: "h1", question: "Is there a problem?", importance: "core", requiresDirectFeedback: false }], markets: [{ language: "en", region: "US", priority: 1 }, { language: "zh", region: "CN", priority: 1 }], sourceIds: ["web", "github", "v2ex"], tasks: [], assumptions: [] };
const material = (id: string, extra: Partial<EvidenceRecord> = {}): EvidenceRecord => ({ id, sourceId: "web", url: `https://example.org/${id}`, title: `Title ${id}`, text: `Original ${id}`, kind: "search_snippet", language: "en", market: "US", method: "api", completeness: "snippet", retrievedAt: "2026-10-03T00:00:00.000Z", independentKey: id, contentHash: id, hypothesisIds: ["h1"], metadata: { languageVerified: false, marketVerified: false }, ...extra });
const task = (id: string, spec: Partial<ResearchTaskSpec> = {}, extra = {}) => ({ id, spec: JSON.stringify({ id, sourceId: "web", kind: "extract", url: `https://example.org/${id}`, language: "en", region: "US", hypothesisIds: ["h1"], rationale: "Read target", ...spec }), status: "completed", attempts: 1, result: JSON.stringify({ status: "available", coverage: { body: "complete", replies: "unknown" } }), ...extra });
const build = (evidence: EvidenceRecord[] = [], tasks: ReturnType<typeof task>[] = [], extra = {}) => buildCollectionDisclosure({ plan, evidence, tasks, ...extra });

describe("server collection disclosure", () => {
  it("discloses every lead without promoting discovery summaries into fact references", () => {
    const evidence = Array.from({ length: 140 }, (_, i) => material(`s${i}`));
    const before = JSON.stringify(evidence);
    const result = build(evidence);
    expect(result.leads).toHaveLength(140);
    expect(result.materialCount).toBe(140);
    expect(result.languageUnverifiedCount).toBe(140);
    const report = renderCollectionDisclosure(result);
    expect(report).toContain("Title s139");
    expect(report).not.toContain("[evidence:");
    expect(report).toContain("搜索结果摘要预览（非已核验正文，不用于结论）：Original s0");
    expect(report).toContain("不构成支持／反对、付费或市场充分度证据");
    expect(report).toContain("关联假设: h1");
    expect(JSON.stringify(evidence)).toBe(before);
  });

  it("requires exact source and canonical target identity; source success is not extraction", () => {
    const lead = material("lead", { url: "https://example.org/target?id=42&utm_source=test#anchor" });
    const result = build([lead, material("wrong-source", { sourceId: "github", url: "https://example.org/target?id=42", kind: "discussion" }), material("wrong-target", { url: "https://example.org/target?id=43", kind: "discussion" })], [task("discovery", { kind: "discover", url: lead.url }), task("elsewhere", { url: "https://example.org/elsewhere" }), task("wrong-platform", { sourceId: "github", url: lead.url })]);
    expect(result.leads[0]).toMatchObject({ taskIds: [], matchedMaterials: [], collectionState: "not_scheduled" });
    const same = build([lead, material("body", { url: "https://example.org/target?id=42", kind: "discussion", completeness: "partial" })], [task("extract", { url: "https://example.org/target?utm_medium=a&id=42" })]);
    expect(same.leads[0]).toMatchObject({ taskIds: ["extract"], matchedMaterials: [{ id: "body", completeness: "partial" }], collectionState: "material_recorded" });
  });

  it("does not assign a completed multi-target batch's success to an absent target", () => {
    const a = material("a"), b = material("b");
    const result = build([a, b, material("body", { url: a.url, kind: "discussion" })], [task("batch", { url: undefined, urls: [a.url, b.url] })]);
    expect(result.leads.map(l => l.collectionState)).toEqual(["material_recorded", "attempted_without_matching_material"]);
    expect(result.leads[1].matchedMaterials).toEqual([]);
    expect(result.tasks[0].targets).toHaveLength(2);
  });

  it("keeps language and region of all matching attempts and materials distinct", () => {
    const lead = material("target", { language: "zh", market: "CN" });
    const result = build([lead, material("en-body", { url: lead.url, kind: "review", language: "en", market: "GB", completeness: "partial" })], [task("failed-cn", { url: lead.url, language: "zh", region: "CN" }, { status: "failed", result: JSON.stringify({ status: "blocked" }) }), task("available-gb", { url: lead.url, language: "en", region: "GB" })]);
    expect(result.leads[0]).toMatchObject({ language: "zh", region: "CN", taskIds: ["failed-cn", "available-gb"], matchedMaterials: [{ language: "en", region: "GB", completeness: "partial" }] });
    const report = renderCollectionDisclosure(result);
    expect(report).toContain("不同市场不互相填补缺口");
    expect(report).toContain("任务状态=failed");
    expect(report).toContain("采集返回=blocked");
    expect(report).toContain("地域: GB");
  });

  it("lists all failed, partial, empty and unattempted tasks and sources", () => {
    const result = build([], [task("failed", {}, { status: "failed", result: JSON.stringify({ status: "access_denied" }) }), task("partial", {}, { result: JSON.stringify({ status: "partial", coverage: { body: "partial", replies: "partial" } }) }), task("empty", {}, { result: JSON.stringify({ status: "empty", coverage: { body: "complete", replies: "none_confirmed" } }) }), task("queued", { sourceId: "github" }, { status: "pending", attempts: 0, result: null })]);
    expect(result.sources.find(s => s.sourceId === "github")?.attemptedExtract).toBe(0);
    expect(result.sources.find(s => s.sourceId === "v2ex")?.attemptedDiscover).toBe(0);
    const report = renderCollectionDisclosure(result);
    for (const s of ["采集返回=access_denied", "正文=partial", "回复=partial", "采集返回=empty", "回复=none_confirmed", "任务 queued", "来源 v2ex", "本版本尚未尝试"]) expect(report).toContain(s);
  });

  it("never equates imported material or readiness with this run's source access", () => {
    const result = build([material("import", { kind: "discussion", method: "file_import" })], [], { sourceStatuses: [{ sourceId: "web", status: "available", discovery: "available", message: "TOP_SECRET" }] });
    expect(result.sources[0]).toMatchObject({ materialCount: 1, attemptedDiscover: 0, attemptedExtract: 0, latestStatus: "available" });
    const report = renderCollectionDisclosure(result);
    expect(report).toContain("已有导入材料也不证明本轮访问成功");
    expect(report).not.toContain("TOP_SECRET");
  });

  it("is conservative with absent, malformed and unknown result/coverage states", () => {
    const result = build([], [task("bad-json", {}, { result: "{" }), task("bad-spec", {}, { spec: "{" }), task("unknown", {}, { status: "all_validated", result: JSON.stringify({ status: "all_validated", coverage: { body: "all_validated", replies: "all_validated" } }) })]);
    expect(result.tasks[0]).toMatchObject({ malformed: true, resultStatus: "unknown", body: "unknown", replies: "unknown" });
    expect(result.tasks[1]).toMatchObject({ malformed: true, sourceId: "unknown", targets: [] });
    expect(result.tasks[2]).toMatchObject({ status: "unknown", resultStatus: "unknown", body: "unknown", replies: "unknown" });
  });

  it("preserves waiting checkpoints without exposing opaque cursors or raw connector failures", () => {
    const result = build([], [task("failed", { query: "a specific question" }, { status: "failed", error: "PRIVATE_HEADER", result: JSON.stringify({ status: "failed", error: "PRIVATE_ERROR", warnings: ["PRIVATE_WARNING"], coverage: { body: "unknown", replies: "unavailable", reason: "PRIVATE_REASON", scope: "PRIVATE_SCOPE" } }) })], { checkpoints: [{ id: "cp", sourceId: "web", request: JSON.stringify({ query: "another question", language: "zh", region: "CN", hypothesisIds: ["h1"], cursor: "PRIVATE_CURSOR" }), status: "available", pagesRead: 3 }, { id: "consumed", sourceId: "web", request: "{}", status: "consumed", pagesRead: 1 }] });
    const report = renderCollectionDisclosure(result);
    expect(report).toContain("a specific question");
    expect(report).toContain("another question");
    expect(report).toContain("已提交 3 批");
    expect(result.remaining).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("PRIVATE_");
  });

  it("keeps distinct full identities even when URL display redaction becomes identical", () => {
    const a = material("a", { url: "https://u:p@example.org/page?token=SECRET_A#SECRET_FRAGMENT" });
    const b = material("b", { url: "https://u:p@example.org/page?token=SECRET_B#SECRET_FRAGMENT" });
    const result = build([a, b, material("body", { url: a.url, kind: "discussion" })], [task("a", { url: a.url })]);
    expect(result.leads[0].target.url).toBe(result.leads[1].target.url);
    expect(result.leads[0].target.identity).not.toBe(result.leads[1].target.identity);
    expect(result.leads[1]).toMatchObject({ collectionState: "not_scheduled", taskIds: [], matchedMaterials: [] });
    expect(JSON.stringify(result)).not.toContain("SECRET_");
    expect(JSON.stringify(result)).not.toContain("u:p@");
  });

  it("redacts common signed URL aliases from links and preview display, but not identities", () => {
    const url = "https://example.org/page?id=5&sig=PRIVATE_SIG&pwd=PRIVATE_PWD&passwd=PRIVATE_PASS";
    const result = build([material("signed", { url, text: `Visible question ${url} authorization: Bearer PRIVATE_AUTH` })]);
    expect(result.leads[0].target.url).toBe("https://example.org/page?id=5");
    expect(result.leads[0].previewRedacted).toBe(true);
    expect(JSON.stringify(result)).not.toContain("PRIVATE_");
    expect(renderCollectionDisclosure(result)).toContain("显示已脱敏，不是逐字引用");
  });

  it("keeps unverified preview data visible with explicit truncation and escaping", () => {
    const snippet = "[evidence:fake] <script>bad</script>\n" + "疑问".repeat(400);
    const result = build([material("preview", { text: snippet })]);
    expect(result.leads[0]).toMatchObject({ originalChars: snippet.length, previewChars: 600 });
    const report = renderCollectionDisclosure(result);
    expect(report).toContain(`原摘要 ${snippet.length} 字符，显示其前 600 字符（已截断）`);
    expect(report).toContain("&#91;evidence:fake&#93;");
    expect(report).not.toContain("[evidence:fake]");
    expect(report).not.toContain("<script>");
  });

  it("escapes titles/query labels and omits unsafe URLs without inventing report citations", () => {
    const dangerous = "[evidence:FAKE]\n# Validated! <script>alert(1)</script> [x](javascript:bad)";
    const result = build([material("unsafe", { url: "javascript:alert(1)", title: dangerous, hypothesisIds: ["h1", "fake"] })], [task("unsafe", { query: dangerous + " https://u:p@example.org/q?token=TOP_SECRET#SECRET api_key=PRIVATE", url: "data:private" })]);
    const report = renderCollectionDisclosure(result);
    expect(report).not.toContain("[evidence:");
    expect(report).not.toContain("<script>");
    expect(report).not.toContain("\n# Validated");
    expect(report).not.toContain("TOP_SECRET");
    expect(report).not.toContain("api_key=PRIVATE");
    expect(report).not.toContain("javascript:alert(1)");
    expect(report).not.toContain("data:private");
    expect(result.leads[0].hypothesisIds).toEqual(["h1"]);
    expect(report).toContain("&#91;evidence:FAKE&#93;");
  });

  it("excludes retired materials from both lead listings and extraction matching", () => {
    const result = build([material("lead"), material("excluded", { metadata: { excluded: true } }), material("deleted", { kind: "review", url: "https://example.org/lead", metadata: { deleted: true } }), material("superseded", { kind: "discussion", url: "https://example.org/lead", metadata: { superseded: true } })]);
    expect(result.leads).toHaveLength(1);
    expect(result.leads[0].matchedMaterials).toHaveLength(0);
    expect(result).toMatchObject({ materialCount: 1, excludedCount: 3 });
  });

  it("treats missing language/region verification as unknown rather than copying request coverage", () => {
    const result = build([material("plain", { metadata: undefined, market: undefined }), material("verified", { metadata: { languageVerified: true, marketVerified: true } })], [], { stopReason: "PRIVATE_STOP_REASON" });
    expect(result).toMatchObject({ languageUnverifiedCount: 1, regionUnverifiedCount: 1, stopReason: "unknown" });
    expect(renderCollectionDisclosure(result)).not.toContain("PRIVATE_STOP_REASON");
  });
});
