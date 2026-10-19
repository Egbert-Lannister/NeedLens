/** Pure scope/idempotency contracts, not model-quality or real-source acceptance. */
import {beforeEach,describe,expect,it,vi} from "vitest";
import {createHash} from "node:crypto";
import type {EvidenceRecord,ResearchPlan} from "../types";
import type {ResearchClaim} from "./types";
const mocks=vi.hoisted(()=>({json:vi.fn(()=>{throw Error("MODEL_CALL_NOT_PERMITTED_IN_SCOPE_TEST");})}));
vi.mock("../model",()=>({researchJson:mocks.json}));
import {ANALYSIS_SCOPE_PROTOCOL,ANALYSIS_METADATA_KEY,selectAnalysisBatch,prepareAnalysisChunks,registerAnalysis,stripAnalysisMetadata,extendCollectionPurposes,remapAnalysisCompletions,type AnalysisScopeInput,type AnalysisWork} from "./analysis-scope";

const plan=():ResearchPlan=>({objective:"Which workflow problems remain?",targetUsers:"Small teams",markets:[{language:"en",priority:1},{language:"zh",priority:1}],hypotheses:[{id:"h1",question:"Recurring pain",importance:"core",requiresDirectFeedback:true},{id:"h2",question:"Existing alternatives",importance:"core",requiresDirectFeedback:false},{id:"h3",question:"Payment uncertainty",importance:"supporting",requiresDirectFeedback:true}],sourceIds:["github","v2ex"],tasks:[],assumptions:[]});
const record=(id="e1",extra:Partial<EvidenceRecord>={}):EvidenceRecord=>({id,sourceId:"github",externalId:id,url:`https://example.invalid/${id}`,title:"Original account",author:"source author",text:"I tried another tool but still had to repeat the export manually.",kind:"discussion",retrievedAt:"2026-10-03T00:00:00Z",language:"en",method:"api",completeness:"full",independentKey:"same-thread",contentHash:"saved-content-hash",hypothesisIds:["h1"],metadata:{languageVerified:true,marketVerified:false},...extra});
const scope=(extra:Partial<AnalysisScopeInput>={}):AnalysisScopeInput=>({userId:"owner",runId:"run",revision:1,plan:plan(),evidence:[record()],processedKeys:[],...extra});
const selected=(input=scope(),hypothesisId="h2")=>selectAnalysisBatch({...input,hypothesisIds:[hypothesisId]});
const candidate=(work:AnalysisWork,extra:Partial<ResearchClaim>={}):ResearchClaim=>({hypothesisId:work.hypothesisId,language:work.language,region:work.region,semanticKey:"manual-export",statement:"The author describes repeated manual exports.",stance:"context",citations:[{evidenceId:work.chunk.evidenceId,quote:work.chunk.text}],evidenceIds:[work.chunk.evidenceId],independentKeys:[work.chunk.record.independentKey],limitations:["Unverified public account"],relation:"new",...extra});
function drain(input:AnalysisScopeInput){
  const done=new Set(input.processedKeys),all:AnalysisWork[]=[];
  for(let round=0;round<100;round++){
    const work=selectAnalysisBatch({...input,processedKeys:done});if(!work.length)return all;
    expect(work.length).toBeLessThanOrEqual(2);expect(new Set(work.map(w=>JSON.stringify([w.hypothesisId,w.language,w.region]))).size).toBe(1);
    for(const item of work){expect(done.has(item.key)).toBe(false);done.add(item.key);all.push(item);}
  }
  throw Error("Pure analysis scope did not exhaust its finite fixture");
}
const registration=(e:EvidenceRecord)=>e.metadata?.[ANALYSIS_METADATA_KEY] as {protocol:string;collectionHypothesisIds:string[];registrations:Array<{key:string;hypothesisId:string;outcome:string;claimCount:number}>};
beforeEach(()=>{mocks.json.mockClear();});

