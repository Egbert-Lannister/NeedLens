/** Independent synthetic contracts. No original DBs, real models or semantic acceptance. */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan } from "../src/lib/research/types";
import type { ResearchClaim } from "../src/lib/research/v3/types";
const transport = vi.hoisted(() => ({request: vi.fn(), usage: vi.fn()}));
vi.mock("@/lib/ai/provider", () => ({getAiClient: async () => ({client: {chat: {completions: {create: transport.request}}}, model: "synthetic", label: "synthetic"})}));
vi.mock("@/lib/db", () => ({prisma: {researchUsage: {create: transport.usage}}}));
import { withResearchUsage } from "../src/lib/research/model";
import { evaluateResearch, EVALUATION_INPUT_POLICY } from "../src/lib/research/v3/evaluation";
import { fixtureReviewedClaims, fixtureFidelityClaims } from "../src/lib/research/v3/semantic-review.fixtures";
import { semanticReviewUnits, reviewedFactualClaims, semanticReviewSummary } from "../src/lib/research/v3/semantic-review";
import { currentQuoteFidelity, constrainedQuoteRole, effectiveQuoteReview } from "../src/lib/research/v3/quote-fidelity-policy";
import { factInformationUnits } from "../src/lib/research/v3/claims";

beforeAll(() => vi.stubGlobal("fetch", () => {throw Error("INDEPENDENT_OFFLINE_NETWORK_FORBIDDEN");}));
afterAll(() => vi.unstubAllGlobals());
type Context = {activeHypothesisRefs: string[]; findingGroups: Record<string, {selections: Array<{ref: string; role: string; quoteRef: string}>}>; goal: {markets: Array<{ref: string}>}; allowedRefsByMarket: Record<string, string[]>; frozenFindings: Array<{hypothesisRef: string}>};
function answer(context: Context) {
  return {findings: Object.fromEntries(context.activeHypothesisRefs.map(h => [h, {status: "supported", selectionRefs: context.findingGroups[h].selections.map(s => s.ref), rationale: "Synthetic favorable output used to challenge deterministic constraints.", gaps: []}])), sufficiency: "sufficient", opportunity: "promising", summary: "Synthetic favorable output, not a real judgment.", markets: context.goal.markets.map(m => ({marketRef: m.ref, summary: "Synthetic market description.", refs: context.allowedRefsByMarket[m.ref]})), conflicts: [], unknowns: [], nextActions: [], needsUserEvidence: false, needsPublicEvidence: false, gapUpdates: [], paymentRefs: [], oppositionDismissals: []};
}
beforeEach(() => {
  transport.request.mockReset(); transport.usage.mockReset().mockResolvedValue({});
  transport.request.mockImplementation(async (request: {messages: Array<{content: string}>}) => {
    const context = JSON.parse(request.messages[1].content);
    return {choices: [{finish_reason: "stop", message: {content: JSON.stringify(context.mode ? {action: "decline"} : answer(context))}}], usage: {prompt_tokens: 1, completion_tokens: 1, total_tokens: 2}};
  });
});
function fixture(required = false, stance: ResearchClaim["stance"] = "support") {
  const plan: ResearchPlan = {objective: "Synthetic product demand check", targetUsers: "Synthetic independent developers", hypotheses: [{id: "alpha", question: "Did independent developers actually adopt a successful alternative?", importance: "core", requiresDirectFeedback: required}, {id: "beta", question: "Synthetic second question?", importance: "core", requiresDirectFeedback: false}], markets: [{language: "en", priority: 1}], sourceIds: ["github"], tasks: [], assumptions: []};
  const evidence: EvidenceRecord[] = ["one", "two"].map(id => ({id, sourceId: "github", url: `https://example.invalid/synthetic/${id}`, text: `Synthetic vendor ${id} advertises an offline API client.`, kind: "discussion", language: "en", hypothesisIds: ["alpha"], method: "synthetic_fixture", completeness: "full", retrievedAt: "2026-10-04", independentKey: id, contentHash: id}));
  const claims: ResearchClaim[] = evidence.map(e => ({id: `claim-${e.id}`, hypothesisId: "alpha", language: "en", semanticKey: e.id, statement: `Synthetic candidate ${e.id}`, stance, citations: [{evidenceId: e.id, quote: e.text}], evidenceIds: [e.id], independentKeys: [e.independentKey], limitations: [], relation: "new"}));
  return {userId: "synthetic-owner", plan, evidence, claims: fixtureReviewedClaims({plan, evidence, claims})};
}
function changeApplication(source: ReturnType<typeof fixture>, patch: Record<string, string>) {
  for (const claim of source.claims) {
    const check = claim.quoteFidelityChecks![0];
    Object.assign(check.applicability!, patch);
    check.effectiveRole = constrainedQuoteRole(claim.semanticReview!.citations[0].role, check.applicability!, source.plan.hypotheses.find(h => h.id === claim.hypothesisId)!.requiresDirectFeedback);
  }
}
const run = (source: Parameters<typeof evaluateResearch>[0]) => withResearchUsage("synthetic-independent", 1, () => evaluateResearch(source));
const captured = () => JSON.parse(transport.request.mock.calls[0][0].messages[1].content) as Context;

