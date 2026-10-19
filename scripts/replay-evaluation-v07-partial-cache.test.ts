/** Read-only compatibility tests against retained r4 artifacts. Never calls a model. */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { root, batchPath, fileHash, readPartialReviewCache, assertLimitedReviewCompatibility, PARTIAL_REVIEW_COMPATIBILITY, assertPartialReviewReady, assertNoRetainedReviewSelected, assertRetainedReviewsPreserved } from "./replay-evaluation-v07.mjs";
import { readEvidence } from "../src/lib/research/evidence";
import { SEMANTIC_POLICY_REVISION, semanticReviewSummary, semanticReviewUnits, selectSemanticReviewBatch } from "../src/lib/research/v3/semantic-review";
import type { SemanticReviewInput } from "../src/lib/research/v3/semantic-review";

const guard = vi.hoisted(() => vi.fn(() => { throw Error("Offline test attempted a model call"); }));
vi.mock("../src/lib/research/model", () => ({ researchJson: guard }));

describe("explicit r4 partial semantic recovery, offline only", () => {
  const directory = batchPath("replay-semantic-20260929-r4");
  const tracked = ["input.json", "partial-reviewed-claims.json", "usage.json", "execution-started.json", "replay.db", "semantic-batches/0001.json", "semantic-batches/0002.json", "semantic-batches/0003-failed.json"];
  let before: string[], input: Record<string, unknown> & { claims: SemanticReviewInput["claims"] }, saved: Awaited<ReturnType<typeof readPartialReviewCache>>, originalSource: string, currentSource: string, semanticInput: SemanticReviewInput;
  beforeAll(async () => {
    before = await Promise.all(tracked.map(file => fileHash(path.join(directory, file))));
    input = JSON.parse(await readFile(path.join(directory, "input.json"), "utf8"));
    originalSource = await readFile(path.join(directory, "current-source/src/lib/research/v3/semantic-review.ts"), "utf8");
    currentSource = await readFile(path.join(root, "src/lib/research/v3/semantic-review.ts"), "utf8");
    saved = await readPartialReviewCache("replay-semantic-20260929-r4", input, before[0], "deepseek/deepseek-chat", PARTIAL_REVIEW_COMPATIBILITY);
    const partial = JSON.parse(await readFile(saved.filename, "utf8"));
    semanticInput = { plan: input.plan, evidence: readEvidence(input.evidenceRows), claims: partial.claims, corrections: input.corrections } as SemanticReviewInput;
  });
  afterAll(async () => {
    expect(guard).not.toHaveBeenCalled();
    expect(await Promise.all(tracked.map(file => fileHash(path.join(directory, file))))).toEqual(before);
  });
  const ready = () => ({ cache: saved.metadata, inputSha256: before[0], moduleSha256: saved.metadata.compatibility.currentModuleSha256, policyRevision: SEMANTIC_POLICY_REVISION,
    claims: semanticInput.claims, originalClaims: input.claims, summary: semanticReviewSummary(semanticInput), units: semanticReviewUnits(semanticInput), selectedUnits: selectSemanticReviewBatch(semanticInput) });

  it("permits only the four documented resource-bound edits", () => {
    const result = assertLimitedReviewCompatibility(originalSource, currentSource, PARTIAL_REVIEW_COMPATIBILITY);
    expect(result.previousModuleSha256).toBe("023b0123be4835f759f7eb3a1a8d6ed0046183912ca78065889ea615e96cb365");
    expect(result.currentModuleSha256).toBe("4d7f02c84635b73c5aa596b6df39af0824901d39a640f13a55865456634f3325");
    expect(() => assertLimitedReviewCompatibility(originalSource, currentSource.replaceAll("\r\n", "\n"), PARTIAL_REVIEW_COMPATIBILITY)).not.toThrow();
  });
  it("rejects the same policy string with any other semantic prompt change", () => {
    const changed = currentSource.replace("Not mentioning pain is NOT opposition.", "Not mentioning pain is opposition.");
    expect(changed).not.toBe(currentSource);
    expect(changed).toContain(SEMANTIC_POLICY_REVISION);
    expect(() => assertLimitedReviewCompatibility(originalSource, changed, PARTIAL_REVIEW_COMPATIBILITY)).toThrow(/beyond the approved resource-bound change/);
    expect(() => assertLimitedReviewCompatibility(originalSource, currentSource.replace("max(600)", "max(601)"), PARTIAL_REVIEW_COMPATIBILITY)).toThrow();
  });
  it("rejects an arbitrary old implementation or unnamed authorization", () => {
    expect(() => assertLimitedReviewCompatibility(originalSource, currentSource, "allow-any-hash")).toThrow(/named/);
    expect(() => assertLimitedReviewCompatibility(originalSource + "\n", currentSource, PARTIAL_REVIEW_COMPATIBILITY)).toThrow(/exact frozen r4/);
  });
  it("reconstructs exactly two persisted batches and retains all earlier failed usage separately", () => {
    expect(saved.metadata.completedBatches).toBe(2);
    expect(saved.metadata.reviewedUnits).toHaveLength(4);
    expect(saved.metadata.usageSource).toMatchObject({ calls: 4, successfulCalls: 2, failedCalls: 2, totalTokens: 24046, notAddedToNewUsage: true });
  });
  it("the current real selector recognizes four valid reviews and selects only pending units", () => {
    const check = ready();
    expect(check.summary).toMatchObject({ totalCitationUnits: 163, reviewedCitationUnits: 4, pendingCitationUnits: 159 });
    expect(check.units.filter(unit => unit.review)).toHaveLength(4);
    expect(check.selectedUnits.length).toBeGreaterThan(0);
    expect(() => assertPartialReviewReady(check)).not.toThrow();
    expect(() => assertNoRetainedReviewSelected(check.selectedUnits, saved.metadata)).not.toThrow();
    expect(() => assertRetainedReviewsPreserved(semanticInput.claims, saved.metadata)).not.toThrow();
  });
  it("rejects reselecting a completed unit even when a caller strips its review field", () => {
    const prior = saved.metadata.reviewedUnits[0];
    expect(() => assertNoRetainedReviewSelected([{ claimIndex: prior.claimIndex, citationIndex: prior.citationIndex }], saved.metadata)).toThrow(/rerun a completed unit/);
  });
  it("rejects stale fingerprints, missing reviews and changed original claims", () => {
    const altered = structuredClone(semanticInput.claims), first = saved.metadata.reviewedUnits[0];
    altered[first.claimIndex].semanticReview!.fingerprint = "invalid";
    const inputWithAltered = { ...semanticInput, claims: altered };
    expect(() => assertPartialReviewReady({ ...ready(), claims: altered, summary: semanticReviewSummary(inputWithAltered), units: semanticReviewUnits(inputWithAltered), selectedUnits: selectSemanticReviewBatch(inputWithAltered) })).toThrow();
    expect(() => assertRetainedReviewsPreserved(altered, saved.metadata)).toThrow(/modified or discarded/);
    const removed = structuredClone(semanticInput.claims);
    removed[first.claimIndex].semanticReview!.citations = [];
    expect(() => assertPartialReviewReady({ ...ready(), claims: removed })).toThrow(/invalid retained reviews/);
    const changed = structuredClone(semanticInput.claims);
    changed[first.claimIndex].statement += " changed";
    expect(() => assertPartialReviewReady({ ...ready(), claims: changed })).toThrow(/original claim/);
  });
  it("refuses a different source, immutable input or model without starting new work", async () => {
    await expect(readPartialReviewCache("replay-semantic-20260929-r3", input, before[0], "deepseek/deepseek-chat", PARTIAL_REVIEW_COMPATIBILITY)).rejects.toThrow(/only for the original r4/);
    await expect(readPartialReviewCache("replay-semantic-20260929-r4", input, "changed", "deepseek/deepseek-chat", PARTIAL_REVIEW_COMPATIBILITY)).rejects.toThrow(/input differs/);
    await expect(readPartialReviewCache("replay-semantic-20260929-r4", input, before[0], "another-model", PARTIAL_REVIEW_COMPATIBILITY)).rejects.toThrow(/model or scope/);
  });
});
