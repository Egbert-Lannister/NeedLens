import { describe, it, expect, vi } from "vitest";
import path from "node:path";
import { FROZEN_ROOT, inspectDatabase, sha } from "./continue-benchmark-v07.mjs";
import { assertRepairSource, assertSavedReviewCache, readRepairSource, readReviewInput, home, REPAIR_SOURCE } from "./repair-provider-continuation-v07.mjs";
describe("repair source and cache safety, no API", () => {
  const fixture = { run: { status: "failed", stage: "evaluating", engineVersion: 3, serverAdvance: 0, revision: 1, leaseToken: null, leaseUntil: null, purged: false, objectiveHash: "296bb5bf1cde54a5a9a27785bfaf0873cc5bb962be4ad94c5e0dc6214757db2c" }, taskStatuses: { failed: 34, completed: 44 }, approvedPlans: 1 };
  const valid = () => ({ caseId: "sparse", metrics: { caseId: "sparse", kind: "provider_changed_continuation", status: "failed_not_accepted", stage: "evaluating" }, expectedFinal: fixture, actual: structuredClone(fixture), childExitCode: 1 });
  it("accepts only a closed failed unchanged revision-one checkpoint", () => { expect(() => assertRepairSource(valid())).not.toThrow(); });
  it("rejects leases, pending tasks, changed source, revision or nonterminal child", () => {
    for (const mutate of [(v: ReturnType<typeof valid>) => { v.actual.run.leaseToken = "held" as never; }, (v: ReturnType<typeof valid>) => { Object.assign(v.actual.taskStatuses, { pending: 1 }); }, (v: ReturnType<typeof valid>) => { v.actual.run.revision = 2; }, (v: ReturnType<typeof valid>) => { v.childExitCode = 0; }, (v: ReturnType<typeof valid>) => { v.actual.run.stage = "planning"; }]) { const v = valid(); mutate(v); expect(() => assertRepairSource(v)).toThrow(); }
  });
  it("never selects or overwrites retained semantic reviews", () => {
    const review = { model: "deepseek/old", reason: "original review" }, unit = { claim: { id: "claim" }, citationIndex: 0, review }, before = { retainedReviews: [{ claimId: "claim", citationIndex: 0, hash: sha(JSON.stringify(review)) }] };
    expect(assertSavedReviewCache(before, [unit], [])).toEqual({ retainedValidUnits: 1, validUnits: 1, eligibleUnits: 1, pendingUnits: 0 });
    expect(() => assertSavedReviewCache(before, [{ ...unit, review: undefined }], [])).toThrow();
    expect(() => assertSavedReviewCache(before, [unit], [unit])).toThrow();
    expect(() => assertSavedReviewCache(before, [{ ...unit, review: { ...review, model: "new" } }], [])).toThrow();
  });
  it("actual r5 terminal sparse database matches its final artifacts read-only", async () => {
    const source = await readRepairSource("sparse"); expect(source.checkpoint.run.status).toBe("failed"); expect(source.checkpoint.retainedReviews.length).toBe(299);
    const semantic = await vi.importActual<typeof import("../src/lib/research/v3/semantic-review")>(path.join(FROZEN_ROOT, "src/lib/research/v3/semantic-review.ts"));
    const evidence = await vi.importActual<typeof import("../src/lib/research/evidence")>(path.join(FROZEN_ROOT, "src/lib/research/evidence.ts"));
    const stored = readReviewInput(source.database), input = { ...stored, evidence: evidence.readEvidence(stored.evidenceRows) };
    expect(assertSavedReviewCache(source.checkpoint, semantic.semanticReviewUnits(input), semantic.selectSemanticReviewBatch(input))).toMatchObject({ retainedValidUnits: 299, pendingUnits: 0 });
    expect(inspectDatabase(path.join(home, REPAIR_SOURCE, "sparse-engine3/research.db"))).toEqual(source.checkpoint);
    await readRepairSource("sparse", source.hashes);
  });
});