describe("saved-original analysis scheduling",()=>{
  it("registers the explicit protocol and considers every approved hypothesis independent of acquisition tags",()=>{
    expect(ANALYSIS_SCOPE_PROTOCOL).toBe("saved-original-hypothesis-analysis-v1");
    const input=scope(),before=JSON.stringify(input),work=drain(input);
    expect(work.map(w=>w.hypothesisId)).toEqual(["h1","h2","h3"]);expect(new Set(work.map(w=>w.key)).size).toBe(3);
    expect(work.every(w=>w.key===`analysis-v1:${w.inputDigest}`&&/^[a-f0-9]{64}$/.test(w.sourceDigest)&&/^[a-f0-9]{64}$/.test(w.planDigest))).toBe(true);
    expect(JSON.stringify(input)).toBe(before);expect(mocks.json).not.toHaveBeenCalled();
  });
  it("does not require any prior hypothesis association to schedule original analysis",()=>{
    expect(drain(scope({evidence:[record("untagged",{hypothesisIds:[]})]}))).toHaveLength(3);
  });
  it("bounds one advance without losing later chunks or the other language",()=>{
    const input=scope({evidence:[record("long",{text:"a".repeat(8500)+"A decisive final statement."}),record("zh",{language:"zh",text:"我尝试了替代工具，但仍需要反复手工导出。"})]});
    const work=drain(input);expect(work).toHaveLength(12);
    for(const h of ["h1","h2","h3"]){expect(work.filter(w=>w.hypothesisId===h)).toHaveLength(4);expect(work.some(w=>w.hypothesisId===h&&w.chunk.key==="long:7600")).toBe(true);}
  });
  it("legacy record-offset completion is not per-hypothesis completion",()=>{
    const input=scope({processedKeys:["e1:0"]});expect(selected(input)).toHaveLength(1);
    const [work]=selected(input);expect(selected({...input,processedKeys:["e1:0",work.key]})).toEqual([]);
    expect(selected({...input,processedKeys:[work.key]},"h1")).toHaveLength(1);
  });
  it("invalidates completion keys from the old semanticKey-only interpretation policy without erasing provenance",()=>{
    const input=scope(),[work]=selected(input);
    const legacyDigest=createHash("sha256").update(JSON.stringify({protocol:ANALYSIS_SCOPE_PROTOCOL,userId:input.userId,runId:input.runId,revision:input.revision,planDigest:work.planDigest,source:work.sourceDigest,chunk:{key:work.chunk.key,text:work.chunk.text},hypothesisId:work.hypothesisId,market:input.plan.markets[0],corrections:[]})).digest("hex");
    const legacyKey=`analysis-v1:${legacyDigest}`;
    expect(work.key).not.toBe(legacyKey);
    expect(selected({...input,processedKeys:[legacyKey]})).toHaveLength(1);
    expect(selected({...input,processedKeys:[legacyKey,work.key]})).toEqual([]);
  });
  it("keeps completion stable when persistence adds previously absent metadata before row-derived identity fields",()=>{
    const input=scope({evidence:[record("without-metadata",{metadata:undefined})]}),[work]=selected(input);
    const saved=registerAnalysis(input.evidence[0],[work],[candidate(work)]);
    const {id,contentHash,independentKey,hypothesisIds,...data}=saved;
    const reread={...JSON.parse(JSON.stringify(data)),id,contentHash,independentKey,hypothesisIds};
    expect(selected({...input,evidence:[reread],processedKeys:[work.key]})).toEqual([]);
  });
  it("keeps separate original records even when their content and independence group are identical",()=>{
    const input=scope({evidence:[record("a"),record("b")]});const work=selected(input);
    expect(work.map(w=>w.chunk.evidenceId)).toEqual(["a","b"]);expect(work[0].key).not.toBe(work[1].key);
    expect(work.map(w=>w.chunk.record.independentKey)).toEqual(["same-thread","same-thread"]);
  });
  it("does not silently authorize a hypothesis outside the approved plan",()=>{
    expect(()=>selectAnalysisBatch(scope({hypothesisIds:["invented"]}))).toThrow("approved hypotheses");
    expect(drain(scope({hypothesisIds:["h2"]})).map(w=>w.hypothesisId)).toEqual(["h2"]);
  });
  it.each([{userId:""},{runId:""},{revision:0},{revision:-1},{revision:1.5},{revision:NaN}])("rejects invalid owner/run/revision %j",extra=>{
    expect(()=>selectAnalysisBatch(scope(extra))).toThrow("owner/run/revision");
  });
  it.each([
    {sourceId:"unapproved"},{language:"ja"},{language:"en",metadata:{languageVerified:false}},
    {kind:"search_snippet" as const},{text:"  \n "},{metadata:{excluded:true}},{metadata:{deleted:true}},{metadata:{superseded:true}},
  ])("does not schedule disallowed or non-original material %j",extra=>{
    expect(drain(scope({evidence:[record("rejected",extra)]}))).toEqual([]);expect(mocks.json).not.toHaveBeenCalled();
  });
  it("does not infer a requested region from unverified or different geography",()=>{
    const p={...plan(),markets:[{language:"en" as const,region:"US",priority:1}]};
    for(const e of [record(),record("unknown",{market:"US",metadata:{languageVerified:true,marketVerified:false}}),record("other",{market:"GB",metadata:{languageVerified:true,marketVerified:true}})])expect(drain(scope({plan:p,evidence:[e]}))).toEqual([]);
  });
  it("uses an approved region only when verified and keeps regional batches separate",()=>{
    const p={...plan(),markets:[{language:"en" as const,region:"US",priority:1},{language:"en" as const,region:"GB",priority:1}]};
    const input=scope({plan:p,evidence:[record("us",{market:" us ",metadata:{languageVerified:true,marketVerified:true}}),record("gb",{market:"GB",metadata:{languageVerified:true,marketVerified:true}})],hypothesisIds:["h2"]});
    expect(drain(input).map(w=>[w.chunk.evidenceId,w.region])).toEqual([["us","US"],["gb","GB"]]);
  });
  it("global-language analysis is not promoted to a requested regional result",()=>{
    const p={...plan(),markets:[{language:"en" as const,region:"US",priority:1},{language:"en" as const,priority:2}]};
    const [w]=selected(scope({plan:p}));expect(w.language).toBe("en");expect(w.region).toBeUndefined();
  });
});

