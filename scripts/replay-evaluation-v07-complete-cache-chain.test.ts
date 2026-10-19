/** Completed r5 <- r4 cache: original artifacts are read-only, model calls forbidden. */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { root, batchPath, fileHash, readReviewCache, assertCachedReviewReady, assertReplayModelPurpose, reconstructSuccessfulReviewClaims } from "./replay-evaluation-v07.mjs";
import { readEvidence } from "../src/lib/research/evidence";
import { semanticReviewSummary, selectSemanticReviewBatch } from "../src/lib/research/v3/semantic-review";
const guard = vi.hoisted(() => vi.fn(() => { throw Error("Offline chain test attempted a model call"); }));
vi.mock("../src/lib/research/model", () => ({ researchJson: guard }));

describe("complete r5-to-r4 review chain for evaluation-only replay", () => {
  const directory = batchPath("replay-semantic-20260929-r5"), ancestor = batchPath("replay-semantic-20260929-r4");
  const files = ["input.json", "reviewed-claims.json", "usage.json", "execution-started.json", "replay.db", "reused-partial-reviewed-claims.json"].map(file => path.join(directory, file)).concat(["input.json", "partial-reviewed-claims.json", "usage.json", "execution-started.json", "replay.db"].map(file => path.join(ancestor, file)));
  let before: string[], cache: Awaited<ReturnType<typeof readReviewCache>>, input: any, claims: any[], prepared: any, batches: any[], reconstructedInput: any;
  beforeAll(async () => {
    before = await Promise.all(files.map(fileHash));
    input = JSON.parse(await readFile(path.join(directory, "input.json"), "utf8"));
    cache = await readReviewCache("replay-semantic-20260929-r5", input, before[0], "deepseek/deepseek-chat");
    claims = JSON.parse(await readFile(cache.filename, "utf8"));
    prepared = JSON.parse(await readFile(path.join(directory, "preparation.json"), "utf8"));
    const seed = JSON.parse(await readFile(path.join(directory, "reused-partial-reviewed-claims.json"), "utf8"));
    batches = await Promise.all((await readdir(path.join(directory, "semantic-batches"))).sort().map(async file => JSON.parse(await readFile(path.join(directory, "semantic-batches", file), "utf8"))));
    reconstructedInput = { originalClaims: input.claims, seedClaims: seed.claims, inheritedReview: prepared.partialReviewCache, batches, inputSha256: before[0], sourceSha256: cache.metadata.originalSourceSha256 };
  });
  afterAll(async () => {
    expect(guard).not.toHaveBeenCalled();
    expect(await Promise.all(files.map(fileHash))).toEqual(before);
  });
  it("accounts for the explicit 62+2 batches and 159+4 units, keeping both usage histories", () => {
    expect(cache.metadata).toMatchObject({ completedBatches: 64, localCompletedBatches: 62, inheritedCompletedBatches: 2, reviewedCitationUnits: 163, totalCitationUnits: 163 });
    expect(cache.metadata.inheritedReview).toMatchObject({ batch: "replay-semantic-20260929-r4", completedBatches: 2, reviewedCitationUnits: 4 });
    expect(cache.metadata.usageSources).toMatchObject([
      { batch: "replay-semantic-20260929-r5", calls: 64, totalTokens: 451982, sourceStatus: "failed_not_accepted", sourcePhase: "evaluating", notAddedToNewUsage: true },
      { batch: "replay-semantic-20260929-r4", calls: 4, failedCalls: 2, totalTokens: 24046, notAddedToNewUsage: true },
    ]);
  });
  it("reconstructs the final claims exactly and the real current selector has no pending review", async () => {
    const rebuilt = reconstructSuccessfulReviewClaims(reconstructedInput);
    expect(rebuilt.units).toBe(163);
    expect(rebuilt.claims).toEqual(claims);
    const semanticInput = { plan: input.plan, evidence: readEvidence(input.evidenceRows), claims, corrections: input.corrections };
    const summary = semanticReviewSummary(semanticInput), selectedUnits = selectSemanticReviewBatch(semanticInput);
    const moduleSha256 = await fileHash(path.join(root, "src/lib/research/v3/semantic-review.ts"));
    expect(summary).toMatchObject({ reviewedCitationUnits: 163, totalCitationUnits: 163, pendingCitationUnits: 0 });
    expect(selectedUnits).toHaveLength(0);
    expect(() => assertCachedReviewReady({ cache: cache.metadata, inputSha256: before[0], moduleSha256, claims, originalClaims: input.claims, summary, selectedUnits })).not.toThrow();
  });
  it("rejects reselecting an inherited unit, altered claims and batch provenance", () => {
    const duplicate = structuredClone(batches), unit = prepared.partialReviewCache.reviewedUnits[0];
    duplicate[0].selectedUnits.push({ claimId: unit.claimId, citationIndex: unit.citationIndex, fingerprint: unit.fingerprint });
    expect(() => reconstructSuccessfulReviewClaims({ ...reconstructedInput, batches: duplicate })).toThrow(/repeated citation unit/);
    const changed = structuredClone(batches); changed[0].reviewedClaims[0].statement += " changed";
    expect(() => reconstructSuccessfulReviewClaims({ ...reconstructedInput, batches: changed })).toThrow(/changed original claims/);
    const wrongProvenance = structuredClone(batches); wrongProvenance[0].sourceSha256 = "changed";
    expect(() => reconstructSuccessfulReviewClaims({ ...reconstructedInput, batches: wrongProvenance })).toThrow(/provenance/);
  });
  it("keeps the complete-cache model guard restricted to evaluation, not semantic review", () => {
    expect(() => assertReplayModelPurpose(cache.metadata, "research_v3_evaluation")).not.toThrow();
    expect(() => assertReplayModelPurpose(cache.metadata, "research_v3_semantic_review")).toThrow(/evaluator model calls only/);
  });
});
