/** Offline model-input and original-reference contracts, not semantic acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchPlan } from "../types";
import type { ResearchClaim } from "./types";
import { readEvidence } from "../evidence";
const mocks = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock("../model", () => ({ researchJson: mocks.json }));
import { eligiblePriorClaims, evidenceChunks, extractClaims, mergeClaim } from "./claims";

const plan: ResearchPlan = { objective: "Understand workflow friction", targetUsers: "Small teams", markets: [{ language: "en", priority: 1 }, { language: "zh", priority: 1 }], hypotheses: ["h1", "h2"].map(id => ({ id, question: `Does ${id} describe a recurring problem?`, importance: "core", requiresDirectFeedback: false })), sourceIds: ["github"], tasks: [], assumptions: [] };
const record = (id: string, extra: Partial<EvidenceRecord> = {}): EvidenceRecord => ({ id, sourceId: "github", externalId: id, url: `https://example.org/${id}`, text: "I have used this application for a year and the sync feature does not work when I need it.", kind: "discussion", retrievedAt: "2026-10-04", language: "en", method: "api", completeness: "full", contentHash: id, independentKey: id, hypothesisIds: ["h1"], metadata: { languageVerified: true, languageDetection: "content_word_heuristic", marketVerified: false }, ...extra });
const claim = (e: EvidenceRecord, extra: Partial<ResearchClaim> = {}): ResearchClaim => mergeClaim(undefined, { hypothesisId: "h1", language: "en", semanticKey: e.id, statement: `Interpretation of ${e.id}`, stance: "context", evidenceIds: [e.id], independentKeys: [e.independentKey], citations: [{ evidenceId: e.id, quote: e.text }], limitations: [], relation: "new", ...extra });
beforeEach(() => { mocks.json.mockReset(); });

describe("prior claim model-background boundary", () => {
  it("preserves valid prior candidates by identity without requiring or inventing a semantic review", () => {
    const e = record("good"), c = claim(e), before = JSON.stringify({ e, c });
    expect(eligiblePriorClaims(plan, [e], [c])[0]).toBe(c);
    expect(c.semanticReview).toBeUndefined();
    expect(JSON.stringify({ e, c })).toBe(before);
  });

  it("does not forward a downgraded historical language interpretation in knownClaims", async () => {
    const bad = record("foreign", { text: "Dokumen ini berisi spesifikasi dan tahapan implementasi untuk fitur registrasi user. Buat tabel dengan struktur berikut. Jika email sudah terdaftar, kembalikan pesan error. Setelah itu gunakan fungsi untuk menyimpan data dalam database dan pastikan password tidak disimpan tanpa hash.\nThe request and response should match the API contract for the user." });
    const good = record("good"), previous = [claim(bad), claim(good)];
    const rows = [bad, good].map(e => ({ id: e.id, contentHash: e.contentHash, independentKey: e.independentKey, hypothesisIds: JSON.stringify(e.hypothesisIds), data: JSON.stringify(e) }));
    const before = JSON.stringify({ rows, previous }), evidence = readEvidence(rows);
    const eligible = eligiblePriorClaims(plan, evidence, previous);
    expect(eligible).toEqual([previous[1]]);
    mocks.json.mockImplementation(async (_user, _purpose, _system, _input, schema) => ({ data: schema.parse({ claims: [] }) }));
    await expect(extractClaims("owner", plan, evidenceChunks([evidence[1]]), eligible)).resolves.toEqual([]);
    const context = mocks.json.mock.calls[0][3];
    expect(context.knownClaims.map((c: ResearchClaim) => c.statement)).toEqual(["Interpretation of good"]);
    expect(JSON.stringify(context)).not.toContain("Interpretation of foreign");
    expect(JSON.stringify(context)).not.toContain("Dokumen ini");
    expect(JSON.stringify({ rows, previous })).toBe(before);
  });

  it.each([
    { metadata: { languageVerified: false } },
    { metadata: { excluded: true } },
    { metadata: { deleted: true } },
    { metadata: { superseded: true } },
    { language: "zh" },
    { hypothesisIds: ["h2"] },
    { sourceId: "reddit" },
    { kind: "search_snippet" },
    { text: "The original has been edited and no longer contains that quotation." },
  ] satisfies Partial<EvidenceRecord>[])("rejects stale originals despite an existing row ID: %j", change => {
    const e = record("e"), c = claim(e);
    expect(eligiblePriorClaims(plan, [{ ...e, ...change }], [c])).toEqual([]);
  });

  it("rejects missing/empty/inconsistent citations and superseded interpretation identities", () => {
    const e = record("e"), valid = claim(e);
    const invalid = [
      { ...valid, citations: [] }, { ...valid, citations: [{ evidenceId: e.id, quote: " " }] },
      { ...valid, evidenceIds: ["another-original"] }, { ...valid, evidenceIds: [] },
      { ...valid, interpretationPolicy: undefined, storageKey: undefined },
      claim(e, { hypothesisId: "outside-approved-plan" }),
    ];
    expect(eligiblePriorClaims(plan, [e], invalid)).toEqual([]);
    expect(eligiblePriorClaims(plan, [], [valid])).toEqual([]);
  });

  it("does not infer geography or reuse a claim in another approved regional market", () => {
    const regional = { ...plan, markets: [{ language: "en" as const, region: "US", priority: 1 }, { language: "en" as const, region: "GB", priority: 1 }] };
    const e = record("e", { market: "US", metadata: { languageVerified: true, marketVerified: true } });
    const valid = claim(e, { region: "US" });
    expect(eligiblePriorClaims(regional, [e], [valid])).toEqual([valid]);
    expect(eligiblePriorClaims(regional, [e], [claim(e, { region: "GB" }), claim(e)])).toEqual([]);
    expect(eligiblePriorClaims(regional, [{ ...e, metadata: { marketVerified: false } }], [valid])).toEqual([]);
  });

  it("excludes the whole invalid prior bundle from merge input without deleting its historical record", () => {
    const good = record("good"), bad = record("bad"), c = claim(good);
    const bundled = mergeClaim(c, claim(bad, { semanticKey: c.semanticKey, statement: c.statement })), before = JSON.stringify(bundled);
    const allowed = eligiblePriorClaims(plan, [good, { ...bad, metadata: { languageVerified: false } }], [bundled]);
    expect(allowed).toEqual([]);
    const replacement = mergeClaim(allowed.find(prior => prior.storageKey === c.storageKey), c);
    expect(replacement.citations).toEqual(c.citations);
    expect(JSON.stringify(bundled)).toBe(before);
  });

  it("restored source availability re-enables the original candidate without editing it", () => {
    const e = record("e"), c = claim(e);
    expect(eligiblePriorClaims(plan, [{ ...e, metadata: { ...e.metadata, excluded: true } }], [c])).toEqual([]);
    expect(eligiblePriorClaims(plan, [{ ...e, metadata: { ...e.metadata, excluded: false } }], [c])[0]).toBe(c);
  });

  it.each([
    { sourceId: "manual", kind: "manual", method: "existing_project_import", metadata: { imported: true } },
    { sourceId: "manual", kind: "manual", method: "user_submitted_experiment", metadata: { userAttested: true } },
    { sourceId: "manual", kind: "manual", method: "user_supplement" },
    { sourceId: "survey", kind: "survey", method: "survey_response" },
    { sourceId: "web", kind: "article", method: "existing_page_import" },
  ] satisfies Partial<EvidenceRecord>[])("preserves already authorized project materials outside public source choices: %j", extra => {
    const e = record("imported", extra), c = claim(e);
    expect(eligiblePriorClaims(plan, [e], [c])[0]).toBe(c);
    expect(eligiblePriorClaims(plan, [{ ...e, hypothesisIds: ["h2"] }], [c])).toEqual([]);
    expect(eligiblePriorClaims(plan, [{ ...e, method: "unregistered_import" }], [c])).toEqual([]);
  });
});
