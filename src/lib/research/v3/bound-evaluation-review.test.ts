/** Offline protocol tests; synthetic model decisions are not semantic accuracy. */
import { APIConnectionError, APIError, APIUserAbortError } from "openai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UsageRecord } from "../types";
const model = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock("../model", () => ({ researchJson: model.json, ResearchModelError: class extends Error { constructor(message: string, public code = "INVALID_MODEL_OUTPUT") { super(message); } } }));
import { ResearchModelError } from "../model";
import { boundHash, boundTextHash } from "./bound-evaluation-identity";
import type { BoundReviewInput, BoundSelection, BoundStatementReview } from "./bound-evaluation-types";
import { assertBoundStatementReview, boundStatementReviewIdentity, boundStatementReviewPayload, BOUND_STATEMENT_REVIEW_PROTOCOL, reviewBoundStatements } from "./bound-evaluation-review";

const usage: UsageRecord = { purpose: "offline", model: "synthetic-fixture", inputTokens: 1, outputTokens: 1, totalTokens: 2, durationMs: 1, estimatedCostUsd: null, status: "success", createdAt: new Date(0).toISOString() };
function fixture(): BoundReviewInput {
  const quote = "The supplier says its app offers inventory alerts.";
  const selection: BoundSelection = { ref: "h0_ctx_0", hypothesisId: "hypothesis-0", market: { language: "en" }, role: "context", evidenceId: "original-0", quote,
    sourceRef: "source-0", reviewIdentity: "synthetic-prior-review", contentHash: "synthetic-content", textSha256: boundTextHash(quote), quoteSha256: boundTextHash(quote),
    context: { before: "ORIENTATION_BEFORE_NOT_PROOF", after: "ORIENTATION_AFTER_NOT_PROOF" },
    source: { sourceId: "web", url: "https://example.invalid/product", kind: "product", language: "en", completeness: "full", retrievedAt: "2026-10-15", independentKey: "original-0" } };
  return { userId: "synthetic-owner", objective: "Investigate inventory needs", targetUsers: "Market vendors",
    hypothesis: { id: selection.hypothesisId, question: "What do vendor-facing suppliers claim?", importance: "core", requiresDirectFeedback: false }, market: { language: "en" },
    selections: [selection], counterevidence: [], technicalFailures: 0,
    statements: [{ id: "statement-0", hypothesisId: selection.hypothesisId, market: { language: "en" }, kind: "fact", role: "context", text: "The supplier claims inventory alerts.", selectionRefs: [selection.ref], bindings: [structuredClone(selection)] }] };
}
type Payload = ReturnType<typeof boundStatementReviewPayload>;
function answer(payload: Payload) {
  return { checks: payload.units.map(unit => ({ statementId: unit.statementId, statementSha256: unit.statementSha256, bindingsSha256: unit.bindingsSha256, atomic: true,
    assertions: [{ fragment: unit.exactStatement, assessment: "supported", quoteSnippets: [{ selectionRef: unit.originals[0].selectionRef, text: unit.originals[0].exactQuote }] }],
    applicability: { hypothesisFit: "contextual", audienceFit: "not_required", actor: "preserved", market: "preserved", role: "preserved", modality: "preserved", counterevidence: "not_applicable" },
    reason: "Synthetic review of a bounded supplier claim.", limitations: ["Not proof of actual demand or payment."] })) };
}
function respond(edit?: (value: ReturnType<typeof answer>, payload: Payload) => void) {
  model.json.mockImplementation(async (_owner: string, _purpose: string, _system: string, payload: Payload) => {
    const value = answer(payload); edit?.(value, payload); return { data: value, usage };
  });
}
beforeEach(() => { model.json.mockReset(); respond(); });

