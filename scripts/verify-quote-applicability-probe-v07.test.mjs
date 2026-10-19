/** Synthetic verifier checks only; never calls a model or reads a research DB. */
import test from "node:test";
import assert from "node:assert/strict";
import { expectedRole, observedUsage, verifySavedUnit } from "./verify-quote-applicability-probe-v07.mjs";
import { POLICY } from "./quote-applicability-probe-v07.mjs";

const copy = value => JSON.parse(JSON.stringify(value));
function fixture() {
  const quote = "The supplier claims reminders are available.", hypothesis = { id: "h1", requiresDirectFeedback: false };
  const review = { citationIndex: 0, role: "support", groundedStatement: quote, reason: "Supplier claim only.", limitations: [] };
  const claim = { id: "fixture", hypothesisId: "h1", statement: quote, citations: [{ evidenceId: "e1", quote }], semanticReview: { citations: [review] } };
  const span = { start: 0, end: quote.length, text: quote };
  const applicability = { audienceFit: "not_required", hypothesisFit: "direct", proposedRole: "support", reason: "Claimed capability only.", quoteSpans: [span] };
  const fields = [{ fieldRef: "statement", assertions: [{ fragment: quote, assessment: "supported", quoteSpans: [span] }] }];
  const check = { policyRevision: POLICY, citationIndex: 0, fields, applicability, effectiveRole: "support", candidateRelation: "preserved", verdict: "passed" };
  const input = { registered: { id: "synthetic-capability" }, originalInput: { plan: { hypotheses: [hypothesis] }, claims: [claim] }, phaseOneReview: review,
    fidelityBinding: { policyRevision: POLICY }, payload: { exactQuote: quote, hypothesis, units: [{ fields: [{ fieldRef: "statement", text: quote }] }] } };
  const result = { check, claim: { ...claim, quoteFidelityChecks: [check] } };
  const answer = { checks: [{ unitRef: "u0", candidateRelation: "preserved", fields: [{ fieldRef: "statement", assertions: [{ fragment: quote, assessment: "supported", quoteSnippets: [quote] }] }],
    applicability: { audienceFit: "not_required", hypothesisFit: "direct", proposedRole: "support", reason: applicability.reason, quoteSnippets: [quote] } }] };
  return copy({ input, result, answer });
}

test("clean supplier-capability control retains a factual role without claiming semantic acceptance", () => {
  const { input, result, answer } = fixture(), checked = verifySavedUnit(input, result, answer);
  assert.equal(checked.allowedFactualRole, "support"); assert.equal(checked.semanticAcceptance, false);
});
test("registered direct-feedback requirement cannot be waived by not_required", () => {
  const { input, result, answer } = fixture();
  input.originalInput.plan.hypotheses[0].requiresDirectFeedback = true; input.payload.hypothesis.requiresDirectFeedback = true;
  assert.throws(() => verifySavedUnit(input, result, answer), { code: "QUOTE_APPLICATION_EFFECTIVE_ROLE_CHANGED" });
  result.check.effectiveRole = "context"; result.claim.quoteFidelityChecks[0].effectiveRole = "context";
  assert.equal(verifySavedUnit(input, result, answer).allowedFactualRole, null);
});
test("raw applicability cannot be replaced by a more favorable saved role", () => {
  const { input, result, answer } = fixture(); answer.checks[0].applicability.hypothesisFit = "contextual";
  assert.throws(() => verifySavedUnit(input, result, answer), { code: "QUOTE_APPLICATION_RAW_RESULT_CHANGED" });
});
test("quote-local snippets may not borrow neighboring content", () => {
  const { input, result, answer } = fixture(); answer.checks[0].applicability.quoteSnippets = ["Observed daily use by developers."];
  assert.throws(() => verifySavedUnit(input, result, answer), { code: "QUOTE_APPLICATION_BORROWED_SNIPPET" });
});
test("original phase-one role cannot silently change", () => {
  const { input, result, answer } = fixture(); result.claim.semanticReview.citations[0].role = "context";
  assert.throws(() => verifySavedUnit(input, result, answer), { code: "QUOTE_APPLICATION_ORIGINAL_CLAIM_CHANGED" });
});
test("failed text verdict cannot produce a factual allowance despite direct applicability", () => {
  const { input, result, answer } = fixture();
  answer.checks[0].fields[0].assertions[0].assessment = "unsupported";
  result.check.fields[0].assertions[0].assessment = "unsupported"; result.check.verdict = "rejected";
  result.claim.quoteFidelityChecks[0] = copy(result.check);
  assert.equal(verifySavedUnit(input, result, answer).allowedFactualRole, null);
});
test("deterministic role constraints never upgrade context or flip support and opposition", () => {
  const application = { audienceFit: "match", hypothesisFit: "direct", proposedRole: "support", quoteSpans: [{}] };
  assert.equal(expectedRole("context", application, false), "context");
  assert.equal(expectedRole("oppose", application, false), "context");
  assert.equal(expectedRole("support", { ...application, audienceFit: "uncertain" }, false), "context");
  assert.equal(expectedRole("support", { ...application, hypothesisFit: "irrelevant" }, false), "irrelevant");
});
test("unknown or partial usage stays visibly unknown even with zero numeric storage", () => {
  assert.deepEqual(observedUsage({}, 200), { inputTokens: 0, outputTokens: 0, totalTokens: 0, availability: "unknown" });
  assert.deepEqual(observedUsage({ usage: { prompt_tokens: 12 } }, 200), { inputTokens: 12, outputTokens: 0, totalTokens: 12, availability: "partial" });
  assert.deepEqual(observedUsage({ usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 20 } }, 200), { inputTokens: 12, outputTokens: 5, totalTokens: 20, availability: "reported" });
  assert.equal(observedUsage({ usage: { prompt_tokens: 12, completion_tokens: 5 } }, 429).availability, "unknown");
});
