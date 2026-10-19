import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildNeutralAuditPacket, readClosedAuditSlice, prepareVersionedAuditReview } from "./prepare-versioned-audit-review-v07.mjs";
const hash = value => createHash("sha256").update(value).digest("hex");
function event(origin = "new_unit_review", reason = "Current reviewed interpretation", id = "PRIVATE_CLAIM_ID") {
  const record = { id: "PRIVATE_RECORD_ID", sourceId: "web", url: "https://example.com/original", title: "Public source title", author: "Source author", text: "Original exact passage. Full surrounding source text is retained.", hypothesisIds: ["PRIVATE_HYPOTHESIS_ID"], language: "en", kind: "discussion", market: "US", method: "api", completeness: "partial", publishedAt: "2024-01-01T00:00:00.000Z", retrievedAt: "2026-01-01T00:00:00.000Z", metadata: { languageVerified: true, marketVerified: true, storefront: "us", paymentVerified: false, directFeedbackVerified: false, model: "PRIVATE_MODEL", cookie: "PRIVATE_COOKIE", reviewedAt: "PRIVATE_RUNTIME_DATE", arbitrary: "PRIVATE_METADATA" } };
  const hypothesis = { id: "PRIVATE_HYPOTHESIS_ID", question: "Does this task recur?", importance: "core", requiresDirectFeedback: true };
  const claim = { id, hypothesisId: hypothesis.id, statement: "Initial fallible interpretation", language: "en", region: "US", limitations: ["Original uncertainty"], citations: [{ evidenceId: record.id, quote: "Original exact passage." }] };
  const plan = { objective: "Investigate task recurrence", targetUsers: "Independent users", hypotheses: [hypothesis], markets: [{ language: "en", region: "US", priority: 1 }] };
  const review = { citationIndex: 0, audienceFit: "uncertain", grounding: "qualified", role: "context", groundedStatement: "Attributed source observation", reason, limitations: ["Not a verified purchase"], model: "PRIVATE_MODEL", reviewedAt: "PRIVATE_RUNTIME_DATE" };
  const projection = { objective: plan.objective, targetUsers: plan.targetUsers, hypothesis, market: { language: claim.language, region: claim.region }, unit: { quote: claim.citations[0].quote, originalUnverifiedStatement: claim.statement, sourceContext: { url: record.url, sourceId: record.sourceId } }, corrections: [] };
  return { protocol: "append-only-review-audit-v1", type: "review-version", origin, key: `${id}:0`, lineage: { engine: "PRIVATE_ENGINE", batch: "PRIVATE_BATCH", path: "PRIVATE_PATH" }, review, reviewHash: hash(JSON.stringify(review)), projection, projectionHash: hash(JSON.stringify(projection)), canonicalProof: { plan, claims: [claim], evidence: [record], corrections: [] } };
}
const opaque = "0123456789abcdef01234567";
async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "need2code-audit-fixture-"));
  t.after(async () => {
    const resolved = path.resolve(directory);
    assert.equal(path.dirname(resolved), path.resolve(tmpdir()));
    assert.ok(path.basename(resolved).startsWith("need2code-audit-fixture-"));
    await rm(resolved, { recursive: true });
  });
  await mkdir(path.join(directory, "review-audits"));
  return directory;
}
async function save(directory, sequence, value) {
  const bytes = JSON.stringify(value) + "\n";
  const filename = `${String(sequence).padStart(5, "0")}-${value.type}-${hash(bytes).slice(0, 16)}.json`;
  const file = path.join(directory, "review-audits", filename); await writeFile(file, bytes, { flag: "wx" }); return file;
}

test("neutral packet selects latest allowed completed version, excludes seed and removes all runtime identity", () => {
  const seed = event("source-current-valid", "Old seeded interpretation", "PRIVATE_SEED_CLAIM");
  const first = event(), latest = event("authorized_append_only_rereview", "Latest interpretation");
  const { packet, diagnostics } = buildNeutralAuditPacket([seed, first, latest], opaque);
  assert.equal(packet.audits.length, 1); assert.equal(packet.audits[0].reason, "Latest interpretation");
  assert.equal(diagnostics.seedReviewsExcluded, 1); assert.equal(diagnostics.selectedRereviews, 1);
  assert.equal(packet.evidence[0].text, first.canonicalProof.evidence[0].text);
  assert.equal(packet.evidence[0].publishedAt, "2024-01-01T00:00:00.000Z"); assert.equal(packet.evidence[0].retrievedAt, "2026-01-01T00:00:00.000Z");
  assert.equal(packet.evidence[0].metadata.storefront, "us"); assert.equal(packet.evidence[0].metadata.paymentVerified, false);
  assert.doesNotMatch(JSON.stringify(packet), /PRIVATE_|Old seeded|reviewedAt|fingerprint|lineage/);
  assert.equal(packet.audits[0].evidenceId, packet.evidence[0].id); assert.equal(packet.audits[0].hypothesisId, packet.hypotheses[0].id);
});
test("closed progress sequence excludes files appended beyond its upper bound", async t => {
  const directory = await fixture(t); await save(directory, 1, event()); await save(directory, 2, event("new_unit_review", "FUTURE_REVIEW", "FUTURE_CLAIM"));
  await writeFile(path.join(directory, "progress.json"), JSON.stringify({ audit: { writeOnceAuditFiles: 1 } }));
  const slice = await readClosedAuditSlice(directory); assert.equal(slice.upperSequence, 1); assert.equal(slice.events.length, 1);
  assert.doesNotMatch(JSON.stringify(buildNeutralAuditPacket(slice.events, opaque).packet), /FUTURE_REVIEW/);
});