describe("bound final-statement identity and evidence projection", () => {
  it("retains exact statement and chosen originals without granting semantic or human truth", async () => {
    const input = fixture(), original = structuredClone(input), result = await reviewBoundStatements(input);
    expect(input).toEqual(original);
    expect(result.reviews).toHaveLength(1); expect(result.reviews[0].status).toBe("pass");
    expect(result.audit).toMatchObject({ protocol: BOUND_STATEMENT_REVIEW_PROTOCOL, reviewer: "model", humanReview: false, complete: true, reviewedStatementIds: ["statement-0"] });
    expect(result.audit.inputHash).toBe(boundHash(model.json.mock.calls[0][3]));
    expect(result.audit.scopeHash).toBe(boundHash({ hypothesis: input.hypothesis, market: input.market, objective: input.objective, targetUsers: input.targetUsers }));
    expect(result.reviews[0]).toMatchObject(boundStatementReviewIdentity(input.statements[0]));
    expect(() => assertBoundStatementReview(input.statements[0], result.reviews[0])).not.toThrow();
    expect(model.json.mock.calls[0][2]).toContain("NOT human approval");
    expect(model.json).toHaveBeenCalledTimes(1);
  });
  it("does not send other eligible originals or review prose as proof", async () => {
    const input = fixture(), other = structuredClone(input.selections[0]); other.ref = "h0_ctx_1"; other.quote = "UNSELECTED_ORIGINAL_SECRET"; other.quoteSha256 = boundTextHash(other.quote); other.reviewIdentity = "OLD_AI_INTERPRETATION_NOT_EVIDENCE"; input.selections.push(other);
    await reviewBoundStatements(input);
    const payload = JSON.stringify(model.json.mock.calls[0][3]);
    expect(payload).not.toContain("UNSELECTED_ORIGINAL_SECRET"); expect(payload).not.toContain("OLD_AI_INTERPRETATION_NOT_EVIDENCE");
  });
  it.each(["missing_refs", "missing_binding", "forged_binding", "wrong_quote_hash", "duplicate_ref", "cross_hypothesis", "cross_market", "role_upgrade", "role_downgrade", "unknown_kind", "invented_selection"])("rejects unregistered input before any model call: %s", async mode => {
    const input = fixture(), statement = input.statements[0];
    if (mode === "missing_refs") statement.selectionRefs = [];
    if (mode === "missing_binding") statement.bindings = [];
    if (mode === "forged_binding") statement.bindings[0].context.before = "FORGED";
    if (mode === "wrong_quote_hash") statement.bindings[0].quoteSha256 = "0".repeat(64);
    if (mode === "duplicate_ref") { statement.selectionRefs.push(statement.selectionRefs[0]); statement.bindings.push(statement.bindings[0]); }
    if (mode === "cross_hypothesis") statement.hypothesisId = "other";
    if (mode === "cross_market") statement.market = { language: "zh" };
    if (mode === "role_upgrade") statement.role = "support";
    if (mode === "role_downgrade") { input.selections[0].role = "support"; statement.bindings[0].role = "support"; }
    if (mode === "unknown_kind") (statement as unknown as { kind: string }).kind = "unknown";
    if (mode === "invented_selection") { statement.selectionRefs[0] = "invented"; statement.bindings[0].ref = "invented"; }
    await expect(reviewBoundStatements(input)).rejects.toThrow("BOUND_REVIEW_UNREGISTERED_INPUT"); expect(model.json).not.toHaveBeenCalled();
  });
  it("keeps empty server-template scopes outside model review", async () => {
    const input = fixture(); input.statements = []; input.selections = [];
    const result = await reviewBoundStatements(input);
    expect(result.reviews).toEqual([]); expect(result.audit.complete).toBe(true); expect(model.json).not.toHaveBeenCalled();
  });
  it("bounds one batch without silently truncating a seventh statement", async () => {
    const input = fixture(); input.statements = Array.from({ length: 7 }, (_, i) => ({ ...structuredClone(input.statements[0]), id: `statement-${i}` }));
    await expect(reviewBoundStatements(input)).rejects.toThrow("BOUND_REVIEW_UNREGISTERED_INPUT"); expect(model.json).not.toHaveBeenCalled();
  });
  it("rejects an oversized source context instead of discarding hidden material", async () => {
    const input = fixture(); input.selections[0].context.before = "x".repeat(512 * 1024); input.statements[0].bindings = structuredClone(input.selections);
    await expect(reviewBoundStatements(input)).rejects.toThrow("BOUND_REVIEW_BATCH_PAYLOAD_LIMIT"); expect(model.json).not.toHaveBeenCalled();
  });
});