it("an explicit direct-feedback hypothesis cannot use not_required to retain factual permission", async () => {
  const source = fixture(true); changeApplication(source, {audienceFit: "not_required", hypothesisFit: "direct", proposedRole: "support"});
  expect(semanticReviewUnits(source).every(unit => currentQuoteFidelity(unit)?.verdict === "passed" && effectiveQuoteReview(unit)?.role === "context")).toBe(true);
  expect(reviewedFactualClaims(source)).toEqual([]);
  const result = await run(source);
  expect(captured().findingGroups.h0.selections.every(s => s.role !== "support")).toBe(true);
  expect(result.evaluation.hypotheses.find(h => h.hypothesisId === "alpha")!.status).toBe("insufficient");
});

it.each(["mismatch", "uncertain"])("population %s is contextual in evidence gain and evaluator choices", async audienceFit => {
  const source = fixture(); changeApplication(source, {audienceFit, hypothesisFit: "direct", proposedRole: "support"});
  const before = JSON.stringify(source), result = await run(source);
  expect(factInformationUnits(reviewedFactualClaims(source), source.evidence)).toEqual([]);
  expect(captured().findingGroups.h0.selections.map(s => s.role)).toEqual(["context", "context"]);
  expect(result.evaluation.hypotheses.find(h => h.hypothesisId === "alpha")!.status).toBe("insufficient");
  expect(JSON.stringify(source)).toBe(before);
});

it.each(["context", "irrelevant"])("downgraded original opposition to %s cannot improve the judgment", async proposedRole => {
  const source = fixture(false, "oppose"); changeApplication(source, {audienceFit: "uncertain", hypothesisFit: proposedRole === "irrelevant" ? "irrelevant" : "contextual", proposedRole});
  const result = await run(source);
  expect(result.evaluation.opportunity).toBe("uncertain");
  expect(result.evaluation.sufficiency).not.toBe("sufficient");
  expect(result.evaluation.hypotheses.find(h => h.hypothesisId === "alpha")!.status).toBe("insufficient");
  expect(result.evaluation.unknowns.some(text => /Potential counterevidence was withheld/.test(text))).toBe(true);
  expect(reviewedFactualClaims(source)).toEqual([]);
});

it("phase-one discovered opposition remains guarded even when the original candidate was context", async () => {
  const source = fixture(false, "context");
  for (const claim of source.claims) {claim.semanticReview!.citations[0].role = "oppose"; claim.semanticReview!.citations[0].grounding = "explicit";}
  source.claims = fixtureFidelityClaims(source);
  changeApplication(source, {audienceFit: "uncertain", hypothesisFit: "contextual", proposedRole: "context"});
  const result = await run(source);
  expect(result.evaluation.opportunity).toBe("uncertain"); expect(result.evaluation.unknowns.some(text => text.startsWith("Potential counterevidence was withheld"))).toBe(true);
});

it("a newly downgraded factual role reopens a previously frozen finding even outside correction dirty scope", async () => {
  const source = fixture(), beforeReview = semanticReviewSummary(source);
  const previous: ResearchEvaluation = {evaluationInputPolicy: EVALUATION_INPUT_POLICY, hypotheses: [{hypothesisId: "alpha", status: "supported", supportingEvidenceIds: source.evidence.map(e => e.id), opposingEvidenceIds: [], citations: source.claims.flatMap(c => c.citations), rationale: "Synthetic prior favorable finding.", gaps: []}], sufficiency: "sufficient", opportunity: "promising", summary: "Synthetic prior.", marketFindings: [], unknowns: [], conflicts: [], nextActions: [], needsUserEvidence: false, suggestedTasks: [], semanticReviewSummary: beforeReview};
  const archived = JSON.stringify({previous, claims: source.claims});
  changeApplication(source, {audienceFit: "uncertain", hypothesisFit: "contextual", proposedRole: "context"});
  const result = await run({...source, previous, dirtyHypothesisIds: ["beta"]});
  expect(captured().frozenFindings).toEqual([]); expect(captured().activeHypothesisRefs).toEqual(["h0", "h1"]);
  expect(result.evaluation.hypotheses.find(h => h.hypothesisId === "alpha")!.status).toBe("insufficient");
  expect(JSON.stringify(previous)).toBe(JSON.stringify(JSON.parse(archived).previous));
});

it("an obsolete policy record stays present but does not authorize the new policy", () => {
  const source = fixture(); for (const claim of source.claims) claim.quoteFidelityChecks![0].policyRevision = "retired-policy";
  const before = JSON.stringify(source);
  expect(semanticReviewUnits(source).every(unit => currentQuoteFidelity(unit) === undefined && effectiveQuoteReview(unit) === undefined)).toBe(true);
  expect(reviewedFactualClaims(source)).toEqual([]); expect(JSON.stringify(source)).toBe(before);
});
