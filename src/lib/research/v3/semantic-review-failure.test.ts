import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
const fixture = vi.hoisted(() => ({ request: vi.fn(), usage: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: async () => ({ client: { chat: { completions: { create: fixture.request } } }, model: "offline-fixed-response", label: "offline" }) }));
vi.mock("@/lib/db", () => ({ prisma: { researchUsage: { create: fixture.usage } } }));
import { ResearchModelError, researchJson, withResearchUsage } from "../model";
import { currentSemanticReviewFailure, ISOLATED_REVIEW_FAILURE_POLICY, recordSemanticReviewBatchFailure, semanticReviewFailureSummarySchema } from "./semantic-review-failure";
import type { SemanticReviewUnit } from "./semantic-review";
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const scope = { runId: "isolated-test-run", revision: 1 }, policy = ISOLATED_REVIEW_FAILURE_POLICY;
function unit() {
  return { claimIndex: 0, citationIndex: 0, fingerprint: sha("complete-current-semantic-input"), hypothesisRequiresDirectFeedback: true,
    claim: { id: "c1", hypothesisId: "h1", language: "en", semanticKey: "k1", statement: "Unverified interpretation", stance: "oppose", citations: [{ evidenceId: "e1", quote: " Exact original. " }], evidenceIds: ["e1"], limitations: [], relation: "new", independentKeys: ["upstream-1"] },
    record: { id: "e1", sourceId: "manual", kind: "discussion", url: "https://example.org/a", title: "Synthetic", text: "Before Exact original. After", language: "en", method: "manual", completeness: "full", retrievedAt: "2026-10-15T00:00:00.000Z", contentHash: sha("Before Exact original. After"), independentKey: "upstream-1", hypothesisIds: ["h1"] },
  } as SemanticReviewUnit;
}
function error() {
  return new ResearchModelError("Synthetic definite malformed responses", "INVALID_MODEL_OUTPUT", { attempts: [1, 2].map(i => ({ finishReason: "stop", outputTokens: 20, outputCharacters: 100, failureKind: "json_parse", jsonFailure: "duplicate_keys", responseSha256: sha(String(i)) })) });
}
function record(u = unit(), failure: unknown = error()) { return recordSemanticReviewBatchFailure({ claims: [u.claim], scope, policy, batch: [u], payload: { registered: "u0" }, error: failure }); }
beforeEach(() => { fixture.request.mockReset(); fixture.usage.mockReset().mockResolvedValue({}); });
describe("revision-scoped phase-one failed checks", () => {
  it("records a complete failed batch without a review, permission or successful usage", () => {
    const u = unit(), before = structuredClone(u), result = record(u)!;
    expect(result).toMatchObject({ reviewedUnits: 0, technicalFailedUnits: 1, usage: [] });
    expect(u).toEqual(before); expect(result.claims[0].semanticReview).toBeUndefined();
    const current = { ...u, claim: result.claims[0] }, f = currentSemanticReviewFailure(current, scope, policy)!;
    expect(f.status).toBe("check_failed"); expect(f.exactQuoteHash).toBe(sha(JSON.stringify(" Exact original. ")));
    const audit = { ...f, quote: u.claim.citations[0].quote };
    expect(semanticReviewFailureSummarySchema.parse({ policyRevision: policy, failedCitationUnits: 1, audits: [audit] }).audits).toEqual([audit]);
    for (const quote of [audit.quote.trim(), "Another nonempty quote", " Exact original."])
      expect(semanticReviewFailureSummarySchema.safeParse({ policyRevision: policy, failedCitationUnits: 1, audits: [{ ...audit, quote }] }).success).toBe(false);
    expect(record(current)).toBeUndefined();
  });
  it("requires explicit new policy, current run/revision, identity and input fingerprint", () => {
    const u = unit(), result = record(u)!, current = { ...u, claim: result.claims[0] };
    expect(currentSemanticReviewFailure(current, scope)).toBeUndefined();
    expect(currentSemanticReviewFailure(current, { ...scope, revision: 2 }, policy)).toBeUndefined();
    expect(currentSemanticReviewFailure(current, { ...scope, runId: "other" }, policy)).toBeUndefined();
    expect(currentSemanticReviewFailure({ ...current, fingerprint: sha("changed original/plan/permission") }, scope, policy)).toBeUndefined();
    expect(currentSemanticReviewFailure({ ...current, claim: { ...current.claim, id: "other" } }, scope, policy)).toBeUndefined();
    expect(recordSemanticReviewBatchFailure({ claims: [u.claim], scope, batch: [u], payload: {}, error: error() })).toBeUndefined();
  });
  it("does not trim original quotes or accept a changed quote as the same failed unit", () => {
    const u = unit(), current = { ...u, claim: record(u)!.claims[0] };
    current.claim = { ...current.claim, citations: [{ evidenceId: "e1", quote: "Exact original." }] };
    expect(currentSemanticReviewFailure(current, scope, policy)).toBeUndefined();
  });
  it("rejects duplicate audits, altered batch receipts and a simultaneous passed review", () => {
    const u = unit(), current = { ...u, claim: record(u)!.claims[0] }, f = current.claim.semanticReviewFailures![0];
    expect(currentSemanticReviewFailure({ ...current, claim: { ...current.claim, semanticReviewFailures: [f, f] } }, scope, policy)).toBeUndefined();
    expect(currentSemanticReviewFailure({ ...current, claim: { ...current.claim, semanticReviewFailures: [{ ...f, requestPayloadSha256: sha("tampered") }] } }, scope, policy)).toBeUndefined();
    expect(currentSemanticReviewFailure({ ...current, review: { citationIndex: 0, audienceFit: "match", grounding: "explicit", role: "support", groundedStatement: "Synthetic", reason: "Synthetic", limitations: [], model: "synthetic", reviewedAt: f.failedAt } }, scope, policy)).toBeUndefined();
    expect(semanticReviewFailureSummarySchema.safeParse({ policyRevision: policy, failedCitationUnits: 2, audits: [{ ...f, quote: " Exact original. " }, { ...f, quote: " Exact original. " }] }).success).toBe(false);
  });
  it("does not quarantine transport, guard, post-validation, unknown or incomplete attempts", () => {
    for (const failure of [new Error("network"), new ResearchModelError("Timeout", "MODEL_TIMEOUT"), new ResearchModelError("Missing diagnostics", "INVALID_MODEL_OUTPUT"),
      new ResearchModelError("Only one attempt", "INVALID_MODEL_OUTPUT", { attempts: error().diagnostics!.attempts.slice(0, 1) }),
      new ResearchModelError("Provider ambiguous", "INVALID_MODEL_OUTPUT", { attempts: error().diagnostics!.attempts.map(a => ({ ...a, finishReason: "content_filter" })) }),
      new ResearchModelError("No hash", "INVALID_MODEL_OUTPUT", { attempts: error().diagnostics!.attempts.map(a => ({ ...a, responseSha256: undefined })) }),
      new ResearchModelError("Guard failed", "INVALID_MODEL_OUTPUT", { attempts: error().diagnostics!.attempts, validationTrace: { protocol: "candidate-before-accounting-v1", repairPolicy: "registered-string-leaves-v1", calls: [], failures: [], finalFailure: "transport_or_guard" } }),
    ]) expect(record(unit(), failure)).toBeUndefined();
  });
  it("never stores arbitrary diagnostic text or unregistered path names", () => {
    const e = error(); e.diagnostics!.attempts[0].issues = [{ code: "custom", path: ["untrusted-user-controlled-value"] }];
    expect(record(unit(), e)).toBeUndefined();
  });
  it("keeps both SHA-pinned real R14 duplicate-key outputs rejected and records only failure metadata", async () => {
    const folder = path.resolve("prisma/backups/verification/bench-v07/current-production-20261015-r14/specific-engine3/2026-10-15T10-36-14-001Z-be895679/calls");
    const pins = { "000427": "12bf366e59ea16a8b6c2d40965fe0c6dae93f16ffd34db0603d3d63b5e4fd82e", "000428": "0dbe0b7337c9f82dd1db8cb7784abfc6097f5686bd82c5cfcd794ad641f17ec3" };
    const responses = Object.entries(pins).map(([id, digest]) => { const bytes = readFileSync(path.join(folder, `${id}.response.raw.json`)); expect(sha(bytes)).toBe(digest); return JSON.parse(bytes.toString()); });
    fixture.request.mockResolvedValueOnce(responses[0]).mockResolvedValueOnce(responses[1]);
    const originalRequest = JSON.parse(readFileSync(path.join(folder, "000427.request.json"), "utf8"));
    const payload = JSON.parse(originalRequest.messages[1].content);
    const failure = await withResearchUsage("offline-replay", 1, () => researchJson("offline-owner", "research_v3_semantic_review", originalRequest.messages[0].content, payload, z.object({ reviews: z.array(z.unknown()) }).strict())).catch(e => e);
    expect(failure).toBeInstanceOf(ResearchModelError); expect(failure.code).toBe("INVALID_MODEL_OUTPUT");
    expect(failure.diagnostics.attempts.map((a: { jsonFailure: string }) => a.jsonFailure)).toEqual(["duplicate_keys", "duplicate_keys"]);
    expect(fixture.request).toHaveBeenCalledTimes(2); expect(fixture.usage.mock.calls.map(c => c[0].data.status)).toEqual(["failed", "failed"]);
    // Registry is deliberately synthetic: this test checks failure handling,
    // not a new interpretation of those real sources or a research pass.
    const result = record(unit(), failure)!; expect(result.reviewedUnits).toBe(0); expect(result.technicalFailedUnits).toBe(1);
    expect(result.claims[0].semanticReviewFailures![0].attempts).toEqual(failure.diagnostics.attempts);
    expect(result.claims[0].semanticReview).toBeUndefined();
  });
});
