import { describe, expect, it } from "vitest";
import type { EvidenceRecord, ResearchEvaluation } from "../types";
import type { ResearchGap } from "./types";
import { evaluationInformationKeys } from "./information-gain";

function evidence(id: string, extra: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return { id, sourceId: "github", externalId: id, url: `https://github.com/example/tool/issues/${id}`, text: `Original user statement ${id}`, kind: "discussion", retrievedAt: "2026-09-28T00:00:00Z", language: "en", market: "US", metadata: { marketVerified: true }, method: "api", completeness: "full", independentKey: `thread-${id}`, contentHash: `hash-${id}`, hypothesisIds: ["h1"], ...extra };
}
function gap(extra: Partial<ResearchGap> = {}): ResearchGap {
  return { id: "stable-gap", hypothesisId: "h1", kind: "pain_intensity", language: "en", region: "US", question: "Recurring pain?", expectedInformation: "Original repeated experience", status: "answered", ...extra };
}
function evaluation(support: EvidenceRecord[], oppose: EvidenceRecord[] = []): ResearchEvaluation {
  return { hypotheses: [{ hypothesisId: "h1", status: support.length && oppose.length ? "conflicted" : support.length ? "supported" : "refuted", supportingEvidenceIds: support.map(e => e.id), opposingEvidenceIds: oppose.map(e => e.id), rationale: "Fixture interpretation", gaps: [], citations: [...support, ...oppose].map(e => ({ evidenceId: e.id, quote: e.text })) }], sufficiency: "partial", opportunity: "uncertain", summary: "Engineering fixture", marketFindings: [], conflicts: [], unknowns: [], nextActions: [], needsUserEvidence: false, suggestedTasks: [] };
}
const keyTypes = (keys: string[]) => keys.map(k => JSON.parse(k)[0]);

