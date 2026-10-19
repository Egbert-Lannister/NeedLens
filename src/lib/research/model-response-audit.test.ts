/** Synthetic engineering checks, not a live model quality verdict. */
import { createHash } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { APIUserAbortError } from "openai";
const mock=vi.hoisted(()=>({request:vi.fn(),usage:vi.fn()}));
vi.mock("@/lib/ai/provider",()=>({getAiClient:async()=>({client:{chat:{completions:{create:mock.request}}},model:"synthetic",label:"synthetic"})}));
vi.mock("@/lib/db",()=>({prisma:{researchUsage:{create:mock.usage}}}));
import { researchJson, withResearchResponseAudit, withResearchUsage, type ResearchResponseAudit } from "./model";
const response=(text:string)=>({choices:[{message:{content:text},finish_reason:"stop"}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}});
const call=(id="owner")=>withResearchUsage(id,1,()=>researchJson(id,"synthetic-bound","rules",{id},z.object({ok:z.boolean()}).strict()));
beforeEach(()=>{mock.request.mockReset();mock.usage.mockReset().mockResolvedValue({});vi.stubEnv("RESEARCH_MODEL_TIMEOUT_MS","1000");});
afterEach(()=>vi.unstubAllEnvs());
describe("owner-scoped raw response ledger",()=>{
  it("preserves exact invalid and repaired responses without putting text in generic usage",async()=>{
    const records:ResearchResponseAudit[]=[];mock.request.mockResolvedValueOnce(response("ORIGINAL_INVALID_RESPONSE")).mockResolvedValueOnce(response('{"ok":true}'));
    await withResearchResponseAudit(records,()=>call());
    expect(records.map(r=>r.responseText)).toEqual(["ORIGINAL_INVALID_RESPONSE",'{"ok":true}']);
    expect(records[0].failure?.failureKind).toBe("json_parse");expect(records[1].failure).toBeUndefined();
    for(const record of records)expect(record.responseSha256).toBe(createHash("sha256").update(record.responseText).digest("hex"));
    records.forEach((record,index)=>expect(record.requestSha256).toBe(createHash("sha256").update(JSON.stringify(mock.request.mock.calls[index][0])).digest("hex")));
    expect(JSON.stringify(mock.usage.mock.calls)).not.toContain("ORIGINAL_INVALID_RESPONSE");
    expect(JSON.stringify(records)).not.toContain('"headers"');
  });
  it("isolates simultaneous owners and does not leak legacy calls into a finished capture",async()=>{
    mock.request.mockImplementation(async (request:{messages:Array<{content:string}>})=>{const id=JSON.parse(request.messages[1].content).id;await new Promise(r=>setTimeout(r,id==="a"?10:1));return response(JSON.stringify({ok:id==="a"}));});
    const a:ResearchResponseAudit[]=[],b:ResearchResponseAudit[]=[];
    await Promise.all([withResearchResponseAudit(a,()=>call("a")),withResearchResponseAudit(b,()=>call("b"))]);await call("legacy");
    expect(a).toHaveLength(1);expect(b).toHaveLength(1);expect(a[0].responseText).toBe('{"ok":true}');expect(b[0].responseText).toBe('{"ok":false}');expect(a[0].requestSha256).not.toBe(b[0].requestSha256);
  });
  it("records aborted transport without inventing response text or retrying",async()=>{
    const records:ResearchResponseAudit[]=[];mock.request.mockRejectedValue(new APIUserAbortError());
    await expect(withResearchResponseAudit(records,()=>call())).rejects.toBeInstanceOf(APIUserAbortError);
    expect(records).toHaveLength(1);expect(records[0]).toMatchObject({responseText:"",transportFailure:"aborted",usage:{status:"failed",unknownUsageCalls:1}});expect(mock.request).toHaveBeenCalledOnce();
  });
});
