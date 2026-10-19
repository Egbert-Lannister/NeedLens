import {describe,it,expect} from "vitest";
import {INFLIGHT_WORK_PROTOCOL,inflightContextHash,selectInflightWork,type InflightWork} from "./inflight-work";
import {selectAnalysisBatch,type AnalysisScopeInput} from "./analysis-scope";
import {SCOPE_BATCH_POLICY} from "./scope-batching";
import {selectSemanticReviewBatch,type SemanticReviewInput} from "./semantic-review";
import {selectQuoteFidelityBatch} from "./quote-fidelity";
const source={sourceManifestSha256:"1".repeat(64),sourceExecution:"sealed-old",sourceRequestSha256:"2".repeat(64),sourceCodeSha256:"3".repeat(64),targetCodeSha256:"4".repeat(64),sourceCallNumber:9};
const registration=(taskKeys:string[],kind:InflightWork["kind"]="analysis"):InflightWork=>({protocol:INFLIGHT_WORK_PROTOCOL,ownerId:"owner",runId:"run",revision:1,kind,taskKeys,source,contextSha256:"5".repeat(64),registeredAt:new Date(0).toISOString(),status:"registered"});
const analysis=():AnalysisScopeInput=>({userId:"owner",runId:"run",revision:1,plan:{objective:"Synthetic workflow analysis",targetUsers:"Small teams",markets:[{language:"en",priority:1}],sourceIds:["github"],tasks:[],assumptions:[],hypotheses:[{id:"h1",question:"Recurring pain",importance:"core",requiresDirectFeedback:true},{id:"h2",question:"Alternatives",importance:"core",requiresDirectFeedback:false}]},evidence:["a","b","c","d"].map(id=>({id,sourceId:"github",url:`https://example.invalid/${id}`,text:"I repeat the export manually.",kind:"discussion",retrievedAt:new Date(0).toISOString(),language:"en",method:"api",completeness:"full",independentKey:id,contentHash:id,hypothesisIds:["h1"]})),processedKeys:[]});
describe("exact inherited business-unit scheduling",()=>{
  it("drains exact old keys despite new row order, without adding new hypothesis work",()=>{
    const old=analysis(),before=selectAnalysisBatch(old),next={...old,evidence:[...old.evidence].reverse(),scopeBatchPolicy:SCOPE_BATCH_POLICY};
    const ordinary=selectAnalysisBatch(next);expect(ordinary).toHaveLength(4);expect(ordinary.every(work=>!before.some(w=>w.key===work.key))).toBe(true);
    const inflightWork=registration(before.map(w=>w.key));expect(selectAnalysisBatch({...next,inflightWork}).map(w=>w.key)).toEqual(before.map(w=>w.key));
    expect(selectAnalysisBatch({...next,inflightWork:JSON.parse(JSON.stringify(inflightWork))}).map(w=>w.key)).toEqual(before.map(w=>w.key));
    const completed={...next,processedKeys:before.map(w=>w.key)};expect(selectAnalysisBatch(completed).every(w=>!before.some(prior=>prior.key===w.key))).toBe(true);
    expect(()=>selectAnalysisBatch({...completed,inflightWork})).toThrow("MISSING_CHANGED_OR_COMPLETED");
  });
  it("changed originals, revision, permission or hypotheses cannot silently use the normal queue",()=>{
    const input=analysis(),inflightWork=registration(selectAnalysisBatch(input).map(w=>w.key));
    expect(()=>selectAnalysisBatch({...input,inflightWork,revision:2})).toThrow("OWNER_OR_REVISION");
    expect(()=>selectAnalysisBatch({...input,inflightWork,hypothesisIds:["h2"]})).toThrow("MISSING_CHANGED_OR_COMPLETED");
    expect(()=>selectAnalysisBatch({...input,inflightWork,evidence:input.evidence.map(e=>({...e,text:e.text+" Changed."}))})).toThrow("MISSING_CHANGED_OR_COMPLETED");
    expect(()=>selectAnalysisBatch({...input,inflightWork,evidence:input.evidence.slice(1)})).toThrow("MISSING_CHANGED_OR_COMPLETED");
  });
  it("inherited phase owns the queue and is never broadened to an unrelated review",()=>{
    const input=analysis(),inflightWork=registration(["opaque-old-review"],"quote_fidelity");
    expect(selectAnalysisBatch({...input,inflightWork})).toEqual([]);
    expect(selectInflightWork(inflightWork,"semantic_review",[{id:"new"}],u=>u.id)).toEqual([]);
    expect(()=>selectInflightWork(inflightWork,"quote_fidelity",[{id:"new"}],u=>u.id)).toThrow("MISSING_CHANGED_OR_COMPLETED");
  });
  it("semantic/fidelity selectors only return the registered old unit, not a same-quote superset",()=>{
    const a=analysis(),evidence=[{...a.evidence[0],hypothesisIds:["h1","h2"]}],quote=evidence[0].text;
    const input:SemanticReviewInput={plan:a.plan,evidence,scopeBatchPolicy:SCOPE_BATCH_POLICY,claims:["h1","h2"].map((hypothesisId,index)=>({id:`claim-${index}`,hypothesisId,language:"en",semanticKey:"export",statement:quote,stance:"context",citations:[{evidenceId:evidence[0].id,quote}],evidenceIds:[evidence[0].id],independentKeys:[evidence[0].independentKey],limitations:[],relation:"new"}))};
    const both=selectSemanticReviewBatch(input);expect(both).toHaveLength(2);
    const work=registration([JSON.stringify([both[1].claim.id,both[1].citationIndex,both[1].fingerprint])],"semantic_review");
    expect(selectSemanticReviewBatch({...input,inflightWork:work})).toEqual([both[1]]);
    expect(selectQuoteFidelityBatch({...input,inflightWork:work})).toEqual([]);
    expect(()=>selectSemanticReviewBatch({...input,inflightWork:{...work,taskKeys:[...work.taskKeys,...work.taskKeys]}})).toThrow();
  });
  it("full approved context binds policy bundle, source facts, claims and processed work while ignoring resume bookkeeping",()=>{
    const a=analysis(),base={ownerId:"owner",runId:"run",revision:1,state:{round:1,planVersion:1,executionPolicyBundle:"v3",reviewFailurePolicy:"isolated",allowedUnknownAttemptIds:[]},plan:a.plan,evidence:a.evidence,claims:[],processedKeys:[]};
    const hash=inflightContextHash(base);expect(inflightContextHash({...base,state:{...base.state,allowedUnknownAttemptIds:["unknown"],inflightWork:registration(["a"])}})).toBe(hash);
    for(const changed of [{...base,state:{...base.state,executionPolicyBundle:"v4"}},{...base,evidence:[]},{...base,claims:[{id:"new"}]},{...base,processedKeys:["done"]}])expect(inflightContextHash(changed)).not.toBe(hash);
  });
});
