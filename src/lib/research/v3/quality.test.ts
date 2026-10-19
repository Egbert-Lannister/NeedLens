/** Engineering protocol tests. Model fixtures are not real research or human semantic acceptance. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchEvaluation, ResearchPlan, ResearchTaskSpec, UsageRecord } from "../types";
import type { ResearchClaim } from "./types";

const mocks = vi.hoisted(() => ({ json: vi.fn(), planner: vi.fn() }));
vi.mock("../model", async original => ({ ...await original<typeof import("../model")>(), researchJson: mocks.json }));
vi.mock("../planner", async importOriginal => ({ ...await importOriginal<typeof import("../planner")>(), planResearch: mocks.planner }));
import { citationPassages, evidenceChunks, informationKeys, mergeClaim, validateClaims } from "./claims";
import { balancedClaims, EVALUATION_INPUT_POLICY, evaluateResearch as evaluateResearchActual, replanResearch } from "./evaluation";
import { fixtureReviewedClaims } from "./semantic-review.fixtures";
import { fixtureSelectionWire } from "./evaluation-selection.fixtures";
import { semanticReviewSummary } from "./semantic-review";
const evaluateResearch=(input:Parameters<typeof evaluateResearchActual>[0])=>evaluateResearchActual({...input,claims:fixtureReviewedClaims({...input,claims:input.claims||[]})});
import { gapKey, initialGaps, planResearch, researchTaskKey, validateResearchTasks } from "./planning";
import { generateResearchArtifacts } from "./artifacts";
import { enforceEvidenceGuardrails } from "../evaluator";

const usage: UsageRecord = { purpose: "fixture", model: "fixture", inputTokens: 0, outputTokens: 0, totalTokens: 0, durationMs: 0, estimatedCostUsd: null, status: "success", createdAt: new Date(0).toISOString() };
function plan(regions = false): ResearchPlan {
  return { objective: "Why do developers migrate API tools?", targetUsers: "Independent developers", markets: regions ? [{ language: "en", region: "US", priority: 1 }, { language: "en", region: "GB", priority: 1 }] : [{ language: "en", priority: 1 }, { language: "zh", priority: 1 }],
    hypotheses: [{ id: "h1", question: "Developers repeatedly lose time with existing tools", importance: "core", requiresDirectFeedback: true }], sourceIds: ["github", "web"], tasks: [], assumptions: [] };
}
function record(id: string, extras: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return { id, sourceId: "github", externalId: id, url: `https://github.com/example/${id}/issues/1`, text: `Original first-hand issue ${id}: I lose time repeating these steps.`, kind: "discussion", retrievedAt: "2026-09-28T00:00:00.000Z", language: "en", method: "api", completeness: "full", independentKey: `repo-${id}`, contentHash: `hash-${id}`, hypothesisIds: ["h1"], ...extras };
}
function claim(e: EvidenceRecord, extras: Partial<ResearchClaim> = {}): ResearchClaim {
  return { hypothesisId: "h1", language: e.language as "zh" | "en", region: e.market, semanticKey: "repeated-work", statement: "Source describes repeated effort", stance: "support", citations: [{ evidenceId: e.id, quote: e.text }], evidenceIds: [e.id], independentKeys: [e.independentKey], limitations: [], relation: "new", ...extras };
}
function evaluation(evidence: EvidenceRecord[]): ResearchEvaluation {
  return { hypotheses: [{ hypothesisId: "h1", status: "supported", supportingEvidenceIds: evidence.map(e => e.id), opposingEvidenceIds: [], rationale: "Engineering fixture", gaps: [], citations: evidence.map(e => ({ evidenceId: e.id, quote: e.text })) }], sufficiency: "sufficient", opportunity: "promising", summary: "Fixture conclusion", marketFindings: ["en", "zh"].map(language => ({ language: language as "en" | "zh", summary: "Fixture", evidenceIds: evidence.filter(e => e.language === language).map(e => e.id) })), conflicts: [], unknowns: [], nextActions: [], needsUserEvidence: false, suggestedTasks: [] };
}
type CompactContext = { activeHypothesisRefs:string[]; goal:{markets:Array<{ref:string;language:string}>}; citationCatalog:Array<{ref:string;quote:string;hypothesisRefs:string[]}> };
function resolvedEvaluation(value:ResearchEvaluation, overrides:Record<string,string[]>={}) {
  mocks.json.mockImplementation(async (_user:string,_purpose:string,_system:string,context:CompactContext)=>{
    const refFor=(id:string)=>`h${Number(id.slice(1))-1}`;
    const select=(finding:ResearchEvaluation["hypotheses"][number],ids:string[])=>context.citationCatalog.filter(q=>q.hypothesisRefs.includes(refFor(finding.hypothesisId))&&(finding.citations||[]).some(c=>ids.includes(c.evidenceId)&&c.quote===q.quote)).map(q=>q.ref);
    const findings=context.activeHypothesisRefs.map(ref=>{
      const f=value.hypotheses.find(h=>refFor(h.hypothesisId)===ref);
      return {hypothesisRef:ref,status:f?.status||"insufficient",supportRefs:overrides[ref]|| (f?select(f,f.supportingEvidenceIds):[]),opposeRefs:f?select(f,f.opposingEvidenceIds):[],rationale:f?.rationale||"Missing original material",gaps:f?.gaps||[]};
    });
    for(const [ref,refs] of Object.entries(overrides))if(!context.activeHypothesisRefs.includes(ref))findings.push({hypothesisRef:ref,status:"supported",supportRefs:refs,opposeRefs:[],rationale:"Forbidden frozen modification",gaps:[]});
    const markets=context.goal.markets.map(m=>({marketRef:m.ref,summary:value.marketFindings.find(f=>f.language===m.language)?.summary||"Unknown market",refs:context.citationCatalog.filter(q=>value.marketFindings.find(f=>f.language===m.language)?.evidenceIds.some(id=>value.hypotheses.some(h=>h.citations?.some(c=>c.evidenceId===id&&c.quote===q.quote)))).map(q=>q.ref)}));
    return {data:fixtureSelectionWire({findings,markets,sufficiency:value.sufficiency,opportunity:value.opportunity,summary:value.summary,conflicts:value.conflicts,unknowns:value.unknowns,nextActions:value.nextActions,needsUserEvidence:value.needsUserEvidence,needsPublicEvidence:false,gapUpdates:[],paymentRefs:[]},context),usage};
  });
}
const task = (language: "en" | "zh", region?: string): ResearchTaskSpec => ({ id: `task-${language}-${region || "all"}`, kind: "discover", sourceId: "github", query: "API tool recurring problem", language, region, hypothesisIds: ["h1"], rationale: "Find repeated user pain" });
beforeEach(() => { mocks.json.mockReset(); mocks.planner.mockReset(); });

describe("v3 research quality protocol (fixture LLM)", () => {
  it("creates seven gap categories per approved hypothesis and exact regional market", () => {
    const gaps = initialGaps(plan(true)); expect(gaps).toHaveLength(14);
    expect(new Set(gaps.map(g => g.id)).size).toBe(14);
    expect(gapKey("h1", "counterevidence", "en", "US")).not.toBe(gapKey("h1", "counterevidence", "en", "GB"));
  });
  it("preserves planner-authored focused challenge tasks without appending negative keywords", async () => {
    const p = plan(); p.tasks = [
      { ...task("zh"), query: "API 工具 无需迁移", intent: "challenge", expectedInformation: "现有工作流能满足需求的真实原因" },
      { ...task("en"), query: "API tool migration reverted", intent: "challenge", expectedInformation: "Why users returned to their previous workflow" },
    ];
    const original = structuredClone(p.tasks);
    mocks.planner.mockResolvedValue({ questions: [], plan: p, usage: [] });
    const result = await planResearch({ userId: "fixture", project: { title: "Fixture", ideaDescription: "Question" }, objective: p.objective, answers: {}, markets: p.markets, sourceIds: p.sourceIds });
    expect(result.plan?.tasks.filter(t => t.intent === "challenge").map(t => t.language).sort()).toEqual(["en", "zh"]);
    expect(result.plan?.tasks.every(t => t.gapId && t.expectedInformation)).toBe(true);
    expect(result.plan?.tasks).toHaveLength(2);
    expect(result.plan?.tasks.map(t => t.query)).toEqual(original.map(t => t.query));
    expect(result.plan?.tasks.map(t => t.expectedInformation)).toEqual(original.map(t => t.expectedInformation));
    expect(result.plan?.tasks[0].gapId).toBe(gapKey("h1", "counterevidence", "zh"));
    expect(result.plan?.assumptions).toEqual([]);
  });
  it("keeps uncollected counterevidence open without claiming no callable source exists", async () => {
    const p = plan(); mocks.planner.mockResolvedValue({ questions: [], plan: p, usage: [] });
    const result = await planResearch({ userId: "fixture", project: { title: "Fixture", ideaDescription: "Question" }, objective: p.objective, answers: {}, markets: p.markets, sourceIds: p.sourceIds });
    expect(result.plan?.assumptions.filter(a => a.includes("Counterevidence"))).toHaveLength(1);
    expect(result.plan?.assumptions[0]).toContain("h1/en, h1/zh");
    expect(result.plan?.assumptions[0]).not.toContain("no callable");
    expect(result.plan?.tasks).toEqual([]);
  });
  it("keeps server checkpoint identity in task keys and rejects expanded market tasks", () => {
    const base = task("en"); expect(researchTaskKey({ ...base, checkpointId: "opaque-server-id" })).not.toBe(researchTaskKey(base));
    expect(() => validateResearchTasks([{ ...base, region: "invented" }], plan())).toThrow();
  });
  it("processes all source records and trailing long-document passages, not the first 48", () => {
    const originals = Array.from({ length: 100 }, (_, i) => record(String(i)));
    originals[0].text = "A".repeat(9500) + "Critical opposing evidence at the end.";
    const chunks = evidenceChunks(originals);
    expect(new Set(chunks.map(c => c.evidenceId)).size).toBe(100);
    expect(chunks.some(c => c.text.includes("Critical opposing evidence at the end."))).toBe(true);
    expect(chunks.some(c => c.evidenceId === "99")).toBe(true);
    expect(evidenceChunks([record("excluded", { metadata: { excluded: true } }), record("snippet", { kind: "search_snippet" })])).toEqual([]);
  });
  it("requires literal original quotes and rejects translated or unrelated material", () => {
    const e = record("quote"); const chunks = evidenceChunks([e]);
    expect(validateClaims([claim(e)], chunks, plan())).toHaveLength(1);
    expect(() => validateClaims([{ ...claim(e), citations: [{ evidenceId: e.id, quote: "Translated nonexistent quote" }] }], chunks, plan())).toThrow();
    expect(() => validateClaims([claim(e)], evidenceChunks([{ ...e, hypothesisIds: ["other"] }]), plan())).toThrow();
    expect(() => validateClaims([claim(e)], evidenceChunks([{ ...e, metadata: { languageVerified: false } }]), plan())).toThrow();
  });
  it("resolves registered quoteRefs to byte-exact original passages, including Chinese punctuation", () => {
    const e = record("quote-ref", { text: "用户原话：‘别替我改引文。’\nI said: \"keep  two spaces\" — and emoji 🧪." });
    const chunks = evidenceChunks([e]), passage = citationPassages(chunks)[0];
    const result = validateClaims([{ ...claim(e), citations: [{ evidenceId: e.id, quoteRef: passage.quoteRef }] }], chunks, plan());
    expect(result[0].citations).toEqual([{ evidenceId: e.id, quote: e.text }]);
    expect(result[0].evidenceIds).toEqual([e.id]);
  });
  it("rejects invented and cross-record quoteRefs, even when the foreign passage text matches", () => {
    const e = record("one"), other = record("two", { text: e.text });
    const chunks = evidenceChunks([e, other]), foreign = citationPassages(chunks).find(p => p.evidenceId === other.id)!;
    expect(() => validateClaims([{ ...claim(e), citations: [{ evidenceId: e.id, quoteRef: "invented" }] }], chunks, plan())).toThrow("Unknown or mismatched quoteRef");
    expect(() => validateClaims([{ ...claim(e), citations: [{ evidenceId: e.id, quoteRef: foreign.quoteRef }] }], chunks, plan())).toThrow("Unknown or mismatched quoteRef");
  });
  it("does not let a registered quoteRef authorize changed text or an unrelated hypothesis", () => {
    const e = record("ref"), chunks = evidenceChunks([e]), passage = citationPassages(chunks)[0];
    expect(() => validateClaims([{ ...claim(e), citations: [{ evidenceId: e.id, quoteRef: passage.quoteRef, quote: "Changed quotation" }] }], chunks, plan())).toThrow("may not be rewritten");
    const p = plan(); p.hypotheses.push({ id: "h2", question: "Unrelated problem", importance: "core", requiresDirectFeedback: false });
    expect(() => validateClaims([{ ...claim(e), hypothesisId: "h2", citations: [{ evidenceId: e.id, quoteRef: passage.quoteRef }] }], chunks, p)).toThrow("only permits hypotheses");
  });
  it("registers trailing passages of every long source without changing the original text", () => {
    const e = record("long-ref", { text: "Short sentence. ".repeat(710) + "关键反证留在最后：并不需要这个产品。" });
    const passages = citationPassages(evidenceChunks([e]));
    expect(passages.some(p => p.quote.includes("关键反证留在最后"))).toBe(true);
    expect(new Set(passages.map(p => p.quoteRef)).size).toBe(passages.length);
    expect(passages.every(p => e.text.includes(p.quote) && p.quote.length <= 800)).toBe(true);
  });
  it("does not relabel a verified US source as a GB regional claim", () => {
    const e = record("us", { market: "US", metadata: { marketVerified: true } });
    expect(() => validateClaims([claim(e, { region: "GB" })], evidenceChunks([e]), plan(true))).toThrow();
    expect(() => validateClaims([claim(e, { region: "US" })], evidenceChunks([{ ...e, metadata: { marketVerified: false } }]), plan(true))).toThrow();
  });
  it("does not count syndication or same-upstream paraphrases as independent new information", () => {
    const first = record("original"); const repost = record("syndication", { text: first.text, contentHash: first.contentHash });
    expect(informationKeys([claim(first), claim(repost)], [first, repost])).toHaveLength(1);
    const paraphrase = record("paraphrase", { independentKey: first.independentKey, text: "The same person rewords the same point" });
    expect(informationKeys([claim(first), claim(paraphrase, { relation: "duplicate" })], [first, paraphrase])).toHaveLength(1);
    expect(informationKeys([claim(first), claim(record("independent"), { relation: "corroboration" })], [first, record("independent")])).toHaveLength(2);
  });
  it("an explicit duplicate cannot create progress merely by using a different semantic key", () => {
    const e = record("one");
    expect(informationKeys([claim(e), claim(e, { semanticKey: "cosmetic-rephrasing", relation: "duplicate" })], [e])).toHaveLength(1);
  });
  it("preserves counterevidence rather than averaging it into a supporting claim", () => {
    const one = record("a"); const other = record("b");
    const merged = mergeClaim(claim(one), claim(other, { stance: "oppose", relation: "contradiction" }));
    expect(merged.stance).toBe("oppose"); expect(merged.semanticKey).toBe(claim(one).semanticKey);
    expect(merged.storageKey).not.toBe(mergeClaim(undefined,claim(one)).storageKey);
    const selected = balancedClaims([...Array.from({ length: 140 }, (_, i) => claim(record(`en-${i}`))), claim(record("zh", { language: "zh" }), { stance: "oppose" })], 8);
    expect(selected.some(c => c.language === "zh" && c.stance === "oppose")).toBe(true);
  });
  it("budgets original groups rather than allowing duplicate interpretations to crowd out another original",()=>{
    const original=record("repeated"),alternative=record("alternative");
    const interpretations=[claim(alternative),...Array.from({length:140},(_,i)=>claim(original,{semanticKey:`interpretation-${i}`,statement:`Retained interpretation ${i}`}))];
    const selected=balancedClaims(interpretations,2);
    expect(selected).toHaveLength(141);expect(selected).toContain(interpretations[0]);
    expect(new Set(selected)).toEqual(new Set(interpretations));
  });
  it("preserves all directions and grounding interpretations inside a priority counterevidence group",()=>{
    const original=record("mixed"),other=record("other");
    const interpretations=[claim(original,{stance:"oppose",statement:"Explicit contrary interpretation"}),claim(original,{stance:"support",statement:"Explicit supportive interpretation"}),claim(original,{stance:"context",statement:"Qualified interpretation",limitations:["Only one clause is grounded"]})];
    const selected=balancedClaims([...interpretations,claim(other)],1);
    expect(selected).toHaveLength(3);expect(new Set(selected)).toEqual(new Set(interpretations));
    expect(selected.map(c=>c.stance).sort()).toEqual(["context","oppose","support"]);
  });
  it("groups only byte-exact originals in the same hypothesis and normalized language-region scope",()=>{
    const e=record("same"),base=claim(e,{region:"US"});
    const normalized=claim(e,{region:" ｕｓ ",semanticKey:"another-interpretation"});
    const different=[claim(e,{hypothesisId:"other",region:"US"}),claim(e,{language:"zh",region:"US"}),claim(e,{region:"GB"}),claim(record("other",{text:e.text}),{region:"US"}),claim(e,{region:"US",citations:[{evidenceId:e.id,quote:e.text+" "}]})];
    // Six distinct groups: language, market, hypothesis, row identity and exact text never collapse.
    expect(balancedClaims([base,normalized,...different],6)).toHaveLength(7);
    expect(balancedClaims([base,normalized,...different],5)).toHaveLength(5);
    expect(balancedClaims([base,normalized],1)).toHaveLength(2);
  });
  it("retains per-market round robin while allocating distinct original groups",()=>{
    const en=Array.from({length:140},(_,i)=>claim(record(`en-${i}`)));
    const zh=claim(record("zh-opposition",{language:"zh"}),{stance:"oppose"});
    const gb=claim(record("gb",{market:"GB"}));
    const selected=balancedClaims([zh,...en,gb],3);
    expect(selected).toHaveLength(3);expect(selected).toContain(zh);expect(selected).toContain(gb);
    expect(selected.some(c=>c.language==="en"&&!c.region)).toBe(true);
  });
  it("public payment statements remain unknown, and empty data does not imply no demand", () => {
    const originals = [record("a"), record("b"), record("c", { language: "zh" })];
    const guarded = enforceEvidenceGuardrails(evaluation(originals), plan(), originals, [originals[0].id]);
    expect(guarded.unknowns.some(s => /unverified|unknown/i.test(s) && /pay|purchase/i.test(s))).toBe(true);
    const empty = evaluation([]); empty.opportunity = "unpromising"; empty.hypotheses[0].status = "refuted";
    expect(enforceEvidenceGuardrails(empty, plan(), [], [])).toMatchObject({ opportunity: "uncertain", sufficiency: "insufficient" });
  });
  it("does not cover GB demand using only verified US-language provenance", () => {
    const p = plan(true); const originals = [record("us1", { market: "US" }), record("us2", { market: "US" })];
    const e = evaluation(originals); e.marketFindings = e.marketFindings.filter(m => m.language === "en");
    const guarded = enforceEvidenceGuardrails(e, p, originals, []);
    expect(guarded.sufficiency).not.toBe("sufficient"); expect(guarded.unknowns.some(s => s.includes("GB"))).toBe(true);
  });
  it("ties a replanned GB task to a GB gap, never the first same-language US gap", async () => {
    const p = plan(true); const e = evaluation([]); e.marketFindings = []; e.suggestedTasks = [task("en", "GB")];
    const result = await replanResearch({ userId: "fixture", plan: p, evaluation: e, evidence: [], completedTaskKeys: [], gaps: initialGaps(p) });
    expect(result.tasks[0].gapId).toBe(gapKey("h1", "audience", "en", "GB"));
  });
  it("discloses bounded claim evaluation without claiming corpus-wide sufficiency", async () => {
    const p = plan(); const originals = Array.from({ length: 140 }, (_, i) => record(`${i}`, { language: i % 2 ? "zh" : "en" }));
    const claims = originals.map((e, i) => claim(e, { semanticKey: `fact-${i}` }));
    const selected = balancedClaims(claims); const used = originals.filter(e => selected.some(c => c.evidenceIds.includes(e.id)));
    resolvedEvaluation(evaluation(used));
    const result = await evaluateResearch({ userId: "fixture", plan: p, evidence: originals, claims });
    expect(result.evaluation.sufficiency).toBe("partial"); expect(result.evaluation.unknowns.some(s => s.includes("subset of claims"))).toBe(true);
  });
  it("does not send rejected AI audit originals to the replanner as facts",async()=>{
    const p=plan(),e=record("reviewed"),value=evaluation([e]);
    value.semanticReviewSummary={reviewer:"ai",protocolVersion:1,totalCitationUnits:1,reviewedCitationUnits:1,pendingCitationUnits:0,limitations:["AI interpretation only"],audits:[{hypothesisId:"h1",evidenceId:e.id,quote:"AUDIT_ONLY_ORIGINAL",originalStatement:"FALSE_PRELIMINARY_CLAIM",audienceFit:"mismatch",grounding:"unsupported",role:"irrelevant",reason:"Wrong audience",limitations:[],model:"fixture",reviewedAt:new Date(0).toISOString()}]};
    value.hypotheses[0].contextCitations=[{evidenceId:e.id,quote:"BACKGROUND_ONLY_ORIGINAL"}];
    mocks.json.mockResolvedValue({data:{tasks:[]},usage});
    await replanResearch({userId:"fixture",plan:p,evaluation:value,evidence:[e],completedTaskKeys:[],gaps:initialGaps(p)});
    const payload=mocks.json.mock.calls[0][3];expect(payload.evaluation.semanticReviewSummary).toMatchObject({reviewedCitationUnits:1,pendingCitationUnits:0});
    expect(payload.evaluation.semanticReviewSummary.audits).toBeUndefined();expect(JSON.stringify(payload)).not.toMatch(/AUDIT_ONLY|FALSE_PRELIMINARY|BACKGROUND_ONLY/);
    expect(value.semanticReviewSummary.audits).toHaveLength(1);
  });
  it("can render valid reports with more than 48 cited originals without losing their required citations", async () => {
    const originals = Array.from({ length: 52 }, (_, i) => record(`${i}`, { language: i % 2 ? "zh" : "en" }));
    mocks.json.mockImplementation(async (_user: string, _purpose: string, _prompt: string, input: { evidence: EvidenceRecord[]; requiredEvidenceIds?: string[] }) => ({ data: {
      report: input.evidence.map(e => `[evidence:${e.id}]`).join("\n"), actionPlan: "Interview relevant users before concluding.", citations: input.evidence.map(e => ({ evidenceId: e.id, quote: e.text })),
    }, usage }));
    const result = await generateResearchArtifacts({ userId: "fixture", plan: plan(), evaluation: evaluation(originals), evidence: originals, mode: "report" });
    for (const e of originals) expect(result.report).toContain(`[evidence:${e.id}]`);
  });
});

describe("registered evaluation citations and previous-context isolation (fixture LLM)", () => {
  it("uses only the server catalog to resolve chosen references without reconstructing quotes", async () => {
    const e = record("registered", { text: "Exact quote — 原文“不可改写” 🧪\n  two spaces." });
    const finding = evaluation([e]);
    resolvedEvaluation(finding, {h0:["q0"]});
    const result = await evaluateResearch({ userId: "fixture", plan: plan(), evidence: [e], claims: [claim(e, { id: "claim-original" })] });
    expect(result.evaluation.hypotheses[0].citations).toEqual([{ evidenceId: e.id, quote: e.text }]);
    expect(mocks.json.mock.calls[0][3].citationCatalog).toEqual([{ ref:"q0",sourceRef:"s0",hypothesisRefs:["h0"],quote:e.text,before:"",after:"" }]);
  });
  it("rejects an unregistered reference without an outer whole-response retry", async () => {
    const e = record("real");
    resolvedEvaluation(evaluation([e]), {h0:["invented:0"]});
    await expect(evaluateResearch({ userId: "fixture", plan: plan(), evidence: [e], claims: [claim(e, { id: "real-claim" })] })).rejects.toThrow("Invalid evaluation selection: unknown or mismatched original citation reference");
    expect(mocks.json).toHaveBeenCalledTimes(1);
  });
  it("binds registered references to their original hypothesis", async () => {
    const e = record("other-hypothesis", { hypothesisIds: ["h2"] });
    const p = plan(); p.hypotheses.push({ ...p.hypotheses[0], id: "h2" });
    resolvedEvaluation(evaluation([e]), {h0:["q0"]});
    await expect(evaluateResearch({ userId: "fixture", plan: p, evidence: [e], claims: [claim(e, { id: "h2-claim", hypothesisId: "h2" })] })).rejects.toThrow("Invalid evaluation selection: unknown or mismatched original citation reference");
  });
  it("requires market evidence to have a matching hypothesis selection rather than reconstructing evidence IDs", async () => {
    const one = record("one"), two = record("two");
    resolvedEvaluation(evaluation([one,two]), {h0:["q0"]});
    await expect(evaluateResearch({ userId: "fixture", plan: plan(), evidence: [one, two], claims: [claim(one, { id: "one-claim" }), claim(two, { id: "two-claim" })] })).rejects.toThrow("Market reference must also be selected");
  });
  it("excludes withdrawn and explicitly excluded previous material from all evaluator context fields", async () => {
    const current = record("current"), excluded = record("EXCLUDED_ID", { text: "EXCLUDED_SECRET_TEXT", metadata: { excluded: true } });
    // An omitted record represents the caller's authorization-filtered/revoked material.
    const withdrawn = record("WITHDRAWN_ID", { text: "WITHDRAWN_SECRET_TEXT" });
    const previous = evaluation([excluded, withdrawn]);
    previous.summary = "EXCLUDED_SECRET_TEXT"; previous.unknowns = ["WITHDRAWN_SECRET_TEXT"];
    resolvedEvaluation(evaluation([current]));
    await evaluateResearch({ userId: "fixture", plan: plan(), evidence: [current, excluded], claims: [claim(current), claim(excluded), claim(withdrawn)], previous, dirtyHypothesisIds: ["h1"] });
    const context = mocks.json.mock.calls[0][3], serialized = JSON.stringify(context);
    for (const forbidden of [excluded.id, excluded.text, withdrawn.id, withdrawn.text]) expect(serialized).not.toContain(forbidden);
    expect(context.previous).toBeNull(); // Legacy judgment must not anchor the new projection.
    expect(context.frozenFindings).toEqual([]);
    expect(context.sources.map((s: { ref: string }) => s.ref)).toEqual(["s0"]);
  });
  it("does not freeze an unaffected old hypothesis after one of its supporting sources is unavailable", async () => {
    const current = record("current"), revoked = record("revoked", { text: "REVOKED_FROZEN_TEXT", hypothesisIds: ["h2"] });
    const p = plan(); p.hypotheses.push({ ...p.hypotheses[0], id: "h2" });
    const previous = evaluation([current]); previous.hypotheses.push({ ...evaluation([revoked]).hypotheses[0], hypothesisId: "h2", rationale: revoked.text });
    const next = evaluation([current]); next.hypotheses.push({ hypothesisId: "h2", status: "insufficient", supportingEvidenceIds: [], opposingEvidenceIds: [], rationale: "Source access withdrawn", gaps: ["Needs fresh material"], citations: [] });
    resolvedEvaluation(next);
    await evaluateResearch({ userId: "fixture", plan: p, evidence: [current], claims: [claim(current), claim(revoked, { hypothesisId: "h2" })], previous, dirtyHypothesisIds: ["h1"] });
    expect(JSON.stringify(mocks.json.mock.calls[0][3])).not.toContain(revoked.text);
    expect(mocks.json.mock.calls[0][3].frozenFindings).toEqual([]);
  });
  it("preserves an authorized unaffected finding and does not accept model citation replacements for it", async () => {
    const current = record("current"), unchanged = record("unchanged", { hypothesisIds: ["h2"] });
    const p = plan(); p.hypotheses.push({ ...p.hypotheses[0], id: "h2", requiresDirectFeedback: false });
    const previous = evaluation([current]); previous.hypotheses.push({ ...evaluation([unchanged]).hypotheses[0], hypothesisId: "h2" });
    previous.evaluationInputPolicy=EVALUATION_INPUT_POLICY; // Explicit current-projection positive fixture only.
    const fixtureInput={plan:p,evidence:[current,unchanged],claims:[claim(current),claim(unchanged,{hypothesisId:"h2"})]};previous.semanticReviewSummary=semanticReviewSummary({...fixtureInput,claims:fixtureReviewedClaims(fixtureInput)});
    resolvedEvaluation(evaluation([current]), {h1:["forged:0"]});
    await expect(evaluateResearch({ userId: "fixture", plan: p, evidence: [current, unchanged], claims: [claim(current),claim(unchanged,{hypothesisId:"h2"})], previous, dirtyHypothesisIds: ["h1"] })).rejects.toThrow("active hypothesis exactly once");
    expect(mocks.json.mock.calls[0][3].frozenFindings).toEqual([expect.objectContaining({hypothesisRef:"h1",status:previous.hypotheses[1].status})]);
    mocks.json.mockReset(); resolvedEvaluation(evaluation([current]));
    const result = await evaluateResearch({ userId: "fixture", plan: p, evidence: [current, unchanged], claims: [claim(current),claim(unchanged,{hypothesisId:"h2"})], previous, dirtyHypothesisIds: ["h1"] });
    expect(result.evaluation.hypotheses.find(h => h.hypothesisId === "h2")?.citations).toEqual(previous.hypotheses[1].citations);
  });
  it("rejects old or excluded claim references instead of resurrecting their previous quoted text", async () => {
    const e = record("edited"), stale = claim(e, { id: "stale", citations: [{ evidenceId: e.id, quote: "OLD_DELETED_PASSAGE" }] });
    resolvedEvaluation(evaluation([e]), {h0:["stale:0"]});
    await expect(evaluateResearch({ userId: "fixture", plan: plan(), evidence: [e], claims: [stale] })).rejects.toThrow("Invalid evaluation selection: unknown or mismatched original citation reference");
    for (const call of mocks.json.mock.calls) expect(JSON.stringify(call[3])).not.toContain("OLD_DELETED_PASSAGE");
  });
});
