import { describe, expect, it } from "vitest";
import { z } from "zod";
import { RESEARCH_TEXT_POLICY, RESEARCH_TEXT_CAPS, researchNarrativeText, parseResearchTextSchema, withResearchTextPolicy, researchTextContract } from "./text-contract";

describe("versioned authored text contracts (offline engineering)", () => {
  const spec = { family: "short_annotation" as const, targetCharacters: 120, legacyMaxCharacters: 120 };
  it("keeps absent-policy history strict even under a newer ambient call", () => {
    const old = researchNarrativeText(spec);
    expect(withResearchTextPolicy(RESEARCH_TEXT_POLICY, () => old.safeParse("x".repeat(121)).success)).toBe(false);
    expect(old.parse("x".repeat(120))).toHaveLength(120);
  });
  it("preserves all bytes beyond a display target without normalization", () => {
    const schema = researchNarrativeText(spec, RESEARCH_TEXT_POLICY), value = "  " + "not observed; ".repeat(15);
    expect(schema.parse(value)).toBe(value);
    expect(researchTextContract(spec, RESEARCH_TEXT_POLICY)).toMatchObject({ targetCharacters: 120, hardMaxCharacters: 1024, normalization: "none" });
  });
  it("counts UTF-16 and enforces the actual resource ceiling", () => {
    const schema = researchNarrativeText(spec, RESEARCH_TEXT_POLICY);
    expect(schema.parse("😀".repeat(512))).toHaveLength(1024);
    expect(schema.safeParse("😀".repeat(513)).success).toBe(false);
  });
  it("retains the exact historical trim rule", () => {
    const a = researchNarrativeText({ ...spec, trim: true, min: 1 }), b = researchNarrativeText({ ...spec, min: 1 });
    expect(a.parse(" a ")).toBe("a"); expect(b.parse(" a ")).toBe(" a "); expect(a.safeParse(" ").success).toBe(false);
  });
  it("rejects an unknown policy instead of inheriting the newest schema", () => {
    expect(() => researchNarrativeText(spec, "invented" as never)).toThrow("UNREGISTERED");
  });
  it.each(Object.keys(RESEARCH_TEXT_CAPS) as (keyof typeof RESEARCH_TEXT_CAPS)[])("bounds %s separately", family => {
    const schema = researchNarrativeText({ family, targetCharacters: 120 }, RESEARCH_TEXT_POLICY), cap = RESEARCH_TEXT_CAPS[family];
    expect(schema.parse("a".repeat(cap))).toHaveLength(cap); expect(schema.safeParse("a".repeat(cap + 1)).success).toBe(false);
  });
  it("also bounds the total UTF-8 text across individually legal fields", () => {
    const schema = z.object({ statements: z.array(researchNarrativeText(spec, RESEARCH_TEXT_POLICY)) });
    const value = { statements: Array.from({ length: 30 }, () => "汉".repeat(1024)) };
    expect(schema.safeParse(value).success).toBe(true);
    expect(parseResearchTextSchema(schema,value).success).toBe(false);
    expect(withResearchTextPolicy(RESEARCH_TEXT_POLICY, () => parseResearchTextSchema(schema, value).success)).toBe(false);
    expect(value.statements.every(s => s.length === 1024)).toBe(true);
  });
});
