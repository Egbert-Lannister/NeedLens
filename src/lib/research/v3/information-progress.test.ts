/** Deterministic accounting tests; factual inputs here are fixtures, not verified research. */
import { describe, expect, it } from "vitest";
import { factInformationUnits, informationKeys } from "./claims";
import { advanceInformationProgress, createInformationProgress, informationProgressResetAudit, legacyMilestoneExclusions } from "./information-progress";
import type { ResearchClaim } from "./types";
import type { EvidenceRecord } from "../types";

const record=(id:string,upstream=id,text=`Original distinct experience ${id}`,extra:Partial<EvidenceRecord>={}):EvidenceRecord=>({id,sourceId:"v2ex",url:`https://v2ex.com/t/${upstream}#reply-${id}`,text,kind:"discussion",retrievedAt:"2026-10-03",language:"en",method:"fixture",completeness:"full",independentKey:`v2ex:topic:${upstream}`,contentHash:`fixture-hash-${id}`,hypothesisIds:["h1"],...extra});
const claim=(e:EvidenceRecord,extra:Partial<ResearchClaim>={}):ResearchClaim=>({hypothesisId:"h1",language:e.language as "en"|"zh",region:e.market,semanticKey:"migration-cost",statement:"Original atomic observation",stance:"support",citations:[{evidenceId:e.id,quote:e.text}],evidenceIds:[e.id],independentKeys:[e.independentKey],limitations:[],relation:"new",...extra});
const fresh=()=>({revision:1,round:1,informationKeys:[] as string[],informationProgress:createInformationProgress(),lastEvidenceCount:0,noProgressRounds:0});
const units=(records:EvidenceRecord[],claims=records.map(e=>claim(e)))=>factInformationUnits(claims,records);
const step=(state:Parameters<typeof advanceInformationProgress>[0],records:EvidenceRecord[],claims=records.map(e=>claim(e)))=>{const result=advanceInformationProgress(state,units(records,claims),[]);return {...state,...result,round:state.round+1};};
const permutations=<T,>(values:T[]):T[][]=>values.length?values.flatMap((v,i)=>permutations([...values.slice(0,i),...values.slice(i+1)]).map(rest=>[v,...rest])):[[]];

