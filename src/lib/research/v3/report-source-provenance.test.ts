import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { validateArtifactCitations } from "../artifacts";
import { renderResearchReport } from "./artifacts";
import { buildReportSourceProvenance } from "./report-source-provenance";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan } from "../types";

vi.mock("../model", () => ({ researchJson: vi.fn() }));

const plan: ResearchPlan = {
  objective: "Research saved statements", targetUsers: "Unverified audience",
  hypotheses: [{ id: "h", question: "Is the need evidenced?", importance: "core", requiresDirectFeedback: true }],
  markets: [{ language: "zh", priority: 1 }], sourceIds: ["forum"], tasks: [], assumptions: [],
};
const record = (id: string, extra: Partial<EvidenceRecord> = {}): EvidenceRecord => ({
  id, sourceId: "forum", externalId: `reply:${id}`, url: `https://example.org/t/7#${id}`,
  canonicalUrl: "https://example.org/t/7", author: "saved-account", parentId: "topic:7",
  text: "2012 年我看到报价 500，@另一位 只是提及。", kind: "discussion", language: "zh",
  publishedAt: "2012年6月3日", retrievedAt: "2026-10-03T12:00:00.000Z", completeness: "full",
  method: "fixture", contentHash: id, independentKey: "forum:7", hypothesisIds: ["h"],
  metadata: { rawExternalId: id, replyRelation: "topic_parent_only" }, ...extra,
});
const evaluation = (evidence: EvidenceRecord[]): ResearchEvaluation => ({
  hypotheses: [{ hypothesisId: "h", status: "insufficient", supportingEvidenceIds: evidence.map(e => e.id),
    opposingEvidenceIds: [], citations: evidence.map(e => ({ evidenceId: e.id, quote: e.text })), rationale: "Need unverified", gaps: [] }],
  sufficiency: "insufficient", opportunity: "uncertain", summary: "Saved observations only", marketFindings: [],
  conflicts: [], unknowns: [], nextActions: [], needsUserEvidence: true, suggestedTasks: [],
});

