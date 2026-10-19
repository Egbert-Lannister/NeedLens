/** Opt-in, zero-network input projection replay of a closed real-model batch.
 * This proves isolation and preservation, NOT semantic quality or a new report. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchPlan } from "../types";
import type { ResearchClaim } from "./types";

const model = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock("../model", async original => ({ ...await original<typeof import("../model")>(), researchJson: model.json }));
import { evaluateResearch, EVALUATION_INPUT_POLICY } from "./evaluation";
import { SEMANTIC_POLICY_REVISION, semanticReviewSummary, semanticReviewUnits } from "./semantic-review";

const enabled = process.env.NEED2CODE_PROJECTION_REPLAY_V4 === "1";
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const files = {
  "input.json": "cd5ffdedb144008234a6631392befd2e7cef94730d3c26d428ad321d34cc9bf2",
  "treatment/reviewed-claims.json": "ba50727894b607021d77d971baf6e3a17e145121b13efded75cd1960c0e33556",
  "treatment/arm-closure.json": "0b6353a0ba87ba169ed24147f119b7c7a7f5d95e07498a3ed140a0620aedefc4",
  "execution-finished.json": "92a5a89d9084e151dfce8daf6790759397acb1f90b642bdcbc6cf8e16d69520e",
};

describe.skipIf(!enabled)("closed real v4 output: original-only evaluator input replay", () => {
  it("keeps all quotes and classifications while isolating every free review field", async () => {
    const root = path.resolve("prisma/backups/verification/bench-v07/semantic-fidelity-v4-retest-20261003-r1");
    const bytes = new Map<string, Buffer>();
    for (const [name, digest] of Object.entries(files)) {
      const data = await readFile(path.join(root, name));
      expect(sha(data)).toBe(digest);
      bytes.set(name, data);
    }
    const original = JSON.parse(bytes.get("input.json")!.toString()) as { input: { plan: ResearchPlan; evidence: EvidenceRecord[]; claims: ResearchClaim[]; corrections: unknown[] } };
    const claims = JSON.parse(bytes.get("treatment/reviewed-claims.json")!.toString()) as ResearchClaim[];
    const input = { ...original.input, claims };
    expect(SEMANTIC_POLICY_REVISION).toBe("2026-10-03-source-fidelity-v4");
    const units = semanticReviewUnits(input);
    expect(units).toHaveLength(23);
    expect(units.every(unit => unit.review?.role === "context")).toBe(true);
    const before = JSON.stringify(input), audit = semanticReviewSummary(input);
    expect(audit.reviewedCitationUnits).toBe(23);
    expect(audit.audits.some(row => row.reason.includes("manual-to-outsourced/automated implication"))).toBe(true);

    const stopped = new Error("CAPTURE_ONLY_NO_MODEL_OR_NETWORK");
    let captured: Record<string, unknown> | undefined;
    const network = vi.fn(() => { throw Error("NETWORK_FORBIDDEN_IN_PROJECTION_REPLAY"); });
    vi.stubGlobal("fetch", network);
    model.json.mockImplementation(async (_user: string, purpose: string, _system: string, payload: Record<string, unknown>) => {
      expect(purpose).toBe("research_v3_evaluation");
      captured = payload;
      throw stopped;
    });
    try {
      await expect(evaluateResearch({ ...input, userId: "closed-materials-input-replay" })).rejects.toBe(stopped);
      expect(model.json).toHaveBeenCalledTimes(1);
      expect(network).not.toHaveBeenCalled();
      expect(captured?.evaluationInputPolicy).toBe(EVALUATION_INPUT_POLICY);
      expect(captured?.previous).toBeNull();
      const payload = captured as { findingGroups: Record<string, { claims: Array<{ ref: string; hypothesisRef: string; refs: string[]; stance: string; language: string; region?: string; semanticReview: { reviewer: string; role: string; audienceFit: string; grounding: string } }> }>; citationCatalog: Array<{ ref: string; quote: string }> };
      const projected = Object.values(payload.findingGroups).flatMap(group => group.claims);
      expect(projected).toHaveLength(23);
      expect(projected.every(row => row.stance === "context")).toBe(true);
      for (const row of projected) {
        expect(Object.keys(row).sort()).toEqual(["ref", "hypothesisRef", "semanticReview", "stance", "language", "region", "refs"].sort());
        expect(Object.keys(row.semanticReview).sort()).toEqual(["reviewer", "role", "audienceFit", "grounding"].sort());
        expect(row.semanticReview.reviewer).toBe("ai");
      }
      const catalog = new Map(payload.citationCatalog.map(row => [row.ref, row.quote]));
      const actualClassifications = projected.flatMap(row => row.refs.map(ref => JSON.stringify([row.hypothesisRef, catalog.get(ref), row.language, row.region, row.semanticReview.role, row.semanticReview.audienceFit, row.semanticReview.grounding]))).sort();
      const expectedClassifications = units.map(unit => JSON.stringify([`h${input.plan.hypotheses.findIndex(h => h.id === unit.claim.hypothesisId)}`, unit.claim.citations[unit.citationIndex].quote, unit.claim.language, unit.claim.region, unit.review!.role, unit.review!.audienceFit, unit.review!.grounding])).sort();
      expect(actualClassifications).toEqual(expectedClassifications);
      const forbiddenKeys = new Set(["originalUnverifiedStatement", "originalClaimLimitations", "groundedStatement", "reason", "limitations", "originalStatement", "semanticAssessment"]);
      const walk = (value: unknown) => {
        if (!value || typeof value !== "object") return;
        for (const [key, nested] of Object.entries(value)) { expect(forbiddenKeys.has(key), key).toBe(false); walk(nested); }
      };
      walk(projected);
      expect(JSON.stringify(captured)).not.toContain("manual-to-outsourced/automated implication");
      expect(JSON.stringify(captured)).not.toContain("three concerns or preferences");
      const quoted = new Set(payload.citationCatalog.map(row => row.quote));
      expect(quoted).toEqual(new Set(units.map(unit => unit.claim.citations[unit.citationIndex].quote)));
      for (const quote of quoted) expect(input.evidence.some(record => record.text.includes(quote))).toBe(true);
      expect(JSON.stringify(input)).toBe(before);
      expect(semanticReviewSummary(input)).toEqual(audit);
      for (const [name, digest] of Object.entries(files)) expect(sha(await readFile(path.join(root, name)))).toBe(digest);
      console.log("PROJECTION_REPLAY", JSON.stringify({ reviewUnits: units.length, projectedUnits: projected.length, originalQuotes: quoted.size, modelCalls: 0, networkCalls: 0, rawAuditPreserved: true, inputPolicy: EVALUATION_INPUT_POLICY, semanticAcceptance: false }));
    } finally { vi.unstubAllGlobals(); model.json.mockReset(); }
  });
});
