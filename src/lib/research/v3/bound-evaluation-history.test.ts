/** Hash-pinned historical field replay. These are protocol rejection checks,
 * NOT a new research run, semantic repair, or actual paid-model acceptance. */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoundEvaluationInput, BoundEvaluationWork } from "./bound-evaluation-types";
import type { ResearchClaim } from "./types";
import type { ResearchRunView } from "../types";
const transport = vi.hoisted(() => ({ call: vi.fn(), usage: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: async () => ({ client: { chat: { completions: { create: transport.call } } }, model: "offline-historical-replay", label: "offline-historical-replay" }) }));
vi.mock("@/lib/db", () => ({ prisma: { researchUsage: { create: transport.usage } } }));
import { prepareBoundEvaluation, nextBoundEvaluation } from "./bound-evaluation";
import { boundActionText } from "./bound-evaluation-compile";
import { inspectNarrative } from "./evaluation-narrative";
import { hasCurrentClaimIdentity } from "./claims";
const BASE = resolve("prisma/backups/verification/bench-v07");
const R11 = "current-production-20261004-r11/sparse-engine3/2026-10-15T07-12-51-936Z-436c1176";
const R12 = "current-production-20261015-r12/sparse-engine3/2026-10-15T08-52-09-880Z-6ec7f0ef";
const R13 = "current-production-20261015-r13/sparse-engine3/2026-10-15T09-19-13-554Z-79b9c208";
const pins = {
  r11First: [R11 + "/calls/000186.response.raw.json", "35a2fce9575959b1e8ff67f5cdf3f7dc612a039aedbf22e7f652811b414b6854"],
  r11Repair: [R11 + "/calls/000187.response.raw.json", "5b44205aabb0235e86adb00d3c8cfddcf71f36845369e6fd85c416d7cef68087"],
  r12Input: [R12 + "/calls/000001.request.json", "25109bea21ab25cf45a9fbcf447bbdd9e926f4bf3dbbdc891c2842af169ca92a"],
  r12First: [R12 + "/calls/000001.response.raw.json", "31d886711187d611fd67db848a980ff4e32d2cd146eeee171aa71be432c3fb52"],
  r12Repair: [R12 + "/calls/000002.response.raw.json", "c6f8113f6e51a2d6ba16ba67c3d5f57703e1480fc4f18b696835f2d4be5db5ec"],
  r12Run: [R12 + "/run.json", "562806d2327b0b27357a0facf33b5559a2e6a27c4a84cb041b3a83144fcf5359"],
  claims: [R12 + "/database-ResearchClaimV3.json", "6593cacd9e3d3d855b44d9ee921ded2d83569fadc71558884406e7fb382ed39f"],
  r13First: [R13 + "/calls/000001.response.raw.json", "53040df535b16fbe8ea819030b72dbf61ae605f001498b5637571ae739186cc3"],
  r13Repair: [R13 + "/calls/000002.response.raw.json", "d5aad8e571e36168d57b19c5d0091d18269e2f9b840b401cb4d337832250a98b"],
  r13Run: [R13 + "/run.json", "40c251d009dddaa04f685eda181db4ca648419fab40aa3141d8876a18138fb57"],
} as const;
const available = Object.values(pins).every(([file]) => existsSync(resolve(BASE, file)));
function read<T = unknown>(key: keyof typeof pins): T { const [file, hash] = pins[key], bytes = readFileSync(resolve(BASE, file)); expect(createHash("sha256").update(bytes).digest("hex")).toBe(hash); return JSON.parse(bytes.toString("utf8")) as T; }
type LegacyCandidate = { nextActions: string[]; replacements: Record<string, string>; action: string; markets: Array<{ refs: string[]; summary: string }>; findings: Record<string, { rationale: string; selectionRefs: string[] }> };
const candidate = (key: keyof typeof pins) => JSON.parse(read<{ choices: Array<{ message: { content: string } }> }>(key).choices[0].message.content) as LegacyCandidate;
function input(): BoundEvaluationInput {
  const run = read<ResearchRunView>("r12Run"), rows = read<Array<{ id: string; data: string; createdAt: string }>>("claims");
  const claims = rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(row => ({ ...JSON.parse(row.data), id: row.id }) as ResearchClaim).filter(hasCurrentClaimIdentity);
  expect(run.research.evidence).toHaveLength(78);
  return { userId: "offline-historical-public-replay", reviewScope: { runId: run.id, revision: run.research.revision }, plan: run.research.plan!, evidence: run.research.evidence, claims, sourceStatuses: run.research.sourceStatuses };
}
function returns(value: unknown) { transport.call.mockResolvedValue({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }); }
async function firstModelTask(current: BoundEvaluationInput, prepared?: BoundEvaluationWork) {
  let work = prepared || prepareBoundEvaluation(current);
  // A source-less Chinese scope produces server unknowns without a call; do
  // not mark those tasks completed by hand or manufacture an eligible original.
  for (let i = 0; i < work.tasks.length; i++) {
    const result = await nextBoundEvaluation(current, work); work = result.work;
    if (transport.call.mock.calls.length) return result;
  }
  throw Error("The historical input has no eligible model task");
}
beforeEach(() => { transport.call.mockReset(); transport.usage.mockReset(); vi.stubGlobal("fetch", () => { throw Error("Historical bound replay forbids network"); }); });
afterEach(() => vi.unstubAllGlobals());

