/** Offline transport/protocol checks, not semantic model acceptance. */
import { afterEach,beforeEach,describe,it,expect,vi } from "vitest";
import { z } from "zod";
import { createHash } from "node:crypto";
const transport=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:transport.request}}},model:"offline",label:"offline"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:transport.usage}}}));
import { researchJson,withResearchUsage } from "./model";
import { jsonKeyFailure,hasDuplicateJsonKeys } from "./model-field-repair";
const response=(content:string)=>({choices:[{finish_reason:"stop",message:{content}}],usage:{prompt_tokens:7,completion_tokens:3,total_tokens:10}});
const schema=z.object({reviews:z.array(z.object({unitRef:z.enum(["u0","u1"]),reason:z.string()}).strict()).length(2)}).strict().refine(v=>new Set(v.reviews.map(r=>r.unitRef)).size===2);
const good={reviews:[{unitRef:"u0",reason:"Synthetic result A"},{unitRef:"u1",reason:"Synthetic result B"}]};
const duplicate=`{"reviews":${JSON.stringify(good.reviews)},"reviews":${JSON.stringify(good.reviews)}}`;
const run=(purpose="research_v3_semantic_review")=>withResearchUsage("offline",1,()=>researchJson("fixture",purpose,"Original schema",{units:[{unitRef:"u0"},{unitRef:"u1"}]},schema));
beforeEach(()=>{transport.request.mockReset();transport.usage.mockReset().mockResolvedValue({});vi.stubGlobal("fetch",()=>{throw Error("NO_NETWORK");});});
afterEach(()=>vi.unstubAllGlobals());
describe("v3 JSON unique-key boundary",()=>{
  it.each(["research_v3_semantic_review","research_v3_quote_fidelity","research_v3_evaluation","research_v3_planning"])("rejects ambiguous complete data before schema acceptance for %s",async purpose=>{
    transport.request.mockResolvedValueOnce(response(duplicate)).mockResolvedValueOnce(response(JSON.stringify(good)));
    const result=await run(purpose),repair=JSON.parse(transport.request.mock.calls[1][0].messages[1].content);
    expect(result.data).toEqual(good);expect(result.usage).toMatchObject({requestCount:2,totalTokens:20});
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","success"]);
    expect(repair.validation).toMatchObject({failureKind:"json_parse",jsonFailure:"duplicate_keys",responseSha256:createHash("sha256").update(duplicate).digest("hex")});
    expect(repair.jsonStructureInstruction).toContain("ONE schema-defined array");expect(repair.jsonStructureInstruction).toContain("Do not merge or salvage");
    expect(repair.originalInput).toEqual({units:[{unitRef:"u0"},{unitRef:"u1"}]});
  });
  it("fails twice with no third request, field registration or leaked key/value",async()=>{
    const privateRaw='{"PRIVATE_KEY":"PRIVATE_VALUE","PRIVATE_KEY":"PRIVATE_OTHER"}';transport.request.mockResolvedValue(response(privateRaw));
    const error=await run().catch(e=>e);expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledTimes(2);
    expect(error.diagnostics.attempts.map((a:{jsonFailure:string})=>a.jsonFailure)).toEqual(["duplicate_keys","duplicate_keys"]);
    expect(error.message).not.toContain("PRIVATE_");expect(error.diagnostics.repairAudit).toBeUndefined();
    expect(transport.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed"]);
  });
  it("keeps registeredOnly evaluation terminal rather than regenerating duplicate content",async()=>{
    transport.request.mockResolvedValue(response(duplicate));const validation=vi.fn(()=>({complete:true,issues:[]}));
    const error=await researchJson("fixture","research_v3_evaluation","Original schema",{},schema,{registeredOnly:true,fields:["reason"],candidateValidation:validation}).catch(e=>e);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledOnce();expect(validation).not.toHaveBeenCalled();
    expect(error.diagnostics.attempts[0].jsonFailure).toBe("duplicate_keys");expect(error.diagnostics.repairAudit).toBeUndefined();
  });
  it.each(["research_planning","research_v2_evaluation","research_v30_other","manual_import"])("does not silently change legacy/non-v3 parsing for %s",async purpose=>{
    transport.request.mockResolvedValue(response(duplicate));const result=await run(purpose);expect(result.data).toEqual(good);expect(transport.request).toHaveBeenCalledOnce();
  });
  it("still enforces a legacy caller's explicit strict field-repair opt-in",async()=>{
    transport.request.mockResolvedValue(response(duplicate));const error=await researchJson("fixture","legacy","Schema",{},schema,{fields:["reason"],registeredOnly:true}).catch(e=>e);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(transport.request).toHaveBeenCalledOnce();expect(error.diagnostics.attempts[0].jsonFailure).toBe("duplicate_keys");
  });
  it("distinguishes nesting limit from duplicate keys without weakening either",async()=>{
    const deep="[".repeat(129)+"0"+"]".repeat(129);expect(jsonKeyFailure(deep)).toBe("nesting_limit");expect(hasDuplicateJsonKeys(deep)).toBe(true);
    transport.request.mockResolvedValue(response(deep));const error=await run().catch(e=>e);expect(error.diagnostics.attempts.map((a:{jsonFailure:string})=>a.jsonFailure)).toEqual(["nesting_limit","nesting_limit"]);
    expect(error.message).not.toContain("duplicate_keys");expect(transport.request).toHaveBeenCalledTimes(2);
  });
  it.each([
    '{"x":1,"x":2}',
    '{"items":[{"reason":"first","reason":"second"}]}',
    '{"reviews":[],"rev\\u0069ews":[]}',
    '{"items":[{"r\\u0065ason":1,"reason":2}]}',
    '{"slash\\\\key":1,"slash\\u005ckey":2}',
  ])("detects nested/escaped duplicate property names without returning them",text=>{JSON.parse(text);expect(jsonKeyFailure(text)).toBe("duplicate_keys");expect(hasDuplicateJsonKeys(text)).toBe(true);});
  it.each(['{"items":[{"reason":"first"},{"reason":"second"}]}','{"x":"a, \\\"reviews\\\": []","y":{}}','{"Case":1,"case":2}'])("does not conflate distinct object scopes or string values",text=>{JSON.parse(text);expect(jsonKeyFailure(text)).toBeUndefined();expect(hasDuplicateJsonKeys(text)).toBe(false);});
  it("accepts a single array once; this synthetic control is not a real content review",async()=>{
    transport.request.mockResolvedValue(response(JSON.stringify(good)));const result=await run();expect(result.data).toEqual(good);expect(transport.request).toHaveBeenCalledOnce();expect(transport.usage.mock.calls[0][0].data.status).toBe("success");
  });
});
