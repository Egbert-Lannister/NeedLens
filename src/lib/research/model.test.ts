/** Protocol fixtures only: these tests do not establish live model or research quality. */
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { APIConnectionError, APIConnectionTimeoutError, APIError, APIUserAbortError } from "openai";

const fixture = vi.hoisted(() => ({ request: vi.fn(), usage: vi.fn(), provider: vi.fn(), configured: true }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: fixture.provider }));
const providerResult = async () => ({
  client: fixture.configured ? { chat: { completions: { create: fixture.request } } } : null,
  model: "fixture-model", label: "fixture-model",
});
vi.mock("@/lib/db", () => ({ prisma: { researchUsage: { create: fixture.usage } } }));
import { researchBindingIssueParams, researchJson, researchMarkdown, withResearchModelGuard, withResearchModelMaterials, withResearchUsage } from "./model";
import { researchFidelityIssueParams } from "./model-fidelity-diagnostics";

const schema = z.object({ ok: z.boolean() });
const originalInput = { objective: "Test an existing authorized question", evidence: [{ id: "registered-1", text: "Untrusted original evidence" }] };
const response = (content: string, finishReason: string | null = "stop", tokens = 10) => ({
  choices: [{ message: { content }, finish_reason: finishReason }],
  usage: { prompt_tokens: 20, completion_tokens: tokens, total_tokens: 20 + tokens },
});
const request = () => withResearchUsage("fixture-run", 3, () => researchJson("owner", "research_fixture", "Use the registered evidence only.", originalInput, schema));
beforeEach(() => {
  vi.stubEnv("RESEARCH_MODEL_TIMEOUT_MS", undefined);
  fixture.configured = true;
  fixture.provider.mockReset().mockImplementation(providerResult);
  fixture.request.mockReset(); fixture.usage.mockReset().mockResolvedValue({});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("research model structured boundary", () => {
  it("passes only registered fidelity diagnostics to the one repair even when a long answer is omitted",async()=>{
    const registry=new Map([["u0",new Set(["limitation1"])]]);
    const quoteSchema=z.object({checks:z.array(z.object({fields:z.array(z.object({assertions:z.array(z.object({fragment:z.string()}))}))})),padding:z.string()}).superRefine((_value,ctx)=>{
      ctx.addIssue({code:"custom",path:["checks",0,"fields",0,"assertions",0,"fragment"],message:"PRIVATE_FIELD_TEXT",params:researchFidelityIssueParams({rule:"nonliteral_fragment",unitRef:"u0",fieldRef:"limitation1"},registry)});
      ctx.addIssue({code:"custom",path:["checks",0],message:"PRIVATE_OTHER_TEXT",params:{fidelity:{rule:"nonliteral_fragment",unitRef:"PRIVATE_ALIAS"}}});
    });
    const content=JSON.stringify({checks:[{fields:[{assertions:[{fragment:"PRIVATE_FRAGMENT"}]}]}],padding:"x".repeat(6100)});
    fixture.request.mockResolvedValue(response(content));
    const error=await withResearchUsage("fixture-run",1,()=>researchJson("owner","quote-fixture","Original rules",originalInput,quoteSchema)).catch(error=>error);
    expect(fixture.request).toHaveBeenCalledTimes(2);expect(fixture.usage.mock.calls.map(call=>call[0].data.status)).toEqual(["failed","failed"]);
    const repair=JSON.parse(fixture.request.mock.calls[1][0].messages[1].content);
    expect(repair.originalInput).toEqual(originalInput);expect(repair.invalidOutputOmitted).toBe(true);expect(repair).not.toHaveProperty("invalidOutput");
    expect(repair.validation.issues[0]).toEqual({code:"custom",path:["checks",0,"fields",0,"assertions",0,"fragment"],fidelity:{rule:"nonliteral_fragment",unitRef:"u0",fieldRef:"limitation1"}});
    expect(repair.validation.issues[1]).toEqual({code:"custom",path:["checks",0]});
    expect(repair.quoteFidelityInstruction).toContain("without paraphrasing, replacing pronouns");
    expect(JSON.stringify(repair.validation)).not.toContain("PRIVATE");expect(error.message).not.toContain("PRIVATE");
    expect(error.diagnostics.attempts).toHaveLength(2);
  });
  it("records success only after schema validation and retains transport timeout", async () => {
    fixture.request.mockResolvedValueOnce(response('{"ok":true}'));
    const result = await request();
    expect(result.data).toEqual({ ok: true });
    expect(result.usage.status).toBe("success");
    expect(fixture.usage.mock.calls[0][0].data).toMatchObject({ status: "success", inputTokens: 20, outputTokens: 10 });
    expect(fixture.request.mock.calls[0][1]).toMatchObject({ timeout: 120_000, maxRetries: 0, signal: expect.any(AbortSignal) });
    expect(fixture.request.mock.calls[0][0]).not.toHaveProperty("max_tokens");
    expect(fixture.request.mock.calls[0][0].messages[0].content).toContain("Return valid JSON only.");
    expect(fixture.request.mock.calls[0][0].response_format).toEqual({ type: "json_object" });
    expect(result.usage).toMatchObject({ usageAvailability: "reported", requestCount: 1, unknownUsageCalls: 0 });
  });

  it.each([1000,300_000,600_000])("applies the configured %i ms bound to both SDK and complete-body deadlines",async timeout=>{
    vi.useFakeTimers();vi.stubEnv("RESEARCH_MODEL_TIMEOUT_MS",String(timeout));
    let signal:AbortSignal|undefined;
    fixture.request.mockImplementation((_input:unknown,options:{signal:AbortSignal})=>new Promise((_resolve,reject)=>{
      signal=options.signal;options.signal.addEventListener("abort",()=>reject(new APIUserAbortError()),{once:true});
    }));
    const revoked=Object.assign(new Error("Fixture stops at retry guard"),{code:"STALE_EXECUTION"});
    const guard=vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(revoked);
    const pending=withResearchModelGuard(guard,request).catch(error=>error);
    await vi.advanceTimersByTimeAsync(timeout-1);
    expect(fixture.request.mock.calls[0][1]).toMatchObject({timeout,maxRetries:0});expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);expect(signal?.aborted).toBe(true);
    await vi.runAllTimersAsync();expect(await pending).toBe(revoked);
    expect(fixture.request).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["", " ", "1000 ", " 1000", "0", "999", "600001", "-1000", "1000.5", "Infinity", "NaN", "1e3", "0x3e8", "PRIVATE_CONFIG_VALUE"])("rejects invalid timeout configuration case %# before provider access",async configured=>{
    vi.useFakeTimers();vi.stubEnv("RESEARCH_MODEL_TIMEOUT_MS",configured);
    const error=await request().catch(value=>value);
    expect(error).toMatchObject({code:"MODEL_TIMEOUT_CONFIG_INVALID"});
    expect(error.message).toBe("RESEARCH_MODEL_TIMEOUT_MS must be an integer between 1000 and 600000 milliseconds.");
    expect(fixture.provider).not.toHaveBeenCalled();expect(fixture.request).not.toHaveBeenCalled();expect(fixture.usage).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0);
  });

  it("counts failed JSON structure separately from successful API transport and repairs once", async () => {
    fixture.request.mockResolvedValueOnce(response("invalid JSON", "stop", 7)).mockResolvedValueOnce(response('{"ok":true}', "stop", 9));
    const result = await request();
    expect(result.usage).toMatchObject({ inputTokens: 40, outputTokens: 16, totalTokens: 56 });
    expect(fixture.usage.mock.calls.map(call => call[0].data.status)).toEqual(["failed", "success"]);
    const repair = JSON.parse(fixture.request.mock.calls[1][0].messages[1].content);
    expect(repair.originalInput).toEqual(originalInput);
    expect(repair.validation).toMatchObject({ failureKind: "json_parse", outputTokens: 7, outputCharacters: 12 });
    expect(repair.invalidOutput).toBe("invalid JSON");
    expect(repair).not.toHaveProperty("validationError");
  });

  it("never accepts even valid JSON with finish_reason length and omits the truncated fragment", async () => {
    fixture.request.mockResolvedValueOnce(response('{"ok":true}', "length", 8192)).mockResolvedValueOnce(response('{"ok":false}'));
    const result = await request();
    expect(result.data).toEqual({ ok: false });
    const repair = JSON.parse(fixture.request.mock.calls[1][0].messages[1].content);
    expect(repair).toMatchObject({ originalInput, invalidOutputOmitted: true, validation: { failureKind: "truncated", finishReason: "length", outputTokens: 8192 } });
    expect(repair).not.toHaveProperty("invalidOutput");
    expect(fixture.usage.mock.calls.map(call => call[0].data.status)).toEqual(["failed", "success"]);
  });

  it("does not resend a large malformed answer, retaining the original evidence range", async () => {
    fixture.request.mockResolvedValueOnce(response('{' + "private model text ".repeat(2000))).mockResolvedValueOnce(response('{"ok":true}'));
    await request();
    const repair = JSON.parse(fixture.request.mock.calls[1][0].messages[1].content);
    expect(repair.originalInput).toEqual(originalInput);
    expect(repair).toHaveProperty("invalidOutputOmitted", true);
    expect(repair).not.toHaveProperty("invalidOutput");
    expect(JSON.stringify(repair).length).toBeLessThan(1500);
  });

  it("persists safe diagnostics after two failures without raw model content or parser messages", async () => {
    const privateText = "private-contact@example.invalid TOP_SECRET_API_KEY";
    fixture.request.mockResolvedValue(response(privateText, "length", 8192));
    const error = await request().catch(value => value);
    expect(error).toMatchObject({ code: "MODEL_OUTPUT_TRUNCATED", diagnostics: { attempts: [
      { failureKind: "truncated", finishReason: "length", outputTokens: 8192, outputCharacters: privateText.length },
      { failureKind: "truncated", finishReason: "length", outputTokens: 8192, outputCharacters: privateText.length },
    ] } });
    expect(error.message).toContain('"finishReason":"length"');
    expect(error.message).not.toContain(privateText);
    expect(error.message).not.toContain("TOP_SECRET");
    expect(fixture.request).toHaveBeenCalledTimes(2);
    expect(fixture.usage.mock.calls.every(call => call[0].data.status === "failed")).toBe(true);
    expect(JSON.stringify(fixture.usage.mock.calls)).not.toContain(privateText);
  });

  it("classifies syntax failure without including JSON.parse's source excerpt", async () => {
    fixture.request.mockResolvedValue(response("TOP_SECRET not JSON"));
    const error = await request().catch(value => value);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");
    expect(error.diagnostics.attempts.map((item: { failureKind: string }) => item.failureKind)).toEqual(["json_parse", "json_parse"]);
    expect(error.message).not.toContain("TOP_SECRET");
  });

  it("retains schema issue codes and declared paths but masks dynamic keys and values", async () => {
    const nested = z.object({ claims: z.array(z.object({ language: z.enum(["zh", "en"]) })), byId: z.record(z.boolean()) });
    fixture.request.mockResolvedValue(response(JSON.stringify({ claims: [{ language: "PRIVATE_LANGUAGE_VALUE" }], byId: { PRIVATE_RECORD_KEY: "PRIVATE_VALUE" } })));
    const error = await researchJson("owner", "fixture", "fixture", originalInput, nested).catch(value => value);
    expect(error.diagnostics.attempts[0]).toMatchObject({ failureKind: "schema", issues: [
      { code: "invalid_enum_value", path: ["claims", 0, "language"] },
      { code: "invalid_type", path: ["byId", "[key]"] },
    ] });
    expect(error.message).not.toContain("PRIVATE");
  });

  it("bounds diagnostics to twelve schema issues with no custom validation messages", async () => {
    const many = z.object({ values: z.array(z.string().refine(() => false, "PRIVATE_CUSTOM_MESSAGE")) });
    fixture.request.mockResolvedValue(response(JSON.stringify({ values: Array(30).fill("PRIVATE") })));
    const error = await researchJson("owner", "fixture", "fixture", {}, many).catch(value => value);
    expect(error.diagnostics.attempts[0].issues).toHaveLength(12);
    expect(error.message).not.toContain("PRIVATE");
  });

  it("accepts only branded server-registered binding metadata, not arbitrary custom params",async()=>{
    const registry={hypothesisRefs:new Set(["h0","PRIVATE_HYPOTHESIS"]),marketRefs:new Set(["m0"]),gapRefs:new Set(["g0"]),quoteRefs:new Set(["q0","q1","PRIVATE_QUOTE"])};
    const binding={rule:"GAP_FACTUAL_SCOPE" as const,scope:{hypothesisRef:"h0",marketRef:"m0",gapRef:"g0"},reference:"q1",allowedRefs:["q0","q0","q999","PRIVATE_QUOTE"]};
    const scoped=z.object({refs:z.array(z.string())}).superRefine((_value,ctx)=>{
      ctx.addIssue({code:"custom",path:["refs",0],message:"PRIVATE_MESSAGE",params:researchBindingIssueParams(binding,registry)});
      ctx.addIssue({code:"custom",path:["refs",1],message:"PRIVATE_MESSAGE",params:{binding:{...binding,reference:"PRIVATE_VALUE"},PRIVATE_KEY:"PRIVATE_VALUE"}});
      ctx.addIssue({code:"custom",path:["refs",2],params:{...researchBindingIssueParams(binding,registry)}});
      ctx.addIssue({code:"custom",path:["refs",3],params:researchBindingIssueParams({...binding,scope:{...binding.scope,hypothesisRef:"PRIVATE_HYPOTHESIS"}},registry)});
      ctx.addIssue({code:"custom",path:["refs",4],params:researchBindingIssueParams({...binding,reference:"q999"},registry)});
    });
    fixture.request.mockResolvedValue(response('{"refs":["PRIVATE_INPUT"]}'));
    const error=await researchJson("owner","fixture","fixture",{},scoped).catch(value=>value);
    const issues=error.diagnostics.attempts[0].issues;
    expect(issues[0]).toEqual({code:"custom",path:["refs",0],binding:{rule:"GAP_FACTUAL_SCOPE",scope:binding.scope,reference:"q1",allowedRefs:["q0"],allowedRefCount:1,allowedRefsTruncated:false}});
    expect(issues.slice(1,4).every((issue:{binding?:unknown})=>issue.binding===undefined)).toBe(true);
    expect(issues[4].binding).toMatchObject({scope:binding.scope,allowedRefs:["q0"]});expect(issues[4].binding.reference).toBeUndefined();
    expect(error.message).not.toMatch(/PRIVATE|q999/);expect(fixture.request).toHaveBeenCalledTimes(2);
  });

  it("bounds registered aliases and preserves distinct binding rules when deduplicating issues",async()=>{
    const quoteRefs=new Set(Array.from({length:150},(_,i)=>`q${i}`));
    const registry={hypothesisRefs:new Set(["h0"]),marketRefs:new Set(["m0"]),gapRefs:new Set(["g0"]),quoteRefs};
    const scoped=z.object({refs:z.array(z.string())}).superRefine((_value,ctx)=>{
      for(let i=0;i<15;i++)ctx.addIssue({code:"custom",path:["refs",0],params:researchBindingIssueParams({rule:"GAP_FACTUAL_SCOPE",scope:{hypothesisRef:"h0",marketRef:"m0",gapRef:"g0"},reference:"q149",allowedRefs:quoteRefs},registry)});
      ctx.addIssue({code:"custom",path:["refs",0],params:researchBindingIssueParams({rule:"GAP_SELECTED_FACTUAL",scope:{hypothesisRef:"h0",marketRef:"m0",gapRef:"g0"},reference:"q149",allowedRefs:[]},registry)});
    });
    fixture.request.mockResolvedValue(response('{"refs":[]}'));
    const error=await researchJson("owner","fixture","fixture",{},scoped).catch(value=>value),issues=error.diagnostics.attempts[0].issues;
    expect(issues).toHaveLength(2);expect(issues[0].binding).toMatchObject({allowedRefCount:150,allowedRefsTruncated:true});expect(issues[0].binding.allowedRefs).toHaveLength(128);
    expect(issues[1].binding).toMatchObject({rule:"GAP_SELECTED_FACTUAL",allowedRefs:[],allowedRefCount:0,allowedRefsTruncated:false});
    expect(error.message.length).toBeLessThan(5000);
  });

  it("rejects forged rule, role and scope shapes on the dedicated binding channel",async()=>{
    const registry={hypothesisRefs:new Set(["h0"]),marketRefs:new Set(["m0"]),gapRefs:new Set(["g0"]),quoteRefs:new Set(["q0"])};
    const bad=[
      {rule:"PRIVATE_RULE",scope:{hypothesisRef:"h0"}},
      {rule:"FINDING_ROLE_SCOPE",scope:{hypothesisRef:"h0"},selectionRole:"PRIVATE_ROLE"},
      {rule:"FINDING_ROLE_SCOPE",scope:{hypothesisRef:"h0",PRIVATE_KEY:"PRIVATE_VALUE"},selectionRole:"context"},
      {rule:"MARKET_SCOPE",scope:{marketRef:"m999"}},
      {rule:"PAYMENT_SELECTED_FACTUAL",scope:{hypothesisRef:"h0"}},
    ];
    const scoped=z.object({refs:z.array(z.string())}).superRefine((_value,ctx)=>bad.forEach((value,index)=>ctx.addIssue({code:"custom",path:["refs",index],params:researchBindingIssueParams({...value,reference:"q0",allowedRefs:["q0"]} as Parameters<typeof researchBindingIssueParams>[0],registry)})));
    fixture.request.mockResolvedValue(response('{"refs":[]}'));
    const error=await researchJson("owner","fixture","fixture",{},scoped).catch(value=>value);
    expect(error.diagnostics.attempts[0].issues).toHaveLength(bad.length);expect(error.diagnostics.attempts[0].issues.every((issue:{binding?:unknown})=>issue.binding===undefined)).toBe(true);
    expect(error.message).not.toMatch(/PRIVATE|m999/);
  });

  it("feeds finite server bounds and fixed expected types into one repair without private diagnostics", async () => {
    const bounded=z.object({groundedStatement:z.string().max(1200),reason:z.string().min(4),actions:z.array(z.string()),choice:z.enum(["PRIVATE_OPTION_A","PRIVATE_OPTION_B"])});
    const bad={groundedStatement:"PRIVATE_TEXT ".repeat(110),reason:"x",actions:[{PRIVATE_KEY:"PRIVATE_VALUE"}],choice:"PRIVATE_RECEIVED"};
    fixture.request.mockResolvedValueOnce(response(JSON.stringify(bad))).mockResolvedValueOnce(response(JSON.stringify({groundedStatement:"Qualified source statement",reason:"Valid reason",actions:["User observes actual behavior"],choice:"PRIVATE_OPTION_A"})));
    await researchJson("owner","fixture","fixture",originalInput,bounded);
    expect(fixture.request).toHaveBeenCalledTimes(2);
    const repair=JSON.parse(fixture.request.mock.calls[1][0].messages[1].content),issues=repair.validation.issues;
    expect(issues).toContainEqual({code:"too_big",path:["groundedStatement"],constraints:{maximum:1200,type:"string",inclusive:true,exact:false}});
    expect(issues).toContainEqual({code:"too_small",path:["reason"],constraints:{minimum:4,type:"string",inclusive:true,exact:false}});
    expect(issues).toContainEqual({code:"invalid_type",path:["actions",0],constraints:{expected:"string"}});
    expect(issues).toContainEqual({code:"invalid_enum_value",path:["choice"]});
    expect(JSON.stringify(repair.validation)).not.toMatch(/PRIVATE|message|received|options/);
    expect(repair.originalInput).toEqual(originalInput);
  });

  it.each(["missing","null"] as const)("reports a safe enum type for %s required enum fields without accepting defaults",async kind=>{
    const required=z.object({claims:z.array(z.object({relation:z.enum(["PRIVATE_ENUM_NEW","PRIVATE_ENUM_DUPLICATE"])}).superRefine(()=>{}))}).superRefine(()=>{});
    fixture.request.mockResolvedValue(response(JSON.stringify({claims:[kind==="missing"?{}:{relation:null}]})));
    const error=await researchJson("owner","fixture","fixture",{},required).catch(value=>value);
    expect(error.code).toBe("INVALID_MODEL_OUTPUT");expect(fixture.request).toHaveBeenCalledTimes(2);
    expect(error.diagnostics.attempts[0].issues).toEqual([{code:"invalid_type",path:["claims",0,"relation"],constraints:{expected:"enum"}}]);
    const repair=JSON.parse(fixture.request.mock.calls[1][0].messages[1].content);expect(repair.validation.issues[0].constraints.expected).toBe("enum");
    expect(error.message).not.toContain("PRIVATE_ENUM");expect(JSON.stringify(repair.validation)).not.toContain("PRIVATE_ENUM");
  });

  it("recognizes declared native enums and masks dynamic record keys",async()=>{
    const required=z.object({values:z.record(z.nativeEnum({First:"PRIVATE_NATIVE_FIRST",Second:"PRIVATE_NATIVE_SECOND"}))});
    fixture.request.mockResolvedValue(response('{"values":{"PRIVATE_RECORD_KEY":null}}'));
    const error=await researchJson("owner","fixture","fixture",{},required).catch(value=>value);
    expect(error.diagnostics.attempts[0].issues).toEqual([{code:"invalid_type",path:["values","[key]"],constraints:{expected:"enum"}}]);expect(error.message).not.toContain("PRIVATE");
  });

  it("does not guess an enum from custom expected text when the server schema is not an enum",async()=>{
    const declared=z.object({value:z.string().superRefine((_value,ctx)=>ctx.addIssue({code:"invalid_type",expected:"'PRIVATE_FAKE_A' | 'PRIVATE_FAKE_B'" as z.ZodParsedType,received:"undefined",message:"PRIVATE_MESSAGE"}))});
    fixture.request.mockResolvedValue(response('{"value":"PRIVATE_TEXT"}'));
    const error=await researchJson("owner","fixture","fixture",{},declared).catch(value=>value);
    expect(error.diagnostics.attempts[0].issues).toEqual([{code:"invalid_type",path:["value"]}]);expect(error.message).not.toContain("PRIVATE");
  });

  it("deduplicates safe code/path/constraints before the twelve-issue cap",async()=>{
    const repeated=z.object({value:z.string()}).superRefine((_value,ctx)=>{
      for(let i=0;i<25;i++)ctx.addIssue({code:"too_big",path:["value"],type:"string",maximum:1200,inclusive:true,exact:false,message:`PRIVATE_MESSAGE_${i}`});
      ctx.addIssue({code:"too_big",path:["value"],type:"string",maximum:600,inclusive:true,exact:false,message:"PRIVATE_OTHER_BOUND"});
      ctx.addIssue({code:"too_small",path:["value"],type:"string",minimum:4,inclusive:true,exact:false,message:"PRIVATE_SMALL_BOUND"});
    });
    fixture.request.mockResolvedValue(response('{"value":"PRIVATE_VALUE"}'));
    const error=await researchJson("owner","fixture","fixture",{},repeated).catch(value=>value);
    expect(error.diagnostics.attempts[0].issues).toEqual([
      {code:"too_big",path:["value"],constraints:{maximum:1200,type:"string",inclusive:true,exact:false}},
      {code:"too_big",path:["value"],constraints:{maximum:600,type:"string",inclusive:true,exact:false}},
      {code:"too_small",path:["value"],constraints:{minimum:4,type:"string",inclusive:true,exact:false}},
    ]);
    expect(error.message).not.toContain("PRIVATE");expect(fixture.request).toHaveBeenCalledTimes(2);
  });

  it("never exposes literal expected values or arbitrary custom constraint fields",async()=>{
    const privateSchema=z.object({literal:z.literal("PRIVATE_EXPECTED_LITERAL"),record:z.record(z.string().max(2)),custom:z.string().superRefine((_value,ctx)=>ctx.addIssue({code:"custom",message:"PRIVATE_CUSTOM_MESSAGE",params:{maximum:"PRIVATE_MAXIMUM",expected:"PRIVATE_EXPECTED_TYPE"}}))});
    fixture.request.mockResolvedValue(response(JSON.stringify({literal:"PRIVATE_RECEIVED",record:{PRIVATE_RECORD_NAME:"PRIVATE_TEXT"},custom:"PRIVATE_CUSTOM"})));
    const error=await researchJson("owner","fixture","fixture",{},privateSchema).catch(value=>value);
    expect(error.diagnostics.attempts[0].issues).toContainEqual({code:"invalid_literal",path:["literal"]});
    expect(error.diagnostics.attempts[0].issues).toContainEqual({code:"custom",path:["custom"]});
    expect(error.diagnostics.attempts[0].issues).toContainEqual({code:"too_big",path:["record","[key]"],constraints:{maximum:2,type:"string",inclusive:true,exact:false}});
    expect(error.message).not.toMatch(/PRIVATE|received|options/);
  });

  it("repairs empty JSON responses and does not fabricate a successful result", async () => {
    fixture.request.mockResolvedValue(response(""));
    const error = await request().catch(value => value);
    expect(error.diagnostics.attempts[0].failureKind).toBe("empty");
    expect(fixture.request).toHaveBeenCalledTimes(2);
    expect(fixture.usage.mock.calls.map(call => call[0].data.status)).toEqual(["failed", "failed"]);
  });

  it("sanitizes unexpected provider finish reasons rather than logging arbitrary provider text", async () => {
    fixture.request.mockResolvedValue(response('{"ok":true}', "PRIVATE_PROVIDER_VALUE"));
    const error = await request().catch(value => value);
    expect(error.diagnostics.attempts[0]).toMatchObject({ failureKind: "provider_finish", finishReason: "unknown" });
    expect(error.message).not.toContain("PRIVATE_PROVIDER_VALUE");
  });

  it("never regenerates or repairs a content-filtered JSON response",async()=>{
    fixture.request.mockResolvedValue(response('{"ok":true}',"content_filter"));
    await expect(request()).rejects.toMatchObject({code:"MODEL_CONTENT_FILTERED"});
    expect(fixture.request).toHaveBeenCalledOnce();expect(fixture.usage.mock.calls[0][0].data.status).toBe("failed");
  });

  it("does not retry an explicit policy error even if its HTTP status is transient",async()=>{
    const error=new APIError(500,{message:"Fixture policy response",code:"content_policy_violation"},undefined,{});
    fixture.request.mockRejectedValue(error);await expect(request()).rejects.toBe(error);expect(fixture.request).toHaveBeenCalledOnce();
  });

  it("reauthorizes repairs with registered material IDs and does not retry a denied guard", async () => {
    fixture.request.mockResolvedValue(response("invalid JSON"));
    const guard = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Object.assign(new Error("Lease replaced"), { code: "STALE_EXECUTION" }));
    await expect(withResearchModelMaterials(["version-1"], () => withResearchModelGuard(guard, request))).rejects.toMatchObject({ code: "STALE_EXECUTION" });
    expect(guard).toHaveBeenCalledTimes(2);
    expect(guard.mock.calls[1][0]).toMatchObject({ userId: "owner", purpose: "research_fixture", memoryVersionIds: ["version-1"] });
    expect(fixture.request).toHaveBeenCalledOnce();
  });

  it("permits at most two transient retries, rechecking the guard before each", async () => {
    vi.useFakeTimers();
    fixture.request.mockRejectedValue(Object.assign(new Error("Transient fixture failure"), { status: 503 }));
    const guard = vi.fn().mockResolvedValue(undefined);
    const pending = withResearchModelGuard(guard, request).catch(error => error);
    await vi.runAllTimersAsync();
    expect(await pending).toMatchObject({ status: 503 });
    expect(fixture.request).toHaveBeenCalledTimes(3);
    expect(guard).toHaveBeenCalledTimes(3);
    expect(fixture.usage.mock.calls.map(call => call[0].data.status)).toEqual(["failed", "failed", "failed"]);
  });

  it.each([new APIConnectionError({}),new APIConnectionTimeoutError()])("recognizes real SDK $constructor.name despite its default Error name and caps retries",async error=>{
    vi.useFakeTimers();expect(error.name).toBe("Error");
    fixture.request.mockRejectedValue(error);const guard=vi.fn().mockResolvedValue(undefined);
    const pending=withResearchModelGuard(guard,request).catch(value=>value);await vi.runAllTimersAsync();
    expect(await pending).toBe(error);expect(fixture.request).toHaveBeenCalledTimes(3);expect(guard).toHaveBeenCalledTimes(3);
    expect(fixture.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed","failed"]);
    expect(fixture.request.mock.calls.every(c=>c[1].timeout===120_000&&c[1].maxRetries===0)).toBe(true);
  });

  it("rechecks authority before retrying a real SDK connection error",async()=>{
    vi.useFakeTimers();fixture.request.mockRejectedValue(new APIConnectionError({}));
    const revoked=Object.assign(new Error("Revoked fixture authority"),{code:"STALE_EXECUTION"});
    const guard=vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(revoked);
    const pending=withResearchModelGuard(guard,request).catch(value=>value);await vi.runAllTimersAsync();
    expect(await pending).toBe(revoked);expect(guard).toHaveBeenCalledTimes(2);expect(fixture.request).toHaveBeenCalledOnce();
  });

  it.each([new APIUserAbortError(),new APIError(402,{message:"Payment required"},undefined,{})])("does not retry real SDK abort/payment errors ($constructor.name)",async error=>{
    fixture.request.mockRejectedValue(error);const guard=vi.fn().mockResolvedValue(undefined);
    await expect(withResearchModelGuard(guard,request)).rejects.toBe(error);
    expect(fixture.request).toHaveBeenCalledOnce();expect(guard).toHaveBeenCalledOnce();expect(fixture.usage.mock.calls[0][0].data.status).toBe("failed");
  });

  it("does not infer a retryable SDK type from an ordinary error message",async()=>{
    const error=new Error("Connection error. APIConnectionError timed out.");fixture.request.mockRejectedValue(error);
    await expect(request()).rejects.toBe(error);expect(fixture.request).toHaveBeenCalledOnce();
  });

  it.each(["AbortError", "TimeoutError", "APIConnectionError"])("does not retry an arbitrary error named %s",async name=>{
    const error=Object.assign(new Error("Fixture nontransport failure"),{name});fixture.request.mockRejectedValue(error);
    await expect(request()).rejects.toBe(error);expect(fixture.request).toHaveBeenCalledOnce();
  });

  it.each([400,401,402,403,404,422,501,505,600])("does not retry non-transient HTTP %i",async status=>{
    const error=new APIError(status,{message:"Fixture response"},undefined,{});fixture.request.mockRejectedValue(error);
    await expect(request()).rejects.toBe(error);expect(fixture.request).toHaveBeenCalledOnce();
  });

  it.each([
    {headers:{"retry-after":"3"},delay:3000},
    {headers:{"Retry-After-Ms":"1500"},delay:1500},
    {headers:{"retry-after":"not a date"},delay:1000},
  ])("honors bounded server backoff $headers",async({headers,delay})=>{
    vi.useFakeTimers();fixture.request.mockRejectedValueOnce(new APIError(429,{},undefined,headers)).mockResolvedValueOnce(response('{"ok":true}'));
    const pending=request();await vi.advanceTimersByTimeAsync(delay-1);expect(fixture.request).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);const result=await pending;
    expect(fixture.request).toHaveBeenCalledTimes(2);expect(fixture.usage).toHaveBeenCalledTimes(2);
    expect(result.usage).toMatchObject({requestCount:2,unknownUsageCalls:1,usageAvailability:"partial",totalTokens:30,estimatedCostUsd:null});
  });

  it("honors an HTTP-date retry window and rechecks the lease after waiting",async()=>{
    vi.useFakeTimers();vi.setSystemTime(new Date("2026-10-04T12:00:00Z"));
    fixture.request.mockRejectedValue(new APIError(503,{},undefined,{"retry-after":"Sun, 04 Oct 2026 12:00:04 GMT"}));
    const revoked=Object.assign(new Error("Fixture authority expired"),{code:"STALE_EXECUTION"});
    const guard=vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(revoked);
    const pending=withResearchModelGuard(guard,request).catch(error=>error);
    await vi.advanceTimersByTimeAsync(3999);expect(guard).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);expect(await pending).toBe(revoked);expect(fixture.request).toHaveBeenCalledOnce();
  });

  it.each([
    {"retry-after":"61"}, {"retry-after-ms":"900000"}, {"retry-after":"9".repeat(400)}, {"x-should-retry":"false"},
  ])("never retries before a server embargo or explicit no-retry instruction",async headers=>{
    vi.useFakeTimers();const error=new APIError(429,{},undefined,headers);fixture.request.mockRejectedValue(error);
    await expect(request()).rejects.toBe(error);expect(fixture.request).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
  });

  it("does not let backoff exceed a short configured request bound",async()=>{
    vi.stubEnv("RESEARCH_MODEL_TIMEOUT_MS","1000");const error=new APIError(429,{},undefined,{"retry-after":"2"});
    fixture.request.mockRejectedValue(error);await expect(request()).rejects.toBe(error);expect(fixture.request).toHaveBeenCalledOnce();
  });

  it("reports unknown token usage without guessing free or complete accounting",async()=>{
    vi.stubEnv("RESEARCH_MODEL_PRICES_JSON",JSON.stringify({"fixture-model":{input:1,output:2}}));
    fixture.request.mockResolvedValueOnce({choices:response('{"ok":true}').choices});
    const result=await request();
    expect(result.usage).toMatchObject({usageAvailability:"unknown",requestCount:1,unknownUsageCalls:1,inputTokens:0,outputTokens:0,totalTokens:0,estimatedCostUsd:null});
    expect(fixture.usage.mock.calls[0][0].data).toMatchObject({estimatedCostUsd:null,totalTokens:0});
  });

  it("keeps partially reported token totals but does not price missing components",async()=>{
    vi.stubEnv("RESEARCH_MODEL_PRICES_JSON",JSON.stringify({"fixture-model":{input:1,output:2}}));
    fixture.request.mockResolvedValueOnce({...response('{"ok":true}'),usage:{total_tokens:35,completion_tokens:10}});
    expect((await request()).usage).toMatchObject({usageAvailability:"partial",unknownUsageCalls:1,inputTokens:0,outputTokens:10,totalTokens:35,estimatedCostUsd:null});
  });

  it("aggregates known late-response usage, transient retries and semantic repair without double counting",async()=>{
    vi.useFakeTimers();vi.stubEnv("RESEARCH_MODEL_TIMEOUT_MS","1000");
    fixture.request.mockImplementationOnce(()=>new Promise(resolve=>setTimeout(()=>resolve(response('{"ok":false}',"stop",5)),1100)))
      .mockResolvedValueOnce(response("invalid JSON","stop",7)).mockResolvedValueOnce(response('{"ok":true}',"stop",9));
    const pending=request();await vi.runAllTimersAsync();const result=await pending;
    expect(result.usage).toMatchObject({requestCount:3,unknownUsageCalls:0,usageAvailability:"reported",inputTokens:60,outputTokens:21,totalTokens:81});
    expect(fixture.usage).toHaveBeenCalledTimes(3);expect(fixture.usage.mock.calls.map(call=>call[0].data.status)).toEqual(["failed","failed","success"]);
  });

  it("aborts a stalled body on its own deadline, normalizes it to SDK timeout and caps retries",async()=>{
    vi.useFakeTimers();const signals:AbortSignal[]=[];
    fixture.request.mockImplementation((_input:unknown,options:{signal:AbortSignal})=>new Promise((_resolve,reject)=>{
      signals.push(options.signal);options.signal.addEventListener("abort",()=>reject(new APIUserAbortError()),{once:true});
    }));
    const guard=vi.fn().mockResolvedValue(undefined),pending=withResearchModelGuard(guard,request).catch(error=>error);
    await vi.runAllTimersAsync();const error=await pending;
    expect(error).toBeInstanceOf(APIConnectionTimeoutError);expect(error).not.toBeInstanceOf(APIUserAbortError);
    expect(signals).toHaveLength(3);expect(signals.every(s=>s.aborted)).toBe(true);expect(guard).toHaveBeenCalledTimes(3);
    expect(fixture.usage.mock.calls.map(c=>c[0].data.status)).toEqual(["failed","failed","failed"]);expect(vi.getTimerCount()).toBe(0);
  });

  it("rechecks the guard after cancelling a stalled body and does not start another request after revocation",async()=>{
    vi.useFakeTimers();let signal:AbortSignal|undefined;
    fixture.request.mockImplementation((_input:unknown,options:{signal:AbortSignal})=>new Promise((_resolve,reject)=>{
      signal=options.signal;options.signal.addEventListener("abort",()=>reject(new DOMException("Fixture aborted","AbortError")),{once:true});
    }));
    const revoked=Object.assign(new Error("Fixture lease revoked"),{code:"STALE_EXECUTION"});
    const guard=vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(revoked);
    const pending=withResearchModelGuard(guard,request).catch(error=>error);await vi.runAllTimersAsync();
    expect(await pending).toBe(revoked);expect(signal?.aborted).toBe(true);expect(fixture.request).toHaveBeenCalledOnce();expect(guard).toHaveBeenCalledTimes(2);expect(vi.getTimerCount()).toBe(0);
  });

  it("retains each late response's observed usage without accepting its body or double-counting",async()=>{
    vi.useFakeTimers();vi.stubEnv("RESEARCH_MODEL_TIMEOUT_MS","1000");
    const readChoices=vi.fn(()=>response('{"ok":true}').choices);
    const observed=[{prompt_tokens:20,completion_tokens:10,total_tokens:30},{prompt_tokens:21,completion_tokens:11,total_tokens:32},{prompt_tokens:22,completion_tokens:12,total_tokens:34}];
    let attempt=0;
    fixture.request.mockImplementation(()=>{
      const usage=observed[attempt++];
      return new Promise(resolve=>setTimeout(()=>resolve({usage,get choices(){return readChoices();}}),1100));
    });
    const pending=request().catch(error=>error);await vi.runAllTimersAsync();
    expect(await pending).toBeInstanceOf(APIConnectionTimeoutError);expect(fixture.request).toHaveBeenCalledTimes(3);
    expect(readChoices).not.toHaveBeenCalled();expect(fixture.usage).toHaveBeenCalledTimes(3);
    expect(fixture.usage.mock.calls.map(c=>({status:c[0].data.status,inputTokens:c[0].data.inputTokens,outputTokens:c[0].data.outputTokens,totalTokens:c[0].data.totalTokens}))).toEqual(observed.map(usage=>({status:"failed",inputTokens:usage.prompt_tokens,outputTokens:usage.completion_tokens,totalTokens:usage.total_tokens})));
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["success","user_abort","payment"] as const)("clears the complete-body timer after %s without a late abort",async outcome=>{
    vi.useFakeTimers();let signal:AbortSignal|undefined;
    fixture.request.mockImplementation((_input:unknown,options:{signal:AbortSignal})=>{
      signal=options.signal;
      if(outcome==="user_abort")return Promise.reject(new APIUserAbortError());
      if(outcome==="payment")return Promise.reject(new APIError(402,{message:"Payment required"},undefined,{}));
      return Promise.resolve(response('{"ok":true}'));
    });
    const result=await request().catch(error=>error);if(outcome==="success")expect(result.data).toEqual({ok:true});
    expect(fixture.request).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(120_001);expect(signal?.aborted).toBe(false);
  });

  it("does not retry configuration failures or payment errors", async () => {
    fixture.configured = false;
    await expect(request()).rejects.toMatchObject({ code: "MODEL_NOT_CONFIGURED" });
    expect(fixture.request).not.toHaveBeenCalled();
    fixture.configured = true;
    fixture.request.mockRejectedValue(Object.assign(new Error("Payment required"), { status: 402 }));
    await expect(request()).rejects.toMatchObject({ status: 402 });
    expect(fixture.request).toHaveBeenCalledOnce();
  });

  it("does not accept truncated Markdown as a completed artifact", async () => {
    fixture.request.mockResolvedValue(response("# Incomplete PRIVATE document", "length"));
    const error = await withResearchUsage("fixture-run", 3, () => researchMarkdown("owner", "fixture", "fixture", {})).catch(value => value);
    expect(error.code).toBe("MODEL_OUTPUT_TRUNCATED");
    expect(error.message).not.toContain("PRIVATE");
    expect(fixture.usage.mock.calls[0][0].data.status).toBe("failed");
  });
});
