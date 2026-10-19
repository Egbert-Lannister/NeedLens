/** Repository-contained fixed real failures. Never model/semantic acceptance. */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import fixture from "./fixtures/r6-incomplete-bound-review.json";
const provider = vi.hoisted(() => ({ request: vi.fn(), usage: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: async () => ({ client: { chat: { completions: { create: provider.request } } }, model: "offline-fixed-r6", label: "offline" }) }));
vi.mock("@/lib/db", () => ({ prisma: { researchUsage: { create: provider.usage } } }));
import { assertBoundStatementReview, boundLocatorReviewPayload, reviewBoundStatements } from "./bound-evaluation-review";
import { assertBoundReviewFailureBatch } from "./bound-review-failure";
import { planBoundReviewBatches } from "./bound-review-contract";
import { BOUND_REVIEW_CONTRACT_POLICY, type BoundReviewInput } from "./bound-evaluation-types";

const sha = (value: Buffer) => createHash("sha256").update(value).digest("hex");
function original(name: string) {
  const file = fixture.files.find(f => f.name === name)!;
  const bytes = Buffer.from(file.base64, "base64");
  expect(bytes.length).toBe(file.bytes); expect(sha(bytes)).toBe(file.sha256);
  // Byte fixture is pinned below; archived-source equality is an explicit offline gate.
  return JSON.parse(bytes.toString("utf8"));
}
const failurePolicy = { reviewFailurePolicy: "isolated-check-failures-v1" as const, failureScope: { runId: "offline-r6", revision: 1, inputFingerprint: "a".repeat(64), taskId: "r6-fixed-review" } };
function input(current = false): BoundReviewInput {
  return { ...structuredClone(fixture.reviewInput) as BoundReviewInput, ...(current ? { ...failurePolicy, reviewContractPolicy: BOUND_REVIEW_CONTRACT_POLICY } : {}) };
}
beforeEach(() => { provider.request.mockReset(); provider.usage.mockReset().mockResolvedValue({}); });

it("pins complete R6 request/repair/response bytes and preserves the exact failed six-unit input", () => {
  expect(sha(readFileSync(path.resolve("src/lib/research/v3/fixtures/r6-incomplete-bound-review.json")))).toBe("8ce03b0b9b3eeff70f42305fb635a31b25a7a275825d2b0cb4d2c205908fe12b");
  const request = original("000031.request.json"), repair = original("000032.request.json");
  const payload = boundLocatorReviewPayload(input()).payload;
  expect(payload).toEqual(JSON.parse(request.messages[1].content));
  expect(JSON.parse(repair.messages[1].content).originalInput).toEqual(payload);
  for (const [name, types] of [["000031.response.raw.json", ["object", "string"]], ["000032.response.raw.json", ["object", "string", "string", "string"]]] as const) {
    const raw = original(name); expect(raw.choices[0].finish_reason).toBe("stop");
    const value = JSON.parse(raw.choices[0].message.content);
    expect(value.checks.map((c: unknown) => typeof c)).toEqual(types);
    expect(value.checks.filter((c: unknown) => typeof c === "object").map((c: {statementRef: string}) => c.statementRef)).toEqual(["s0"]);
  }
});

it("keeps R6 legacy failure blocked; explicit new review contract still rejects every incomplete original check", async () => {
  for (const current of [false, true]) {
    provider.request.mockReset().mockResolvedValueOnce(original("000031.response.raw.json")).mockResolvedValueOnce(original("000032.response.raw.json"));
    const value = input(current), before = structuredClone(value), result = await reviewBoundStatements(value);
    expect(provider.request).toHaveBeenCalledTimes(2); expect(value).toEqual(before);
    expect(result.audit.complete).toBe(false); expect(result.audit.reviewedStatementIds).toEqual([]);
    expect(result.reviews.map(r => r.status)).toEqual(Array(6).fill("failed"));
    expect(result.reviews.every(r => !("check" in r) && !("locatorCheck" in r))).toBe(true);
    if (!current) { expect(result.audit.technicalFailure).toBeUndefined(); continue; }
    const payload = boundLocatorReviewPayload(value).payload;
    expect(() => assertBoundReviewFailureBatch(value, payload, result.audit, result.reviews)).not.toThrow();
    expect(result.audit.technicalFailure?.attempts.map(a => a.responseSha256)).toEqual(["643baa72e05ca5c59c1ba669b40342671e4f939bfc4f54b9b5f212b6ca4658a8", sha(Buffer.from(original("000032.response.raw.json").choices[0].message.content))]);
    expect(() => assertBoundStatementReview(value.statements[0], result.reviews[0], { ...value, reviewContractPolicy: undefined })).toThrow();
    const first = provider.request.mock.calls[0][0], repair = provider.request.mock.calls[1][0];
    const firstPayload = JSON.parse(first.messages[1].content), repairPayload = JSON.parse(repair.messages[1].content);
    expect(firstPayload.responseContract.root.checks.exactLength).toBe(6);
    expect(firstPayload.responseContract.coverage.map((u: {statementRef: string}) => u.statementRef)).toEqual(["s0", "s1", "s2", "s3", "s4", "s5"]);
    expect(firstPayload.responseContract.check).toHaveProperty("qualificationChecks");
    expect(firstPayload.responseContract.check).toHaveProperty("omissionWitnesses");
    expect(repairPayload.originalInput).toEqual(firstPayload);
    expect(repairPayload.invalidOutput).toBe(original("000031.response.raw.json").choices[0].message.content);
    expect(first.messages[0].content).not.toContain("Return {checks:[{statementRef,atomic");
    expect(repair.messages[0].content).toContain("originalInput.responseContract");
  }
});

it("partitions all six exact candidates by registered obligations, without truncation or changing old batches", () => {
  const current = input(true), before = structuredClone(current.statements);
  const batches = planBoundReviewBatches(current.statements, current);
  expect(batches.map(b => b.length)).toEqual([3, 2, 1]); expect(batches.flat()).toEqual(before); expect(current.statements).toEqual(before);
  expect(planBoundReviewBatches(current.statements, input()).map(b => b.length)).toEqual([6]);
  const complex = structuredClone(before[0]); complex.text = Array.from({length: 14}, (_, i) => `Clause ${i};`).join("");
  expect(planBoundReviewBatches([complex, before[1]], current).map(b => b.length)).toEqual([1, 1]);
  expect(planBoundReviewBatches([complex], current)[0][0]).toEqual(complex);
});
