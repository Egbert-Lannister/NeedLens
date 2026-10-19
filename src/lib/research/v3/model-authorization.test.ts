/** Real SQLite and real retry/repair logic; the external model transport is a fixture. */
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import type { EvidenceInput } from "../types";

const holder=vi.hoisted(()=>({client:null as unknown as PrismaClient,request:vi.fn(),hook:undefined as ((call:number)=>Promise<void>)|undefined,responses:["invalid JSON",'{"ok":true}']}));
vi.mock("@/lib/db",()=>({get prisma(){return holder.client;}}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:holder.request}}},model:"fixture",label:"fixture"})}));
import { locked } from "./controller";
import { researchJson, researchMarkdown, withResearchUsage } from "../model";
import { queryMemory } from "../memory/query";
import { saveDocumentVersion } from "../memory/store";
import { evidenceIdentity } from "../evidence";

const folder=mkdtempSync(path.join(tmpdir(),"need2code-model-guard-"));
const url=`file:${path.join(folder,"test.db").replaceAll("\\","/")}`;
let userId:string;
beforeAll(async()=>{
  holder.client=new PrismaClient({datasourceUrl:url});await holder.client.$executeRawUnsafe("PRAGMA user_version = 0");
  execFileSync(process.execPath,[path.resolve("node_modules/prisma/build/index.js"),"migrate","deploy"],{env:{...process.env,DATABASE_URL:url},stdio:"pipe",timeout:90_000});
  userId=(await holder.client.user.create({data:{email:"model-guard@example.invalid",passwordHash:"fixture"}})).id;
},120_000);
beforeEach(()=>{
  holder.hook=undefined;holder.responses=["invalid JSON",'{"ok":true}'];
  holder.request.mockReset().mockImplementation(async()=>{
    const call=holder.request.mock.calls.length;await holder.hook?.(call);
    return {choices:[{message:{content:holder.responses[call-1]||'{"ok":true}'}}],usage:{prompt_tokens:10,completion_tokens:10,total_tokens:20}};
  });
});
afterAll(async()=>{await holder.client?.$disconnect();if(path.resolve(folder).startsWith(path.resolve(tmpdir())+path.sep))rmSync(folder,{recursive:true,force:true});});
async function fixture(attach=true,engineVersion=3){
  const origin=await holder.client.project.create({data:{userId,title:"Origin",ideaDescription:"Fixture"}}),target=await holder.client.project.create({data:{userId,title:"Target",ideaDescription:"Fixture"}});
  const group=await holder.client.researchProjectGroup.create({data:{userId,name:`Fixture ${target.id}`}});
  for(const projectId of [origin.id,target.id])await holder.client.researchGroupMembership.create({data:{userId,projectId,groupId:group.id}});
  const source:EvidenceInput={sourceId:"web",url:`https://example.org/${origin.id}`,text:"Workflow original source context",kind:"discussion",language:"en",retrievedAt:new Date().toISOString(),method:"fixture",completeness:"full"};
  const material=await holder.client.$transaction(tx=>saveDocumentVersion(tx,{userId,projectId:origin.id,evidence:source}));
  const run=await holder.client.validationRun.create({data:{projectId:target.id,objective:"workflow",engineVersion,status:"running",currentStage:"analyzing",researchState:'{"revision":1}'}});
  if(attach){const evidence={...source,metadata:{memory:{versionId:material.versionId}}};await holder.client.researchEvidence.create({data:{runId:run.id,revision:1,...evidenceIdentity(evidence),sourceId:evidence.sourceId,kind:evidence.kind,url:evidence.url,data:JSON.stringify(evidence),hypothesisIds:'["h1"]'}});}
  const revoke=async()=>{await holder.client.researchMemoryGrant.updateMany({where:{documentId:material.documentId,groupId:group.id},data:{revokedAt:new Date(),revision:{increment:1}}});};
  const stop=async(status="paused")=>{await holder.client.validationRun.update({where:{id:run.id},data:{status,leaseToken:null,leaseUntil:null}});};
  return {runId:run.id,projectId:target.id,revoke,stop};
}
const modelJson=()=>researchJson(userId,"fixture","fixture",{original:"untrusted source"},z.object({ok:z.boolean()}));