describe("append-only fact/source and original-content accounting",()=>{
  it("conservatively credits overlapping fresh sources once in every same-batch ordering",()=>{
    const ax=record("ax","A","Shared original x"),ay=record("ay","A","Another A original y"),bx=record("bx","B",ax.text);
    const results=permutations([ax,ay,bx]).map(records=>step(fresh(),records));
    for(const r of results){expect(r.creditedDelta).toBe(1);expect(r.informationProgress.facts).toEqual(results[0].informationProgress.facts);}
    expect(results[0].audit.limitation).toContain("does not prove a common original author/source");
  });
  it("an eligible original is not poisoned by a duplicate interpretation in the same batch",()=>{
    const a=record("a","A","Shared original"),b=record("b","B",a.text);
    for(const records of permutations([a,b])){
      const cs=records.map(e=>claim(e,{relation:e===b?"duplicate":"new"}));
      expect(step(fresh(),records,cs).creditedDelta).toBe(1);
    }
  });
  it("a later duplicate bridge cannot erase, rename, merge or re-credit two old identities",()=>{
    const a=record("a","A","Original A"),b=record("b","B","Original B"),prior=step(fresh(),[a,b]);
    const bridge=record("bridge","A",b.text);
    for(const records of permutations([a,b,bridge])){
      const next=step(prior,records);expect(next.creditedDelta).toBe(0);
      expect(next.informationProgress.facts.credits).toEqual(prior.informationProgress.facts.credits);
    }
    const c=record("c","C","Non-overlapping original C");expect(step(prior,[bridge,c,b,a]).creditedDelta).toBe(1);
  });
  it("never rekeys old factual units when unrelated short replies connect two threads",()=>{
    const a=record("a","1005826"),b=record("b","1082604"),first=step(fresh(),[a,b]);
    const replyA=record("ra","1005826","六字相同回复"),replyB=record("rb","1082604",replyA.text);
    replyB.contentHash=replyA.contentHash;
    const next=step(first,[replyB,b,replyA,a],[claim(a),claim(b)]);
    expect(next.creditedDelta).toBe(0);expect(next.informationKeys).toEqual(first.informationKeys);
    expect(next.informationProgress.facts).toEqual(first.informationProgress.facts);
    expect(informationKeys([claim(a),claim(b)],[a,b,replyA,replyB])).toEqual(informationKeys([claim(a),claim(b)],[a,b]));
  });
  it("does not credit a long repost or let it change an earlier identity",()=>{
    const a=record("a","A","First-hand migration details and tradeoffs. ".repeat(400)),b=record("b","B",a.text),first=step(fresh(),[a]);
    const next=step(first,[b,a],[claim(b,{relation:"corroboration"}),claim(a)]);
    expect(next.creditedDelta).toBe(0);expect(next.informationKeys).toEqual(first.informationKeys);
    expect(next.informationProgress.facts.credits).toHaveLength(1);
  });
  it("a source whose first material was a copy can later earn one real independent credit",()=>{
    const a=record("a","A"),copyB=record("b1","B",a.text),ownB=record("b2","B","A different original B observation");
    const first=step(fresh(),[a]),copied=step(first,[copyB,a]),original=step(copied,[ownB,copyB,a]);
    expect(copied.creditedDelta).toBe(0);expect(original.creditedDelta).toBe(1);
    expect(original.informationKeys.slice(0,1)).toEqual(first.informationKeys);
  });
  it("registers all new originals of an already credited source before other sources regardless of order",()=>{
    const a=record("a","A"),newA=record("a2","A","Another phrasing of the same source fact"),copyC=record("c","C",newA.text),first=step(fresh(),[a]);
    const next=step(first,[copyC,newA,a]);
    expect(next.creditedDelta).toBe(0);expect(next.informationProgress.facts.seenContentFactKeys).toHaveLength(2);
    expect(step(next,[copyC,newA,a]).creditedDelta).toBe(0);
    expect(step(first,[newA,copyC,a]).informationKeys).toEqual(next.informationKeys);
  });
  it("continues counting truly independent original support and counterevidence separately",()=>{
    const a=record("a","A"),b=record("b","B"),c=record("c","C"),first=step(fresh(),[a]);
    const next=step(first,[a,b,c],[claim(a),claim(b,{relation:"corroboration"}),claim(c,{stance:"oppose",relation:"contradiction"})]);
    expect(next.creditedDelta).toBe(2);expect(next.informationKeys).toHaveLength(3);
    expect(next.noProgressRounds).toBe(0);
  });
  it("keeps hypothesis, language, region, semantic key and reviewed role in the independent fact scope",()=>{
    const a=record("a","A",undefined,{hypothesisIds:["h1","h2"],market:"US",metadata:{marketVerified:true}});
    const cs=[claim(a),claim(a,{hypothesisId:"h2"}),claim(a,{semanticKey:"alternative-fact"}),claim(a,{stance:"oppose"}),claim(a,{region:undefined})];
    const first=step(fresh(),[a],cs);expect(first.creditedDelta).toBe(5);
    const zh=record("zh","A",a.text,{language:"zh",market:"US",metadata:{marketVerified:true}});
    expect(step(first,[a,zh],[...cs,claim(zh)]).creditedDelta).toBe(1);
  });
  it("does not trust an incorrect contentHash to merge different originals or count duplicated text",()=>{
    const a=record("a"),b=record("b"),copy=record("copy","copy",a.text);
    b.contentHash=a.contentHash;copy.contentHash="not-the-same-supplied-hash";
    expect(step(fresh(),[a,b,copy]).creditedDelta).toBe(2);
  });
  it("keeps app product-description identity stable across locale URLs without combining real reviews",()=>{
    const a=record("a","sourceA","English product description",{sourceId:"appstore",kind:"product_description",url:"https://apps.apple.com/us/app/example/id123"});
    const b=record("b","sourceB","Different storefront wording",{sourceId:"appstore",kind:"product_description",url:"https://apps.apple.com/gb/app/example/id123"});
    expect(step(fresh(),[a,b]).creditedDelta).toBe(1);
    expect(step(fresh(),[{...a,kind:"review"},{...b,kind:"review"}]).creditedDelta).toBe(2);
  });
  it("does not credit missing, excluded, nonverbatim, wrong-market, context or explicit duplicate material",()=>{
    const a=record("a"),excluded=record("excluded","x",undefined,{metadata:{excluded:true}});
    expect(units([a,excluded],[claim(a,{stance:"context"}),claim(excluded)])).toEqual([]);
    expect(units([a],[claim(a,{citations:[{evidenceId:a.id,quote:"not verbatim"}]})])).toEqual([]);
    expect(units([a],[claim(a,{region:"US"})])).toEqual([]);
    expect(step(fresh(),[a],[claim(a,{relation:"duplicate"})]).creditedDelta).toBe(0);
    expect(informationKeys([claim(a)])).toEqual([]);
  });
});

