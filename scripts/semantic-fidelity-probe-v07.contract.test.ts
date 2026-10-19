/** Real module/request-selection contracts with mocked model output; not semantic quality evidence. */
/* eslint-disable @typescript-eslint/no-explicit-any -- Test-only archived/frozen module boundary. */
import { describe, it, expect, vi } from "vitest";
import path from "node:path";
import { readFixedSource, OLD_MODULE_PATH, OLD_POLICY, POLICY, expectedModelInput, validateModelRequest, verifyArchivedFingerprints } from "./semantic-fidelity-probe-v07.mjs";
const holder = vi.hoisted(() => ({ calls: [] as any[] }));
const fakeResearchJson = async (_user: string, _purpose: string, system: string, input: any) => {
  holder.calls.push({ system, input });
  return { data: { reviews: input.units.map((u: any) => ({ unitRef: u.unitRef, audienceFit: "uncertain", grounding: "qualified", role: "context", groundedStatement: "Synthetic test output, not semantic acceptance", reason: "Synthetic engineering fixture", limitations: [] })) }, usage: { purpose: "fixture", model: "fixture", inputTokens: 1, outputTokens: 1, totalTokens: 2, durationMs: 1, estimatedCostUsd: null, status: "success", createdAt: new Date(0).toISOString() } };
};
vi.mock("../src/lib/research/model", () => ({ researchJson: (...args: Parameters<typeof fakeResearchJson>) => fakeResearchJson(...args) }));
import * as current from "../src/lib/research/v3/semantic-review";

describe("fidelity runner exact unit contracts", () => {
  it("both real modules select the identical 20 groups and transmit every archived model-visible field", async () => {
    const { corpus } = await readFixedSource();
    vi.doMock(path.resolve(path.dirname(OLD_MODULE_PATH), "../model.ts"), () => ({ researchJson: fakeResearchJson }));
    const original = await vi.importActual<any>(OLD_MODULE_PATH);
    expect(original.SEMANTIC_POLICY_REVISION).toBe(OLD_POLICY); expect(current.SEMANTIC_POLICY_REVISION).toBe(POLICY);
    expect(verifyArchivedFingerprints(corpus, original)).toEqual({ verifiedOriginalUnits: 23, reusedAsCurrentCache: 0 });
    const bad = structuredClone(corpus); bad.units[0].fingerprintAtArchive = "wrong"; expect(() => verifyArchivedFingerprints(bad, original)).toThrow("FIDELITY_ARCHIVE_FINGERPRINT_CHANGED");
    for (const [arm, semantic] of [["old", original], ["new", current]] as const) {
      holder.calls = []; let claims = structuredClone(corpus.input.claims);
      expect(semantic.semanticReviewSummary({ ...corpus.input, claims }).reviewedCitationUnits).toBe(0);
      for (const group of corpus.groups) {
        expect(semantic.selectSemanticReviewBatch({ ...corpus.input, claims }).map((u: any) => u.claimIndex)).toEqual(group);
        const result = await semantic.reviewClaimBatch({ ...corpus.input, claims, userId: "fixture" }); claims = result.claims;
        const call = holder.calls.at(-1)!;
        expect(JSON.parse(JSON.stringify(call.input))).toEqual(expectedModelInput(corpus, group, arm));
        expect(validateModelRequest({ model: "gpt-5.5", temperature: 0.2, response_format: { type: "json_object" }, messages: [{ role: "system", content: call.system }, { role: "user", content: JSON.stringify(call.input) }] }, corpus, group, arm)).toMatchObject({ kind: "initial_or_transport_retry" });
      }
      expect(holder.calls).toHaveLength(20); expect(semantic.semanticReviewSummary({ ...corpus.input, claims })).toMatchObject({ reviewedCitationUnits: 23, pendingCitationUnits: 0 });
    }
  });
});
