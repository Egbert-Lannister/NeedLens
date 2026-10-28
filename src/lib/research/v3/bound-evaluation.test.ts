/** Offline contract tests: synthetic review fixtures, never real acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan } from "../types";
import { ResearchModelError, type ResearchModelDiagnostics } from "../model";
import type { ResearchClaim } from "./types";
import { fixtureFidelityClaims, fixtureReviewedClaims } from "./semantic-review.fixtures";
import { assertBoundEvaluation, nextBoundEvaluation, prepareBoundEvaluation } from "./bound-evaluation";
import { boundHash } from "./bound-evaluation-identity";
import { BOUND_QUALIFICATION_DRAFT_POLICY, BOUND_STATEMENT_SEMANTIC_POLICY, type BoundEvaluationInput, type BoundResearchEvaluation, type BoundSelection } from "./bound-evaluation-types";
import { recordQuoteFidelityBatchFailure } from "./quote-fidelity-failure";
import { semanticReviewUnits } from "./semantic-review";
import { validateTechnicalFailureArtifact } from "./artifacts";
import { PROPOSITION_AUDIENCE_ROLE_POLICY } from "./audience-policy";
import { RESEARCH_TEXT_POLICY } from "../text-contract";
import { ISOLATED_REVIEW_FAILURE_POLICY } from "./semantic-review-failure";

const transport = vi.hoisted(() => ({ call: vi.fn(), usage: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: async () => ({ client: { chat: { completions: { create: transport.call } } }, model: "synthetic-offline", label: "synthetic-offline" }) }));
vi.mock("@/lib/db", () => ({ prisma: { researchUsage: { create: transport.usage } } }));

function fixture(count = 2): BoundEvaluationInput {
  const plan: ResearchPlan = { objective: "Understand vendor workflows", targetUsers: "Weekend vendors", hypotheses: [{ id: "h-real", question: "Do vendors experience recurring stock workflow friction?", importance: "core", requiresDirectFeedback: false }], markets: [{ language: "en", priority: 1 }, { language: "zh", priority: 1 }], sourceIds: ["web"], tasks: [], assumptions: [] };
  const evidence: EvidenceRecord[] = Array.from({ length: count }, (_, i) => ({ id: `e${i}`, sourceId: "web", url: `https://example.invalid/${i}`, text: `Vendor ${i} reports a bounded workflow observation.`, kind: "discussion", language: i % 2 ? "zh" : "en", retrievedAt: "2026-10-15T00:00:00.000Z", method: "synthetic-fixture", completeness: "full", independentKey: `independent-${i}`, contentHash: `content-${i}`, hypothesisIds: ["h-real"] }));
  const claims: ResearchClaim[] = evidence.map(e => ({ hypothesisId: "h-real", language: e.language as "en" | "zh", semanticKey: e.id, statement: e.text, stance: "support", citations: [{ evidenceId: e.id, quote: e.text }], evidenceIds: [e.id], independentKeys: [e.independentKey], limitations: [], relation: "new" }));
  return { userId: "offline-user", reviewScope: { runId: "offline-run", revision: 1 }, plan, evidence, claims: fixtureReviewedClaims({ plan, evidence, claims }), sourceStatuses: [{ sourceId: "web", status: "available", message: "Fixture, not live source readiness" }] };
}
const response = (value: unknown) => ({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } });
/** Test transport projection; branches intentionally receive different shapes. */
type FixturePayload = { selections: BoundSelection[]; originalInput: FixturePayload; market: { language: string }; proposed: unknown;
  units: Array<{ statementRef?: string; fragments?: Array<{ fragmentRef: string }>; statementId: string; statementSha256: string; bindingsSha256: string; exactStatement: string; role: string; originals: Array<{ selectionRef: string; exactQuote: string; quotes?: Array<{ quoteRef: string }> }> }>;
  gaps: Array<{ gapId: string; kind: string }>; statements: Array<{ id: string }>; allowed: { sufficiency: string[]; opportunity: string[] } };
