/** Offline harness checks only. No preparation directories, database writes or model calls. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { root, batchPath, fileHash, readReviewCache, assertOriginalClaims, assertCachedReviewReady, assertReplayModelPurpose } from "./replay-evaluation-v07.mjs";

const originals = [{ id: "a", statement: "original", citations: [{ evidenceId: "e", quote: "text" }] }, { id: "b", statement: "another" }];
const reviewed = originals.map(claim => ({ ...claim, semanticReview: { protocolVersion: 1, citations: [] } }));
const readiness = () => ({ cache: { originalInputSha256: "input", semanticReviewModuleSha256: "module", protocolVersion: 1, totalCitationUnits: 2, reviewedCitationUnits: 2 }, inputSha256: "input", moduleSha256: "module", claims: reviewed, originalClaims: originals,
  summary: { reviewer: "ai", protocolVersion: 1, totalCitationUnits: 2, reviewedCitationUnits: 2, pendingCitationUnits: 0 }, selectedUnits: [] });

test("review annotations alone preserve original claim content and order", () => assert.doesNotThrow(() => assertOriginalClaims(reviewed, originals)));
test("changed, missing or reordered original claims are rejected", () => {
  assert.throws(() => assertOriginalClaims([{ ...reviewed[0], statement: "changed" }, reviewed[1]], originals), /original claim/);
  assert.throws(() => assertOriginalClaims(reviewed.slice(1), originals), /original claim/);
  assert.throws(() => assertOriginalClaims([...reviewed].reverse(), originals), /original claim/);
});
test("complete compatible cache is eligible without fresh review", () => assert.doesNotThrow(() => assertCachedReviewReady(readiness())));
test("changed original input or semantic policy rejects cache", () => {
  for (const field of ["inputSha256", "moduleSha256"]) assert.throws(() => assertCachedReviewReady({ ...readiness(), [field]: "changed" }), /fingerprint changed/);
});
test("pending units, changed eligibility and a nonempty selector reject cache", () => {
  for (const change of [{ pendingCitationUnits: 1 }, { totalCitationUnits: 1 }, { reviewedCitationUnits: 1 }, { protocolVersion: 2 }]) {
    const check = readiness();
    assert.throws(() => assertCachedReviewReady({ ...check, summary: { ...check.summary, ...change } }), /incomplete or incompatible/);
  }
  assert.throws(() => assertCachedReviewReady({ ...readiness(), selectedUnits: [{}] }), /incomplete or incompatible/);
});
test("cached replay rejects any non-evaluator model purpose before calling", () => {
  const cache = { batch: "prior" };
  assert.doesNotThrow(() => assertReplayModelPurpose(cache, "research_v3_evaluation"));
  for (const purpose of ["research_v3_semantic_review", "research_v3_claims", "unknown"]) assert.throws(() => assertReplayModelPurpose(cache, purpose), /evaluator model calls only/);
  assert.doesNotThrow(() => assertReplayModelPurpose(undefined, "research_v3_semantic_review"));
});
test("real r3 cache accounts for all 22 batches / 163 units without touching prior files", async () => {
  const batch = "replay-semantic-20260929-r3", directory = batchPath(batch);
  const tracked = ["input.json", "reviewed-claims.json", "usage.json", "execution-started.json", "replay.db"];
  const before = await Promise.all(tracked.map(file => fileHash(path.join(directory, file))));
  const input = JSON.parse(await readFile(path.join(directory, "input.json"), "utf8"));
  const result = await readReviewCache(batch, input, before[0], "deepseek/deepseek-chat");
  assert.equal(result.metadata.completedBatches, 22);
  assert.equal(result.metadata.reviewedCitationUnits, 163);
  assert.equal(result.metadata.totalCitationUnits, 163);
  assert.equal(result.metadata.usageSource.reviewCalls, 22);
  assert.equal(result.metadata.usageSource.notAddedToNewUsage, true);
  assert.equal(result.metadata.reviewedClaimsSha256, before[1]);
  await assert.rejects(readReviewCache(batch, input, "different-input", "deepseek/deepseek-chat"), /input differs/);
  await assert.rejects(readReviewCache(batch, input, before[0], "different-model"), /same explicitly approved/);
  const claims = JSON.parse(await readFile(result.filename, "utf8"));
  const summary = JSON.parse(await readFile(path.join(directory, "semantic-review.json"), "utf8"));
  const moduleSha256 = await fileHash(path.join(root, "src/lib/research/v3/semantic-review.ts"));
  const check = { cache: result.metadata, inputSha256: before[0], moduleSha256, claims, originalClaims: input.claims, summary, selectedUnits: [] };
  if (moduleSha256 === result.metadata.semanticReviewModuleSha256) assert.doesNotThrow(() => assertCachedReviewReady(check));
  else assert.throws(() => assertCachedReviewReady(check), /fingerprint changed/);
  assert.deepEqual(await Promise.all(tracked.map(file => fileHash(path.join(directory, file)))), before);
});
