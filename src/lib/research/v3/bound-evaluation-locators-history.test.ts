/** Hash-pinned REAL failed responses, replayed OFFLINE. The v2 wire response
 * below is an explicitly synthetic mechanical control, not a new model verdict.
 * Nothing here certifies the truth of the historical compound statements. */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BoundEvaluationInput, BoundEvaluationWork, BoundReviewInput } from "./bound-evaluation-types";
import { assertBoundStatementReview, boundLocatorReviewPayload, reviewBoundStatements } from "./bound-evaluation-review";

const model = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock("../model", async original => ({ ...await original<typeof import("../model")>(), researchJson: model.json }));
const BASE = resolve("prisma/backups/verification/bench-v07/same-material-bound-20261015-r1-sparse");
const EXECUTION = "executions/2026-10-15T10-58-34-211Z-2c76dd07";
const pins = {
  input: ["input.json", "9cf7ddafc666eb6c0c6a0ad4a6749e703e4f21b9edcda58c33499968ac46e021"],
  checkpoint: [EXECUTION + "/checkpoint.json", "f2945bef9a988a175f4fba7fe644f13d3b089c9d2f811f70e2f1d48a4ee57608"],
  draft: [EXECUTION + "/calls/000001.response.raw.json", "0f1d74a16b0bc163aad4cc6ee578a3d4fedb251a35f5c8dd062e2b6e64d4c07d"],
  review: [EXECUTION + "/calls/000002.response.raw.json", "9d64e5bcf074d6b9ba9be56d81916c840a8c3bca65590eedc66f6881a58ca752"],
  repair: [EXECUTION + "/calls/000003.response.raw.json", "0e0396c3fc324ebdba104b2a61984bcd7d99da841a50252dd7116ef9643b5436"],
} as const;
const available = Object.values(pins).every(([file]) => existsSync(resolve(BASE, file)));
function read<T>(key: keyof typeof pins): T {
  const [file, hash] = pins[key], bytes = readFileSync(resolve(BASE, file));
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(hash);
  return JSON.parse(bytes.toString("utf8")) as T;
}
type HistoricalCheck = { statementId: string; atomic: boolean; assertions: Array<{ fragment: string }>; applicability: Record<string, string>; reason: string; limitations: string[] };
function response(key: "draft" | "review" | "repair") {
  return JSON.parse(read<{ choices: Array<{ message: { content: string } }> }>(key).choices[0].message.content) as { checks: HistoricalCheck[]; statements: Array<{ text: string }> };
}
function input(protocol: "legacy-v1" | "locator-v2"): BoundReviewInput {
  const saved = read<{ input: BoundEvaluationInput }>("input").input, work = read<BoundEvaluationWork>("checkpoint");
  const task = work.tasks.find(t => t.status === "blocked" && t.kind === "review")!;
  const scope = work.scopes.find(s => s.id === task.scopeId)!;
  const selections = work.selections.filter(s => scope.selectionRefs.includes(s.ref));
  return { reviewProtocol: protocol, userId: "offline-saved-public-failure", objective: saved.plan.objective,
    targetUsers: saved.plan.targetUsers, hypothesis: saved.plan.hypotheses.find(h => h.id === scope.hypothesisId)!, market: scope.market,
    selections, counterevidence: selections.filter(s => s.role === "oppose"), technicalFailures: scope.technicalFailures,
    statements: task.statementIds!.map(id => work.statements.find(s => s.id === id)!) };
}
const usage = { purpose: "offline-history", provider: "synthetic", model: "synthetic", inputTokens: 0, outputTokens: 0,
  totalTokens: 0, durationMs: 0, estimatedCostUsd: null, status: "success" as const, createdAt: "2026-10-15" };
beforeEach(() => { model.json.mockReset(); });

describe.skipIf(!available)("same-material R1 real failed response replay, not semantic acceptance", () => {
  it("reproduces the exact six-check response's lowercase-to-uppercase coverage failure", async () => {
    const current = input("legacy-v1"), original = response("review");
    expect(current.statements).toHaveLength(6); expect(original.checks).toHaveLength(6);
    const text = current.statements[0].text, second = original.checks[0].assertions[1].fragment;
    expect(response("draft").statements[0].text).toBe(text);
    expect(text).toContain("; the quoted description"); expect(second).toMatch(/^The quoted description/);
    expect(text.includes(second)).toBe(false); expect(text.includes(second[0].toLowerCase() + second.slice(1))).toBe(true);
    model.json.mockResolvedValue({ data: original, usage });
    const result = await reviewBoundStatements(current);
    expect(result.audit.complete).toBe(false); expect(result.reviews.map(r => r.status)).toEqual(Array(6).fill("failed"));
    // No attempt to fix or delete the original model's words in this replay.
    expect(original).toEqual(response("review")); expect(model.json).toHaveBeenCalledTimes(1);
  });

  it("reproduces the real one-of-six repair and still rejects incomplete coverage", async () => {
    const current = input("legacy-v1"), original = response("repair");
    expect(original.checks).toHaveLength(1); expect(current.statements).toHaveLength(6);
    model.json.mockResolvedValue({ data: original, usage });
    const result = await reviewBoundStatements(current);
    expect(result.audit.complete).toBe(false); expect(result.reviews.every(r => r.status === "failed")).toBe(true);
    expect(original).toEqual(response("repair"));
  });

  it("v2 restores all original bytes by registered IDs but preserves the real negative semantic flags", async () => {
    const current = input("locator-v2"), before = structuredClone(current), original = response("review");
    const { payload } = boundLocatorReviewPayload(current);
    // SYNTHETIC mechanical transformation: the server enumerates fragments and
    // original quote IDs. It does not claim that a real model selected these IDs.
    // Preserve actual atomic/applicability judgments, so no rejected text turns
    // into a semantic pass merely because the copy/hash burden was removed.
    const wire = { checks: payload.units.map((unit, index) => ({ statementRef: unit.statementRef,
      atomic: original.checks[index].atomic, applicability: original.checks[index].applicability,
      reason: original.checks[index].reason, limitations: original.checks[index].limitations,
      assertions: unit.fragments.map(fragment => ({ fragmentRef: fragment.fragmentRef, assessment: "supported",
        quoteRefs: unit.originals.flatMap(binding => binding.quotes.map(quote => quote.quoteRef)) })) })) };
    expect(JSON.stringify(wire)).not.toMatch(/statementSha256|bindingsSha256|"fragment"|"text"/);
    model.json.mockResolvedValue({ data: wire, usage });
    const result = await reviewBoundStatements(current);
    expect(result.audit.complete).toBe(true); expect(result.reviews).toHaveLength(6);
    expect(original.checks[0].atomic).toBe(false); expect(result.reviews[0].status).toBe("needs_revision");
    for (const [index, record] of result.reviews.entries()) {
      const check = (record as typeof record & { check: { atomic: boolean; applicability: Record<string, string>; assertions: Array<{ fragment: string }> } }).check;
      expect(check.assertions.map(a => a.fragment).join("")).toBe(current.statements[index].text);
      expect(check.atomic).toBe(original.checks[index].atomic); expect(check.applicability).toEqual(original.checks[index].applicability);
      expect(() => assertBoundStatementReview(current.statements[index], record, current)).not.toThrow();
    }
    expect(current).toEqual(before); read("checkpoint"); response("review");
  });
});
