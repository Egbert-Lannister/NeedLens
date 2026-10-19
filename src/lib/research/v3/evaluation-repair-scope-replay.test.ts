/** Offline replay of saved public-source output. No network, DB writes or live-quality claim. */
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { EvidenceRecord, ResearchPlan } from "../types";
import type { ResearchClaim, ResearchGap } from "./types";
const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"offline-replay",label:"offline-replay"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import { semanticReviewSummary } from "./semantic-review";
import { selectQuoteFidelityBatch } from "./quote-fidelity";

const arm=resolve("prisma/backups/verification/bench-v07/current-production-20261004-r5/sparse-engine3");
const folder=resolve(arm,"2026-10-04T14-50-43-361Z-93fb150e");
// This test exercises the frozen pre-fidelity scope protocol, NOT acceptance by
// today's gate. Do not manufacture phase-two checks for these real records.
const frozen=resolve("prisma/backups/verification/bench-v07/current-production-20261004-r6/current-source/src/lib/research");
const available=existsSync(resolve(folder,"calls/000020.response.raw.json"))&&existsSync(resolve(frozen,"v3/evaluation.ts"));
const read=(name:string)=>JSON.parse(readFileSync(resolve(folder,name),"utf8"));
const sha=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const response=(value:unknown)=>({choices:[{finish_reason:"stop",message:{content:JSON.stringify(value)}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}});
const correctGap="g0/g3/g20/g21/g23/g31/g32/g34/g37/g40/g41/g44/g51 remain open: the corpus lists alternatives but does not show actual weekend-vendor usage, switching behavior, or failure points.";
function fixture(){
  const run=read("run.json"),request=read("calls/000019.request.json"),input=JSON.parse(request.messages[1].content);
  const draft=JSON.parse(read("calls/000019.response.raw.json").choices[0].message.content);
  const oldPatch=JSON.parse(read("calls/000020.response.raw.json").choices[0].message.content);
  const claims=(read("database-ResearchClaimV3.json") as Array<{id:string;data:string;createdAt:string}>).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).map(row=>({...JSON.parse(row.data),id:row.id})) as ResearchClaim[];
  const db=new DatabaseSync(resolve(arm,"research.db"),{readOnly:true});
  let gaps:ResearchGap[];
  try{gaps=db.prepare("SELECT data FROM ResearchGapV3").all().map(row=>JSON.parse(row.data as string));}finally{db.close();}
  // Prisma's indexed query order differs from a SQLite table scan. Reproduce the
  // saved INPUT's registered order by full gap identity, never rename output refs.
  gaps=input.gaps.map((g:{hypothesisRef:string;marketRef:string;kind:string;expectedInformation:string})=>{
    const h=run.research.plan.hypotheses[Number(g.hypothesisRef.slice(1))],m=run.research.plan.markets[Number(g.marketRef.slice(1))];
    const matches=gaps.filter(x=>x.hypothesisId===h.id&&x.kind===g.kind&&x.language===m.language&&x.region===m.region&&x.expectedInformation===g.expectedInformation);
    if(matches.length!==1)throw Error("Saved gap identity is not unique");return matches[0];
  });
  return {input,draft,oldPatch,plan:run.research.plan as ResearchPlan,evidence:run.research.evidence as EvidenceRecord[],claims,gaps,sourceStatuses:run.research.sourceStatuses};
}
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});vi.stubGlobal("fetch",()=>{throw Error("Offline replay forbids network");});});
afterEach(()=>vi.unstubAllGlobals());
describe.skipIf(!available)("frozen R6 scope protocol replay of R5 sparse output (not current gate acceptance)",()=>{
  async function replay(mode:"old"|"fixed"|"extra"){
    const f=fixture();
    transport.request.mockImplementation(async r=>{
      const p=JSON.parse(r.messages[1].content);
      if(p.mode){
        expect(p.registeredFields).toEqual([{ref:"f0",field:"paymentRefs"},{ref:"f1",field:"findings",kind:"finding_gap",path:["findings","h2","gaps",0]}]);
        expect(p.draft).toEqual(f.draft);
        expect(p.fieldContexts).toMatchObject([
          {ref:"f0",path:["paymentRefs"],currentValue:["q10","q30","q39","q52"],issueCount:4,referenceConstraints:[{rule:"PAYMENT_SELECTED_FACTUAL",referenceKind:"q",invalidReferences:["q10","q30","q39","q52"],allowedRefs:[],allowedRefsTruncated:false}]},
          {ref:"f1",path:["findings","h2","gaps",0],currentValue:f.draft.findings.h2.gaps[0],issueCount:3,referenceConstraints:[{reason:"gap_scope",scope:{hypothesisRef:"h2"},referenceKind:"g",invalidReferences:["g25","g29","g46"],allowedRefs:["g0","g3","g11","g20","g21","g23","g31","g32","g34","g37","g40","g41","g44","g51"],allowedRefsTruncated:false}]},
        ]);
        const patch=mode==="old"?f.oldPatch:{action:"replace",replacements:{f0:[],f1:correctGap}};
        return response(mode==="extra"?{...patch,summary:"Unauthorized changed judgment"}:patch);
      }
      // Alias identity must match the real failed call; never relabel recorded output.
      return response(f.draft);
    });
    const {evaluateResearch}=await import(/* @vite-ignore */ resolve(frozen,"v3/evaluation.ts"));
    const {withResearchUsage}=await import(/* @vite-ignore */ resolve(frozen,"model.ts"));
    return {f,promise:withResearchUsage("offline-sparse-replay",1,()=>evaluateResearch({userId:"offline",...f}))};
  }
  it("rejects the real partial patch; same alternatives kind grants no cross-hypothesis scope",async()=>{
    const {f,promise}=await replay("old"),error=await promise.catch(e=>e);
    const context=JSON.parse(transport.request.mock.calls[0][0].messages[1].content);
    expect(context.citationCatalog).toEqual(f.input.citationCatalog);
    expect(context.gaps).toEqual(f.input.gaps);
    for(const h of context.activeHypothesisRefs)expect(context.findingGroups[h].selections).toEqual(f.input.findingGroups[h].selections);
    for(const h of context.activeHypothesisRefs){
      expect(context.findingGroups[h].allowedGapRefs).toEqual(context.gaps.filter((g:{hypothesisRef:string})=>g.hypothesisRef===h).map((g:{ref:string})=>g.ref));
      expect(context.findingGroups[h].allowedPaymentRefs).toEqual([]);
    }
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(2);
    const issues=error.diagnostics.attempts[1].issues;
    expect(issues.map((x:{narrative:{reference:string}})=>x.narrative.reference)).toEqual(["g29","g46"]);
    for(const ref of ["g25","g29","g46"]){const gap=f.input.gaps.find((x:{ref:string})=>x.ref===ref);expect(gap.kind).toBe("alternatives");expect(gap.hypothesisRef).not.toBe("h2");}
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });
  it("accepts an explicit minimal test patch while preserving every other draft field and selection",async()=>{
    const {f,promise}=await replay("fixed"),result=await promise;
    const merged=structuredClone(f.draft);merged.paymentRefs=[];merged.findings.h2.gaps[0]=correctGap;
    expect(result.evaluation.modelRepairAudit).toMatchObject({draftSha256:sha(f.draft),mergedSha256:sha(merged),mergedValidation:"passed"});
    expect(result.evaluation.sufficiency).toBe("insufficient");expect(result.evaluation.opportunity).toBe("uncertain");
    expect(result.evaluation.hypotheses.every((h:{supportingEvidenceIds:string[];opposingEvidenceIds:string[]})=>h.supportingEvidenceIds.length===0&&h.opposingEvidenceIds.length===0)).toBe(true);
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","success"]);
    expect(transport.request).toHaveBeenCalledTimes(2);
  });
  it("rejects additional unregistered edits even when the two registered repairs are valid",async()=>{
    const {promise}=await replay("extra");await expect(promise).rejects.toMatchObject({code:"INVALID_MODEL_OUTPUT"});
    expect(transport.request).toHaveBeenCalledTimes(2);
  });
  it("current quote-fidelity gate treats the exact real phase-one cache as pending, never a synthetic pass",()=>{
    const f=fixture(),before=JSON.stringify(f.claims),summary=semanticReviewSummary(f);
    expect(summary.reviewedCitationUnits).toBe(603);
    expect(summary.quoteFidelity).toMatchObject({total:603,pending:603,passed:0,rejected:0,uncertain:0});
    expect(selectQuoteFidelityBatch(f).length).toBeGreaterThan(0);
    expect(JSON.stringify(f.claims)).toBe(before);expect(transport.request).not.toHaveBeenCalled();
  });
});
