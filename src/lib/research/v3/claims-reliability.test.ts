/** Protocol fixtures, not evidence of real model quality. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvidenceRecord, ResearchPlan } from "../types";
const mocks=vi.hoisted(()=>({json:vi.fn()}));
vi.mock("../model",()=>({researchJson:mocks.json}));
import { evidenceChunks, extractClaims, selectClaimBatch } from "./claims";

const plan:ResearchPlan={objective:"Why migrate API tools?",targetUsers:"Independent developers",markets:[{language:"en",priority:1},{language:"zh",priority:1}],hypotheses:[{id:"h1",question:"Migration friction",importance:"core",requiresDirectFeedback:true}],tasks:[],sourceIds:["github"],assumptions:[]};
const record=(id:string,extra:Partial<EvidenceRecord>={}):EvidenceRecord=>({id,sourceId:"github",externalId:id,url:`https://github.com/example/tool/issues/${id}`,text:"I tried the alternative, but its missing script support kept me on the existing tool.",kind:"discussion",retrievedAt:"2026-09-29T00:00:00Z",language:"en",method:"api",completeness:"full",independentKey:id,contentHash:id,hypothesisIds:["h1"],...extra});
const selection={hypothesisId:"h1",semanticKey:"missing-script-support",statement:"The author stayed because the alternative lacked script support.",stance:"oppose",passageRefs:["p0"],limitations:["Single public self-report"],relation:"new"};
beforeEach(()=>{mocks.json.mockReset();});
function respond(value:unknown){mocks.json.mockImplementation(async (_user,_purpose,_system,_input,schema)=>({data:schema.parse(value)}));}

describe("claim extraction reliability",()=>{
  it("retains bounded user-declared market provenance without copying the attestor audit",async()=>{
    const e=record("experiment",{market:"US",metadata:{marketVerified:true,marketAttribution:"user_attested",marketIndependentlyVerified:false,marketAttestation:{attestedBy:"PRIVATE_OWNER",attestedAt:"PRIVATE_TIME"}}});
    respond({claims:[]});await extractClaims("u",plan,evidenceChunks([e]),[]);
    const input=mocks.json.mock.calls[0][3];
    expect(input.sourceContext[0]).toMatchObject({marketAttribution:"user_attested",marketIndependentlyVerified:false});
    expect(JSON.stringify(input)).not.toContain("PRIVATE_");
  });
  it("binds a short selection to server-owned original ID, language and exact text",async()=>{
    const e=record("long-database-id-not-to-be-retyped");respond({claims:[selection]});
    const claims=await extractClaims("u",plan,evidenceChunks([e]),[]);
    expect(claims[0]).toMatchObject({language:"en",stance:"oppose",citations:[{evidenceId:e.id,quote:e.text}]});
    const input=mocks.json.mock.calls[0][3];
    expect(input.passages[0].ref).toBe("p0");
    expect(input.passages[0]).not.toHaveProperty("quoteRef");
    expect(input.goal).not.toHaveProperty("tasks");
  });
  it("declares every required field and the closed relation contract without supplying a default",async()=>{
    respond({claims:[selection]});
    const claims=await extractClaims("u",plan,evidenceChunks([record("contract")]),[]);
    const limits=mocks.json.mock.calls[0][3].outputLimits;
    expect(limits.requiredClaimFields).toEqual(Object.keys(selection));
    expect(limits.relation).toMatchObject({type:"string",allowedValues:["new","duplicate","corroboration","contradiction"],required:true,nullable:false});
    expect(limits.relation).not.toHaveProperty("default");
    expect(claims[0].relation).toBe("new");
  });
  it.each([undefined,null,"", "related"])("rejects absent, null or invalid relation instead of inventing novelty",async relation=>{
    const claim={...selection,relation};
    respond({claims:[claim]});
    await expect(extractClaims("u",plan,evidenceChunks([record("required-relation")]),[])).rejects.toThrow();
    expect(claim.relation).toBe(relation);
  });
  it("retains source identity and opening for a later body chunk without registering that opening as a citation",async()=>{
    const e=record("later",{title:"A fictional workflow simulator",text:"This is a fictional simulation, not a business tool.\n"+"x".repeat(4300)});
    const later=evidenceChunks([e]).slice(1);respond({claims:[selection]});
    const claims=await extractClaims("u",plan,later,[]);
    const input=mocks.json.mock.calls[0][3];
    expect(input.sourceContext[0]).toMatchObject({title:e.title,url:e.url,ref:"s0",openingIsPartial:true});
    expect(input.sourceContext[0].originalOpening).toContain("fictional simulation");
    expect(input.sourceContext[0].originalOpening).toHaveLength(1200);
    expect(input.passages.every((p:{sourceRef:string})=>p.sourceRef==="s0")).toBe(true);
    expect(claims[0].citations[0].quote).not.toContain("fictional simulation");
  });
  it("does not send unverified-language material to a model or promote it to a verified claim",async()=>{
    const e=record("ambiguous",{metadata:{languageVerified:false}});
    expect(await extractClaims("u",plan,evidenceChunks([e]),[])).toEqual([]);
    expect(selectClaimBatch(evidenceChunks([e]),plan)).toEqual([]);
    expect(mocks.json).not.toHaveBeenCalled();
    expect(e.metadata?.languageVerified).toBe(false);
  });
  it("accepts more than four registered original passages but never duplicate or invented selections",async()=>{
    const e=record("long-original",{text:"A".repeat(3999)});
    const chunks=evidenceChunks([e]).slice(0,1);
    respond({claims:[{...selection,passageRefs:["p0","p1","p2","p3","p4"]}]});
    expect((await extractClaims("u",plan,chunks,[]))[0].citations).toHaveLength(5);
    expect(mocks.json.mock.calls[0][3].outputLimits.maxPassageRefsPerClaim).toBe(5);
    respond({claims:[{...selection,passageRefs:["p0","p0"]}]});
    await expect(extractClaims("u",plan,chunks,[])).rejects.toThrow("Do not repeat");
    respond({claims:[{...selection,passageRefs:["p5"]}]});
    await expect(extractClaims("u",plan,chunks,[])).rejects.toThrow();
  });
  it.each([{...selection,passageRefs:["p3094"]},{...selection,evidenceId:"invented"},{...selection,language:"zh"},{...selection,region:"US"}])("rejects model-invented reference or provenance fields",async bad=>{
    respond({claims:[bad]});
    await expect(extractClaims("u",plan,evidenceChunks([record("a")]),[])).rejects.toThrow();
  });
  it("does not authorize a passage for a different approved hypothesis",async()=>{
    const p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"h2"}]};
    respond({claims:[{...selection,hypothesisId:"h2"}]});
    await expect(extractClaims("u",p,evidenceChunks([record("a")]),[])).rejects.toThrow();
    expect(mocks.json.mock.calls[0][3].goal.hypotheses.map((h:{id:string})=>h.id)).toEqual(["h1"]);
  });
  it("separates hypothesis authorization sets without dropping any material",()=>{
    const p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"h2"}]};
    const chunks=evidenceChunks([record("a"),record("b",{hypothesisIds:["h2"]}),record("c",{hypothesisIds:["h1","h2"]}),record("d",{hypothesisIds:["h2","h1"]})]);
    const first=selectClaimBatch(chunks,p);expect(first.map(c=>c.evidenceId)).toEqual(["a"]);
    const second=selectClaimBatch(chunks.filter(c=>!first.includes(c)),p);expect(second.map(c=>c.evidenceId)).toEqual(["b"]);
    const third=selectClaimBatch(chunks.filter(c=>![...first,...second].includes(c)),p);expect(third.map(c=>c.evidenceId)).toEqual(["c","d"]);
    expect([...first,...second,...third]).toHaveLength(chunks.length);
  });
  it("rejects a cross-hypothesis passage in the structured model boundary even for a mixed direct caller",async()=>{
    const p={...plan,hypotheses:[...plan.hypotheses,{...plan.hypotheses[0],id:"h2"}]};
    const chunks=evidenceChunks([record("a"),record("b",{hypothesisIds:["h2"]})]);
    respond({claims:[{...selection,hypothesisId:"h2",passageRefs:["p0"]}]});
    await expect(extractClaims("u",p,chunks,[])).rejects.toThrow("Every selected passage must permit");
    respond({claims:[{...selection,hypothesisId:"h2",passageRefs:["p1"]}]});
    expect((await extractClaims("u",p,chunks,[]))[0].citations[0].evidenceId).toBe("b");
  });
  it("bounds one call to two same-market chunks without losing any remaining eligible chunks",()=>{
    const source=Array.from({length:101},(_,i)=>record(String(i),{language:i%2?"zh":"en"}));
    source[100].text="A".repeat(8500)+"Decisive opposing fact in the final original passage.";
    let pending=evidenceChunks(source);const seen:string[]=[];
    while(pending.length){const batch=selectClaimBatch(pending,plan);expect(batch.length).toBeGreaterThan(0);expect(batch.length).toBeLessThanOrEqual(2);expect(new Set(batch.map(c=>c.record.language)).size).toBe(1);seen.push(...batch.map(c=>c.key));pending=pending.filter(c=>!seen.includes(c.key));}
    expect(new Set(seen).size).toBe(evidenceChunks(source).length);
    expect(seen).toContain("100:7600");
  });
  it("cannot infer a requested region from unknown geography",async()=>{
    const p={...plan,markets:[{language:"en" as const,region:"US",priority:1}]};
    const e=record("unknown");
    expect(selectClaimBatch(evidenceChunks([e]),p)).toEqual([]);
    expect(await extractClaims("u",p,evidenceChunks([e]),[])).toEqual([]);
    expect(mocks.json).not.toHaveBeenCalled();
  });
  it("keeps verified regions separate and resolves region only from actual material",async()=>{
    const p={...plan,markets:[{language:"en" as const,region:"US",priority:1},{language:"en" as const,region:"GB",priority:1}]};
    const us=record("us",{market:"US",metadata:{marketVerified:true}}),gb=record("gb",{market:"GB",metadata:{marketVerified:true}});
    const batch=selectClaimBatch(evidenceChunks([us,gb]),p);expect(batch.map(c=>c.evidenceId)).toEqual(["us"]);
    respond({claims:[selection]});expect((await extractClaims("u",p,batch,[]))[0].region).toBe("US");
  });
  it("does not let the model merge supplied regional passages",async()=>{
    const p={...plan,markets:[{language:"en" as const,region:"US",priority:1},{language:"en" as const,region:"GB",priority:1}]};
    const chunks=evidenceChunks([record("us",{market:"US",metadata:{marketVerified:true}}),record("gb",{market:"GB",metadata:{marketVerified:true}})]);
    respond({claims:[{...selection,passageRefs:["p0","p1"]}]});
    await expect(extractClaims("u",p,chunks,[])).rejects.toThrow("different original markets");
  });
  it("does not send excluded evidence or out-of-scope hypotheses into extraction",async()=>{
    const chunks=evidenceChunks([record("excluded",{metadata:{excluded:true}}),record("outside",{hypothesisIds:["different"]})]);
    expect(await extractClaims("u",plan,chunks,[])).toEqual([]);expect(mocks.json).not.toHaveBeenCalled();
  });
});