describe("complete statement review and immutable quote-local anchors", () => {
  it.each([false, true])("requires every chosen binding to be actually anchored; all used=%s", async allUsed => {
    const input = fixture(), other = structuredClone(input.selections[0]); other.ref = "h0_ctx_1"; other.evidenceId = "original-1"; other.sourceRef = "source-1"; other.source.independentKey = "original-1";
    input.selections.push(other); input.statements[0].selectionRefs.push(other.ref); input.statements[0].bindings.push(structuredClone(other));
    const original = structuredClone(input);
    if (allUsed) respond((value, payload) => { value.checks[0].assertions[0].quoteSnippets = payload.units[0].originals.map(o => ({ selectionRef: o.selectionRef, text: o.exactQuote })); });
    const result = await reviewBoundStatements(input);
    expect(result.audit.complete).toBe(true); expect(result.reviews[0].status).toBe(allUsed ? "pass" : "needs_revision"); expect(input).toEqual(original);
    expect(() => assertBoundStatementReview(input.statements[0], result.reviews[0])).not.toThrow();
    if (!allUsed) expect(() => assertBoundStatementReview(input.statements[0], { ...result.reviews[0], status: "pass" })).toThrow("BOUND_REVIEW_STALE_OR_INVALID");
  });
  it.each(["missing_unit", "duplicate_unit", "unknown_unit", "statement_hash", "bindings_hash", "missing_fragment", "changed_fragment", "missing_anchor", "space_anchor", "outside_quote", "other_selection", "extra_field"])("withholds the entire invalid batch: %s", async mode => {
    const input = fixture(); input.statements.push({ ...structuredClone(input.statements[0]), id: "statement-1" });
    respond(value => {
      const check = value.checks[0], assertion = check.assertions[0];
      if (mode === "missing_unit") value.checks.pop();
      if (mode === "duplicate_unit") value.checks[1] = structuredClone(check);
      if (mode === "unknown_unit") check.statementId = "invented";
      if (mode === "statement_hash") check.statementSha256 = "0".repeat(64);
      if (mode === "bindings_hash") check.bindingsSha256 = "0".repeat(64);
      if (mode === "missing_fragment") assertion.fragment = "The supplier";
      if (mode === "changed_fragment") assertion.fragment = "The supplier has verified users.";
      if (mode === "missing_anchor") assertion.quoteSnippets = [];
      if (mode === "space_anchor") assertion.quoteSnippets[0].text = " ";
      if (mode === "outside_quote") assertion.quoteSnippets[0].text = "ORIENTATION_BEFORE_NOT_PROOF";
      if (mode === "other_selection") assertion.quoteSnippets[0].selectionRef = "other-unit-only";
      if (mode === "extra_field") Object.assign(check, { correctedStatement: "Replacement is forbidden" });
    });
    const before = structuredClone(input), result = await reviewBoundStatements(input);
    expect(result.reviews.map(r => r.status)).toEqual(["failed", "failed"]); expect(result.audit.complete).toBe(false); expect(result.audit.reviewedStatementIds).toEqual([]);
    expect(result.audit.error?.code).toBe("invalid_review_response"); expect(input).toEqual(before); expect(model.json).toHaveBeenCalledTimes(1);
  });
  it.each(["and", "not", "."])("does not skip conjunctions, negatives or punctuation: %s", async token => {
    const input = fixture(); input.statements[0].text = `First ${token} second`;
    respond(value => { const a = value.checks[0].assertions[0]; value.checks[0].assertions = [{ ...a, fragment: "First" }, { ...a, fragment: "second" }]; });
    const result = await reviewBoundStatements(input); expect(result.reviews[0].status).toBe("failed");
  });
  it("accepts exact ordered clauses with whitespace-only gaps, including Chinese", async () => {
    const input = fixture(); input.statements[0].text = "供应方宣称有提醒。 尚未验证实际需求。";
    respond(value => { const a = value.checks[0].assertions[0]; value.checks[0].assertions = [{ ...a, fragment: "供应方宣称有提醒。" }, { ...a, fragment: "尚未验证实际需求。" }]; });
    const result = await reviewBoundStatements(input); expect(result.reviews[0].status).toBe("pass");
    // The model response is synthetic; this assertion tests coverage, not meaning.
  });
  it("orders persisted checks by server statement order, not model order", async () => {
    const input = fixture(); input.statements.push({ ...structuredClone(input.statements[0]), id: "statement-1" });
    respond(value => { value.checks.reverse(); });
    const result = await reviewBoundStatements(input); expect(result.reviews.map(r => r.statementId)).toEqual(["statement-0", "statement-1"]);
  });
  it.each(["text", "quote", "role", "market", "reviewIdentity"])("rejects a cached pass after identity changes: %s", async mode => {
    const input = fixture(), result = await reviewBoundStatements(input), statement = input.statements[0];
    if (mode === "text") statement.text += " changed";
    if (mode === "quote") { statement.bindings[0].quote += " changed"; statement.bindings[0].quoteSha256 = boundTextHash(statement.bindings[0].quote); }
    if (mode === "role") statement.role = "support";
    if (mode === "market") statement.market = { language: "zh" };
    if (mode === "reviewIdentity") statement.bindings[0].reviewIdentity = "different-prior-review";
    expect(() => assertBoundStatementReview(statement, result.reviews[0])).toThrow();
  });
  it("does not accept an identity-only pass without the actual checked assertions", () => {
    const statement = fixture().statements[0], forged = { ...boundStatementReviewIdentity(statement), protocol: BOUND_STATEMENT_REVIEW_PROTOCOL, status: "pass", reason: "fake", limitations: [] } as BoundStatementReview;
    expect(() => assertBoundStatementReview(statement, forged)).toThrow("BOUND_REVIEW_STALE_OR_INVALID");
  });
});

