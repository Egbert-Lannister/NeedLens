/** Explicit archived R6 integration gate. Missing originals fail; no model/semantic acceptance. */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import fixture from "../src/lib/research/v3/fixtures/r6-incomplete-bound-review.json";
const provider = vi.hoisted(() => ({ request: vi.fn(), usage: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: async () => ({ client: { chat: { completions: { create: provider.request } } }, model: "offline-fixed-r6", label: "offline" }) }));
vi.mock("@/lib/db", () => ({ prisma: { researchUsage: { create: provider.usage } } }));
import type { BoundEvaluationInput } from "../src/lib/research/v3/bound-evaluation-types";
import { nextBoundEvaluation, prepareBoundEvaluation, assertBoundEvaluation } from "../src/lib/research/v3/bound-evaluation";
import { boundHash } from "../src/lib/research/v3/bound-evaluation-identity";
import { BOUND_REASSESSMENT_POLICIES } from "../src/lib/research/v3/execution-policy";

const sha = (value: Buffer) => createHash("sha256").update(value).digest("hex");
function original(name: string) {
  const file = fixture.files.find(f => f.name === name)!;
  const bytes = Buffer.from(file.base64, "base64");
  expect(bytes.length).toBe(file.bytes); expect(sha(bytes)).toBe(file.sha256);
  // This explicit integration gate must fail if any original is absent or differs.
  expect(readFileSync(path.join(fixture.execution, "calls", name))).toEqual(bytes);
  return JSON.parse(bytes.toString("utf8"));
}
const response = (data: unknown) => ({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(data) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
beforeEach(() => { provider.request.mockReset(); provider.usage.mockReset().mockResolvedValue({}); });

it("matches all pinned R6 request and raw-response bytes against the required immutable archive", () => {
  expect(sha(readFileSync(path.resolve("src/lib/research/v3/fixtures/r6-incomplete-bound-review.json")))).toBe("8ce03b0b9b3eeff70f42305fb635a31b25a7a275825d2b0cb4d2c205908fe12b");
  expect(fixture.files.map(f => f.name)).toEqual(["000031.request.json", "000031.response.raw.json", "000032.request.json", "000032.response.raw.json"]);
  for (const file of fixture.files) original(file.name);
});

it("isolates the fixed real failure through formal same-material tasks; later independent review runs but report stays unknown", async () => {
  const file = path.join(path.dirname(path.dirname(fixture.execution)), "input.json"), bytes = readFileSync(file);
  expect(sha(bytes)).toBe(fixture.evaluationInputFileSha256);
  const archived = JSON.parse(bytes.toString("utf8")).input as BoundEvaluationInput;
  const policies = BOUND_REASSESSMENT_POLICIES;
  const effective = { ...archived, ...policies }, originalHash = boundHash(archived);
  let work = prepareBoundEvaluation(effective), drafted = false, failureReplies = 0, independentReviews = 0;
  expect(work.selections.length).toBeGreaterThan(0);
  expect(work.selections).toEqual(prepareBoundEvaluation({ ...archived, ...policies, reviewContractPolicy: undefined, reviewFailurePolicy: undefined }).selections);
  provider.request.mockImplementation(async (request: {messages: Array<{content: string}>}) => {
    const wire = JSON.parse(request.messages[1].content), p = wire.originalInput || wire;
    if (p.selections) {
      const refs = p.selections.map((s: {ref: string}) => s.ref);
      if (!drafted && fixture.reviewInput.statements.every(s => s.selectionRefs.every(ref => refs.includes(ref)))) {
        drafted = true;
        return response({statements: fixture.reviewInput.statements.map(s => ({kind:s.kind,role:s.role,text:s.text,selectionRefs:s.selectionRefs,qualificationRefs:[]}))});
      }
      return response({statements: []});
    }
    if (p.units) {
      if (failureReplies < 2) return original(++failureReplies === 1 ? "000031.response.raw.json" : "000032.response.raw.json");
      independentReviews++;
      return response({ checks: p.units.map((u: {statementRef:string;fragments:Array<{fragmentRef:string}>;qualifications:Array<{qualificationRef:string}>}) => ({ statementRef:u.statementRef,atomic:true,assertions:u.fragments.map(f=>({fragmentRef:f.fragmentRef,assessment:"uncertain",quoteRefs:[]})),applicability:{hypothesisFit:"contextual",audienceFit:"not_required",actor:"preserved",market:"preserved",role:"preserved",modality:"preserved",counterevidence:"not_applicable"},omissionWitnesses:[],qualificationChecks:u.qualifications.map(q=>({qualificationRef:q.qualificationRef,assessment:"uncertain",quoteRefs:[],reason:"Offline engineering continuation only; not a semantic judgment."})),reason:"Offline engineering continuation; factual support remains unknown.",limitations:[]})) });
    }
    throw Error("Unexpected model call in fixed regression");
  });
  let evaluation;
  for (let steps = 0; steps < 100 && work.status !== "completed"; steps++) {
    const result = await nextBoundEvaluation(effective, work); work = result.work; evaluation = result.evaluation || evaluation;
    expect(work.status).not.toBe("blocked");
  }
  expect(drafted).toBe(true); expect(failureReplies).toBe(2); expect(independentReviews).toBe(2);
  expect(work.status).toBe("completed"); expect(work.reviews.map(r => r.status)).toEqual(["failed", "failed", "failed", "uncertain", "uncertain", "uncertain"]);
  expect(work.statements.map(s => ({ text: s.text, selectionRefs: s.selectionRefs }))).toEqual(fixture.reviewInput.statements.map(s => ({ text: s.text, selectionRefs: s.selectionRefs })));
  expect(work.aggregate?.statementIds).toEqual([]); expect(evaluation?.sufficiency).toBe("insufficient"); expect(evaluation?.opportunity).toBe("uncertain");
  expect(evaluation?.unknowns.join(" ")).toContain("failed technically"); expect(evaluation?.hypotheses.find(h => h.hypothesisId === fixture.reviewInput.hypothesis.id)?.status).toBe("insufficient");
  assertBoundEvaluation(evaluation!, effective.plan, effective.evidence);
  const count = provider.request.mock.calls.length; await nextBoundEvaluation(effective, work); expect(provider.request).toHaveBeenCalledTimes(count);
  expect(boundHash(archived)).toBe(originalHash);
}, 120_000);