describe("legacy compatibility baseline and durable progress",()=>{
  it.each([0,1,2])("archives old hashes, records an unknown delta and preserves noProgressRounds=%i",noProgressRounds=>{
    const a=record("a"),old={revision:1,round:4,informationKeys:["old-unstable-root-hash"],lastEvidenceCount:33,noProgressRounds};
    const copy=structuredClone(old),migrated=advanceInformationProgress(old,units([a]),[],true);
    expect(migrated.audit).toMatchObject({measurement:"compatibility_baseline",newInformationCount:null,creditedDelta:0,legacyKeyCount:1});
    expect(migrated.informationProgress.legacy).toMatchObject({...copy,reason:"unrecoverable_legacy_key_identity"});
    expect(migrated.noProgressRounds).toBe(noProgressRounds);expect(old).toEqual(copy);
    const next=advanceInformationProgress({...old,...migrated,round:5},units([a]),[],true);
    expect(next.audit).toMatchObject({measurement:"measured",newInformationCount:0});
    expect(next.informationProgress.legacy).toEqual(migrated.informationProgress.legacy);
    expect(next.noProgressRounds).toBe(1);expect(next.audit.observedNoProgressRounds).toBe(1);
    const secondZero=advanceInformationProgress({...old,...next,round:6},units([a]),[],true);
    expect(secondZero.noProgressRounds).toBe(2);expect(secondZero.audit.observedNoProgressRounds).toBe(2);
    expect(migrated.audit.observedNoProgressRounds).toBe(0);
  });
  it("uses an empty unmeasured old first-run state as fresh, never a fake migration",()=>{
    const a=record("a"),state={revision:1,round:1,informationKeys:[],lastEvidenceCount:0,noProgressRounds:0};
    expect(advanceInformationProgress(state,units([a]),[]).audit).toMatchObject({measurement:"measured",newInformationCount:1});
    expect(advanceInformationProgress(state,units([a]),[],true).audit.newInformationCount).toBeNull();
  });
  it("archives every old key, migrating exact current-scope milestones as seen-only exclusions",()=>{
    const milestone=JSON.stringify(["evaluation-state-v1","h1","en","","supported"]),state={revision:1,round:3,informationKeys:["old-hash",milestone],lastEvidenceCount:2,noProgressRounds:1};
    const scopes=[{hypothesisId:"h1",language:"en" as const}];
    const migration=advanceInformationProgress(state,[],[],true,scopes);
    expect(migration.informationProgress.facts.credits).toEqual([]);expect(migration.informationKeys).toEqual([]);
    expect(migration.informationProgress.legacy?.informationKeys).toEqual(state.informationKeys);
    expect(migration.audit.legacyMilestoneExclusionCount).toBe(1);
    expect(advanceInformationProgress({...state,...migration,round:4},[],[milestone],true,scopes).creditedDelta).toBe(0);
    expect(advanceInformationProgress({...state,...migration,round:4},[],[milestone],true,[{hypothesisId:"other",language:"en"}]).audit.legacyMilestoneExclusionCount).toBe(0);
  });
  it("rejects malformed, unknown, noncanonical and out-of-plan old milestones without interpreting fact hashes",()=>{
    const stateKey=["evaluation-state-v1","h1","en","us","supported"],gapKey=["evaluation-gap-v1","h1","en","us","payment_behavior","answered"];
    const valid=[JSON.stringify(stateKey),JSON.stringify(gapKey)];
    const invalid=["a".repeat(64)," "+valid[0],JSON.stringify([...stateKey,"extra"]),JSON.stringify({...stateKey}),JSON.stringify(["evaluation-state-v2",...stateKey.slice(1)]),JSON.stringify(["evaluation-state-v1","h1","en","US","supported"]),JSON.stringify(["evaluation-state-v1","h1","en","us","insufficient"]),JSON.stringify(["evaluation-state-v1","h2","en","us","supported"]),JSON.stringify(["evaluation-state-v1","h1","zh","us","supported"]),JSON.stringify(["evaluation-gap-v1","h1","en","us","invented","answered"]),JSON.stringify(["evaluation-gap-v1","h1","en","us","payment_behavior","open"]),JSON.stringify(["evaluation-state-v1","h1","en",null,"supported"])];
    expect(legacyMilestoneExclusions([...valid,...invalid,...valid],[{hypothesisId:"h1",language:"en",region:" US "}])).toEqual(valid);
  });
  it("replaying, removing/restoring, or copying original IDs into a correction revision never credits old facts again",()=>{
    const a=record("a"),first=step(fresh(),[a]),old=structuredClone(first.informationProgress);
    const excluded=step({...first,revision:2,round:1,noProgressRounds:0},[{...a,metadata:{excluded:true}}]);
    const restored=step(excluded,[{...a,id:"new-revision-evidence-id"}]);
    expect(excluded.creditedDelta).toBe(0);expect(restored.creditedDelta).toBe(0);
    expect(restored.informationProgress.facts).toEqual(old.facts);
    expect(informationProgressResetAudit(restored)).toMatchObject({sourceRevision:2,informationProgress:restored.informationProgress,informationKeys:restored.informationKeys});
  });
  it("rejects corrupted or unknown server ledgers instead of silently resetting and recounting",()=>{
    const a=record("a"),first=step(fresh(),[a]);
    for(const mutate of [
      (p:typeof first.informationProgress)=>{p.facts.credits[0].key="a".repeat(64);},
      (p:typeof first.informationProgress)=>{p.facts.seenContentFactKeys=[];},
      (p:typeof first.informationProgress)=>{p.facts.credits.push({...p.facts.credits[0]});},
      (p:typeof first.informationProgress)=>{Object.assign(p,{protocol:"unknown"});},
    ]){const p=structuredClone(first.informationProgress);mutate(p);expect(()=>advanceInformationProgress({...first,informationProgress:p},units([a]),[])).toThrow();}
  });
  it("rejects two persisted credits claiming the same content witness",()=>{
    const a=record("a"),b=record("b","b","Different original fact wording"),first=step(fresh(),[a,b]);
    expect(first.informationProgress.facts.credits).toHaveLength(2);
    const p=structuredClone(first.informationProgress);
    p.facts.credits[1].contentFactKey=p.facts.credits[0].contentFactKey;
    expect(()=>advanceInformationProgress({...first,informationProgress:p},[],[])).toThrow("Inconsistent server information-progress credit");
  });
});
