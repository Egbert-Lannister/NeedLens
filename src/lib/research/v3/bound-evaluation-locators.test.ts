/** Offline protocol tests. Synthetic semantic verdicts are NOT source acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { boundHash, boundTextHash } from "./bound-evaluation-identity";
import { BOUND_LOCATOR_PROTOCOL, registeredTextSlices } from "./bound-evaluation-locators";
import { assertBoundStatementReview, boundLocatorReviewPayload, reviewBoundStatements } from "./bound-evaluation-review";
import type { BoundReviewInput, BoundSelection } from "./bound-evaluation-types";
import { PROPOSITION_AUDIENCE_ROLE_POLICY } from "./audience-policy";
import { RESEARCH_TEXT_POLICY, withResearchTextPolicy } from "../text-contract";
const model = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock("../model", async original => ({ ...await original<typeof import("../model")>(), researchJson: model.json }));
const usage = { purpose: "synthetic", provider: "synthetic", model: "synthetic", inputTokens: 0, outputTokens: 0, totalTokens: 0, durationMs: 0, estimatedCostUsd: null, status: "success" as const, createdAt: "2026-10-15" };
// Exact failed draft bytes from same-material r1, statement bs-b65b91859bbb8dd9977f4c69dab1fb33.
// This fixture tests lossless protocol replay, NOT whether the compound claim is true.
const failedDraft = "The app publisher describes Market Basket as a shopping app for its Texas and Louisiana chain, with offers, discounts, store locations, recipes and store ads; the quoted description does not identify weekend market stall vendors or their stock-preparation problems.";
function fixture(text = "The supplier claims alerts; the benefit is not established."): BoundReviewInput {
  const selection: BoundSelection = { ref: "b0", hypothesisId: "h0", market: { language: "en" }, role: "context", evidenceId: "e0", quote: text,
    sourceRef: "original0", reviewIdentity: "synthetic", contentHash: "synthetic", textSha256: boundTextHash(text), quoteSha256: boundTextHash(text), context: { before: "Not proof", after: "Not proof" },
    source: { sourceId: "web", url: "https://example.invalid", kind: "product", language: "en", completeness: "full", retrievedAt: "2026-10-15", independentKey: "original0" } };
  return { reviewProtocol: "locator-v2", userId: "synthetic", objective: "Capability claims", targetUsers: "Vendors", hypothesis: { id: "h0", question: "What is claimed?", requiresDirectFeedback: false, importance: "core" },
    market: { language: "en" }, technicalFailures: 0, selections: [selection], counterevidence: [], statements: [{ id: "statement0", hypothesisId: "h0", market: { language: "en" }, kind: "fact", role: "context", text, selectionRefs: [selection.ref], bindings: [selection] }] };
}
type Payload = ReturnType<typeof boundLocatorReviewPayload>["payload"];
function answer(payload: Payload) {
  return { checks: payload.units.map(u => ({ statementRef: u.statementRef, atomic: true,
    assertions: u.fragments.map(f => ({ fragmentRef: f.fragmentRef, assessment: "supported", quoteRefs: u.originals.flatMap(o => o.quotes.map(q => q.quoteRef)) })),
    applicability: { hypothesisFit: "direct", audienceFit: "not_required", actor: "preserved", market: "preserved", role: "preserved", modality: "preserved", counterevidence: "addressed" }, reason: "Synthetic judgment", limitations: [] })) };
}
function respond(edit?: (result: ReturnType<typeof answer>, payload: Payload) => void) {
  model.json.mockImplementation(async (_u, _p, _s, payload: Payload) => { const data = answer(payload); edit?.(data, payload); return { data, usage }; });
}
beforeEach(() => { model.json.mockReset(); respond(); });

describe("server-owned locator coverage", () => {
  it.each([failedDraft, "不代表有效；也不代表无效。仍然未知！", "A 😀 is not B; neither is C.\n  ", "\r\n\r\n  第一段。\r\n\r\n第二段；\r\n  ", "\r\n\n First;\r\n\n second.\r\n", "。".repeat(1200), "x".repeat(1200)])("preserves every character, including case, limits, whitespace and Unicode", text => {
    const slices = registeredTextSlices(text);
    expect(slices.map(s => s.text).join("")).toBe(text); expect(slices.length).toBeLessThanOrEqual(16);
    for (let i = 0; i < slices.length; i++) expect(slices[i].start).toBe(i ? slices[i - 1].end : 0);
    expect(slices.at(-1)!.end).toBe(text.length);
    expect(slices.every(s => Boolean(s.text.trim()))).toBe(true);
  });
  it("replays exact failed bytes without copying a fragment/hash and can still reject its compound meaning", async () => {
    const input = fixture(failedDraft), original = structuredClone(input);
    respond(value => { value.checks[0].atomic = false; });
    const result = await reviewBoundStatements(input);
    expect(result.audit.complete).toBe(true); expect(result.reviews[0].status).toBe("needs_revision");
    const record = result.reviews[0] as typeof result.reviews[0] & { check: { assertions: Array<{ fragment: string }> } };
    expect(record.check.assertions.map(a => a.fragment).join("")).toBe(failedDraft);
    expect(record.check.assertions[1].fragment).toMatch(/^ the /);
    expect(JSON.stringify(result.audit.rawResponse)).not.toMatch(/statementSha256|bindingsSha256|statementId|"fragment"|"text"/);
    expect(input).toEqual(original); expect(model.json).toHaveBeenCalledTimes(1);
    expect(() => assertBoundStatementReview(input.statements[0], record, input)).not.toThrow();
  });
  it.each(["missing_unit", "duplicate_unit", "unknown_unit", "missing_fragment", "duplicate_fragment", "unknown_fragment", "other_unit_quote", "missing_anchor", "duplicate_anchor", "copied_text", "copied_hash"])("rejects %s without silently repairing or dropping a candidate", async mode => {
    const input = fixture(); input.statements.push({ ...structuredClone(input.statements[0]), id: "statement1" });
    respond(value => {
      const c = value.checks[0], a = c.assertions[0];
      if (mode === "missing_unit") value.checks.pop();
      if (mode === "duplicate_unit") value.checks[1] = structuredClone(c);
      if (mode === "unknown_unit") c.statementRef = "s999";
      if (mode === "missing_fragment") c.assertions.pop();
      if (mode === "duplicate_fragment") c.assertions[1] = structuredClone(a);
      if (mode === "unknown_fragment") a.fragmentRef = "s0:invented";
      if (mode === "other_unit_quote") a.quoteRefs = value.checks[1].assertions[0].quoteRefs;
      if (mode === "missing_anchor") a.quoteRefs = [];
      if (mode === "duplicate_anchor") a.quoteRefs.push(a.quoteRefs[0]);
      if (mode === "copied_text") Object.assign(a, { fragment: "The rest was rewritten" });
      if (mode === "copied_hash") Object.assign(c, { statementSha256: "0".repeat(64) });
    });
    const result = await reviewBoundStatements(input);
    expect(result.audit.complete).toBe(false); expect(result.reviews.map(r => r.status)).toEqual(["failed", "failed"]);
  });
  it("normalizes response order to server order", async () => {
    const input = fixture(); input.statements.push({ ...structuredClone(input.statements[0]), id: "second" });
    respond(v => { v.checks.reverse(); v.checks.forEach(c => c.assertions.reverse()); });
    const result = await reviewBoundStatements(input);
    expect(result.reviews.map(r => r.statementId)).toEqual(["statement0", "second"]);
    for (const [i, r] of result.reviews.entries()) expect(() => assertBoundStatementReview(input.statements[i], r, input)).not.toThrow();
  });
  it("permits exact registered quotations with leading CRLF, without trimming originals", async () => {
    const input = fixture("\r\n\n The supplier claims alerts;\r\n this is not verified.\r\n");
    const result = await reviewBoundStatements(input); expect(result.audit.complete).toBe(true);
    expect(() => assertBoundStatementReview(input.statements[0], result.reviews[0], input)).not.toThrow();
  });
  it("does not allow a padded unanchored binding", async () => {
    const input = fixture(), b = { ...structuredClone(input.selections[0]), ref: "b1", evidenceId: "e1" };
    input.selections.push(b); input.statements[0].bindings.push(b); input.statements[0].selectionRefs.push(b.ref);
    respond(v => { v.checks[0].assertions.forEach(a => a.quoteRefs = a.quoteRefs.filter(ref => ref.includes(":b0:"))); });
    expect((await reviewBoundStatements(input)).reviews[0].status).toBe("needs_revision");
  });
  it("rejects omitted registered counterevidence before the reviewer sees a favorable-only batch", async () => {
    const input = fixture(), opposition = { ...structuredClone(input.selections[0]), ref: "opposed", role: "oppose" as const };
    input.selections.push(opposition);
    await expect(reviewBoundStatements(input)).rejects.toThrow("BOUND_REVIEW_UNREGISTERED_INPUT"); expect(model.json).not.toHaveBeenCalled();
    input.counterevidence = [opposition]; respond(v => { v.checks[0].applicability.counterevidence = "omitted"; });
    expect((await reviewBoundStatements(input)).reviews[0].status).toBe("needs_revision");
  });
});

describe("versioned semantic permission is not weakened by locators", () => {
  it("preserves long explanations and requires the exact authorized text policy on read",async()=>{
    const input={...fixture(),textPolicy:RESEARCH_TEXT_POLICY},reason="Synthetic explanatory qualification. ".repeat(35),limitation="No independent validation. ".repeat(20);
    respond(v=>{v.checks[0].reason=reason;v.checks[0].limitations=[limitation];});
    const result=await reviewBoundStatements(input),record=JSON.parse(JSON.stringify(result.reviews[0]));
    expect(record.reason).toBe(reason.trim());expect(record.limitations).toEqual([limitation.trim()]);
    expect(()=>assertBoundStatementReview(input.statements[0],record,input)).not.toThrow();
    expect(()=>withResearchTextPolicy(RESEARCH_TEXT_POLICY,()=>assertBoundStatementReview(input.statements[0],record,{...input,textPolicy:undefined}))).toThrow("TEXT_POLICY");
    delete record.textPolicy;expect(()=>assertBoundStatementReview(input.statements[0],record,input)).toThrow("TEXT_POLICY");
  });
  it.each(["actor", "market", "role", "modality"] as const)("refuses %s violation", async field => { respond(v => { v.checks[0].applicability[field] = "violated"; }); expect((await reviewBoundStatements(fixture())).reviews[0].status).toBe("needs_revision"); });
  it.each(["omitted", "uncertain"])("does not hide decisive counterevidence: %s", async state => { respond(v => { v.checks[0].applicability.counterevidence = state; }); expect((await reviewBoundStatements(fixture())).reviews[0].status).toBe(state === "omitted" ? "needs_revision" : "uncertain"); });
  it.each(["unsupported", "uncertain"])("retains a %s decision instead of treating it as an empty pass", async status => { respond(v => { v.checks[0].assertions[0].assessment = status; v.checks[0].assertions[0].quoteRefs = []; }); expect((await reviewBoundStatements(fixture())).reviews[0].status).toBe(status === "unsupported" ? "needs_revision" : "uncertain"); });
  it.each([false, true])("binds factual permission to the current plan, direct feedback=%s", async required => {
    const input = fixture("The supplier claims alerts."); input.hypothesis.requiresDirectFeedback = required;
    input.statements[0].role = input.selections[0].role = "support";
    const result = await reviewBoundStatements(input); expect(result.reviews[0].status).toBe(required ? "needs_revision" : "pass");
    expect(() => assertBoundStatementReview(input.statements[0], result.reviews[0], input)).not.toThrow();
    const changed = { ...input, hypothesis: { ...input.hypothesis, requiresDirectFeedback: !required } };
    expect(() => assertBoundStatementReview(input.statements[0], result.reviews[0], changed)).toThrow("BOUND_REVIEW_POLICY_CHANGED");
    expect(() => assertBoundStatementReview(input.statements[0], result.reviews[0])).toThrow("BOUND_REVIEW_POLICY_CHANGED");
    expect(() => assertBoundStatementReview(input.statements[0], result.reviews[0], { ...input, reviewProtocol: "legacy-v1" })).toThrow("BOUND_REVIEW_PROTOCOL_CHANGED");
  });
  it("retains background context even when the question requires direct users", async () => { const input = fixture(); input.hypothesis.requiresDirectFeedback = true; expect((await reviewBoundStatements(input)).reviews[0].status).toBe("pass"); });
  it("binds registry bytes, normalized check and policy; no forged pass", async () => {
    const input = fixture(), result = await reviewBoundStatements(input), record = result.reviews[0];
    expect(result.audit.protocol).toBe(BOUND_LOCATOR_PROTOCOL);
    for (const mutate of [(r: Record<string, unknown>) => { r.policyHash = boundHash({ requiresDirectFeedback: false }); }, (r: Record<string, unknown>) => { r.locatorCheck = {}; }, (r: Record<string, unknown>) => { r.check = {}; }]) {
      const changed = structuredClone(record); mutate(changed); expect(() => assertBoundStatementReview(input.statements[0], changed, input)).toThrow();
    }
    expect(() => assertBoundStatementReview(input.statements[0], record, { ...input, audiencePolicy: PROPOSITION_AUDIENCE_ROLE_POLICY })).not.toThrow();
  });
});
