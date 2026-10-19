/** Real installed SDK + local HTTP only: no external calls, credentials or research materials. */
import { createServer, type Server } from "node:http";
import { setTimeout as schedule, clearTimeout as cancel } from "node:timers";
import OpenAI from "openai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const fixture=vi.hoisted(()=>({client:undefined as OpenAI|undefined,usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:fixture.client,model:"localhost-fixture",label:"localhost-fixture"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:fixture.usage}}}));
import { researchJson, withResearchModelGuard, withResearchUsage } from "./model";

const responseBody=JSON.stringify({id:"local-response",object:"chat.completion",created:0,model:"localhost-fixture",choices:[{index:0,message:{role:"assistant",content:'{"ok":true}'},finish_reason:"stop"}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}});
const servers:Server[]=[];
const timers=new Set<ReturnType<typeof schedule>>();
type RequestEvent={closed:boolean;bodyFinished:boolean;closedAfterMs:number|null};
async function localEndpoint(bodyDelayMs:number){
  const requests:RequestEvent[]=[];
  const server=createServer((request,response)=>{
    request.resume();
    const started=Date.now(),event:RequestEvent={closed:false,bodyFinished:false,closedAfterMs:null};requests.push(event);
    response.writeHead(200,{"content-type":"application/json"});response.flushHeaders();
    const timer=schedule(()=>{timers.delete(timer);event.bodyFinished=true;response.end(responseBody);},bodyDelayMs);timers.add(timer);
    response.on("close",()=>{event.closed=true;event.closedAfterMs=Date.now()-started;cancel(timer);timers.delete(timer);});
  });
  servers.push(server);
  await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const address=server.address();if(!address||typeof address==="string")throw new Error("Local fixture server did not bind");
  return {requests,client:new OpenAI({apiKey:"localhost-fake-key-never-valid",baseURL:`http://127.0.0.1:${address.port}/v1`,maxRetries:0})};
}
async function statusEndpoint(statuses:number[]){
  const requests:Array<{body:Record<string,unknown>;at:number}>=[];
  const server=createServer((request,response)=>{
    let body="";request.setEncoding("utf8");request.on("data",chunk=>{body+=chunk;});request.on("end",()=>{
      const status=statuses[Math.min(requests.length,statuses.length-1)];
      requests.push({body:JSON.parse(body),at:Date.now()});
      response.writeHead(status,{"content-type":"application/json","retry-after":"0.05"});
      response.end(status===200?responseBody:JSON.stringify({error:{message:"Local fixture response",type:"fixture"}}));
    });
  });servers.push(server);
  await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const address=server.address();if(!address||typeof address==="string")throw new Error("Local fixture server did not bind");
  // Leave SDK defaults enabled at construction. Production per-request maxRetries
  // must prevent them from multiplying the controller's three physical requests.
  return {requests,client:new OpenAI({apiKey:"localhost-fake-key-never-valid",baseURL:`http://127.0.0.1:${address.port}/v1`})};
}
beforeEach(()=>{fixture.usage.mockReset().mockResolvedValue({});vi.stubEnv("RESEARCH_MODEL_TIMEOUT_MS","1000");});
afterEach(async()=>{
  vi.unstubAllEnvs();fixture.client=undefined;
  for(const timer of timers)cancel(timer);timers.clear();
  await Promise.all(servers.splice(0).map(server=>new Promise<void>(resolve=>{server.closeAllConnections();server.close(()=>resolve());})));
});

describe("complete response body deadline with the installed SDK",()=>{
  it("retries local 429/503 responses once each and keeps JSON-mode compatibility and unknown accounting",async()=>{
    const local=await statusEndpoint([429,503,200]);fixture.client=local.client;
    const guard=vi.fn().mockResolvedValue(undefined);
    const result=await withResearchUsage("local-fixture",1,()=>withResearchModelGuard(guard,()=>researchJson("fixture-owner","local-retry","Local fixture",{},z.object({ok:z.boolean()}))));
    expect(result.data).toEqual({ok:true});expect(local.requests).toHaveLength(3);expect(guard).toHaveBeenCalledTimes(4); // Each dispatch plus the successful response's body-audit authorization.
    expect(result.usage).toMatchObject({requestCount:3,unknownUsageCalls:2,usageAvailability:"partial",totalTokens:2,estimatedCostUsd:null});
    expect(local.requests[1].at-local.requests[0].at).toBeGreaterThanOrEqual(40);
    expect(local.requests[2].at-local.requests[1].at).toBeGreaterThanOrEqual(40);
    expect(local.requests.every(request=>JSON.stringify(request.body.messages).includes("Return valid JSON only."))).toBe(true);
    expect(local.requests.every(request=>JSON.stringify(request.body.response_format)==='{"type":"json_object"}')).toBe(true);
    expect(fixture.usage.mock.calls.map(call=>call[0].data.status)).toEqual(["failed","failed","success"]);
  });

  it("caps real physical 503 requests at three despite the SDK retry defaults",async()=>{
    const local=await statusEndpoint([503]);fixture.client=local.client;
    await expect(withResearchUsage("local-fixture",1,()=>researchJson("fixture-owner","local-retry","Local fixture",{},z.object({ok:z.boolean()})))).rejects.toMatchObject({status:503});
    expect(local.requests).toHaveLength(3);expect(fixture.usage).toHaveBeenCalledTimes(3);
  });

  it("does not retry an actual local auth failure",async()=>{
    const local=await statusEndpoint([403]);fixture.client=local.client;
    await expect(withResearchUsage("local-fixture",1,()=>researchJson("fixture-owner","local-auth","Local fixture",{},z.object({ok:z.boolean()})))).rejects.toMatchObject({status:403});
    expect(local.requests).toHaveLength(1);expect(fixture.usage).toHaveBeenCalledOnce();
  });

  it("reproduces that SDK fetch timeout alone expires only before headers, not a delayed JSON body",async()=>{
    const local=await localEndpoint(350),started=Date.now();
    const result=await local.client.chat.completions.create({model:"localhost-fixture",messages:[{role:"user",content:"Local timing fixture"}]},{timeout:100,maxRetries:0});
    expect(result.choices[0]?.message.content).toBe('{"ok":true}');expect(Date.now()-started).toBeGreaterThanOrEqual(300);
    expect(local.requests).toHaveLength(1);expect(local.requests[0].bodyFinished).toBe(true);
  });

  it("cancels the real lower response stream after headers and rechecks authority before retry",async()=>{
    const local=await localEndpoint(1800);fixture.client=local.client;
    const stopped=Object.assign(new Error("Local fixture stops at retry guard"),{code:"STALE_EXECUTION"});
    const guard=vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(stopped);
    const result=await withResearchUsage("local-fixture",1,()=>withResearchModelGuard(guard,()=>researchJson("fixture-owner","local-deadline","Local timing fixture",{},z.object({ok:z.boolean()})))).catch(error=>error);
    expect(result).toBe(stopped);expect(guard).toHaveBeenCalledTimes(2);expect(local.requests).toHaveLength(1);
    expect(local.requests[0]).toMatchObject({closed:true,bodyFinished:false});expect(local.requests[0].closedAfterMs).toBeLessThan(1800);
    expect(fixture.usage).toHaveBeenCalledOnce();expect(fixture.usage.mock.calls[0][0].data).toMatchObject({status:"failed",totalTokens:0});
    expect(timers.size).toBe(0);
  },10_000);
});