describe("every v3 model transport request is reauthorized",()=>{
  it("rejects JSON repair when sharing is revoked during the first model response",async()=>{
    const f=await fixture();holder.hook=async call=>{if(call===1)await f.revoke();};
    await expect(locked(f.runId,modelJson)).rejects.toMatchObject({code:"MEMORY_ACCESS_REVOKED"});
    expect(holder.request).toHaveBeenCalledOnce();expect(await holder.client.researchUsage.count({where:{runId:f.runId}})).toBe(1);
  });
  it.each(["paused","cancelled"])("rejects JSON repair when the first model response arrives after %s",async status=>{
    const f=await fixture();holder.hook=async call=>{if(call===1)await f.stop(status);};
    await expect(locked(f.runId,modelJson)).rejects.toMatchObject({code:"STALE_EXECUTION"});
    expect(holder.request).toHaveBeenCalledOnce();
  });
  it("rejects repair after lease takeover and cannot release the replacement token",async()=>{
    const f=await fixture();holder.hook=async call=>{if(call===1)await holder.client.validationRun.update({where:{id:f.runId},data:{leaseToken:"replacement",leaseUntil:new Date(Date.now()+60_000)}});};
    await expect(locked(f.runId,modelJson)).rejects.toMatchObject({code:"STALE_EXECUTION"});
    expect(holder.request).toHaveBeenCalledOnce();expect((await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}})).leaseToken).toBe("replacement");
  });
  it("checks server-selected applicability candidates even before they become current evidence",async()=>{
    const f=await fixture(false);holder.hook=async call=>{if(call===1)await f.revoke();};
    await expect(locked(f.runId,()=>queryMemory(userId,f.projectId,"workflow",[{language:"en",priority:1}],f.runId))).rejects.toMatchObject({code:"MEMORY_ACCESS_REVOKED"});
    expect(holder.request).toHaveBeenCalledOnce();expect(await holder.client.researchEvidence.count({where:{runId:f.runId}})).toBe(0);
    expect(await holder.client.researchMemoryUsage.count({where:{runId:f.runId}})).toBe(0);
  });
  it("rechecks after provider retry backoff without retrying the denied guard",async()=>{
    const f=await fixture();holder.request.mockImplementationOnce(async()=>{await f.revoke();throw Object.assign(new Error("Fixture transient provider failure"),{status:503});});
    await expect(locked(f.runId,modelJson)).rejects.toMatchObject({code:"MEMORY_ACCESS_REVOKED"});
    expect(holder.request).toHaveBeenCalledOnce();
  });
  it("blocks the next semantic-level model call inside the same logical operation",async()=>{
    const f=await fixture();holder.responses=["first response"];
    holder.hook=async call=>{if(call===1)await f.revoke();};
    await expect(locked(f.runId,async()=>{await researchMarkdown(userId,"fixture","fixture",{});return researchMarkdown(userId,"fixture_repair","fixture",{});})).rejects.toMatchObject({code:"MEMORY_ACCESS_REVOKED"});
    expect(holder.request).toHaveBeenCalledOnce();
  });
  it("allows an authorized repair and its guards do not mutate updatedAt",async()=>{
    const f=await fixture();
    await locked(f.runId,async()=>{
      const before=await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}});
      expect((await modelJson()).data).toEqual({ok:true});
      expect((await holder.client.validationRun.findUniqueOrThrow({where:{id:f.runId}})).updatedAt).toEqual(before.updatedAt);
    });
    expect(holder.request).toHaveBeenCalledTimes(2);
  });
  it.each([1,2])("does not install new call guards for engine %i's existing usage wrapper",async engine=>{
    const f=await fixture(true,engine);holder.hook=async call=>{if(call===1)await f.revoke();};
    expect((await withResearchUsage(f.runId,1,modelJson)).data).toEqual({ok:true});expect(holder.request).toHaveBeenCalledTimes(2);
  });
});
