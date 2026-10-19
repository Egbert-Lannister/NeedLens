import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { EvidenceInput } from "../types";
const h = vi.hoisted(()=>({versions:[] as Array<{id:string;contentHash:string;data:string;documentId:string;document:{originProjectId:string}}>,visible:true,revoked:false,calls:0,inputs:[] as unknown[],materialIds:[] as string[][],duringModel:undefined as undefined|(()=>void),usage:0}));
vi.mock("@/lib/db",()=>({prisma:{
  researchGroupMembership:{findFirst:async()=>({groupId:"group"})},
  researchDocument:{findMany:async()=>h.visible?h.versions.map(v=>({id:v.documentId,currentVersionId:v.id})):[]},
  $queryRaw:async()=>h.versions.map(v=>({versionId:v.id})),
  researchDocumentVersion:{findMany:async()=>h.visible?h.versions:[],findFirst:async({where}:{where:{id:string}})=>h.revoked?null:h.versions.find(v=>v.id===where.id)},
  researchMemoryUsage:{create:async()=>{h.usage++;return {};}}
}}));
vi.mock("./store",()=>({ownedProject:async(_tx:unknown,userId:string)=>{if(userId!=="owner")throw Error("owner denied");}}));
vi.mock("../model",()=>({withResearchModelMaterials:async(ids:string[],operation:()=>Promise<unknown>)=>{h.materialIds.push(ids);return operation();},researchJson:async(_owner:string,_purpose:string,_system:string,input:{candidates:Array<{versionId:string}>})=>{
  h.calls++;h.inputs.push(input);h.duringModel?.();
  return {data:{results:input.candidates.map(c=>({versionId:c.versionId,relevant:true,targetMatches:true,marketMatches:true,staleRisk:false,rationale:"Synthetic applicability",limitations:[]}))}};
}}));
import { queryMemory, type MemoryQueryModelOptions } from "./query";
const asOf="2026-10-01T00:00:00.000Z";
const sample=(id:string,text=`原始资料 ${id}`)=>({id,contentHash:`content-${text}`,documentId:`doc-${id}`,document:{originProjectId:"source-project"},data:JSON.stringify({sourceId:"v2ex",url:`https://example.invalid/${id}`,text,language:"zh",market:"CN",kind:"discussion",method:"public_api",completeness:"full",retrievedAt:"2025-01-01T00:00:00.000Z"} satisfies EvidenceInput)});
const markets=[{language:"zh" as const,region:"CN",priority:1}];
function recorder(){const identities:unknown[]=[],cache=new Map<string,unknown>();const options:MemoryQueryModelOptions={asOf,withModelTask:async<T>(identity:unknown,operation:()=>Promise<T>)=>{identities.push(identity);const key=JSON.stringify(identity);if(cache.has(key))return cache.get(key) as T;const result=await operation();cache.set(key,result);return result;}};return {identities,options};}
beforeEach(()=>{h.versions=[sample("v2"),sample("v1")];h.visible=true;h.revoked=false;h.calls=0;h.inputs=[];h.materialIds=[];h.duringModel=undefined;h.usage=0;vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date("2026-10-15T00:00:00.000Z"));});
afterEach(()=>vi.useRealTimers());
describe("memory applicability stable work projection (stub model; no network)",()=>{
  it("keeps complete model input and age limits stable across clocks and database row ordering",async()=>{
    const r=recorder(),first=await queryMemory("owner","target","原始资料",markets,"run",undefined,r.options);
    h.versions.reverse();vi.setSystemTime(new Date("2027-03-01T00:00:00.000Z"));
    const second=await queryMemory("owner","target","原始资料",markets,"run",undefined,r.options);
    expect(r.identities[1]).toEqual(r.identities[0]);expect(h.calls).toBe(1);
    const payload=(r.identities[0] as {payload:{now:string;candidates:Array<{versionId:string;limitations:string[]}>}}).payload;
    expect(payload.now).toBe(asOf);expect(payload.candidates.map(c=>c.versionId)).toEqual(["v1","v2"]);expect(h.materialIds).toEqual([["v1","v2"]]);
    expect(first[0].metadata?.memory).toMatchObject({applicabilityAsOf:asOf,limitations:payload.candidates[0].limitations});
    expect(second[0].metadata?.memory).toMatchObject({applicabilityAsOf:asOf,checkedAt:"2027-03-01T00:00:00.000Z"});
  });
  it("new versions, changed original payloads, markets and project contexts are distinct tasks",async()=>{
    const r=recorder();await queryMemory("owner","target","原始资料",markets,"run",undefined,r.options);
    h.versions=[sample("v3")];await queryMemory("owner","target","原始资料",markets,"run",undefined,r.options);
    h.versions=[sample("v3","修订后的原文")];await queryMemory("owner","target","原始资料",markets,"run",undefined,r.options);
    await queryMemory("owner","other-target","原始资料",markets,"run",undefined,r.options);
    await queryMemory("owner","other-target","原始资料",[{language:"zh",region:"TW",priority:1}],"run",undefined,r.options);
    expect(new Set(r.identities.map(i=>JSON.stringify(i))).size).toBe(5);expect(h.calls).toBe(5);
  });
  it("checks current access before any callback/cache and after model return",async()=>{
    const r=recorder();await queryMemory("owner","target","原始资料",markets,"run",undefined,r.options);
    h.visible=false;expect(await queryMemory("owner","target","原始资料",markets,"run",undefined,r.options)).toEqual([]);expect(r.identities).toHaveLength(1);
    h.visible=true;h.revoked=true;
    await expect(queryMemory("owner","target","原始资料",markets,"run",undefined,r.options)).rejects.toMatchObject({code:"MEMORY_ACCESS_REVOKED"});expect(h.calls).toBe(1);
  });
  it("does not write usage or expose results when sharing is revoked during the model call",async()=>{
    const r=recorder();h.duringModel=()=>{h.revoked=true;};
    await expect(queryMemory("owner","target","原始资料",markets,"run",undefined,r.options)).rejects.toMatchObject({code:"MEMORY_ACCESS_REVOKED"});expect(h.usage).toBe(0);
  });
  it("rejects an invalid fixed timestamp and a foreign owner before a model call",async()=>{
    const r=recorder();await expect(queryMemory("owner","target","原始资料",markets,"run",undefined,{...r.options,asOf:"invalid"})).rejects.toMatchObject({code:"MEMORY_INVALID_AS_OF"});
    await expect(queryMemory("foreign","target","原始资料",markets,"run",undefined,r.options)).rejects.toThrow("owner denied");expect(h.calls).toBe(0);expect(r.identities).toHaveLength(0);
  });
  it("retains the legacy caller's clock, row order and direct model path when not opted in",async()=>{
    await queryMemory("owner","target","原始资料",markets,"run");vi.setSystemTime(new Date("2026-10-16T00:00:00.000Z"));await queryMemory("owner","target","原始资料",markets,"run");
    expect(h.calls).toBe(2);expect((h.inputs[0] as {candidates:Array<{versionId:string}>}).candidates[0].versionId).toBe("v2");expect((h.inputs[0] as {now:string}).now).not.toBe((h.inputs[1] as {now:string}).now);
  });
});
