/** Offline transport fixtures, not a live model or semantic-quality acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchPlan } from "../types";
import type { ResearchClaim } from "./types";
const transport = vi.hoisted(() => ({ request: vi.fn(), usage: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: async () => ({ client: { chat: { completions: { create: transport.request } } }, model: "fixture", label: "fixture" }) }));
vi.mock("@/lib/db", () => ({ prisma: { researchUsage: { create: transport.usage } } }));
import { withResearchUsage } from "../model";
import { evaluateResearch } from "./evaluation";
import { evaluationSelections, type EvaluationFindingGroup } from "./evaluation-selection";
import { fixtureReviewedClaims } from "./semantic-review.fixtures";

const plan: ResearchPlan = { objective: "Test source-bound interpretation", targetUsers: "Developers", markets: [{ language: "en", priority: 1 }], hypotheses: ["PRIVATE_HYPOTHESIS_A", "PRIVATE_HYPOTHESIS_B"].map(id => ({ id, question: "What is observed?", importance: "core", requiresDirectFeedback: false })), sourceIds: ["github"], tasks: [], assumptions: [] };
const originals: EvidenceRecord[] = plan.hypotheses.map((h, i) => ({ id: `PRIVATE_ORIGINAL_${i}`, sourceId: "github", url: `https://example.invalid/${i}`, text: `PRIVATE_PASSAGE_${i} reports a repeated problem.`, kind: "discussion", retrievedAt: "2026-10-03", language: "en", method: "fixture", completeness: "full", independentKey: `upstream-${i}`, contentHash: `hash-${i}`, hypothesisIds: [h.id] }));
const claims: ResearchClaim[] = originals.map(e => ({ hypothesisId: e.hypothesisIds[0], language: "en", semanticKey: e.id, statement: e.text, stance: "support", citations: [{ evidenceId: e.id, quote: e.text }], evidenceIds: [e.id], independentKeys: [e.independentKey], limitations: [], relation: "new" }));
type Context = { activeHypothesisRefs: string[]; findingGroups: Record<string, EvaluationFindingGroup>; goal: { markets: Array<{ ref: string }> } };
const valid = (c: Context) => ({ findings: Object.fromEntries(c.activeHypothesisRefs.map(h => [h, { status: "supported", selectionRefs: c.findingGroups[h].selections.map(s => s.ref), rationale: "Original observation, not verified payment.", gaps: [] as string[] }])), sufficiency: "partial", opportunity: "uncertain", summary: "More first-hand observations are needed.", markets: c.goal.markets.map(m => ({ marketRef: m.ref, summary: "Original language only; region unknown.", refs: [...new Set(Object.values(c.findingGroups).flatMap(g => g.selections.map(s => s.quoteRef)))] })), conflicts: [], unknowns: [], nextActions: [] as string[], needsUserEvidence: true, needsPublicEvidence: false, gapUpdates: [], paymentRefs: [], oppositionDismissals: [] });
const response = (value: unknown) => ({ choices: [{ finish_reason: "stop", message: { content: typeof value === "string" ? value : JSON.stringify(value) } }], usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } });
const run = (override: Partial<{ evidence: EvidenceRecord[]; claims: ResearchClaim[] }> = {}) => {
  const input = { plan, evidence: override.evidence || originals, claims: override.claims || claims };
  return withResearchUsage("fixture-run", 1, () => evaluateResearch({ userId: "fixture", ...input, claims: fixtureReviewedClaims(input) }));
};
beforeEach(() => { transport.request.mockReset(); transport.usage.mockReset().mockResolvedValue({}); });

describe("server-registered composite selections", () => {
  it("repairs one wrong-hypothesis handle without regenerating the finding or report", async()=>{
    let original:ReturnType<typeof valid>|undefined;
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=JSON.parse(request.messages[1].content);
      if(p.mode){
        expect(p.registeredFields).toEqual([{ref:"f0",field:"findings",kind:"finding_selections",path:["findings","h0","selectionRefs"]}]);
        expect(p.draft).toEqual(original);
        return response({action:"replace",replacements:{f0:[p.originalInput.findingGroups.h0.selections[0].ref]}});
      }
      original=valid(p);original.findings.h0.selectionRefs=[p.findingGroups.h1.selections[0].ref];
      return response(original);
    });
    const result=await run();
    expect(transport.request).toHaveBeenCalledTimes(2);
    expect(result.evaluation.hypotheses[0].supportingEvidenceIds).toEqual([originals[0].id]);
    expect(result.evaluation.hypotheses[0].rationale).toBe(original!.findings.h0.rationale);
    expect(result.evaluation.summary).toContain(original!.summary);
    expect(result.evaluation.modelRepairAudit?.mergedValidation).toBe("passed");
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","success"]);
  });

  it.each(["remove_required","foreign_again","invent_role","change_verdict"])("fails closed after a %s selector patch and never tries a third generation",async mode=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=JSON.parse(request.messages[1].content);
      if(p.mode){
        const replacement=mode==="remove_required"?[]:mode==="foreign_again"?[p.originalInput.findingGroups.h1.selections[0].ref]:mode==="invent_role"?["h0_opp_0"]:[p.originalInput.findingGroups.h0.selections[0].ref];
        return response({action:"replace",replacements:{f0:replacement},...(mode==="change_verdict"?{opportunity:"promising"}:{})});
      }
      const v=valid(p);v.findings.h0.selectionRefs=[p.findingGroups.h1.selections[0].ref];return response(v);
    });
    const error=await run().catch(e=>e);expect(error.code).toBe("INVALID_MODEL_OUTPUT");
    expect(transport.request).toHaveBeenCalledTimes(2);expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
    if(mode==="remove_required")expect(error.diagnostics.repairAudit.mergedValidation).toBe("failed");
  });

  it.each([false,true])("retains every previously valid handle when repairing a different handle (drop valid: %s)",async dropValid=>{
    const extra={...originals[0],id:"EXTRA_ORIGINAL",text:"Another developer reports a specific problem.",independentKey:"extra",contentHash:"extra"};
    const cs=[...claims,{...claims[0],semanticKey:"extra",statement:extra.text,citations:[{evidenceId:extra.id,quote:extra.text}],evidenceIds:[extra.id],independentKeys:[extra.independentKey]}];
    let kept="";
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=JSON.parse(request.messages[1].content);
      if(p.mode){
        expect(p.protectedArrayItems).toContainEqual({field:"findings",mode:"values",failedIndices:[1],length:2,path:["findings","h0","selectionRefs"]});
        const own=p.originalInput.findingGroups.h0.selections.map((s:{ref:string})=>s.ref);
        return response({action:"replace",replacements:{f0:dropValid?own.filter((ref:string)=>ref!==kept):own}});
      }
      const v=valid(p);kept=v.findings.h0.selectionRefs[0];v.findings.h0.selectionRefs[1]=p.findingGroups.h1.selections[0].ref;return response(v);
    });
    if(dropValid)await expect(run({evidence:[...originals,extra],claims:cs})).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});
    else expect(new Set((await run({evidence:[...originals,extra],claims:cs})).evaluation.hypotheses[0].supportingEvidenceIds)).toEqual(new Set([originals[0].id,extra.id]));
    expect(transport.request).toHaveBeenCalledTimes(2);
  });

  it("registers a genuinely out-of-hypothesis narrative together with the invalid selector, then rechecks both",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=JSON.parse(request.messages[1].content);
      if(p.mode){
        expect(p.registeredFields.map((f:{kind:string})=>f.kind)).toEqual(["finding_rationale","finding_selections"]);
        return response({action:"replace",replacements:{f0:`The original ${p.originalInput.findingGroups.h0.selections[0].quoteRef} describes this hypothesis only.`,f1:[p.originalInput.findingGroups.h0.selections[0].ref]}});
      }
      const v=valid(p);v.findings.h0.selectionRefs=[p.findingGroups.h1.selections[0].ref];v.findings.h0.rationale=`A claim about ${p.findingGroups.h1.selections[0].quoteRef}`;return response(v);
    });
    const result=await run();expect(result.evaluation.hypotheses[0].rationale).toContain(`[evidence:${originals[0].id}]`);
    expect(result.evaluation.hypotheses[0].rationale).not.toContain(originals[1].id);expect(transport.request).toHaveBeenCalledTimes(2);
  });

  it("does not repair a selector when a separate immutable payment-verification invariant also fails",async()=>{
    transport.request.mockImplementation(async(request:{messages:Array<{content:string}>})=>{
      const p=JSON.parse(request.messages[1].content);expect(p.mode).toBeUndefined();
      const v=valid(p);v.findings.h0.selectionRefs=[p.findingGroups.h1.selections[0].ref];
      Object.assign(v,{gapUpdates:[{gapRef:p.gaps.find((g:{kind:string})=>g.kind==="payment_behavior").ref,status:"answered",refs:[p.findingGroups.h0.selections[0].quoteRef]}]});
      return response(v);
    });
    await expect(run()).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});expect(transport.request).toHaveBeenCalledOnce();
  });
  it("keeps every competing interpretation, with distinct choices by hypothesis and role", () => {
    const input = [
      { ref: "c0", hypothesisRef: "h0", stance: "support", refs: ["q0"], interpretation: "First reading" },
      { ref: "c1", hypothesisRef: "h0", stance: "support", refs: ["q0"], interpretation: "Qualified reading, not another vote" },
      { ref: "c2", hypothesisRef: "h0", stance: "oppose", refs: ["q0"], interpretation: "Contrary reading" },
      { ref: "c3", hypothesisRef: "h0", stance: "context", refs: ["q0"], interpretation: "Background reading" },
      { ref: "c4", hypothesisRef: "h1", stance: "context", refs: ["q0"], interpretation: "A different hypothesis" },
    ];
    const { groups, registry } = evaluationSelections(["h0", "h1"], input);
    expect(groups.h0.claims).toEqual(input.slice(0, 4)); expect(groups.h1.claims).toEqual(input.slice(4));
    expect(registry.size).toBe(4); expect(registry.get("h0_sup_0")?.claimRefs).toEqual(["c0", "c1"]);
    expect([...registry.values()].map(s => [s.hypothesisRef, s.role, s.quoteRef])).toEqual([["h0", "support", "q0"], ["h0", "oppose", "q0"], ["h0", "context", "q0"], ["h1", "context", "q0"]]);
  });

  it.each(["foreign", "raw_quote", "invented_role", "private", "duplicate", "missing", "extra", "legacy_array", "model_audit", "model_protocol", "model_information_audit", "model_ledger"] as const)("rejects %s in callOnce, with failed usage and no whole-draft regeneration", async kind => {
    transport.request.mockImplementation(async (request: { messages: Array<{ content: string }> }) => {
      const p = JSON.parse(request.messages[1].content);if(p.mode)return response({action:"decline"});
      const c = p as Context, v = valid(c);
      if (kind === "foreign") v.findings.h0.selectionRefs = [c.findingGroups.h1.selections[0].ref];
      if (kind === "raw_quote") v.findings.h0.selectionRefs = [c.findingGroups.h0.selections[0].quoteRef];
      if (kind === "invented_role") v.findings.h0.selectionRefs = ["h0_ctx_0"];
      if (kind === "private") v.findings.h0.selectionRefs = ["PRIVATE_SOURCE_TEXT_do_not_log"];
      if (kind === "duplicate") v.findings.h0.selectionRefs.push(v.findings.h0.selectionRefs[0]);
      if (kind === "missing") delete v.findings.h0;
      if (kind === "extra") v.findings.h999 = structuredClone(v.findings.h0);
      if (kind === "legacy_array") Object.assign(v, { findings: Object.values(v.findings) });
      if (kind === "model_audit") Object.assign(v, { modelRepairAudit: { mode: "pretend_approved" } });
      if (kind === "model_protocol") Object.assign(v, { modelSelectionProtocol: "pretend_approved" });
      if (kind === "model_information_audit") Object.assign(v, { informationGainAudit: { newInformationCount: 999 } });
      if (kind === "model_ledger") Object.assign(v, { informationProgress: { protocol: "pretend_approved" } });
      return response(v);
    });
    const error = await run().catch(e => e);
    const repairable=["foreign","raw_quote","invented_role","private"].includes(kind);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT"); expect(transport.request).toHaveBeenCalledTimes(repairable?2:1);
    expect(transport.usage.mock.calls.map(c => c[0].data.status)).toEqual(repairable?["failed","failed"]:["failed"]);
    expect(error.message).not.toContain("PRIVATE_");
    if(repairable)expect(error.diagnostics.repairAudit).toBeDefined();else expect(error.diagnostics.repairAudit).toBeUndefined();
    if (kind === "foreign") expect(error.diagnostics.attempts[0].issues).toContainEqual(expect.objectContaining({ binding: { rule: "FINDING_SELECTION_SCOPE", scope: { hypothesisRef: "h0" }, selectionReference: "h1_sup_0", allowedSelectionRefs: ["h0_sup_0"], allowedSelectionRefCount: 1, allowedSelectionRefsTruncated: false } }));
    if (["private", "raw_quote", "invented_role"].includes(kind)) expect(error.diagnostics.attempts[0].issues).toContainEqual(expect.objectContaining({ binding: { rule: "FINDING_SELECTION_SCOPE", scope: { hypothesisRef: "h0" }, allowedSelectionRefs: ["h0_sup_0"], allowedSelectionRefCount: 1, allowedSelectionRefsTruncated: false } }));
  });

  it.each(["h0", "\\u0068\\u0030"])("rejects duplicate raw JSON hypothesis keys including %s", async secondKey => {
    transport.request.mockImplementation(async (request: { messages: Array<{ content: string }> }) => {
      const p = JSON.parse(request.messages[1].content), v = valid(p.originalInput || p);
      const { findings, ...rest } = v;
      return response(`{"findings":{"h0":${JSON.stringify(findings.h0)},"${secondKey}":${JSON.stringify(findings.h0)},"h1":${JSON.stringify(findings.h1)}},${JSON.stringify(rest).slice(1)}`);
    });
    const error = await run().catch(e => e);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT"); expect(error.diagnostics.attempts.map((a: { failureKind: string }) => a.failureKind)).toEqual(["json_parse"]);
    expect(transport.request).toHaveBeenCalledOnce();
    expect(transport.usage.mock.calls.map(c => c[0].data.status)).toEqual(["failed"]);
  });

  it.each(["h0_sup_0", "h0_ctx_999", "h0_invented_0", "H0_CTX_bad"])("rejects composite prose leakage %s rather than persisting a false reference", async token => {
    transport.request.mockImplementation(async (request: { messages: Array<{ content: string }> }) => {
      const p = JSON.parse(request.messages[1].content);
      if(p.mode){expect(p.registeredFields).toEqual([{ref:"f0",field:"summary",kind:"summary",path:["summary"]}]);return response({action:"replace",replacements:{f0:`Claim based on ${token}`}});}
      const v = valid(p); v.summary = `Claim based on ${token}`; return response(v);
    });
    const error=await run().catch(e=>e);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT"); expect(transport.request).toHaveBeenCalledTimes(2);
    expect(error.diagnostics.attempts[0].issues).toContainEqual(expect.objectContaining({narrative:expect.objectContaining({reason:"unknown_reference",path:["summary"]})}));
    expect(error.diagnostics.repairAudit.mergedValidation).toBe("failed");
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });

  it("retains selected qN narrative authorization, never permitting an unselected quotation", async () => {
    let unselected="";
    transport.request.mockImplementation(async (request: { messages: Array<{ content: string }> }) => {
      const p = JSON.parse(request.messages[1].content);
      if(p.mode){expect(p.registeredFields).toEqual([{ref:"f0",field:"findings",kind:"finding_rationale",path:["findings","h0","rationale"]}]);return response({action:"replace",replacements:{f0:unselected}});}
      const c = p as Context, v = valid(c); v.findings.h0.selectionRefs = []; unselected=c.findingGroups.h0.selections[0].quoteRef; v.findings.h0.rationale = unselected; v.markets[0].refs = c.findingGroups.h1.selections.map(s => s.quoteRef); return response(v);
    });
    const error=await run().catch(e=>e);expect(error.code).toBe("INVALID_MODEL_OUTPUT");
    expect(error.diagnostics.attempts[0].issues).toContainEqual(expect.objectContaining({narrative:expect.objectContaining({reason:"citation_scope",scope:{hypothesisRef:"h0"},allowedRefs:[]})}));
    expect(error.diagnostics.repairAudit.mergedValidation).toBe("failed");expect(transport.request).toHaveBeenCalledTimes(2);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });

  it("uses the same original in different hypotheses without changing its role or claiming more originals", async () => {
    const original = { ...originals[0], hypothesisIds: plan.hypotheses.map(h => h.id) };
    const cs: ResearchClaim[] = [claims[0], { ...claims[0], hypothesisId: plan.hypotheses[1].id, stance: "context", semanticKey: "background" }];
    transport.request.mockImplementation(async (request: { messages: Array<{ content: string }> }) => { const p = JSON.parse(request.messages[1].content); return response(valid(p.originalInput || p)); });
    const result = await run({ evidence: [original], claims: cs });
    expect(transport.request).toHaveBeenCalledOnce();
    expect(result.evaluation.modelSelectionProtocol).toBe("hypothesis-role-selection-v1");
    expect(result.evaluation.hypotheses[0].supportingEvidenceIds).toEqual([original.id]);
    expect(result.evaluation.hypotheses[1]).toMatchObject({ status: "insufficient", supportingEvidenceIds: [], opposingEvidenceIds: [], citations: [], contextCitations: cs[1].citations });
    expect(result.evaluation.unknowns.some(s => s.includes("Final finding citations: 1 distinct original records"))).toBe(true);
  });

  it("still refuses both factual sides of one original instead of choosing a preferred interpretation", async () => {
    const cs: ResearchClaim[] = [claims[0], { ...claims[0], semanticKey: "opposition", stance: "oppose" }, claims[1]];
    transport.request.mockImplementation(async (request: { messages: Array<{ content: string }> }) => { const p = JSON.parse(request.messages[1].content); return response(valid(p.originalInput || p)); });
    const error=await run({ claims: cs }).catch(e=>e);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(error.diagnostics.attempts[0].issues).toContainEqual(expect.objectContaining({code:"custom",path:["findings","h0","selectionRefs"]}));
    expect(transport.request).toHaveBeenCalledOnce();expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed"]);
  });
});