describe("durable input identity",()=>{
  it.each([{userId:"other-owner"},{runId:"other-run"},{revision:2}])("separates execution scope %j",extra=>{
    const [before]=selected();const [after]=selected(scope({...extra,processedKeys:[before.key]}));expect(after.key).not.toBe(before.key);
  });
  it.each([
    {text:"A changed original account."},{title:"Changed source setting"},{author:"other author"},{url:"https://example.invalid/changed"},{sourceId:"v2ex"},
    {canonicalUrl:"https://example.invalid/canonical"},{publishedAt:"2026-10-02T00:00:00Z"},{retrievedAt:"2026-10-04T00:00:00Z"},
    {completeness:"partial" as const},{metadata:{languageVerified:true,marketVerified:false,speakerRole:"supplier"}},
  ])("invalidates actual original context changes %j",extra=>{
    const [before]=selected();const [after]=selected(scope({evidence:[record("e1",extra)],processedKeys:[before.key]}));expect(after.key).not.toBe(before.key);expect(after.sourceDigest).not.toBe(before.sourceDigest);
  });
  it.each(["objective","targetUsers","hypothesis","markets","sourceIds","assumptions"])("invalidates relevant plan changes: %s",field=>{
    const p=plan(),[before]=selected(scope({plan:p}));
    if(field==="objective")p.objective="A new approved objective";else if(field==="targetUsers")p.targetUsers="Other users";else if(field==="hypothesis")p.hypotheses[1].question="A revised alternatives question";else if(field==="markets")p.markets[0].priority=2;else if(field==="sourceIds")p.sourceIds.push("hacker_news");else p.assumptions.push("An explicit research assumption");
    const [after]=selected(scope({plan:p,processedKeys:[before.key]}));expect(after.key).not.toBe(before.key);expect(after.planDigest).not.toBe(before.planDigest);
  });
  it("does not rerun solely because acquisition associations or server analysis metadata changed",()=>{
    const input=scope(),works=selected(input),before=works[0],changed=registerAnalysis(input.evidence[0],works,[candidate(before)]);
    const [after]=selected({...input,evidence:[changed]});expect(after.key).toBe(before.key);expect(after.sourceDigest).toBe(before.sourceDigest);
    expect(selected({...input,evidence:[changed],processedKeys:[before.key]})).toEqual([]);
  });
  it("does not invalidate completed original analysis when only collection tasks change",()=>{
    const p=plan(),[before]=selected(scope({plan:p}));p.tasks.push({id:"new-task",kind:"discover",sourceId:"github",query:"More sources",language:"en",hypothesisIds:["h2"],rationale:"Fill a gap"});
    expect(selected(scope({plan:p}))[0].key).toBe(before.key);
  });
  it("uses only relevant hypothesis/evidence corrections in the work identity",()=>{
    const input=scope(),[before]=selected(input),relevant={kind:"interpretation",hypothesisId:"h2",evidenceId:"e1",reason:"The actor was misread."};
    const [changed]=selected({...input,corrections:[relevant]});expect(changed.key).not.toBe(before.key);
    expect(selected({...input,corrections:[{...relevant,reason:"A changed correction"}]})[0].key).not.toBe(changed.key);
    for(const corrections of [[{...relevant,hypothesisId:"h3"}],[{...relevant,evidenceId:"other"}],[null,"ignored"]])expect(selected({...input,corrections})[0].key).toBe(before.key);
    expect(selected({...input,corrections:[{...relevant,evidenceId:undefined}]})[0].key).not.toBe(before.key);
  });
});

