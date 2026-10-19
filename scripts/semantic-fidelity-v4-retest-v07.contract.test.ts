/** Real modules + installed SDK with an in-memory fake transport. No API or real DB. */
/* eslint-disable @typescript-eslint/no-explicit-any -- Offline frozen-module/SDK boundary only. */
import { describe,it,expect,vi } from "vitest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import OpenAI from "openai";
import { corpusFixture } from "./semantic-fidelity-v4-retest-v07.fixtures.mjs";
import { CONTROL_MODULE_PATH,CONTROL_MODULE_SHA,CONTROL_POLICY,POLICY,MODULE,TARGET,MODEL_SYSTEM_SUFFIX,PARENT_FOLDER,PARENT_INPUT_SHA,expectedModelInput,validateModelRequest,frozenSystemText,fileHash,sha,assertCorpus,bindUsage } from "./semantic-fidelity-v4-retest-v07.mjs";
const holder=vi.hoisted(()=>({config:null as any,rows:[] as any[]}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>holder.config}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:async({data}:any)=>{const row={id:`fixture-usage-${holder.rows.length+1}`,...data};holder.rows.push(row);return row;}}}}));
import * as model from "../src/lib/research/model";
import * as current from "../src/lib/research/v3/semantic-review";

describe("v4 retest actual SDK contracts (synthetic semantic answers)",()=>{
  it.each(["synthetic","fixed archival"])("%s: both policies select the identical corpus; actual raw SDK initial, retry and repair bodies pass the guard",async sourceKind=>{
    expect(await fileHash(CONTROL_MODULE_PATH)).toBe(CONTROL_MODULE_SHA);
    vi.doMock(path.resolve(path.dirname(CONTROL_MODULE_PATH),"../model.ts"),()=>model);
    const control=await vi.importActual<any>(CONTROL_MODULE_PATH);
    expect(control.SEMANTIC_POLICY_REVISION).toBe(CONTROL_POLICY);expect(current.SEMANTIC_POLICY_REVISION).toBe(POLICY);
    const corpus=await (async()=>{if(sourceKind==="synthetic")return corpusFixture();const bytes=await readFile(path.join(PARENT_FOLDER,"input.json"));expect(sha(bytes)).toBe(PARENT_INPUT_SHA);const c=JSON.parse(bytes.toString("utf8"));assertCorpus(c);return c;})();
    const before=JSON.stringify(corpus);holder.rows=[];
    const rawFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error("OFFLINE_CONTRACT_NETWORK_FORBIDDEN");};
    const histories:Record<string,any[]>={};
    try{for(const [arm,semantic,sourcePath] of [["control",control,CONTROL_MODULE_PATH],["treatment",current,path.resolve(MODULE)]] as const){
      const source=await readFile(sourcePath,"utf8"),systemText=frozenSystemText(source)+MODEL_SYSTEM_SUFFIX;
      let claims=structuredClone(corpus.input.claims),group:number[]=[],groupIndex=0,callInGroup=0,known=new Set<string>();const attempts:any[]=[],requests:any[]=[];
      const client=new OpenAI({apiKey:"synthetic-offline-only",baseURL:TARGET.endpoint,maxRetries:0,fetch:async(_url,init)=>{
        const raw=init!.body as string,validated=validateModelRequest(raw,corpus,group,arm,systemText);requests.push(validated);callInGroup++;
        expect(raw).toBe(JSON.stringify(validated.payload,null,2));
        // Controlled HTTP retry is different from a schema repair; both must
        // preserve the complete source/author payload and receive a usage ID.
        if(arm==="treatment"&&groupIndex===0&&callInGroup===1)return new Response(JSON.stringify({error:{message:"Fixture rate limit"}}),{status:429,headers:{"content-type":"application/json"}});
        const submitted=JSON.parse(validated.payload.messages[1].content),input=submitted.originalInput||submitted;
        const valid={reviews:input.units.map((u:any)=>({unitRef:u.unitRef,audienceFit:"uncertain",grounding:"qualified",role:"context",groundedStatement:"Synthetic engineering output, not semantic quality",reason:"Synthetic test",limitations:[]}))};
        const response=arm==="control"&&groupIndex===0&&callInGroup===1?{reviews:[]}:valid;
        return new Response(JSON.stringify({id:"offline-completion",object:"chat.completion",created:1,model:TARGET.gatewayDeclaredModel,choices:[{index:0,message:{role:"assistant",content:JSON.stringify(response)},finish_reason:"stop"}],usage:{prompt_tokens:2,completion_tokens:3,total_tokens:5}}),{status:200,headers:{"content-type":"application/json"}});
      }});
      holder.config={client,model:TARGET.gatewayDeclaredModel,label:TARGET.adapterModelLabel};
      expect(semantic.semanticReviewSummary({...corpus.input,claims}).reviewedCitationUnits).toBe(0);
      const bind=()=>{if(attempts.length&&!attempts.at(-1).usageId)bindUsage(attempts.at(-1),holder.rows,known);};
      for(const [index,registered] of corpus.groups.entries()){
        group=registered;groupIndex=index;callInGroup=0;
        expect(semantic.selectSemanticReviewBatch({...corpus.input,claims}).map((u:any)=>u.claimIndex)).toEqual(group);
        const result=await model.withResearchUsage(`fixture-${arm}`,1,()=>model.withResearchModelGuard(async context=>{
          expect(context.purpose).toBe("research_v3_semantic_review");bind();known=new Set(holder.rows.map(r=>r.id));attempts.push({attempt:attempts.length+1,groupNumber:index+1});
        },()=>semantic.reviewClaimBatch({...corpus.input,claims,userId:"fixture-owner"})));bind();claims=result.claims;
        const submitted=JSON.parse(requests.at(-1)!.payload.messages[1].content);
        expect(submitted.originalInput||submitted).toEqual(expectedModelInput(corpus,group,arm));
      }
      expect(semantic.semanticReviewSummary({...corpus.input,claims})).toMatchObject({reviewedCitationUnits:23,pendingCitationUnits:0});
      expect(attempts).toHaveLength(21);expect(requests).toHaveLength(21);expect(new Set(attempts.map(a=>a.usageId)).size).toBe(21);
      expect(requests.filter(r=>r.proof.kind==="structural_repair")).toHaveLength(arm==="control"?1:0);
      histories[arm]=requests;expect(JSON.stringify(corpus)).toBe(before);
    }}finally{globalThis.fetch=rawFetch;}
    expect(holder.rows).toHaveLength(42);expect(holder.rows.filter(r=>r.status==="failed")).toHaveLength(2);
    expect(holder.rows.filter(r=>r.status==="success")).toHaveLength(40);
    expect(histories.control[0].payload.messages[0].content).not.toBe(histories.treatment[0].payload.messages[0].content);
  });
});