function valid(payload: FixturePayload): unknown {
  if (payload.selections) return { statements: payload.selections.map(s => ({ kind: "fact", role: s.role, text: s.quote, selectionRefs: [s.ref] })) };
  if (payload.units?.[0]?.statementRef) return { checks: payload.units.map(u => ({ statementRef: u.statementRef, atomic: true,
    assertions: u.fragments!.map(f => ({ fragmentRef: f.fragmentRef, assessment: "supported", quoteRefs: u.originals.flatMap(o => o.quotes!.map(q => q.quoteRef)) })),
    applicability: { hypothesisFit: u.role === "context" ? "contextual" : "direct", audienceFit: "match", actor: "preserved", market: "preserved", role: "preserved", modality: "preserved", counterevidence: "addressed" }, reason: "Synthetic engineering review only", limitations: [] })) };
  if (payload.units) return { checks: payload.units.map(u => ({ statementId: u.statementId, statementSha256: u.statementSha256, bindingsSha256: u.bindingsSha256, atomic: true,
    assertions: [{ fragment: u.exactStatement, assessment: "supported", quoteSnippets: [{ selectionRef: u.originals[0].selectionRef, text: u.originals[0].exactQuote }] }],
    applicability: { hypothesisFit: u.role === "context" ? "contextual" : "direct", audienceFit: "match", actor: "preserved", market: "preserved", role: "preserved", modality: "preserved", counterevidence: "addressed" }, reason: "Synthetic engineering review only", limitations: [] })) };
  if (payload.proposed) return { hypothesisResolved: false, gaps: payload.gaps.map(g => ({ gapId: g.gapId, resolved: false })) };
  if (payload.gaps && payload.statements) return { status: "insufficient", statementIds: payload.statements.map(s => s.id), gaps: payload.gaps.map(g => ({ gapId: g.gapId, status: g.kind === "payment_behavior" ? "user_required" : "open", statementIds: [] })) };
  if (payload.allowed) return { sufficiency: payload.allowed.sufficiency[0], opportunity: payload.allowed.opportunity[0], statementIds: payload.statements.map(s => s.id) };
  throw Error("Unexpected fixture request");
}
function install(handler: (payload: FixturePayload, request: unknown) => unknown = valid) {
  transport.call.mockImplementation(async (request: { messages: Array<{ content: string }> }) => response(handler(JSON.parse(request.messages[1].content) as FixturePayload, request)));
}
async function finish(input: BoundEvaluationInput, initial = prepareBoundEvaluation(input)) {
  let work = initial;
  for (let i = 0; i < 100; i++) {
    const previous = JSON.stringify(work), calls = transport.call.mock.calls.length;
    const result = await nextBoundEvaluation(input, work);
    expect(JSON.stringify(work)).toBe(previous);
    expect(transport.call.mock.calls.length - calls).toBeLessThanOrEqual(2);
    work = JSON.parse(JSON.stringify(result.work));
    if (result.evaluation || work.status === "blocked") return { ...result, work };
  }
  throw Error("Fixture exceeded logical tasks");
}
beforeEach(() => { transport.call.mockReset(); transport.usage.mockReset(); install(); });