describe("verified revision completion transfer",()=>{
  function completed(extra:Partial<AnalysisScopeInput>={}){
    const input=scope(extra),works=drain(input);
    const evidence=input.evidence.map(e=>works.filter(w=>w.chunk.evidenceId===e.id).reduce((record,w)=>registerAnalysis(record,[w],[candidate(w)]),e));
    return {...input,evidence,processedKeys:works.map(w=>w.key)};
  }
  const copied=(input:AnalysisScopeInput,extra:Partial<AnalysisScopeInput>={}):AnalysisScopeInput=>({...input,revision:input.revision+1,evidence:input.evidence.map(e=>({...e,id:`next-${e.id}`})),processedKeys:[],hypothesisIds:["h2","h3"],...extra});
  it("reconstructs only current completed non-dirty work and transfers verifiable provenance through two revisions",()=>{
    const previous=completed(),next=copied(previous),map=new Map([["e1","next-e1"]]),before=JSON.stringify(previous);
    const result=remapAnalysisCompletions(previous,next,map),expected=drain(next).map(w=>w.key);
    expect(result.keys).toEqual(expected);expect(result.keys).toHaveLength(2);expect(result.keys.every(k=>!new Set(previous.processedKeys).has(k))).toBe(true);
    expect(drain({...next,evidence:result.evidence,processedKeys:result.keys})).toEqual([]);
    expect(drain({...next,evidence:result.evidence,processedKeys:result.keys,hypothesisIds:["h1"]})).toHaveLength(1);
    const second={...next,evidence:result.evidence,processedKeys:result.keys},third=copied(second);
    const again=remapAnalysisCompletions(second,third,new Map([["next-e1","next-next-e1"]]));
    expect(again.keys).toEqual(drain(third).map(w=>w.key));expect(again.keys).toHaveLength(2);
    expect(JSON.stringify(previous)).toBe(before);expect(mocks.json).not.toHaveBeenCalled();
  });
  it("does not convert legacy, forged or provenance-less completion markers into current keys",()=>{
    const previous=completed(),next=copied(previous),map=new Map([["e1","next-e1"]]);
    for(const processedKeys of [["e1:0"],["analysis-v1:"+"0".repeat(64)],[]])expect(remapAnalysisCompletions({...previous,processedKeys},next,map).keys).toEqual([]);
    const noRegistry={...previous,evidence:previous.evidence.map(stripAnalysisMetadata)};
    expect(remapAnalysisCompletions(noRegistry,copied(noRegistry),map).keys).toEqual([]);
    expect(remapAnalysisCompletions(previous,{...next,hypothesisIds:[]},map).keys).toEqual([]);
  });
  it.each([
    {text:"Edited original"},{hypothesisIds:["h1"]},{sourceId:"v2ex"},{language:"zh"},{url:"https://example.invalid/changed"},
    {metadata:{excluded:true}},{metadata:{languageVerified:false}},{metadata:{access:"revoked"}},{completeness:"partial" as const},
  ])("refuses changed original/provenance/authorization %j",change=>{
    const previous=completed(),next=copied(previous);
    next.evidence=next.evidence.map(e=>({...e,...change}));
    expect(remapAnalysisCompletions(previous,next,new Map([["e1","next-e1"]])).keys).toEqual([]);
  });
  it("does not carry a completion across changed plan or a new relevant correction",()=>{
    const previous=completed(),next=copied(previous),map=new Map([["e1","next-e1"]]);
    expect(remapAnalysisCompletions(previous,{...next,plan:{...next.plan,targetUsers:"Other people"}},map).keys).toEqual([]);
    const changed=remapAnalysisCompletions(previous,{...next,corrections:[{kind:"interpretation",hypothesisId:"h2",evidenceId:"next-e1",reason:"New interpretation"}]},map);
    expect(changed.keys).toEqual(drain({...next,hypothesisIds:["h3"]}).map(w=>w.key));
  });
  it("remaps an unchanged previous correction instead of losing its scoped identity",()=>{
    const correction={kind:"interpretation",hypothesisId:"h2",evidenceId:"e1",reason:"Same correction"};
    const previous=completed({corrections:[correction]}),next=copied(previous,{corrections:[{...correction,evidenceId:"next-e1"}]});
    expect(remapAnalysisCompletions(previous,next,new Map([["e1","next-e1"]])).keys).toEqual(drain(next).map(w=>w.key));
  });
  it("requires the same owner/run, an adjacent revision, and a one-to-one mapping",()=>{
    const previous=completed(),next=copied(previous),map=new Map([["e1","next-e1"]]);
    for(const edit of [{userId:"other"},{runId:"other"},{revision:1},{revision:3}])expect(()=>remapAnalysisCompletions(previous,{...next,...edit},map)).toThrow("revision transfer");
    expect(()=>remapAnalysisCompletions(previous,next,new Map([["e1","same"],["e2","same"]]))).toThrow("aliases");
  });
});