// The pinned run + claim fixtures alone contain over 10 MiB. Production checks
// intentionally revalidate every original/review at each logical advance. Keep
// those checks intact while allowing CPU contention in the full parallel suite;
// this is a local fixture-test deadline, not a model/network timeout or retry.
describe.skipIf(!available)("R11/R12/R13 true saved-output boundary replay, not semantic acceptance", { timeout: 30_000 }, () => {
  it("reproduces the actual R11 585→522 action lengths; new actions are server templates, not trimmed old prose", async () => {
    const original = candidate("r11First"), repair = candidate("r11Repair");
    expect(original.nextActions[3].length).toBe(585); expect(repair.replacements.f0.length).toBe(522);
    const current = input(), work = prepareBoundEvaluation(current);
    for (const scope of work.scopes) { const action = boundActionText(scope); expect(action.length).toBeLessThanOrEqual(480); expect(action).toContain("no threshold is established"); expect(original.nextActions).not.toContain(action); }
    // Retain the actual failing action unchanged as an extra output field;
    // the new model boundary has no free-form action slot to accept it.
    returns({ statements: [], nextActions: [original.nextActions[3]] });
    const result = await firstModelTask(current, work); expect(result.work.status).toBe("blocked"); expect(result.evaluation).toBeUndefined();
    expect(transport.usage).not.toHaveBeenCalled(); read("r11First"); read("r11Repair");
  });
  it("records R12 q41 was same-market but unselected, and rejects its orphan legacy alias unchanged", async () => {
    const context = JSON.parse(read<{ messages: Array<{ content: string }> }>("r12Input").messages[1].content) as { allowedContextRefsByMarket: Record<string, string[]>; allowedFactualRefsByMarket: Record<string, string[]>; findingGroups: Record<string, { selections: Array<{ ref: string; quoteRef: string }> }> }, draft = candidate("r12First");
    expect(context.allowedContextRefsByMarket.m1).toContain("q41"); expect(context.allowedFactualRefsByMarket.m1).toEqual([]);
    expect(draft.markets[1].refs).toEqual(["q5", "q9", "q30", "q41"]);
    expect(candidate("r12Repair")).toEqual({ action: "decline" });
    const selected = Object.entries(draft.findings).flatMap(([ref, finding]) => finding.selectionRefs.map(s => context.findingGroups[ref].selections.find(entry => entry.ref === s)!.quoteRef));
    expect(selected.length).toBeGreaterThan(0); expect(selected.every(ref => /^q\d+$/.test(ref))).toBe(true);
    expect(selected).not.toContain("q41");
    const current = input(), work = prepareBoundEvaluation(current);
    // Mapping is explicitly diagnostic only: exact original summary and refs,
    // without attaching replacement evidence or inventing a successful patch.
    returns({ statements: [{ kind: "fact", role: "context", text: draft.markets[1].summary, selectionRefs: draft.markets[1].refs }] });
    const result = await firstModelTask(current, work);
    expect(result.work.status).toBe("blocked"); expect(result.work.statements).toEqual([]); expect(result.evaluation).toBeUndefined();
    expect(result.work.selections).toEqual(work.selections); read("r12First");
  });
  it("exposes R13's actual unbound factual clause passing the old alias-only guard, then blocks it", async () => {
    const draft = candidate("r13First"), finding = draft.findings.h2;
    const sentence = "Public product descriptions indicate that inventory apps, alerts, CSV tools, barcode scanning, and related workflows exist";
    expect(finding.rationale).toContain(sentence); expect(finding.selectionRefs).toEqual([]);
    expect(candidate("r13Repair").action).toBe("relocate");
    const old = read<ResearchRunView>("r13Run"); expect(old.research.evaluation!.hypotheses.find(h => h.rationale.includes(sentence))!.contextCitations).toEqual([]);
    expect(inspectNarrative(finding.rationale, ["findings", "h2", "rationale"], { permitted: new Set() }, { quotes: new Map(), hypothesisIds: new Map(), hypothesisRefs: new Map(), markets: new Map(), gaps: new Map(), gapBindings: new Map() })).toEqual([]);
    const current = input(); returns({ statements: [{ kind: "fact", role: "context", text: finding.rationale, selectionRefs: finding.selectionRefs }] });
    const result = await firstModelTask(current);
    expect(result.work.status).toBe("blocked"); expect(result.work.statements).toEqual([]); expect(result.evaluation).toBeUndefined();
    read("r13First"); read("r13Run");
  });
  it("reports actual R12 opposition-disposition coverage without changing saved classifications", () => {
    const current = input(), work = prepareBoundEvaluation(current);
    const report = { inputRunSha256: pins.r12Run[1], claimRowsSha256: pins.claims[1], originalRecords: current.evidence.length,
      proposedOppositionClaims: current.claims.filter(c => c.stance === "oppose").length,
      eligibleOppositionSelections: work.selections.filter(s => s.role === "oppose").length,
      withheldOppositionClaims: work.scopes.reduce((sum, s) => sum + s.withheldOpposition, 0),
      reviewedNonOppositionUnits: work.scopes.reduce((sum, s) => sum + s.reviewedNonOpposition.length, 0),
      technicalFailedUnits: work.scopes.reduce((sum, s) => sum + s.technicalFailures, 0) };
    expect(report.originalRecords).toBe(78); expect(report.technicalFailedUnits).toBe(76);
    console.info("Historical public R12 opposition audit (not semantic acceptance):", JSON.stringify(report));
    read("claims");
  });
});
