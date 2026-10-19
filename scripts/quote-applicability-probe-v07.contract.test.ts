/** Real input reconstruction only: no new semantic decision, no network, no DB writes. */
import {afterAll,beforeAll,expect,it,vi} from "vitest";
import {readFile} from "node:fs/promises";
import {readSources,validateModelRequest,frozenSystemText,TARGET,REGISTRY} from "./quote-applicability-probe-v07.mjs";
const model=vi.hoisted(()=>({json:vi.fn(()=>{throw Error("No model call in input contracts");})}));
vi.mock("../src/lib/research/model",()=>({researchJson:model.json}));
import {readEvidence} from "../src/lib/research/evidence";
import {semanticReviewUnits} from "../src/lib/research/v3/semantic-review";
import {quoteFidelityPayload} from "../src/lib/research/v3/quote-fidelity";
import {currentQuoteFidelity} from "../src/lib/research/v3/quote-fidelity-policy";
beforeAll(()=>vi.stubGlobal("fetch",()=>{throw Error("No network in read-only contracts");}));
afterAll(()=>vi.unstubAllGlobals());
it.each(REGISTRY.map(e=>e.id))("%s: reduced fixed local provenance retains original valid phase-one binding, but not phase-two approval",async id=>{
  const entry=(await readSources()).entries.find(e=>e.registered.id===id)!;
  const input={plan:JSON.parse(entry.planRow.data),claims:[{...JSON.parse(entry.claimRow.data),id:entry.claimRow.id}],evidence:readEvidence(entry.evidenceRows)};
  const original=JSON.stringify(input),unit=semanticReviewUnits(input).find(u=>u.citationIndex===entry.citationIndex)!;
  expect(unit.review).toBeDefined();expect(currentQuoteFidelity(unit)).toBeUndefined();
  expect(unit.review).toMatchObject(Object.fromEntries(Object.entries(entry.originalReview).filter(([k])=>k!=="unitRef")));
  const payload=quoteFidelityPayload(input,[unit]);expect(payload.exactQuote).toBe(entry.originalUnit.quote);expect(payload.units[0].originalCandidate.statement).toBe(entry.originalUnit.originalUnverifiedStatement);
  expect(Object.keys(payload.sourceIdentity).sort()).toEqual(["kind","sourceId","url"]);expect(payload).not.toHaveProperty("after");expect(payload).not.toHaveProperty("before");
  const system=frozenSystemText(await readFile("src/lib/research/v3/quote-fidelity.ts","utf8"));
  const request=JSON.stringify({model:TARGET.gatewayDeclaredModel,messages:[{role:"system",content:system},{role:"user",content:JSON.stringify(payload)}],response_format:{type:"json_object"},temperature:0.2});
  expect(validateModelRequest(request,payload,system).proof.kind).toBe("initial_or_transport_retry");
  expect(JSON.stringify(input)).toBe(original);expect(model.json).not.toHaveBeenCalled();
});
