/** Handoff-only protocol fixtures; core seal verification has separate tests. */
import { beforeEach, describe, expect, it, vi } from "vitest";
const f=vi.hoisted(()=>({json:vi.fn(),seal:vi.fn()}));
vi.mock("../model",async original=>({...await original<typeof import("../model")>(),researchJson:f.json}));
vi.mock("./bound-evaluation-compile",()=>({assertBoundEvaluation:f.seal,renderBoundStatement:(s:{text:string;id:string})=>`${s.id}: ${s.text}`}));
import { generateBoundHandoff } from "./bound-handoff";
import type { EvidenceRecord,ResearchEvaluation,ResearchPlan } from "../types";
const input=()=>({userId:"fixture-owner",plan:{objective:"Fixture",targetUsers:"Fixture",hypotheses:[{id:"h1",question:"Question",importance:"core"}],markets:[{language:"en",priority:1}],sourceIds:[],tasks:[],assumptions:[]} as ResearchPlan,evidence:[] as EvidenceRecord[],evaluation:{sufficiency:"sufficient",opportunity:"promising",hypotheses:[{hypothesisId:"h1",status:"supported"}],conflicts:["RETAIN_OPPOSITION"],unknowns:["PAYMENT_UNKNOWN"],boundEvaluation:{compileHash:"sealed",statements:[{id:"s1",hypothesisId:"h1",role:"support",text:"ORIGINAL_REVIEWED_WORDING",market:{language:"en"}},{id:"s2",hypothesisId:"h1",role:"oppose",text:"REVIEWED_COUNTEREVIDENCE",market:{language:"en"}}],reviews:[{statementId:"s1",status:"pass"},{statementId:"s2",status:"pass"}]}} as ResearchEvaluation});
const design=()=>({features:[{hypothesisId:"h1",statementIds:["s1"],kind:"product",proposal:"Implement a review reminder.",acceptanceSteps:["Test that the reminder can be disabled."]}]});
beforeEach(()=>{f.json.mockReset();f.seal.mockReset();f.json.mockImplementation(async(_u:string,p:string,_s:string,body:{fragments:Array<{id:string}>})=>({data:p.endsWith("_review")?{checks:body.fragments.map(x=>({id:x.id,verdict:"proposal_only"}))}:design(),usage:{purpose:p}}));});
describe("bound handoff separates immutable research from proposed design",()=>{
  it("renders reviewed facts and opposition verbatim with traceable IDs and proposed tasks",async()=>{
    const data=input(),result=await generateBoundHandoff(data);
    expect(f.seal).toHaveBeenCalledWith(data.evaluation,data.plan,data.evidence);
    for(const text of [result.prd,result.prompt])for(const expected of ["ORIGINAL_REVIEWED_WORDING","REVIEWED_COUNTEREVIDENCE","RETAIN_OPPOSITION","PAYMENT_UNKNOWN","F1","### s1","待确认设计","未联系用户"])expect(text).toContain(expected);
    expect(result.usage).toHaveLength(2);expect(f.json).toHaveBeenCalledTimes(2);
    expect(f.json.mock.calls[0][2]).toContain("Do not restate source facts");
  });
  it.each(["contains_factual_claim","uncertain"])("withholds design classified %s without rewriting it",async verdict=>{
    f.json.mockImplementation(async(_u:string,p:string,_s:string,body:{fragments:Array<{id:string}>})=>({data:p.endsWith("_review")?{checks:body.fragments.map(x=>({id:x.id,verdict}))}:design(),usage:{purpose:p}}));
    await expect(generateBoundHandoff(input())).rejects.toMatchObject({code:"BOUND_HANDOFF_DESIGN_CONTAINS_UNVERIFIED_FACT_OR_UNCERTAINTY"});expect(f.json).toHaveBeenCalledTimes(2);
  });
  it("rejects unregistered research or facts smuggled as extra design fields",async()=>{
    f.json.mockResolvedValue({data:{...design(),summary:"No unbound factual prose"},usage:{}});
    await expect(generateBoundHandoff(input())).rejects.toThrow();expect(f.json).toHaveBeenCalledOnce();
  });
  it("does not generate normal MVP for insufficient evidence",async()=>{
    const data=input();data.evaluation.sufficiency="insufficient";await expect(generateBoundHandoff(data)).rejects.toThrow("BOUND_HANDOFF_REQUIRES_SUFFICIENT_PROMISING_RESEARCH");expect(f.json).not.toHaveBeenCalled();
  });
  it("does not bypass the production seal gate",async()=>{
    f.seal.mockImplementation(()=>{throw Error("BOUND_EVALUATION_COMPILE_CHANGED");});await expect(generateBoundHandoff(input())).rejects.toThrow("BOUND_EVALUATION_COMPILE_CHANGED");expect(f.json).not.toHaveBeenCalled();
  });
  it("rejects missing/duplicate fragment checks",async()=>{
    f.json.mockImplementation(async(_u:string,p:string,_s:string,body:{fragments:Array<{id:string}>})=>({data:p.endsWith("_review")?{checks:body.fragments.map(()=>({id:body.fragments[0].id,verdict:"proposal_only"}))}:design(),usage:{}}));
    await expect(generateBoundHandoff(input())).rejects.toThrow();
  });
});