describe("bound evaluation durable protocol", () => {
  it("uses choice drafts only for marked work and stores exact canonical IDs plus the raw choice audit",async()=>{
    const input=fixture(1);input.statementSemanticPolicy=BOUND_STATEMENT_SEMANTIC_POLICY;input.qualificationDraftPolicy=BOUND_QUALIFICATION_DRAFT_POLICY;
    transport.call.mockImplementation(async request=>{
      const p=JSON.parse(request.messages[1].content);
      expect(p.qualificationDraftPolicy).toBe(BOUND_QUALIFICATION_DRAFT_POLICY);
      expect(p.qualificationRegistry).toBeUndefined();
      expect(p.optionalQualificationCatalog).toHaveLength(2);
      expect(request.messages[0].content).toContain('text,selectionRefs:[],optionalQualifications:[{selectionRef,code}]}]}');
      expect(request.messages[0].content).not.toContain("Return each statement with qualificationRefs");
      return response({statements:[{kind:"fact",role:p.selections[0].role,text:p.selections[0].quote,selectionRefs:[p.selections[0].ref],optionalQualifications:[{selectionRef:p.selections[0].ref,code:"quote_lacks_payment_observation"}]}]});
    });
    const before=prepareBoundEvaluation(input),result=await nextBoundEvaluation(input,before);
    expect(before.statements).toEqual([]);
    const statement=result.work.statements[0],audit=result.work.draftAudits[0];
    expect(statement.qualifications?.[0].ref).toMatch(/^l-[a-f0-9]{20}$/);
    expect(audit.qualificationMapping).toEqual([{statementIndex:0,choiceIndex:0,selectionRef:statement.selectionRefs[0],code:"quote_lacks_payment_observation",qualificationRef:statement.qualifications![0].ref}]);
    expect(audit.response).toMatchObject({statements:[{optionalQualifications:[{code:"quote_lacks_payment_observation"}]}]});
    expect(statement).not.toHaveProperty("optionalQualifications");
    expect(audit.validationTrace?.repairPolicy).toBe("bound-qualification-choice-v1");
  });
  it("preserves old no-marker draft requests and rejects reinterpreting their checkpoint under the new policy",async()=>{
    const input=fixture(1);input.statementSemanticPolicy=BOUND_STATEMENT_SEMANTIC_POLICY;
    transport.call.mockImplementation(async request=>{
      const p=JSON.parse(request.messages[1].content);
      expect(p.qualificationDraftPolicy).toBeUndefined();expect(p.optionalQualificationCatalog).toBeUndefined();
      expect(p.qualificationRegistry).toHaveLength(2);
      return response({statements:[{kind:"fact",role:p.selections[0].role,text:p.selections[0].quote,selectionRefs:[p.selections[0].ref],qualificationRefs:[]}]});
    });
    const old=prepareBoundEvaluation(input),result=await nextBoundEvaluation(input,old);
    expect(result.work.statements).toHaveLength(1);
    expect(result.work.draftAudits[0]).not.toHaveProperty("qualificationMapping");
    expect(result.work.draftAudits[0]).not.toHaveProperty("validationTrace");
    await expect(nextBoundEvaluation({...input,qualificationDraftPolicy:BOUND_QUALIFICATION_DRAFT_POLICY},old)).rejects.toThrow("BOUND_EVALUATION_STALE_INPUT");
    expect(transport.call).toHaveBeenCalledTimes(1);
  });
  it("preserves a failed new-contract draft and pending work without creating accepted statements",async()=>{
    const input=fixture(1);input.statementSemanticPolicy=BOUND_STATEMENT_SEMANTIC_POLICY;input.qualificationDraftPolicy=BOUND_QUALIFICATION_DRAFT_POLICY;
    transport.call.mockImplementation(async request=>{
      const p=JSON.parse(request.messages[1].content);
      if(p.mode)return response({statements:[]}); // Whole-response regeneration is not a patch.
      return response({statements:[{kind:"fact",role:p.selections[0].role,text:p.selections[0].quote,selectionRefs:[p.selections[0].ref],optionalQualifications:[{selectionRef:p.selections[0].ref,code:"invalid"}]}]});
    });
    const initial=prepareBoundEvaluation(input),pending=initial.tasks.filter(t=>t.kind!=="draft").map(t=>t.id),result=await nextBoundEvaluation(input,initial);
    expect(result.work.status).toBe("blocked");expect(result.work.statements).toEqual([]);expect(result.work.draftAudits).toEqual([]);
    expect(result.work.tasks.filter(t=>t.status==="pending").map(t=>t.id)).toEqual(pending);
    expect(result.work.error?.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.call).toHaveBeenCalledTimes(2);
    const count=transport.call.mock.calls.length;await nextBoundEvaluation(input,result.work);expect(transport.call).toHaveBeenCalledTimes(count);
  });
  it("finishes other durable tasks after a definite bound-review failure without accepting or retrying its candidates",async()=>{
    const input=fixture(4);input.reviewFailurePolicy=ISOLATED_REVIEW_FAILURE_POLICY;
    let failedReplies=0;
    install(payload=>{const p=payload.originalInput||payload;if(p.units&&failedReplies<2){failedReplies++;return {checks:[]};}return valid(p);});
    const result=await finish(input);expect(result.work.status).toBe("completed");
    const failed=result.work.reviews.filter(r=>r.status==="failed");expect(failed.length).toBeGreaterThan(0);
    expect(failed.every(r=>r.technicalFailure?.attempts.length===2)).toBe(true);expect(failedReplies).toBe(2);
    expect(result.work.aggregate!.statementIds.some(id=>failed.some(r=>r.statementId===id))).toBe(false);
    expect(result.evaluation?.hypotheses[0].status).toBe("insufficient");expect(result.evaluation?.opportunity).toBe("uncertain");
    expect(result.evaluation?.unknowns.join(" ")).toContain("failed technically");
    assertBoundEvaluation(result.evaluation!,input.plan,input.evidence);
    const calls=transport.call.mock.calls.length;await nextBoundEvaluation(input,JSON.parse(JSON.stringify(result.work)));expect(transport.call).toHaveBeenCalledTimes(calls);
  });
  it("declares a 700 display target separately from the new 2048 resource cap only for marked work",async()=>{
    const input=fixture();input.textPolicy=RESEARCH_TEXT_POLICY;input.claims=fixtureReviewedClaims(input);
    await nextBoundEvaluation(input,prepareBoundEvaluation(input));
    const first=transport.call.mock.calls[0][0];
    expect(JSON.parse(first.messages[1].content).textContract).toMatchObject({policy:RESEARCH_TEXT_POLICY,targetCharacters:700,hardMaxCharacters:2048});
    expect(first.messages[0].content).toContain("not a data-validity maximum");
    transport.call.mockClear();const old=fixture();await nextBoundEvaluation(old,prepareBoundEvaluation(old));
    expect(JSON.parse(transport.call.mock.calls[0][0].messages[1].content).textContract).toBeUndefined();
    expect(transport.call.mock.calls[0][0].messages[0].content).not.toContain("not a data-validity maximum");
  });
  it("defaults only NEW work to locator-v2 while old explicit/no-marker work and seals remain v1", async () => {
    const old = fixture(); old.reviewProtocol = "legacy-v1";
    const checkpoint = prepareBoundEvaluation(old); expect(checkpoint.reviewProtocol).toBeUndefined();
    const result = await finish(old, checkpoint); expect(result.evaluation!.boundEvaluation.reviewProtocol).toBeUndefined();
    assertBoundEvaluation(result.evaluation!, old.plan, old.evidence);
    const implicit = { ...old }; delete implicit.reviewProtocol;
    await expect(nextBoundEvaluation(implicit, result.work)).resolves.toMatchObject({ work: { status: "completed" } });
    const current = prepareBoundEvaluation(implicit); expect(current.reviewProtocol).toBe("locator-v2");
    expect(current.inputFingerprint).not.toBe(checkpoint.inputFingerprint);
    await expect(nextBoundEvaluation({ ...implicit, reviewProtocol: "locator-v2" }, checkpoint)).rejects.toThrow("BOUND_EVALUATION_STALE_INPUT");
  });
  it("new bound evaluation retains legacy phase-one permissions without relabeling old claims", async () => {
    const input = fixture(), before = boundHash(input.claims), result = await finish(input);
    expect(result.work.reviewProtocol).toBe("locator-v2"); expect(result.work.selections).toHaveLength(2);
    expect(result.work.audiencePolicy).toBeUndefined(); expect(boundHash(input.claims)).toBe(before);
    expect(result.evaluation!.boundEvaluation.reviewProtocol).toBe("locator-v2");
    assertBoundEvaluation(result.evaluation!, input.plan, input.evidence);
  });
  it("new phase-one claim identities and locator review bind the same explicit policy in a fresh evaluation", async () => {
    const input = fixture(); input.audiencePolicy = PROPOSITION_AUDIENCE_ROLE_POLICY;
    input.claims = fixtureReviewedClaims(input);
    const result = await finish(input);
    expect(result.work.selections).toHaveLength(2); expect(result.work.audiencePolicy).toBe(PROPOSITION_AUDIENCE_ROLE_POLICY);
    expect(result.evaluation!.boundEvaluation).toMatchObject({ reviewProtocol: "locator-v2", audiencePolicy: PROPOSITION_AUDIENCE_ROLE_POLICY });
    assertBoundEvaluation(result.evaluation!, input.plan, input.evidence);
    const revoked = { ...input }; delete revoked.audiencePolicy;
    await expect(nextBoundEvaluation(revoked, result.work)).rejects.toThrow("BOUND_EVALUATION_STALE_INPUT");
  });
  it("prepares without a model or DB; all eligible originals are paged without a global cap", () => {
    const input = fixture(50), work = prepareBoundEvaluation(input);
    expect(work.selections).toHaveLength(50);
    expect(work.tasks.filter(t => t.kind === "draft")).toHaveLength(6);
    expect(work.tasks.filter(t => t.kind === "draft").flatMap(t => t.selectionRefs)).toHaveLength(50);
    expect(Math.max(...work.tasks.filter(t => t.kind === "draft").map(t => t.selectionRefs!.length))).toBe(12);
    expect(transport.call).not.toHaveBeenCalled(); expect(transport.usage).not.toHaveBeenCalled();
  });
  it("one advance does only one draft/review/aggregate task and resumes JSON-persisted work", async () => {
    const input = fixture(), work = prepareBoundEvaluation(input), a = await nextBoundEvaluation(input, work);
    expect(a.work.sequence).toBe(1); expect(a.work.stage).toBe("review"); expect(a.evaluation).toBeUndefined();
    expect(a.work.draftAudits).toHaveLength(1); expect(a.work.statements).toHaveLength(1); expect(transport.call).toHaveBeenCalledTimes(1);
    const result = await finish(input, JSON.parse(JSON.stringify(a.work)));
    expect(result.work.status).toBe("completed"); expect(result.evaluation?.boundEvaluation.protocol).toBe("bound-statements-v1");
    expect(result.evaluation?.hypotheses[0].status).toBe("insufficient");
    expect(result.evaluation?.opportunity).toBe("uncertain");
    expect(result.evaluation?.hypotheses[0].rationale).toContain("[evidence:e0]");
    expect(result.evaluation?.marketFindings[0].summary).not.toContain("[evidence:e1]");
    assertBoundEvaluation(result.evaluation!, input.plan, input.evidence);
    const calls = transport.call.mock.calls.length; await nextBoundEvaluation(input, result.work); expect(transport.call).toHaveBeenCalledTimes(calls);
    expect(transport.usage).not.toHaveBeenCalled();
  });
  it("rejects an R13-style unbound factual sentence; no unknown-text laundering", async () => {
    for (const candidate of [
      { statements: [{ kind: "fact", role: "support", text: "Product descriptions indicate barcode tools exist", selectionRefs: [] }] },
      { statements: [], unknowns: ["Unknown demand, but product descriptions show barcode tools exist"] },
      { statements: [{ kind: "unknown", role: "context", text: "Tools exist but demand is unknown", selectionRefs: [] }] },
    ]) {
      transport.call.mockReset(); install(() => candidate);
      const input = fixture(), result = await nextBoundEvaluation(input, prepareBoundEvaluation(input));
      expect(result.work.status).toBe("blocked"); expect(result.evaluation).toBeUndefined();
      const count = transport.call.mock.calls.length; await nextBoundEvaluation(input, result.work); expect(transport.call).toHaveBeenCalledTimes(count);
    }
  });
  it("rejects R12-style orphan/cross-market references instead of swapping them", async () => {
    const input = fixture(), work = prepareBoundEvaluation(input), foreign = work.scopes[1].selectionRefs[0];
    install(() => ({ statements: [{ kind: "fact", role: "support", text: "Workflow observation", selectionRefs: [foreign] }] }));
    const result = await nextBoundEvaluation(input, work); expect(result.work.status).toBe("blocked");
    expect(result.work.statements).toEqual([]); expect(result.work.selections).toEqual(work.selections);
  });
  it("rejects structure nesting and unregistered market-summary fields", async () => {
    install(() => ({ findings: { statements: [] }, markets: [{ refs: ["q41"], summary: "Free prose" }] }));
    const input = fixture(), result = await nextBoundEvaluation(input, prepareBoundEvaluation(input));
    expect(result.work.status).toBe("blocked"); expect(result.work.draftAudits).toEqual([]);
  });
  it("rejects context promotion, long strings, and citation-marker injection", async () => {
    for (const change of [ { role: "oppose" }, { text: "x".repeat(701) }, { text: "Marketing [evidence:e1]" } ]) {
      transport.call.mockReset(); install(payload => { const p = payload.originalInput || payload; return { statements: [{ kind: "fact", role: p.selections[0].role, text: p.selections[0].quote, selectionRefs: [p.selections[0].ref], ...change }] }; });
      const input = fixture(), result = await nextBoundEvaluation(input, prepareBoundEvaluation(input)); expect(result.work.status).toBe("blocked");
    }
  });
  it("invalidates cache for owner/revision/raw text/claim/review/correction/plan changes", async () => {
    const input = fixture(), work = prepareBoundEvaluation(input);
    const changes: ((v: BoundEvaluationInput) => void)[] = [
      v => { v.userId = "other-owner"; }, v => { v.reviewScope.revision++; }, v => { v.evidence[0].text += " edited"; },
      v => { v.claims[0].statement += " new"; }, v => { v.claims[0].semanticReview!.citations[0].reason += "changed"; },
      v => { v.corrections = [{ hypothesisId: "h-real", reason: "Interpretation wrong" }]; }, v => { v.plan.targetUsers = "Another audience"; },
    ];
    for (const change of changes) { const altered = structuredClone(input); change(altered); await expect(nextBoundEvaluation(altered, work)).rejects.toThrow("STALE_INPUT"); }
    expect(transport.call).not.toHaveBeenCalled();
  });
  it("detects checkpoint tampering and never treats hashes as reviewer acceptance", async () => {
    const input = fixture(), work = prepareBoundEvaluation(input); work.tasks[0].status = "completed";
    await expect(nextBoundEvaluation(input, work)).rejects.toThrow("CHECKPOINT_CHANGED"); expect(transport.call).not.toHaveBeenCalled();
  });
  it("retains valid semantic rejections as unknown with original draft/review audits", async () => {
    install(payload => { const value = valid(payload) as { checks: Array<{ assertions: Array<{ assessment: string }>; reason: string }> }; if (payload.units) { value.checks[0].assertions[0].assessment = "unsupported"; value.checks[0].reason = "Synthetic unsupported factual clause"; } return value; });
    const input = fixture(), result = await finish(input);
    expect(result.work.status).toBe("completed"); expect(result.work.statements).toHaveLength(2); expect(result.work.reviews.every(r => r.status === "needs_revision")).toBe(true);
    expect(result.evaluation?.hypotheses[0].rationale).not.toContain(input.evidence[0].text);
    expect(result.evaluation?.unknowns.some(t => t.includes("not independently verified"))).toBe(true);
    expect(result.evaluation?.opportunity).toBe("uncertain"); expect(result.evaluation?.hypotheses[0].citations).toEqual([]);
  });
  it("empty evidence completes a limited report without invoking the model", async () => {
    const input = fixture(0), result = await finish(input);
    expect(result.evaluation?.sufficiency).toBe("insufficient"); expect(result.evaluation?.opportunity).toBe("uncertain");
    expect(result.evaluation?.unknowns.join(" ")).toContain("not evidence of absence"); expect(transport.call).not.toHaveBeenCalled();
  });
  it("does not swallow transport/owner-fence failures or mutate the last checkpoint", async () => {
    const input = fixture(), work = prepareBoundEvaluation(input), before = boundHash(work);
    transport.call.mockRejectedValue(Object.assign(Error("Lost execution lease"), { code: "STALE_EXECUTION" }));
    await expect(nextBoundEvaluation(input, work)).rejects.toMatchObject({ code: "STALE_EXECUTION" });
    expect(boundHash(work)).toBe(before);
  });
  it("seal permits independent accounting but rejects any post-review free prose or quote edits", async () => {
    const input = fixture(), result = await finish(input), evaluation = result.evaluation!;
    assertBoundEvaluation(Object.assign(structuredClone(evaluation), { informationGainAudit: { diagnostic: true } }) as unknown as ResearchEvaluation, input.plan, input.evidence);
    for (const mutate of [ (e: BoundResearchEvaluation) => { e.summary += " Tools exist"; }, (e: BoundResearchEvaluation) => { e.unknowns.push("Unknown demand, but people pay"); }, (e: BoundResearchEvaluation) => { e.marketFindings[0].evidenceIds.push("e1"); }, (e: BoundResearchEvaluation) => { e.hypotheses[0].citations![0].quote = "forged"; } ]) {
      const changed = structuredClone(evaluation); mutate(changed); expect(() => assertBoundEvaluation(changed, input.plan, input.evidence)).toThrow("COMPILE_CHANGED");
    }
    const edited = structuredClone(input.evidence); edited[0].text += " new content"; expect(() => assertBoundEvaluation(evaluation, input.plan, edited)).toThrow("SEAL_SCOPE");
    expect(() => assertBoundEvaluation({ ...evaluation, boundEvaluation: undefined } as unknown as ResearchEvaluation, input.plan, input.evidence)).toThrow("SEAL_SCOPE");
  });
  it("marks public gaps answered only after independent exact-question verification and clears collection need", async () => {
    const input = fixture(4);
    input.gaps = input.plan.markets.map((m, index) => ({ id: `g${index}`, hypothesisId: "h-real", kind: "pain_intensity", language: m.language, question: "What workflow observations were reported?", expectedInformation: "Reported workflow observations", status: "open" }));
    install(payload => {
      if (payload.proposed) return { hypothesisResolved: true, gaps: payload.gaps.map(g => ({ gapId: g.gapId, resolved: true })) };
      if (payload.gaps && payload.statements && !payload.allowed) return { status: "supported", statementIds: payload.statements.map(s => s.id), gaps: payload.gaps.map(g => ({ gapId: g.gapId, status: "answered", statementIds: payload.statements.map(s => s.id) })) };
      return valid(payload);
    });
    const result = await finish(input);
    expect(result.work.status).toBe("completed"); expect(result.work.scopeAudits.filter(a => a.taskId.endsWith("gap-review"))).toHaveLength(2);
    expect(result.gaps?.every(g => g.status === "answered")).toBe(true);
    expect(result.evaluation?.hypotheses[0].status).toBe("supported");
    expect(result.evaluation?.needsPublicEvidence).toBe(false);
    assertBoundEvaluation(result.evaluation!, input.plan, input.evidence);
  });
  it("a semantically rejected gap assignment remains open despite nonempty verified fact bindings", async () => {
    const input = fixture(4);
    input.gaps = [{ id: "g0", hypothesisId: "h-real", kind: "pain_intensity", language: "en", question: "How frequent is the problem?", expectedInformation: "Observed recurrence", status: "open" }];
    install(payload => {
      if (payload.proposed) return { hypothesisResolved: false, gaps: payload.gaps.map(g => ({ gapId: g.gapId, resolved: false })) };
      if (payload.gaps && payload.statements && !payload.allowed) return { status: "supported", statementIds: payload.statements.map(s => s.id), gaps: payload.gaps.map(g => ({ gapId: g.gapId, status: "answered", statementIds: payload.statements.map(s => s.id) })) };
      return valid(payload);
    });
    const result = await finish(input);
    expect(result.gaps?.[0].status).toBe("open"); expect(result.evaluation?.needsPublicEvidence).toBe(true);
    expect(result.evaluation?.hypotheses[0].status).toBe("insufficient"); expect(result.evaluation?.opportunity).toBe("uncertain");
  });
  it("omitted eligible opposition remains in audit and locks judgment to unknown", async () => {
    const input = fixture(4); input.claims[0].stance = "oppose"; input.claims = fixtureReviewedClaims(input);
    install(payload => {
      if (payload.selections) return { statements: payload.selections.filter(s => s.role !== "oppose").map(s => ({ kind: "fact", role: s.role, text: s.quote, selectionRefs: [s.ref] })) };
      return valid(payload);
    });
    const result = await finish(input);
    expect(result.work.selections.some(s => s.role === "oppose")).toBe(true);
    expect(result.evaluation?.unknowns.join(" ")).toContain("Potential counterevidence remains unaddressed");
    expect(result.evaluation?.opportunity).toBe("uncertain"); expect(result.evaluation?.hypotheses[0].status).toBe("insufficient");
  });
  it.each(["technical_failure", "pending_review"] as const)("legacy guardrails cannot upgrade a bound insufficient verdict with %s to conflicted", async reason => {
    const input = fixture(6);
    input.claims.forEach((claim, index) => { claim.id = `offline-claim-${index}`; });
    input.claims[0].stance = "oppose";
    input.claims = fixtureReviewedClaims(input);
    input.claims[4].quoteFidelityChecks = [];
    if (reason === "technical_failure") {
      const unit = semanticReviewUnits(input).find(u => u.claimIndex === 4)!;
      const attempt = { finishReason: "stop" as const, outputTokens: 1, outputCharacters: 2, failureKind: "schema" as const, responseSha256: "a".repeat(64) };
      const failure = recordQuoteFidelityBatchFailure({ claims: input.claims, scope: input.reviewScope, batch: [unit], payload: { synthetic: true },
        error: new ResearchModelError("Synthetic offline malformed response", "INVALID_MODEL_OUTPUT", { attempts: [attempt, attempt] }) });
      expect(failure?.technicalFailedUnits).toBe(1);
      input.claims = failure!.claims;
    }
    const result = await finish(input), evaluation = result.evaluation!;
    expect(result.work.status).toBe("completed");
    expect(evaluation.hypotheses[0].supportingEvidenceIds.length).toBeGreaterThan(0);
    expect(evaluation.hypotheses[0].opposingEvidenceIds).toContain("e0");
    expect(evaluation.hypotheses[0].status).toBe("insufficient");
    expect(evaluation.sufficiency).not.toBe("sufficient"); expect(evaluation.opportunity).toBe("uncertain");
    expect(evaluation.unknowns.join(" ")).toContain(reason === "technical_failure" ? "failed technically" : "no current completed review");
    expect(() => validateTechnicalFailureArtifact(evaluation)).not.toThrow();
    assertBoundEvaluation(evaluation, input.plan, input.evidence);
  });
  it.each(["between_markets", "within_markets"] as const)("distinguishes %s differences without relabeling every scope as internally conflicted", async location => {
    const input = fixture(8); input.gaps = [];
    input.claims.forEach((claim, index) => { claim.stance = location === "between_markets" ? index % 2 ? "oppose" : "support" : index < 2 ? "oppose" : "support"; });
    input.claims = fixtureReviewedClaims(input);
    install(payload => {
      if (payload.proposed) return { hypothesisResolved: true, gaps: [] };
      if (payload.gaps && payload.statements && !payload.allowed) return { status: location === "within_markets" ? "conflicted" : payload.market.language === "en" ? "supported" : "refuted", statementIds: payload.statements.map(s => s.id), gaps: [] };
      return valid(payload);
    });
    const result = await finish(input), evaluation = result.evaluation!;
    expect(result.work.status).toBe("completed"); expect(evaluation.hypotheses[0].status).toBe("conflicted");
    expect(evaluation.hypotheses[0].citations).toHaveLength(8); expect(evaluation.opportunity).toBe("uncertain");
    if (location === "between_markets") {
      expect(evaluation.conflicts.join(" ")).toContain("between-market difference");
      expect(evaluation.conflicts.join(" ")).not.toContain("Registered support and counterevidence conflict");
      expect(evaluation.marketFindings[0].summary).not.toContain("[evidence:e1]");
      expect(evaluation.marketFindings[1].summary).not.toContain("[evidence:e0]");
    } else {
      expect(evaluation.conflicts).toHaveLength(2);
      expect(evaluation.conflicts.every(text => text.includes("Registered support and counterevidence conflict"))).toBe(true);
      expect(evaluation.conflicts.join(" ")).not.toContain("between-market difference");
    }
    assertBoundEvaluation(evaluation, input.plan, input.evidence);
  });
  it("does not count a generic observed manual experiment as actual payment", async () => {
    const input = fixture(4);
    input.evidence = input.evidence.map(e => ({ ...e, kind: "manual", metadata: { resultKind: "observed", directFeedbackVerified: true } }));
    input.claims = fixtureReviewedClaims(input);
    input.gaps = [{ id: "paid-en", hypothesisId: "h-real", kind: "payment_behavior", language: "en", question: "Have target users actually paid?", expectedInformation: "Verified actual payment", status: "open" }];
    install(payload => {
      const p = payload.originalInput || payload;
      if (p.gaps && p.statements && !p.allowed && !p.proposed) return { status: "insufficient", statementIds: p.statements.map(s => s.id), gaps: p.gaps.map(g => ({ gapId: g.gapId, status: "answered", statementIds: p.statements.map(s => s.id) })) };
      return valid(payload);
    });
    const result = await finish(input);
    expect(result.work.status).toBe("blocked"); expect(result.evaluation).toBeUndefined();
    expect(result.work.error?.code).toBe("INVALID_MODEL_OUTPUT");
    expect(result.work.error?.taskId).toBe("h0m0-assess");
    expect((result.work.error?.diagnostics as ResearchModelDiagnostics).attempts[0].issues).toContainEqual({ code: "custom", path: ["gaps", 0, "status"] });
  });
  it("refuses an answered gap bound only to another market's reviewed statements", async () => {
    const input = fixture(4); let enStatement = "";
    install(payload => {
      const p = payload.originalInput || payload;
      if (p.gaps && p.statements && !p.allowed && !p.proposed) {
        if (p.market.language === "en") { enStatement = p.statements[0].id; return valid(p); }
        return { status: "insufficient", statementIds: [], gaps: p.gaps.map(g => ({ gapId: g.gapId, status: "answered", statementIds: [enStatement] })) };
      }
      return valid(payload);
    });
    const result = await finish(input); expect(result.work.status).toBe("blocked"); expect(result.evaluation).toBeUndefined();
  });
  it.each(["market", "hypothesis"] as const)("verified payment cannot fill a different %s scope", async dimension => {
    const input = fixture(dimension === "market" ? 4 : 8);
    input.evidence[0].metadata = { paymentVerified: true };
    if (dimension === "hypothesis") {
      input.plan.hypotheses.push({ ...input.plan.hypotheses[0], id: "other-h", question: "A distinct product's payment behavior" });
      input.evidence.slice(4).forEach(e => { e.hypothesisIds = ["other-h"]; });
      input.claims.slice(4).forEach(c => { c.hypothesisId = "other-h"; });
    }
    input.claims = fixtureReviewedClaims(input);
    input.gaps = [
      { id: "paid-original", hypothesisId: "h-real", kind: "payment_behavior", language: "en", question: "Did this population pay?", expectedInformation: "Verified payment", status: "open" },
      { id: "paid-other", hypothesisId: dimension === "hypothesis" ? "other-h" : "h-real", kind: "payment_behavior", language: dimension === "market" ? "zh" : "en", question: "Did this different scope pay?", expectedInformation: "Verified payment in this scope", status: "open" },
    ];
    install(payload => {
      const p = payload.originalInput || payload;
      if (p.proposed) return { hypothesisResolved: false, gaps: p.gaps.map(g => ({ gapId: g.gapId, resolved: true })) };
      if (p.gaps && p.statements && !p.allowed) return { status: "insufficient", statementIds: [], gaps: p.gaps.map(g => ({ gapId: g.gapId, status: "answered", statementIds: p.statements.map(s => s.id) })) };
      return valid(payload);
    });
    const result = await finish(input);
    expect(result.work.status).toBe("blocked"); expect(result.evaluation).toBeUndefined();
    expect(result.work.scopeAssessments.some(a => a.gaps.some(g => g.gapId === "paid-original" && g.status === "answered"))).toBe(true);
    expect(result.work.scopeAssessments.some(a => a.gaps.some(g => g.gapId === "paid-other" && g.status === "answered"))).toBe(false);
    expect(result.work.error?.taskId).toBe(dimension === "market" ? "h0m1-assess" : "h1m0-assess");
  });
  it("a current independently confirmed non-opposition classification does not turn an old AI label into permanent counterevidence", () => {
    const input = fixture(2); input.claims[0].stance = "oppose"; input.claims = fixtureReviewedClaims(input);
    const review = input.claims[0].semanticReview!.citations[0]; review.role = "context"; review.grounding = "qualified";
    input.claims = fixtureFidelityClaims(input);
    const work = prepareBoundEvaluation(input), scope = work.scopes.find(s => s.market.language === "en")!;
    expect(scope.withheldOpposition).toBe(0); expect(scope.reviewedNonOpposition).toHaveLength(1);
    expect(scope.reviewedNonOpposition[0].reason).toBe("reviewed_context_only");
    expect(work.semanticReviewSummary.audits[0].originalStatement).toBe(input.claims[0].statement);
    expect(work.semanticReviewSummary.limitations.join(" ")).toContain("does not prove that real-world counterevidence is absent");
  });
  it.each(["missing_review", "changed_candidate", "uncertain_audience", "missing_original"] as const)("does not dismiss potential opposition on %s", reason => {
    const input = fixture(2); input.claims[0].stance = "oppose"; input.claims = fixtureReviewedClaims(input);
    input.claims[0].semanticReview!.citations[0].role = "context"; input.claims[0].semanticReview!.citations[0].grounding = "qualified";
    input.claims = fixtureFidelityClaims(input);
    if (reason === "missing_review") input.claims[0].quoteFidelityChecks = [];
    if (reason === "changed_candidate") { input.claims[0].quoteFidelityChecks![0].candidateRelation = "changed"; input.claims[0].quoteFidelityChecks![0].verdict = "rejected"; }
    if (reason === "uncertain_audience") input.claims[0].quoteFidelityChecks![0].applicability!.audienceFit = "uncertain";
    if (reason === "missing_original") input.evidence[0].text = "Changed original without that quotation";
    const scope = prepareBoundEvaluation(input).scopes.find(s => s.market.language === "en")!;
    expect(scope.withheldOpposition).toBe(1); expect(scope.reviewedNonOpposition).toEqual([]);
  });
});