describe("report source provenance", () => {
  it("labels explicit user market attribution as unverified without exposing the attestor", () => {
    const e=record("manual",{market:"US",metadata:{marketVerified:true,marketAttribution:"user_attested",marketIndependentlyVerified:false,marketAttestation:{attestedBy:"PRIVATE_OWNER",attestedAt:"PRIVATE_TIME"}}});
    const report=buildReportSourceProvenance([e],[e.id]).renderSource(e);
    expect(report).toContain("地域记录（用户声明，未独立验证）: US");
    expect(report).not.toContain("来源标记已验证");expect(report).not.toContain("PRIVATE_");
  });
  it("labels old Chinese publication dates separately from collection dates without changing original quotations", () => {
    const e = record("r1");
    const report = renderResearchReport(plan, evaluation([e]), [e]);
    expect(report).toContain("> " + e.text);
    expect(report).toContain("作者（来源字符串，身份未认证）: saved-account");
    expect(report).toContain("发布日期（来源记录）: 2012年6月3日 · 采集日期: 2026-10-03T12:00:00.000Z");
    expect(report).toContain("历史表述／报价不代表当前情况或当前定价");
    expect(report).toContain("未注明的币种不推断");
    expect(report).not.toContain("人民币");
    expect(report).toContain("externalId（保存值）: reply:r1");
    expect(report).toContain("rawExternalId（来源原始 ID）: r1");
    expect(report).toContain("原始 parentId（保存值，未提供则未知）: topic:7");
    expect(report).toContain("已记录 Canonical URL（页面／讨论定位）: [https://example.org/t/7](<https://example.org/t/7>)");
    expect(report).toContain("仅主题父级");
    expect(report).not.toContain("parentId（保存值，未提供则未知）: 另一位");
  });

  it("keeps missing optional fields explicitly unknown, without deriving identity from the quote or URL", () => {
    const e = record("r1", { author: null, publishedAt: undefined, canonicalUrl: undefined, externalId: undefined, parentId: undefined, metadata: undefined });
    const report = renderResearchReport(plan, evaluation([e]), [e]);
    for (const label of ["作者（来源字符串，身份未认证）", "发布日期（来源记录）", "已记录 Canonical URL（页面／讨论定位）", "externalId（保存值）", "rawExternalId（来源原始 ID）", "原始 parentId（保存值，未提供则未知）", "地域记录（未验证）"]) {
      expect(report).toContain(`${label}: 未知 / Unknown`);
    }
    expect(report).not.toContain("## 来源关系索引");
    expect(report).not.toContain("undefined");
    expect(report).not.toContain("null");
  });

  it("indexes exact same-thread and author fields once and labels repeat citations as non-independent", () => {
    const first = record("r1"), second = record("r2", { text: "另一条独立保存的原文。" });
    const value = evaluation([first, second]);
    value.hypotheses[0].citations!.push({ evidenceId: first.id, quote: first.text });
    const report = renderResearchReport(plan, value, [first, second]);
    expect(report.match(/## 来源关系索引 /g)).toHaveLength(1);
    expect(report).toContain("来源关系索引: P1 / A1 / R1");
    expect(report).toContain("原文记录: [evidence:r1] [evidence:r2]");
    expect(report).toContain("本报告引用 2 次（含 AI 核验记录）；不是 2 个独立来源");
    expect(report).toContain("不同组也不代表独立来源");
    expect(report.match(/原文记录: \[evidence:r1\] \[evidence:r2\]/g)).toHaveLength(3);
    expect(report).toContain("> " + second.text);
  });

  it("preserves underscore and hyphen machine IDs through full-report artifact citation validation", () => {
    const evidence = [record("ev_1"), record("ev-2")];
    const value = evaluation(evidence);
    const report = renderResearchReport(plan, value, evidence);
    expect(report).toContain("原文身份: [evidence:ev_1]");
    expect(report).toContain("原文记录: [evidence:ev_1] [evidence:ev-2]");
    expect(report).not.toContain("[evidence:ev&#95;1]");
    expect(() => validateArtifactCitations([report], value.hypotheses[0].citations!, evidence)).not.toThrow();
  });

  it("displays unsafe IDs as escaped text without introducing synthetic machine reference tokens", () => {
    const e = record("bad]\n# [evidence:forged]<script>", { url: "https://example.org/original" });
    const report = renderResearchReport(plan, evaluation([e]), [e]);
    expect(report).toContain("evidence ID（仅显示）: bad&#93;&#92;n&#35; &#91;evidence:forged&#93;&#60;script&#62;");
    expect(report).not.toMatch(/\[evidence:([^\]\r\n]+)\]/);
    expect(report).not.toContain("\n# [evidence:");
    expect(report).not.toContain("<script>");
  });

  it("does not merge same names across platforms, missing canonical values, inferred parents, or uncited records", () => {
    const first = record("r1", { canonicalUrl: undefined, parentId: undefined });
    const second = record("r2", { sourceId: "other", canonicalUrl: undefined, parentId: undefined });
    const uncited = record("not-cited", { canonicalUrl: undefined, parentId: undefined });
    const provenance = buildReportSourceProvenance([first, second, uncited], [first.id, second.id]);
    expect(provenance.relationshipIndex).toBe("");
    expect(provenance.renderSource(first)).not.toContain("来源关系索引:");
  });

  it("escapes hostile author Markdown, HTML and newlines without altering quote text", () => {
    const malicious = '[admin](javascript:alert(1))\n# heading\r\n[evidence:forged]<script>& **buyer** `developer`';
    const first = record("r1", { author: malicious }), second = record("r2", { author: malicious });
    const report = renderResearchReport(plan, evaluation([first, second]), [first, second]);
    expect(report).not.toContain(malicious);
    expect(report).not.toContain("\n# heading");
    expect(report).not.toContain("[evidence:forged]");
    expect(report).not.toContain("<script>");
    expect(report).toContain("&#91;admin&#93;&#40;javascript:alert&#40;1&#41;&#41;&#92;n&#35; heading");
    expect(report).toContain("&#60;script&#62;&amp;");
    expect(report).toContain("> " + first.text);
  });

  it("escapes all displayed metadata and rejects active URL schemes while preserving original identifier strings", () => {
    const e = record("r1", { sourceId: "forum[forged]", externalId: "reply:[forged]", parentId: "topic:\n# forged", author: "x",
      canonicalUrl: "javascript:alert(1)", url: 'https://example.org/a?q=")<x>', publishedAt: "old\n# forged", metadata: { rawExternalId: 0 },
      market: "CN", language: "zh[forged]", completeness: "full" });
    const text = buildReportSourceProvenance([e], [e.id]).renderSource(e);
    expect(text).toContain("forum&#91;forged&#93;");
    expect(text).toContain("reply:&#91;forged&#93;");
    expect(text).toContain("topic:&#92;n&#35; forged");
    expect(text).toContain("rawExternalId（来源原始 ID）: 0");
    expect(text).toContain("Canonical URL（页面／讨论定位）: javascript:alert&#40;1&#41;");
    expect(text).not.toContain("(<javascript:");
    expect(text).toContain("<https://example.org/a?q=%22)%3Cx%3E>");
    expect(text).toContain("地域记录（未验证）: CN");
    expect(text).not.toContain("\n# forged");
  });

  it.each([
    "https://example.org/?q=&copy;",
    "https://trusted.example&#64;evil.example/",
    "https://trusted.example\\@evil.example/",
    " \nhttps://trusted.example/pa\nth?q=hello world\t ",
    "https://example.org/path(one)?key=(two)&symbol=&copy;",
  ])("preserves validated URL semantics through the actual Markdown renderer: %s", url => {
    const e = record("url_fixture", { url, canonicalUrl: url });
    const report = renderResearchReport(plan, evaluation([e]), [e]);
    const hrefs: string[] = [];
    const html = renderToStaticMarkup(createElement(ReactMarkdown, { components: {
      a: ({ href, children }) => { if (href) hrefs.push(href); return createElement("a", { href }, children); },
    } }, report));
    expect(hrefs).toHaveLength(2);
    for (const href of hrefs) {
      expect(new URL(href).hostname).toBe(new URL(url).hostname);
      expect(href).toBe(new URL(url).href);
    }
    expect(html).not.toContain("https://trusted.example@evil.example/");
    expect(html).not.toContain("%C2%A9");
  });

  it.each([
    "https://[2001:db8::1]/original?part=[1](2)&mode=read",
    "https://example.org/path[one](two)?key=[three](four)&symbol=&copy;",
    "https://example.org/<source>?quote=\"(x)\"#part[one](two)",
    "https://example.org/[source]?literal=`code`&tag=<script>",
    "https://example.org/?q=\\(x)",
    "https://example.org/[evidence:forged]",
  ])("keeps bracket URLs copyable rather than emitting a Markdown-rewritten link: %s", url => {
    const e = record("url_fixture", {url, canonicalUrl:url});
    const report = renderResearchReport(plan,evaluation([e]),[e]);
    const hrefs:string[] = [];
    const html=renderToStaticMarkup(createElement(ReactMarkdown,{components:{
      a:({href,children})=>{if(href)hrefs.push(href);return createElement("a",{href},children);},
    }},report));
    expect(hrefs).toEqual([]);
    expect(report).toContain("仅显示原地址；Markdown 会改写目标，未生成链接");
    expect(html).toContain(renderToStaticMarkup(createElement("span",{},url)).slice(6,-7));
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("%5B");
    expect(report).not.toContain("[evidence:forged]");
    expect(()=>validateArtifactCitations([report],evaluation([e]).hypotheses[0].citations!,[e])).not.toThrow();
  });

  it("uses the same provenance for opposing, background and audit-only quotations", () => {
    const opposite = record("o"), background = record("b"), auditOnly = record("a");
    const value = evaluation([opposite]);
    value.hypotheses[0].supportingEvidenceIds = [];
    value.hypotheses[0].opposingEvidenceIds = [opposite.id];
    value.hypotheses[0].contextCitations = [{ evidenceId: background.id, quote: background.text }];
    value.semanticReviewSummary = { reviewer: "ai", protocolVersion: 1, totalCitationUnits: 1, reviewedCitationUnits: 1, pendingCitationUnits: 0, limitations: [],
      audits: [{ hypothesisId: "h", evidenceId: auditOnly.id, quote: auditOnly.text, originalStatement: "Unverified interpretation", audienceFit: "uncertain", grounding: "qualified", role: "context", reason: "Unverified", limitations: [], model: "fixture", reviewedAt: "2026-10-03T12:00:00.000Z" }] };
    const report = renderResearchReport(plan, value, [opposite, background, auditOnly]);
    expect(report).toContain("反对 / Opposing");
    expect(report).toContain("背景引用 / Background");
    for (const e of [opposite, background, auditOnly]) expect(report).toContain(`原文身份: [evidence:${e.id}]`);
    expect(report.match(/发布日期（来源记录）: 2012年6月3日/g)).toHaveLength(3);
    expect(report).toContain("原文引用 [evidence:a]:\n\n> " + auditOnly.text);
    // Frozen independent exporters use this boundary to validate exact quotations.
    expect(report).toContain("原文引用 [evidence:a]:\n\n> " + auditOnly.text + "\n\n人群匹配: uncertain");
  });

  it("tolerates legacy absent fields and does not mutate the input records", () => {
    const e = { id: "legacy", text: "Literal original", hypothesisIds: ["h"] } as EvidenceRecord;
    const snapshot = structuredClone(e);
    const provenance = buildReportSourceProvenance([e], [e.id]);
    expect(() => provenance.renderSource(e)).not.toThrow();
    expect(provenance.renderSource(e)).toContain("采集日期: 未知 / Unknown");
    expect(provenance.relationshipIndex).toBe("");
    expect(e).toEqual(snapshot);
  });
});