describe("controlled views and analysis provenance",()=>{
  it("creates a non-mutating extraction view without adding an AI role or changing source identity",()=>{
    const input=scope(),before=JSON.stringify(input),work=selected(input),chunks=prepareAnalysisChunks(work);
    expect(chunks[0]).not.toBe(work[0].chunk);expect(chunks[0].record).not.toBe(input.evidence[0]);expect(chunks[0].record.hypothesisIds).toEqual(["h1","h2"]);
    expect(chunks[0].record.text).toBe(input.evidence[0].text);expect(chunks[0].record.independentKey).toBe(input.evidence[0].independentKey);expect(chunks[0].record.metadata).toEqual(input.evidence[0].metadata);
    expect(chunks[0].record).not.toHaveProperty("semanticReview");expect(chunks[0].record).not.toHaveProperty("role");expect(JSON.stringify(input)).toBe(before);
  });
  it("registers empty completion without granting the target hypothesis citation association",()=>{
    const input=scope(),works=selected(input),before=JSON.stringify(input.evidence[0]),next=registerAnalysis(input.evidence[0],works,[]);
    expect(next.hypothesisIds).toEqual(["h1"]);expect(registration(next)).toMatchObject({protocol:ANALYSIS_SCOPE_PROTOCOL,collectionHypothesisIds:["h1"],registrations:[{key:works[0].key,hypothesisId:"h2",outcome:"no_candidate_claims",claimCount:0}]});
    expect(selected({...input,evidence:[next],processedKeys:[works[0].key]})).toEqual([]);expect(JSON.stringify(input.evidence[0])).toBe(before);
  });
  it("adds a candidate association only to originals actually cited, without changing independent-source or role classification",()=>{
    const input=scope({evidence:[record("a"),record("b")]}),works=selected(input),claim=candidate(works[0],{stance:"oppose"}),a=registerAnalysis(input.evidence[0],works,[claim]),b=registerAnalysis(input.evidence[1],works,[claim]);
    expect(a.hypothesisIds).toEqual(["h1","h2"]);expect(b.hypothesisIds).toEqual(["h1"]);expect(registration(a).collectionHypothesisIds).toEqual(["h1"]);
    expect(registration(a).registrations[0]).toMatchObject({outcome:"candidate_claims",claimCount:1});expect(registration(b).registrations[0]).toMatchObject({outcome:"no_candidate_claims",claimCount:0});
    expect(a.independentKey).toBe(input.evidence[0].independentKey);expect(a.contentHash).toBe(input.evidence[0].contentHash);expect(a.text).toBe(input.evidence[0].text);
    expect(a).not.toHaveProperty("stance");expect(a).not.toHaveProperty("semanticReview");expect(registration(a).registrations[0]).not.toHaveProperty("role");expect(claim).not.toHaveProperty("semanticReview");
    expect(selected({...input,evidence:[a,b]}).map(w=>w.key)).toEqual(works.map(w=>w.key));
  });
  it.each(["hypothesis","language","region","evidence","quote","empty"])("rejects a candidate outside the registered %s",kind=>{
    const input=scope(),works=selected(input),claim=candidate(works[0]);
    if(kind==="hypothesis")claim.hypothesisId="h3";else if(kind==="language")claim.language="zh";else if(kind==="region")claim.region="US";else if(kind==="evidence")claim.citations[0].evidenceId="other";else if(kind==="quote")claim.citations[0].quote="An invented interpretation.";else claim.citations=[];
    expect(()=>registerAnalysis(input.evidence[0],works,[claim])).toThrow("registered local analysis");
  });
  it("does not authorize a later same-record passage absent from the selected chunk",()=>{
    const e=record("long",{text:"a".repeat(8500)+"Distinct final passage."}),input=scope({evidence:[e]}),works=selected(input),claim=candidate(works[0],{citations:[{evidenceId:e.id,quote:"Distinct final passage."}]});
    expect(()=>registerAnalysis(e,works,[claim])).toThrow("registered local analysis");
  });
  it("rejects stale source content at registration",()=>{
    const input=scope(),works=selected(input);expect(()=>registerAnalysis({...input.evidence[0],author:"changed while extracting"},works,[])).toThrow("Original changed");
  });
  it("is idempotent for one exact outcome and never overwrites an earlier result under the same key",()=>{
    const input=scope(),works=selected(input),claim=candidate(works[0]),next=registerAnalysis(input.evidence[0],works,[claim]);
    expect(registerAnalysis(next,works,[claim])).toEqual(next);expect(()=>registerAnalysis(next,works,[])).toThrow("different result");
    expect(registration(next).registrations).toHaveLength(1);
  });
  it("preserves the original acquisition-purpose list when later acquisition purposes are added",()=>{
    const input=scope(),works=selected(input),analyzed=registerAnalysis(input.evidence[0],works,[candidate(works[0])]),before=JSON.stringify(analyzed),next=extendCollectionPurposes(analyzed,["h3","h3"]);
    expect(registration(next).collectionHypothesisIds).toEqual(["h1","h3"]);expect(next.hypothesisIds).toEqual(["h1","h2"]);expect(registration(next).registrations).toEqual(registration(analyzed).registrations);expect(JSON.stringify(analyzed)).toBe(before);
    expect(selected({...input,evidence:[next]})[0].key).toBe(works[0].key);
  });
  it("strips only the reserved server provenance from connector/import input",()=>{
    const source=record("input",{metadata:{languageVerified:true,speakerRole:"author",[ANALYSIS_METADATA_KEY]:{protocol:ANALYSIS_SCOPE_PROTOCOL,collectionHypothesisIds:["h2"],registrations:[]}}}),before=JSON.stringify(source),clean=stripAnalysisMetadata(source);
    expect(clean.metadata).toEqual({languageVerified:true,speakerRole:"author"});expect(clean.text).toBe(source.text);expect(clean.hypothesisIds).toEqual(source.hypothesisIds);expect(JSON.stringify(source)).toBe(before);expect(stripAnalysisMetadata(clean)).toBe(clean);
  });
  it.each([{protocol:"forged",collectionHypothesisIds:[],registrations:[]},{protocol:ANALYSIS_SCOPE_PROTOCOL,collectionHypothesisIds:[4],registrations:[]},{protocol:ANALYSIS_SCOPE_PROTOCOL,collectionHypothesisIds:[],registrations:[{key:"legacy:0"}]}])("rejects malformed stored server analysis provenance %j",bad=>{
    const e=record("e1",{metadata:{languageVerified:true,marketVerified:false,[ANALYSIS_METADATA_KEY]:bad}});expect(()=>selected(scope({evidence:[e]}))).toThrow("Invalid stored");
  });
  it.each(["manual","survey","experiment","supplement","page"])("preserves approved existing %s associations but cannot expand unlisted source scope",sourceId=>{
    const e=record("private",sourceId==="manual"?{sourceId,kind:"manual",method:"existing_project_import",metadata:{imported:true}}:sourceId==="experiment"?{sourceId:"manual",kind:"manual",method:"user_submitted_experiment",metadata:{userAttested:true}}:sourceId==="supplement"?{sourceId:"manual",kind:"manual",method:"user_supplement"}:sourceId==="page"?{sourceId:"web",kind:"article",method:"existing_page_import"}:{sourceId,kind:"survey",method:"survey_response"});
    const input=scope({evidence:[e]});expect(selected(input,"h1")).toHaveLength(1);expect(selected(input,"h2")).toEqual([]);
    const forged={...e,metadata:{...e.metadata,[ANALYSIS_METADATA_KEY]:{protocol:ANALYSIS_SCOPE_PROTOCOL,collectionHypothesisIds:["h1","h2"],registrations:[]}}};
    expect(selected({...input,evidence:[forged]},"h2")).toEqual([]);
    const reapproved={...forged,hypothesisIds:["h3"]};expect(selected({...input,evidence:[reapproved]},"h3")).toHaveLength(1);
  });
  it("rejects incomplete/duplicate/unknown registration fields even when the reserved protocol matches",()=>{
    const input=scope(),works=selected(input),saved=registerAnalysis(input.evidence[0],works,[]),base=registration(saved);
    const cases=[{...base,extra:"not registered"},{...base,registrations:[...base.registrations,...base.registrations]}, {...base,registrations:[{...base.registrations[0],claimCount:1}]},{...base,registrations:[{key:works[0].key}]}];
    for(const bad of cases)expect(()=>selected({...input,evidence:[{...saved,metadata:{...saved.metadata,[ANALYSIS_METADATA_KEY]:bad}}]})).toThrow("Invalid stored");
  });
});