describe("conservative evaluation information milestones", () => {
  it("counts an original-backed answered gap and hypothesis state once, not rationale rewording", () => {
    const e = evidence("1"), first = evaluationInformationKeys(evaluation([e]), [gap()], [e]);
    expect(keyTypes(first).sort()).toEqual(["evaluation-gap-v1", "evaluation-state-v1"]);
    const changed = evaluation([e]); changed.summary = "New prose"; changed.hypotheses[0].rationale = "Cosmetic wording";
    expect(evaluationInformationKeys(changed, [gap({ id: "new-db-id", expectedInformation: "Reworded", question: "Same idea" })], [e])).toEqual(first);
  });
  it("does not count a new revision ID or syndicated quote as a new milestone", () => {
    const first = evidence("1"), copied = evidence("new-revision-id", { text: first.text, contentHash: first.contentHash });
    expect(evaluationInformationKeys(evaluation([first]), [gap()], [first])).toEqual(evaluationInformationKeys(evaluation([copied]), [gap()], [copied]));
  });
  it("counts support, conflict, and resolution states only once in the accumulated union", () => {
    const one = evidence("one"), two = evidence("two"), gaps = [gap({ status: "open" })];
    const support = evaluationInformationKeys(evaluation([one]), gaps, [one, two]);
    const conflict = evaluationInformationKeys(evaluation([one], [two]), gaps, [one, two]);
    const refuted = evaluationInformationKeys(evaluation([], [two]), gaps, [one, two]);
    const known = new Set([...support, ...conflict, ...refuted]);
    expect(known.size).toBe(3);
    expect([...support, ...conflict, ...refuted].filter(k => !known.has(k))).toEqual([]);
  });
  it("requires genuine opposing source text and never manufactures conflict from the same repost", () => {
    const one = evidence("one"), copy = evidence("copy", { text: one.text, contentHash: one.contentHash });
    expect(evaluationInformationKeys(evaluation([one], [copy]), [gap()], [one, copy])).toEqual([]);
    const missing = evaluation([one]); missing.hypotheses[0].status = "conflicted";
    expect(evaluationInformationKeys(missing, [gap()], [one])).toEqual([]);
  });
  it("does not count empty, nonexistent, mismatched-hypothesis, or non-verbatim evidence", () => {
    const one = evidence("one"), value = evaluation([one]);
    expect(evaluationInformationKeys(value, [gap()], [])).toEqual([]);
    expect(evaluationInformationKeys(value, [gap()], [{ ...one, text: "" }])).toEqual([]);
    expect(evaluationInformationKeys(value, [gap()], [{ ...one, hypothesisIds: ["h2"] }])).toEqual([]);
    value.hypotheses[0].citations![0].quote = "Imagined quote";
    expect(evaluationInformationKeys(value, [gap()], [one])).toEqual([]);
  });
  it("excludes snippets, marketing, manual inference, deleted, excluded, and superseded material", () => {
    const originals = [evidence("snippet", { kind: "search_snippet" }), evidence("marketing", { kind: "product_description" }), evidence("manual", { kind: "manual" }), evidence("partial-snippet", { completeness: "snippet" }), ...["excluded", "deleted", "superseded"].map(flag => evidence(flag, { metadata: { [flag]: true, marketVerified: true } }))];
    for (const e of originals) expect(evaluationInformationKeys(evaluation([e]), [gap()], [e])).toEqual([]);
  });
  it("never uses another language or region, nor a requested-but-unverified region", () => {
    const e = evidence("us");
    for (const market of [gap({ language: "zh" }), gap({ region: "GB" })]) expect(evaluationInformationKeys(evaluation([e]), [market], [e])).toEqual([]);
    for (const metadata of [{}, { marketVerified: false }, { marketVerified: true, languageVerified: false }]) {
      const unknown = { ...e, metadata };
      expect(evaluationInformationKeys(evaluation([unknown]), [gap()], [unknown])).toEqual([]);
    }
  });
  it("does not transfer cross-market opposition into a market-local conflict", () => {
    const en = evidence("en"), zh = evidence("zh", { language: "zh", market: "CN" });
    expect(evaluationInformationKeys(evaluation([en], [zh]), [gap(), gap({ language: "zh", region: "CN" })], [en, zh])).toEqual([]);
  });
  it("requires no unresolved hypothesis gaps before trusting an answered gap flag", () => {
    const e = evidence("one"), value = evaluation([e]); value.hypotheses[0].gaps = ["Still missing a relevant audience"];
    expect(keyTypes(evaluationInformationKeys(value, [gap()], [e]))).toEqual(["evaluation-state-v1"]);
    for (const status of ["open", "user_required"] as const) expect(keyTypes(evaluationInformationKeys(evaluation([e]), [gap({ status })], [e]))).toEqual(["evaluation-state-v1"]);
  });
  it("does not let public payment statements or self-report resolve behavior/payment uncertainty", () => {
    const e = evidence("payment", { text: "I would pay for this." });
    expect(keyTypes(evaluationInformationKeys(evaluation([e]), [gap({ kind: "payment_behavior" })], [e]))).toEqual(["evaluation-state-v1"]);
    const report = evidence("report", { kind: "manual", metadata: { directFeedbackVerified: true, resultKind: "self_report", marketVerified: true, paymentVerified: false } });
    expect(keyTypes(evaluationInformationKeys(evaluation([report]), [gap({ kind: "payment_behavior" })], [report]))).toEqual(["evaluation-state-v1"]);
  });
  it("can count a user-attested behavioral observation while keeping payment unverified", () => {
    const e = evidence("observed", { kind: "manual", metadata: { directFeedbackVerified: true, resultKind: "observed", marketVerified: true, paymentVerified: false, independentlyVerified: false } });
    expect(keyTypes(evaluationInformationKeys(evaluation([e]), [gap({ kind: "payment_behavior" })], [e])).sort()).toEqual(["evaluation-gap-v1", "evaluation-state-v1"]);
    expect(e.metadata?.paymentVerified).toBe(false);
  });
  it("requires an approved gap market and does not count insufficient or duplicate-ID evaluation", () => {
    const e = evidence("one"), value = evaluation([e]);
    expect(evaluationInformationKeys(value, [], [e])).toEqual([]);
    expect(evaluationInformationKeys(value, [gap()], [e, e])).toEqual([]);
    value.hypotheses[0].status = "insufficient";
    expect(evaluationInformationKeys(value, [gap()], [e])).toEqual([]);
  });
});
