import { test } from "node:test";
import assert from "node:assert/strict";
import { neutralPacket } from "./prepare-fidelity-blind-review-v07.mjs";

const fixture = () => {
  const original = { hypothesisId: "secret-h", statement: "Fallible framing", stance: "context", limitations: ["unverified"], language: "zh", citations: [{ evidenceId: "secret-e", quote: "仍在开发中" }] };
  const review = { citationIndex: 0, audienceFit: "uncertain", grounding: "explicit", role: "context", groundedStatement: "仍在开发中", reason: "Limited public statement", limitations: [], model: "secret-model", reviewedAt: "secret-time" };
  const claim = { ...original, semanticReview: { policyRevision: "secret-policy", fingerprint: "secret-fingerprint", citations: [review] } };
  return { corpus: { input: { plan: { objective: "question", targetUsers: "audience", hypotheses: [{ id: "secret-h", question: "q" }], markets: [{ language: "zh" }] },
    claims: [original], evidence: [{ id: "secret-e", sourceId: "forum", text: "功能仍在开发中", author: "author", language: "zh", metadata: { marketVerified: false } }] } }, outputs: { old: [claim], new: [structuredClone(claim)] } };
};
test("neutral projection preserves all source qualifiers and output clauses while hiding identity", () => {
  const { corpus, outputs } = fixture();
  const packet = neutralPacket(corpus, outputs, ["new", "old"], "a".repeat(24));
  assert.equal(packet.versions.length, 2);
  assert.equal(packet.versions[0].interpretations[0].interpretation.groundedStatement, "仍在开发中");
  assert.equal(packet.evidence[0].text, "功能仍在开发中");
  assert.equal(packet.evidence[0].author, "author");
  assert.equal(packet.evidence[0].marketVerified, false);
  for (const secret of ["secret-h", "secret-e", "secret-model", "secret-time", "secret-policy", "secret-fingerprint"]) assert.ok(!JSON.stringify(packet).includes(secret));
  assert.equal(packet.versions[0].interpretations[0].pairId, packet.versions[1].interpretations[0].pairId);
});
test("reversing arms changes only association, not source or interpreted content", () => {
  const { corpus, outputs } = fixture(); outputs.new[0].semanticReview.citations[0].reason = "Different exact reason";
  const a = neutralPacket(corpus, outputs, ["old", "new"], "b".repeat(24));
  const b = neutralPacket(corpus, outputs, ["new", "old"], "b".repeat(24));
  assert.deepEqual(a.evidence, b.evidence);
  assert.deepEqual(a.versions[0].interpretations[0].interpretation, b.versions[1].interpretations[0].interpretation);
});
test("reject invalid arms, missing review and nonliteral citation", () => {
  for (const mutate of [x => { x.outputs.new = []; }, x => { x.outputs.new[0].semanticReview.citations = []; }, x => { x.corpus.input.evidence[0].text = "unrelated"; }]) {
    const x = fixture(); mutate(x); assert.throws(() => neutralPacket(x.corpus, x.outputs, ["new", "old"], "c".repeat(24)));
  }
  const x = fixture(); assert.throws(() => neutralPacket(x.corpus, x.outputs, ["new", "new"], "c".repeat(24)));
});
