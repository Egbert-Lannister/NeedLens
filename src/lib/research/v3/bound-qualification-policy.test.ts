import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ prisma: new Proxy({}, { get() { throw Error("NO_DATABASE_POLICY_TEST"); } }) }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient() { throw Error("NO_MODEL_POLICY_TEST"); } }));
import { nextBoundEvaluation, prepareBoundEvaluation } from "./bound-evaluation";
import { assertBoundWorkIdentity, boundInputFingerprint, sealBoundWork } from "./bound-evaluation-identity";
import { assertBoundEvaluation } from "./bound-evaluation-compile";
import { BOUND_QUALIFICATION_DRAFT_POLICY, BOUND_STATEMENT_SEMANTIC_POLICY, type BoundEvaluationInput, type BoundEvaluationWork } from "./bound-evaluation-types";

function input(): BoundEvaluationInput {
  return {
    userId: "offline-owner", reviewScope: { runId: "offline-run", revision: 1 },
    reviewProtocol: "locator-v2", statementSemanticPolicy: BOUND_STATEMENT_SEMANTIC_POLICY,
    plan: { objective: "An unanswered offline question", targetUsers: "Synthetic users",
      hypotheses: [{ id: "h", question: "Does the fixture contain observations?", importance: "core", requiresDirectFeedback: true }],
      markets: [{ language: "en", priority: 1 }], sourceIds: [], tasks: [], assumptions: [] },
    evidence: [], claims: [],
  };
}
function withoutIdentity(work: BoundEvaluationWork) {
  const { qualificationDraftPolicy, inputFingerprint, checkpointHash, ...rest } = work;
  void qualificationDraftPolicy; void inputFingerprint; void checkpointHash;
  return rest;
}
describe("explicit qualification choice policy identity", () => {
  it("leaves unmarked work unchanged and prevents a new contract from reusing an old checkpoint", () => {
    const oldInput = input(), old = prepareBoundEvaluation(oldInput), bytes = JSON.stringify(old);
    const freshInput = { ...oldInput, qualificationDraftPolicy: BOUND_QUALIFICATION_DRAFT_POLICY };
    const fresh = prepareBoundEvaluation(freshInput);
    expect(old).not.toHaveProperty("qualificationDraftPolicy");
    expect(fresh.qualificationDraftPolicy).toBe(BOUND_QUALIFICATION_DRAFT_POLICY);
    expect(fresh.inputFingerprint).not.toBe(old.inputFingerprint);
    expect(fresh.inputFingerprint).toBe(boundInputFingerprint(freshInput));
    expect(withoutIdentity(fresh)).toEqual(withoutIdentity(old));
    expect(() => assertBoundWorkIdentity(freshInput, old)).toThrow("BOUND_EVALUATION_STALE_INPUT");
    expect(() => assertBoundWorkIdentity(oldInput, fresh)).toThrow("BOUND_EVALUATION_STALE_INPUT");
    expect(JSON.stringify(old)).toBe(bytes);
    const stripped = { ...fresh };
    delete stripped.qualificationDraftPolicy;
    expect(() => assertBoundWorkIdentity(freshInput, sealBoundWork(stripped))).toThrow("BOUND_EVALUATION_STALE_INPUT");
  });
  it("requires the matching semantics and locator protocol", () => {
    const base = { ...input(), qualificationDraftPolicy: BOUND_QUALIFICATION_DRAFT_POLICY };
    expect(() => prepareBoundEvaluation({ ...base, statementSemanticPolicy: undefined })).toThrow("BOUND_EVALUATION_QUALIFICATION_DRAFT_POLICY");
    expect(() => prepareBoundEvaluation({ ...base, reviewProtocol: "legacy-v1" })).toThrow();
    expect(() => prepareBoundEvaluation({ ...base, qualificationDraftPolicy: "unregistered" as typeof BOUND_QUALIFICATION_DRAFT_POLICY })).toThrow("BOUND_EVALUATION_QUALIFICATION_DRAFT_POLICY");
  });
  it("carries the declared contract into a completed insufficient seal without any model calls", async () => {
    const source = { ...input(), qualificationDraftPolicy: BOUND_QUALIFICATION_DRAFT_POLICY };
    let work = prepareBoundEvaluation(source), evaluation;
    for (let step = 0; step < 4 && work.status !== "completed"; step++) {
      const result = await nextBoundEvaluation(source, work);
      work = result.work;
      evaluation = result.evaluation ?? evaluation;
    }
    expect(work.status).toBe("completed");
    expect(evaluation?.sufficiency).toBe("insufficient");
    expect(evaluation?.boundEvaluation?.qualificationDraftPolicy).toBe(BOUND_QUALIFICATION_DRAFT_POLICY);
    expect(() => assertBoundEvaluation(evaluation!, source.plan, source.evidence)).not.toThrow();
    const altered = structuredClone(evaluation!);
    altered.boundEvaluation!.qualificationDraftPolicy = "unregistered" as typeof BOUND_QUALIFICATION_DRAFT_POLICY;
    expect(() => assertBoundEvaluation(altered, source.plan, source.evidence)).toThrow("BOUND_EVALUATION_SEAL_POLICY");
  });
});