describe("semantic outcomes remain distinct and never rewrite originals", () => {
  it.each(["unsupported", "uncertain"])("persists %s rather than silently dropping the statement", async assessment => {
    const input = fixture(), original = structuredClone(input.statements);
    respond(value => { value.checks[0].assertions[0].assessment = assessment; value.checks[0].assertions[0].quoteSnippets = []; });
    const result = await reviewBoundStatements(input);
    expect(result.reviews[0].status).toBe(assessment === "unsupported" ? "needs_revision" : "uncertain"); expect(result.audit.complete).toBe(true); expect(input.statements).toEqual(original);
    expect(() => assertBoundStatementReview(input.statements[0], result.reviews[0])).not.toThrow();
  });
  it.each(["actor", "market", "role", "modality"] as const)("rejects %s promotion despite literal snippets", async field => {
    respond(value => { value.checks[0].applicability[field] = "violated"; });
    expect((await reviewBoundStatements(fixture())).reviews[0].status).toBe("needs_revision");
  });
  it.each(["omitted", "uncertain"])("keeps decisive counterevidence %s in the result", async state => {
    const input = fixture(), opposition = structuredClone(input.selections[0]); opposition.ref = "h0_opp_0"; opposition.role = "oppose"; opposition.quote = "An actual vendor says alerts never matched their workflow."; opposition.quoteSha256 = boundTextHash(opposition.quote);
    input.selections.push(opposition); input.counterevidence.push(opposition);
    respond(value => { value.checks[0].applicability.counterevidence = state; });
    const result = await reviewBoundStatements(input); expect(result.reviews[0].status).toBe(state === "omitted" ? "needs_revision" : "uncertain");
    expect(model.json.mock.calls[0][3].counterevidence).toHaveLength(1);
  });
  it("rejects compound statements instead of certifying only the supported half", async () => {
    respond(value => { value.checks[0].atomic = false; }); expect((await reviewBoundStatements(fixture())).reviews[0].status).toBe("needs_revision");
  });
  it("does not turn missing audience into proof of match", async () => {
    respond(value => { value.checks[0].applicability.audienceFit = "uncertain"; }); expect((await reviewBoundStatements(fixture())).reviews[0].status).toBe("uncertain");
  });
  it("keeps exact context facts separate from direct factual support", async () => {
    const input = fixture(); input.selections[0].role = "support"; input.statements[0].bindings[0].role = "support"; input.statements[0].role = "support";
    expect((await reviewBoundStatements(input)).reviews[0].status).toBe("needs_revision");
  });
  it("does not waive factual-role audience matching with not_required", async () => {
    const input = fixture(); input.selections[0].role = "support"; input.statements[0].bindings[0].role = "support"; input.statements[0].role = "support";
    respond(value => { value.checks[0].applicability.hypothesisFit = "direct"; });
    expect((await reviewBoundStatements(input)).reviews[0].status).toBe("needs_revision");
    respond(value => { value.checks[0].applicability.hypothesisFit = "direct"; value.checks[0].applicability.audienceFit = "match"; });
    expect((await reviewBoundStatements(input)).reviews[0].status).toBe("pass");
  });
  it.each(["support", "oppose"] as const)("keeps the legacy %s audience rule immutable for archived supplier-capability reviews", async role => {
    const input = fixture();
    input.hypothesis.requiresDirectFeedback = false;
    input.selections[0].role = role; input.statements[0].bindings[0].role = role; input.statements[0].role = role;
    respond(value => { value.checks[0].applicability.hypothesisFit = "direct"; value.checks[0].applicability.audienceFit = "not_required"; });
    const result = await reviewBoundStatements(input);
    // This is an explicit synthetic semantic verdict, not a real-model success.
    // A supplier's attributed claim can answer a claimed-capability question;
    // it still cannot establish user behavior, real performance or payment.
    // This fixture remains legacy-v1: an archived rejection is never promoted.
    expect(result.reviews[0].status).toBe("needs_revision");
    expect(input.statements[0].text).toBe("The supplier claims inventory alerts.");
  });
});