test("explicit live execution scope excludes inherited and imported reviews without exposing runtime tags", () => {
  const scope={kind:"live_continuation",batch:"current-batch",caseId:"consumer"};
  const inherited=event("new_unit_review","Inherited old result","old");
  const imported={...event("new_unit_review","Imported result","imported"),execution:{kind:"historical_probe_import",probeBatch:"probe-batch"}};
  const live={...event("new_unit_review","Fresh result","new"),execution:{...scope,model:"PRIVATE_MODEL"}};
  const other={...event("new_unit_review","Other live case","other"),execution:{...scope,caseId:"specific"}};
  const {packet,diagnostics}=buildNeutralAuditPacket([inherited,imported,live,other],opaque,scope);
  assert.equal(packet.audits.length,1);assert.equal(packet.audits[0].reason,"Fresh result");assert.equal(diagnostics.otherExecutionReviewsExcluded,3);
  assert.doesNotMatch(JSON.stringify(packet),/current-batch|probe-batch|PRIVATE_|live_continuation|Inherited|Imported|Other live/);
  assert.throws(()=>buildNeutralAuditPacket([imported],opaque,scope),{code:"NO_NEW_COMPLETED_REVIEWS"});
  assert.throws(()=>buildNeutralAuditPacket([live],opaque,{...scope,kind:"historical_probe_import"}),{code:"INVALID_EXECUTION_SCOPE"});
});
test("an incomplete closed sequence fails rather than auditing only available files", async t => {
  const directory = await fixture(t); await save(directory, 1, event());
  await writeFile(path.join(directory, "progress.json"), JSON.stringify({ audit: { writeOnceAuditFiles: 2 } }));
  await assert.rejects(readClosedAuditSlice(directory), { code: "INCOMPLETE_CLOSED_SEQUENCE" });
});
test("a changed closed file fails its filename hash before content is trusted", async t => {
  const directory = await fixture(t), file = await save(directory, 1, event());
  await writeFile(path.join(directory, "progress.json"), JSON.stringify({ audit: { writeOnceAuditFiles: 1 } })); await writeFile(file, "{}");
  await assert.rejects(readClosedAuditSlice(directory), { code: "AUDIT_FILE_HASH_MISMATCH" });
});
test("a non-exact quote or wrong record is rejected, not inferred from another source", () => {
  const notExact = event(); notExact.canonicalProof.evidence[0].text = "Different source content";
  assert.throws(() => buildNeutralAuditPacket([notExact], opaque), { code: "QUOTE_NOT_EXACT_ORIGINAL" });
  const wrongRecord = event(); wrongRecord.canonicalProof.evidence[0].id = "other";
  assert.throws(() => buildNeutralAuditPacket([wrongRecord], opaque), { code: "QUOTE_NOT_EXACT_ORIGINAL" });
});
test("review hashes and projection ownership are checked independently of the outer filename", () => {
  const badReview = event(); badReview.review.reason = "Changed review";
  assert.throws(() => buildNeutralAuditPacket([badReview], opaque), { code: "AUDIT_PAYLOAD_HASH_MISMATCH" });
  const badProjection = event(); badProjection.projection.unit.originalUnverifiedStatement = "Different claim"; badProjection.projectionHash = hash(JSON.stringify(badProjection.projection));
  assert.throws(() => buildNeutralAuditPacket([badProjection], opaque), { code: "PROJECTION_PROOF_MISMATCH" });
});
test("seed-only and inconsistent original versions cannot become a new-review packet", () => {
  assert.throws(() => buildNeutralAuditPacket([event("source-current-valid")], opaque), { code: "NO_NEW_COMPLETED_REVIEWS" });
  const first = event(), second = event("new_unit_review", "Other review", "other-claim"); second.canonicalProof.evidence[0].text += " Changed original.";
  assert.throws(() => buildNeutralAuditPacket([first, second], opaque), { code: "CHANGED_ORIGINAL_IDENTITY" });
});
test("preparation writes a new neutral packet and leaves every source file byte-identical", async t => {
  const directory = await fixture(t), file = await save(directory, 1, event());
  const progress = path.join(directory, "progress.json"); await writeFile(progress, JSON.stringify({ audit: { writeOnceAuditFiles: 1 } }));
  const before = await readFile(file), progressBefore = await readFile(progress);
  const result = await prepareVersionedAuditReview(directory, path.join(directory, "output"));
  assert.equal(result.upperSequence, 1); assert.equal(result.selectedReviews, 1);
  assert.deepEqual(await readFile(file), before); assert.deepEqual(await readFile(progress), progressBefore);
  const packet = JSON.parse(await readFile(result.path, "utf8")); assert.equal(packet.opaqueAuditId, result.opaqueAuditId);
  assert.equal(packet.scope, "saved_new_and_rereviewed_interpretations_only_no_final_report");
});
