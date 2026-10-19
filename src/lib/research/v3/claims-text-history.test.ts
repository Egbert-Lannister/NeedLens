/** SHA-bound natural R14 outputs. Offline replay, not a new model judgment. */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ request: vi.fn(), provider: vi.fn(), usage: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: mocks.provider }));
vi.mock("@/lib/db", () => ({ prisma: { researchUsage: { create: mocks.usage } } }));
import { extractClaims, evidenceChunks } from "./claims";
import { withResearchTextPolicy, RESEARCH_TEXT_POLICY } from "../text-contract";
import type { EvidenceRecord, ResearchPlan } from "../types";
const DIR = "prisma/backups/verification/bench-v07/current-production-20261015-r14/developer-engine3/2026-10-15T10-36-12-860Z-9f491c7a";
function pinned(name: string, sha: string, dir=DIR) { const bytes = readFileSync(path.resolve(dir, name)); expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha); return JSON.parse(bytes.toString("utf8")); }
function fixture(batch:"R14"|"R3"="R14") {
  const dir=batch==="R14"?DIR:"prisma/backups/verification/bench-v07/acceptance-runtime-20261015-r3/developer-engine3/2026-10-15T13-27-11-300Z-fac1a357";
  const first = batch==="R14"?pinned("calls/000325.response.raw.json", "db6235749ccd20c954d781ce60fb5da6b6894aaf8ffa2e11f101a5c2aa062a1b"):pinned("calls/000066.response.raw.json","9e315971ef1465e8712b9860d1a329e0b222415d617839c77b8fc6e2a3c0da7d",dir);
  const repair = batch==="R14"?pinned("calls/000326.response.raw.json", "b54bf363baa28ac046aff41c2e72619dbd424dbafa60a15910edc8c5a66738b1"):pinned("calls/000067.response.raw.json","b40013f569272c6c808b0a8513b6efec9fb1b63d260e07ed193be65973391c8f",dir);
  const request = batch==="R14"?pinned("calls/000325.request.json", "a5978537649b7d0af5fbcbc0a9c4b6c41bad929f89b58832810e834ba6742ab3"):pinned("calls/000066.request.json","fa4f538f7b411ec840d7cb20d52e3bdde6999b758a30812c2af2acdfd7adc2f3",dir);
  const input = JSON.parse(request.messages[1].content);
  // Source text is from the exact frozen request; it is not generated as an answer.
  const records: EvidenceRecord[] = input.sourceContext.map((s: { url: string; title: string; sourceId: string; ref: string }, index: number) => ({
    id: `offline-original-${index}`, sourceId: s.sourceId, url: s.url, title: s.title,
    text: input.passages.filter((p: { sourceRef: string }) => p.sourceRef === s.ref).map((p: { quote: string }) => p.quote).join(""),
    kind: "discussion", language: input.goal.markets[0].language, retrievedAt: "2026-10-15T00:00:00.000Z", method: "api", completeness: "partial",
    independentKey: input.passages.find((p: { sourceRef: string }) => p.sourceRef === s.ref).independentKey,
    contentHash: "offline-request-projection", hypothesisIds: input.goal.hypotheses.map((h:{id:string})=>h.id),
  }));
  const plan: ResearchPlan = { ...input.goal, sourceIds: ["github", "stackoverflow"], tasks: [], assumptions: [] };
  return { first, repair, input, records, plan };
}
beforeEach(() => {
  vi.stubEnv("RESEARCH_MODEL_TIMEOUT_MS", undefined);
  mocks.request.mockReset(); mocks.usage.mockReset().mockResolvedValue({});
  mocks.provider.mockReset().mockResolvedValue({ client: { chat: { completions: { create: mocks.request } } }, model: "offline-pinned-response", label: "offline-pinned-response" });
});
describe("R14 natural limitation overflow, production model boundary", () => {
  it("also reproduces current 74dd R3 126/127 overflow and preserves both full natural candidates under new policy", async () => {
    const f=fixture("R3"); mocks.request.mockResolvedValueOnce(f.first).mockResolvedValueOnce(f.repair);
    expect(JSON.parse(f.first.choices[0].message.content).claims[1].limitations[0]).toHaveLength(126);
    expect(JSON.parse(f.repair.choices[0].message.content).claims[1].limitations[0]).toHaveLength(127);
    await expect(extractClaims("offline-owner",f.plan,evidenceChunks(f.records),[])).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});
    expect(mocks.request).toHaveBeenCalledTimes(2);
    for(const raw of [f.first,f.repair]){
      mocks.request.mockReset().mockResolvedValueOnce(raw);
      const claims=await withResearchTextPolicy(RESEARCH_TEXT_POLICY,()=>extractClaims("offline-owner",f.plan,evidenceChunks(f.records),[],[],RESEARCH_TEXT_POLICY));
      const originals=JSON.parse(raw.choices[0].message.content).claims;
      expect(claims.map(c=>({statement:c.statement,limitations:c.limitations,stance:c.stance,hypothesisId:c.hypothesisId}))).toEqual(originals.map((c:{statement:string;limitations:string[];stance:string;hypothesisId:string})=>({statement:c.statement,limitations:c.limitations,stance:c.stance,hypothesisId:c.hypothesisId})));
      expect(claims[1].citations.map(c=>c.quote)).toEqual(originals[1].passageRefs.map((ref:string)=>f.input.passages.find((p:{ref:string})=>p.ref===ref).quote));
      expect(claims.every(c=>c.language==="zh"&&!c.semanticReview)).toBe(true); expect(mocks.request).toHaveBeenCalledTimes(1);
    }
  });
  it("reproduces 130 then 122 failing the archived 120 contract with exactly one repair", async () => {
    const f = fixture(); mocks.request.mockResolvedValueOnce(f.first).mockResolvedValueOnce(f.repair);
    expect(JSON.parse(f.first.choices[0].message.content).claims[0].limitations[0]).toHaveLength(130);
    expect(JSON.parse(f.repair.choices[0].message.content).claims[0].limitations[0]).toHaveLength(122);
    await expect(extractClaims("offline-owner", f.plan, evidenceChunks(f.records), [])).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect(mocks.request).toHaveBeenCalledTimes(2);
  });
  it.each(["first", "repair"] as const)("retains the complete real %s limitation under the explicit resource policy", async key => {
    const f = fixture(), raw = f[key], original = JSON.parse(raw.choices[0].message.content).claims[0]; mocks.request.mockResolvedValueOnce(raw);
    const result = await withResearchTextPolicy(RESEARCH_TEXT_POLICY, () => extractClaims("offline-owner", f.plan, evidenceChunks(f.records), [], [], RESEARCH_TEXT_POLICY));
    expect(result[0].limitations).toEqual(original.limitations); expect(result[0].statement).toBe(original.statement);
    expect(result[0].stance).toBe(original.stance); expect(result[0].hypothesisId).toBe(original.hypothesisId);
    expect(result[0].citations).toEqual([{ evidenceId: f.records[0].id, quote: f.input.passages[0].quote }]);
    expect(result[0].textPolicy).toBe(RESEARCH_TEXT_POLICY); expect(result[0].semanticReview).toBeUndefined();
    expect(mocks.request).toHaveBeenCalledTimes(1); // Structural acceptance is NOT semantic/human acceptance.
  });
  it("does not weaken original-reference or resource validation", async () => {
    const f = fixture(), bad = JSON.parse(f.first.choices[0].message.content); bad.claims[0].limitations = ["not proven; ".repeat(100)]; bad.claims[0].passageRefs = ["unregistered"];
    const response = { ...f.first, choices: [{ message: { content: JSON.stringify(bad) }, finish_reason: "stop" }] }; mocks.request.mockResolvedValue(response);
    await expect(withResearchTextPolicy(RESEARCH_TEXT_POLICY, () => extractClaims("offline-owner", f.plan, evidenceChunks(f.records), [], [], RESEARCH_TEXT_POLICY))).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect(mocks.request).toHaveBeenCalledTimes(2);
  });
});
