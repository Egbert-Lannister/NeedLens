/** Actual saved originals plus explicitly SYNTHETIC second-stage responses.
 * Tests projection/retention only; no real new semantic approval or DB write. */
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {DatabaseSync} from "node:sqlite";
import {resolve} from "node:path";
import type {ResearchClaim} from "../src/lib/research/v3/types";
import type {ResearchPlan} from "../src/lib/research/types";
const model=vi.hoisted(()=>({json:vi.fn()}));vi.mock("../src/lib/research/model",()=>({researchJson:model.json}));
import {readEvidence} from "../src/lib/research/evidence";
import {semanticReviewUnits,reviewedFactualClaims} from "../src/lib/research/v3/semantic-review";
import {quoteFidelityPayload,reviewRegisteredQuoteFidelityBatch} from "../src/lib/research/v3/quote-fidelity";
import {effectiveQuoteReview,currentQuoteFidelity} from "../src/lib/research/v3/quote-fidelity-policy";
const registry=[
  {name:"Cubox framing is not concrete observed recurring use",arm:"consumer",id:"cmuto91u5019shvycmbg8iqbf",priorRole:"support"},
  {name:"Apicat positioning is not a successful independent-developer alternative",arm:"specific",id:"cmutr07j600achv647y2unljx",priorRole:"support"},
  {name:"Bookmarks reminder description can remain context",arm:"consumer",id:"cmutnk9f4010fhvycs2eesj6p",priorRole:"context"},
  {name:"V2EX discovery self-report can remain context without independent-developer proof",arm:"specific",id:"cmutoh2wb01g3hvy0m9tfetam",priorRole:"support"},
];
beforeEach(()=>{model.json.mockReset();vi.stubGlobal("fetch",()=>{throw Error("Read-only replay forbids network");});});afterEach(()=>vi.unstubAllGlobals());
it.each(registry)("$name: exact saved phase-one binding is preserved; an engineered applicability downgrade controls projection",async registered=>{
  const db=new DatabaseSync(resolve("prisma/backups/verification/bench-v07/current-production-20261004-r5",`${registered.arm}-engine3/research.db`),{readOnly:true});
  try{
    db.exec("BEGIN");const row=db.prepare("SELECT id,data FROM ResearchClaimV3 WHERE id=?").get(registered.id)!;
    const claim={...JSON.parse(row.data as string),id:row.id} as ResearchClaim,plan=JSON.parse(db.prepare("SELECT data FROM ResearchPlan ORDER BY version DESC LIMIT 1").get()!.data as string) as ResearchPlan;
    const ids=new Set(claim.citations.map(c=>c.evidenceId)),rows=db.prepare("SELECT id,data,hypothesisIds,contentHash,independentKey FROM ResearchEvidence").all().filter(r=>ids.has(r.id as string));
    const input={plan,claims:[claim],evidence:readEvidence(rows as Parameters<typeof readEvidence>[0])},before=JSON.stringify(input),unit=semanticReviewUnits(input).find(u=>u.citationIndex===0)!;
    expect(unit.review).toBeDefined();expect(unit.review!.role).toBe(registered.priorRole);expect(currentQuoteFidelity(unit)).toBeUndefined();
    const payload=quoteFidelityPayload(input,[unit]);expect(payload.exactQuote).toBe(claim.citations[0].quote);expect(payload.units[0].originalCandidate.statement).toBe(claim.statement);
    model.json.mockImplementation(async(_u:string,purpose:string,_s:string,p:typeof payload)=>{
      expect(purpose).toBe("research_v3_quote_fidelity");expect(p).toEqual(payload);
      return {data:{checks:[{unitRef:"u0",candidateRelation:"preserved",fields:p.units[0].fields.map(f=>({fieldRef:f.fieldRef,assertions:[{fragment:f.text,assessment:"interpretive",quoteSnippets:[]}]})),applicability:{audienceFit:"uncertain",hypothesisFit:"contextual",proposedRole:"context",reason:"SYNTHETIC ENGINEERING RESPONSE: does not establish actual semantic correctness",quoteSnippets:[p.exactQuote]}}]},usage:{purpose,model:"synthetic-not-real-review",inputTokens:0,outputTokens:0,totalTokens:0,durationMs:0,estimatedCostUsd:null,status:"success",createdAt:new Date(0).toISOString()}};
    });
    const result=await reviewRegisteredQuoteFidelityBatch({...input,userId:"offline"},[unit]),next={...input,claims:result.claims},projected=semanticReviewUnits(next).find(u=>u.citationIndex===0)!;
    expect(currentQuoteFidelity(projected)?.verdict).toBe("passed");expect(effectiveQuoteReview(projected)?.role).toBe("context");expect(reviewedFactualClaims(next)).toEqual([]);expect(result.claims[0].semanticReview).toEqual(claim.semanticReview);expect(JSON.stringify(input)).toBe(before);expect(model.json).toHaveBeenCalledOnce();
  }finally{db.close();}
});
