import { describe, expect, it } from "vitest";
import { buildEvidenceContext, DEFAULT_EVIDENCE_CONTEXT_LIMITS } from "./evidence-context";
import type { EvidenceRecord } from "./types";

const record = (id: string, text: string, changes: Partial<EvidenceRecord> = {}): EvidenceRecord => ({ id, text, sourceId: "github", url: `https://github.com/example/${id}/issues/1`, kind: "discussion", language: "en", method: "api", completeness: "full", retrievedAt: "2026-09-27T00:00:00Z", independentKey: id, contentHash: id, hypothesisIds: ["h1"], ...changes });

describe("bounded evidence context", () => {
  it("keeps user market attribution bounded and non-independent in handoff context", () => {
    const original=record("experiment", "A user-submitted record.", {market:"US",metadata:{marketVerified:true,marketAttribution:"user_attested",marketIndependentlyVerified:false,marketAttestation:{attestedBy:"PRIVATE_OWNER",attestedAt:"PRIVATE_TIME"},private:true,paymentVerified:false}});
    const context=buildEvidenceContext([original]);
    expect(context.evidence[0].metadata).toMatchObject({marketVerified:true,marketAttribution:"user_attested",marketIndependentlyVerified:false});
    expect(JSON.stringify(context)).not.toContain("PRIVATE_");
    expect(original.metadata?.marketAttestation).toBeDefined();
  });
  it("bounds records and original text while retaining immutable full originals", () => {
    const originals = Array.from({ length: 80 }, (_, index) => record(`e${index}`, "A".repeat(10_000)));
    const before = structuredClone(originals);
    const context = buildEvidenceContext(originals);
    expect(context.evidence.length).toBeLessThanOrEqual(DEFAULT_EVIDENCE_CONTEXT_LIMITS.maxRecords);
    expect(context.coverage.includedTextChars).toBeLessThanOrEqual(DEFAULT_EVIDENCE_CONTEXT_LIMITS.maxTextChars);
    expect(context.evidence.every((item) => item.text.length <= DEFAULT_EVIDENCE_CONTEXT_LIMITS.maxRecordChars)).toBe(true);
    expect(context.warning).toContain("not a comprehensive assessment");
    expect(context.coverage.omittedRecords).toBe(32);
    expect(originals).toEqual(before);
  });

  it("preserves a necessary exact quote near the end of a long source", () => {
    const quote = "I paid for the service because it saves me two hours each week.";
    const source = record("e1", "Preface. ".repeat(10_000) + quote);
    const context = buildEvidenceContext([source], [{ evidenceId: "e1", quote }], { maxTextChars: 300, maxRecordChars: 300 });
    expect(context.evidence[0].text).toContain(quote);
    expect(context.evidence[0].text.length).toBeLessThanOrEqual(300);
    expect(context.evidence[0].metadata).toMatchObject({ contextExcerpted: true, contextOriginalTextChars: source.text.length });
  });

  it("samples both language markets and new independent upstream sources", () => {
    const originals = [record("zh1", "中文市场证据", { language: "zh" }), ...Array.from({ length: 10 }, (_, index) => record(`en${index}`, "English evidence"))];
    const context = buildEvidenceContext(originals, [], { maxRecords: 2 });
    expect(new Set(context.evidence.map((item) => item.language))).toEqual(new Set(["zh", "en"]));
    expect(context.evidence.some((item) => item.id === "en9")).toBe(true);
  });

  it("prioritizes previously cited evidence without silently losing required anchors", () => {
    const originals = Array.from({ length: 5 }, (_, index) => record(`e${index}`, `Original quote ${index}`));
    const context = buildEvidenceContext(originals, [{ evidenceId: "e0", quote: "Original quote 0" }], { maxRecords: 2 });
    expect(context.evidence.map((item) => item.id)).toEqual(["e0", "e4"]);
  });

  it("rejects required quotes that cannot fit instead of passing invisible citations to the model", () => {
    const source = record("e1", "X".repeat(500));
    expect(() => buildEvidenceContext([source], [{ evidenceId: "e1", quote: source.text }], { maxTextChars: 100 })).toThrow("exceed the bounded text context");
    expect(() => buildEvidenceContext([source], [{ evidenceId: "e1", quote: "fabricated" }])).toThrow("not original evidence");
    expect(() => buildEvidenceContext([source], [{ evidenceId: "e1", quote: source.text }], { maxRecordChars: 100 })).toThrow("per-record context");
  });

  it("does not insert normalized model wording as original text", () => {
    const source = record("e1", "The fullwidth price was １００ dollars.\nUser said:\n  this is too high.");
    expect(() => buildEvidenceContext([source], [{ evidenceId: "e1", quote: "price was 100 dollars" }])).toThrow("not original evidence");
    expect(() => buildEvidenceContext([source], [{ evidenceId: "e1", quote: "User said: this is too high." }])).toThrow("not original evidence");
    expect(buildEvidenceContext([source], [{ evidenceId: "e1", quote: "１００ dollars" }]).evidence[0].text).toBe(source.text);
  });

  it("does not count empty budget allocations as reviewed evidence", () => {
    const context = buildEvidenceContext([record("e1", "First"), record("e2", "Second")], [], { maxTextChars: 1 });
    expect(context.coverage.includedRecords).toBe(1);
    expect(context.coverage.omittedRecords).toBe(1);
    expect(context.evidence.every((item) => item.text.trim())).toBe(true);
  });

  it("does not allow a large translation or connector metadata to bypass the text budget", () => {
    const source = record("e1", "Short source", { translation: "T".repeat(100_000), metadata: { rawHtml: "H".repeat(100_000), languageVerified: true, marketVerified: false } });
    const context = buildEvidenceContext([source]);
    expect(context.evidence[0].translation).toBeUndefined();
    expect(context.evidence[0].metadata).not.toHaveProperty("rawHtml");
    expect(context.evidence[0].metadata).toMatchObject({ languageVerified: true, marketVerified: false });
    expect(JSON.stringify(context).length).toBeLessThan(3000);
    expect(source.translation).toHaveLength(100_000);
  });

  it("keeps complete small inputs complete without a false truncation warning", () => {
    const context = buildEvidenceContext([record("e1", "Small original statement")]);
    expect(context.warning).toBeNull();
    expect(context.coverage).toMatchObject({ totalRecords: 1, includedRecords: 1, omittedRecords: 0, excerptedRecords: 0 });
  });
});