describe("bounded failure handling and control-plane safety", () => {
  it.each(["INVALID_MODEL_OUTPUT", "MODEL_OUTPUT_TRUNCATED"])("records a terminal %s without an extra model call", async code => {
    model.json.mockRejectedValue(new ResearchModelError("PRIVATE_PROVIDER_ERROR_OR_KEY", code));
    const input = fixture(), result = await reviewBoundStatements(input);
    expect(result.reviews[0].status).toBe("failed"); expect(result.audit.complete).toBe(false); expect(JSON.stringify(result)).not.toContain("PRIVATE_PROVIDER_ERROR_OR_KEY");
    expect(model.json).toHaveBeenCalledTimes(1); expect(() => assertBoundStatementReview(input.statements[0], result.reviews[0])).not.toThrow();
  });
  it.each([new APIConnectionError({ message: "PRIVATE transport body" }), APIError.generate(403, { message: "PRIVATE denial" }, "PRIVATE denial", new Headers()), new ResearchModelError("No key", "MODEL_NOT_CONFIGURED"), new ResearchModelError("Provider refusal", "MODEL_CONTENT_FILTERED"), new Error("LEASE_EXPIRED"), new Error("OWNER_REVOKED"), new APIUserAbortError(), new Error("unexpected programming defect")])("propagates transport/config/control/unknown exceptions rather than disguising them as content failure", async error => {
    model.json.mockRejectedValue(error); await expect(reviewBoundStatements(fixture())).rejects.toBe(error); expect(model.json).toHaveBeenCalledTimes(1);
  });
  it("passes the strict response schema to the existing bounded model runner", async () => {
    await reviewBoundStatements(fixture()); const [, purpose, , payload, schema] = model.json.mock.calls[0];
    expect(purpose).toBe("research_v3_bound_statement_review"); const bad = answer(payload); bad.checks[0].bindingsSha256 = "0".repeat(64);
    expect(schema.safeParse(bad).success).toBe(false); expect(model.json.mock.calls[0]).toHaveLength(5);
  });
});
