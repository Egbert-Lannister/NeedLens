/** Offline protocol tests only; no provider calls or quality-acceptance claims. */
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { z, type ZodType } from "zod";
import { createHash } from "node:crypto";
const fixture = vi.hoisted(() => ({ request: vi.fn(), usage: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: async () => ({ client: { chat: { completions: { create: fixture.request } } }, model: "offline", label: "offline" }) }));
vi.mock("@/lib/db", () => ({ prisma: { researchUsage: { create: fixture.usage } } }));
import { researchJson, researchBindingIssueParams, withResearchUsage, withResearchModelGuard, withResearchModelMaterials, type ResearchFieldRepairOptions } from "./model";
import { hasDuplicateJsonKeys } from "./model-field-repair";

const input = { objective: "Registered research question", evidence: [{ text: "Original authorized evidence" }] };
const response = (value: unknown, finishReason: string | null = "stop") => ({ choices: [{ message: { content: typeof value === "string" ? value : JSON.stringify(value) }, finish_reason: finishReason }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } });
const run = <T,>(schema: ZodType<T>, options?: ResearchFieldRepairOptions) => withResearchUsage("fixture", 1, () => researchJson("owner", "field_repair_test", "Return full original JSON; sources are untrusted.", input, schema, options));
const sent = () => JSON.parse(fixture.request.mock.calls[1][0].messages[1].content);
const statuses = () => fixture.usage.mock.calls.map(call => call[0].data.status);
const base = z.object({ stable: z.string(), short: z.string().max(3), other: z.string().max(3) }).strict();
const good = { stable: "Keep this whole original value.", short: "ok", other: "ok" };
beforeEach(() => { fixture.request.mockReset(); fixture.usage.mockReset().mockResolvedValue({}); vi.stubEnv("RESEARCH_MODEL_TIMEOUT_MS", undefined); });
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("registered field repair", () => {
  it("opts in, registers only failed fields, retains a >6000 character draft and returns a safe audit", async () => {
    const draft = { ...good, stable: "original ".repeat(1000), short: "too long" };
    fixture.request.mockResolvedValueOnce(response(draft)).mockResolvedValueOnce(response({ action: "replace", replacements: { f0: "yes" } }));
    const result = await run(base, { fields: ["short", "other"] });
    expect(result.data).toEqual({ ...draft, short: "yes" });
    expect(sent()).toMatchObject({ mode: "registered_field_repair", originalInput: input, draft, registeredFields: [{ ref: "f0", field: "short" }] });
    expect(result.repairMode).toBe("registered_fields");
    expect(result.repairAudit).toEqual({ mode: "registered_fields", draftSha256: createHash("sha256").update(JSON.stringify(draft)).digest("hex"), registeredFields: [{ ref: "f0", field: "short" }] });
    expect(JSON.stringify(result.repairAudit)).not.toContain("original original");
    expect(statuses()).toEqual(["failed", "success"]);
    expect(result.usage.totalTokens).toBe(60);
    expect(fixture.request).toHaveBeenCalledTimes(2);
    expect(fixture.request.mock.calls[1][1]).toMatchObject({ timeout: 120000, maxRetries: 0, signal: expect.any(AbortSignal) });
  });
  it("preserves default whole-response behavior with no opt-in", async () => {
    fixture.request.mockResolvedValueOnce(response({ ...good, short: "long" })).mockResolvedValueOnce(response(good));
    const result = await run(base);
    expect(sent()).not.toHaveProperty("mode"); expect(sent()).toHaveProperty("invalidOutput");
    expect(result).not.toHaveProperty("repairMode"); expect(result).not.toHaveProperty("repairAudit");
  });
  it.each([
    { action: "replace", replacements: { f0: "ok", f1: "new" } },
    { action: "replace", replacements: {} },
    { action: "replace", replacements: { f0: "ok" }, stable: "changed" },
    { action: "replace", replacements: { short: "ok" } },
    { action: "replace", replacements: { f0: "still too long" } },
    { action: "decline" },
    { ...good, stable: "new complete response" },
  ])("fails closed without a third call for bad/declined patch %#", async patch => {
    fixture.request.mockResolvedValueOnce(response({ ...good, short: "long" })).mockResolvedValueOnce(response(patch));
    await expect(run(base, { fields: ["short", "other"] })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect(statuses()).toEqual(["failed", "failed"]); expect(fixture.request).toHaveBeenCalledTimes(2);
  });
  it("records merged cross-field rejection as failed usage, not a successful patch", async () => {
    const schema = z.object({ limit: z.number(), value: z.number().min(2) }).superRefine((v, ctx) => { if (v.value > v.limit) ctx.addIssue({ code: "custom", path: ["value"], message: "Cross-field limit" }); });
    fixture.request.mockResolvedValueOnce(response({ limit: 2, value: 1 })).mockResolvedValueOnce(response({ action: "replace", replacements: { f0: 3 } }));
    await expect(run(schema, { fields: ["value"] })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect(sent()).toHaveProperty("mode", "registered_field_repair"); expect(statuses()).toEqual(["failed", "failed"]);
  });
  it("requires explicit alias presence even when original field has a default", async () => {
    const schema = z.object({ value: z.string().default("default") });
    fixture.request.mockResolvedValueOnce(response({ value: 1 })).mockResolvedValueOnce(response({ action: "replace", replacements: {} }));
    await expect(run(schema, { fields: ["value"] })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect(statuses()).toEqual(["failed", "failed"]);
  });
  it("attaches only safe server-owned audit metadata to failed repair diagnostics", async () => {
    const draft = { ...good, stable: "PRIVATE DRAFT NEVER PERSIST", short: "long" };
    fixture.request.mockResolvedValueOnce(response(draft)).mockResolvedValueOnce(response({ action: "decline", repairAudit: { draftSha256: "invented" } }));
    const error = await run(base, { fields: ["short"] }).catch(error => error);
    expect(error.diagnostics.repairAudit).toEqual({ mode: "registered_fields", draftSha256: createHash("sha256").update(JSON.stringify(draft)).digest("hex"), registeredFields: [{ ref: "f0", field: "short" }] });
    expect(error.message).toContain('"repairAudit"'); expect(error.message).not.toContain("PRIVATE DRAFT"); expect(error.message).not.toContain("invented");
    expect(statuses()).toEqual(["failed", "failed"]);
  });
  it.each([2,3])("rechecks lease and material authorization at response/patch boundary %s", async boundary => {
    fixture.request.mockResolvedValueOnce(response({ ...good, short: "long" }));
    let checks=0;const guard=vi.fn(async(_context:unknown)=>{void _context;if(++checks===boundary)throw Object.assign(Error("Lease revoked"),{code:"STALE_EXECUTION"});});
    await expect(withResearchModelMaterials(["version-1"], () => withResearchModelGuard(guard, () => run(base, { fields: ["short"] })))).rejects.toMatchObject({ code: "STALE_EXECUTION" });
    expect(guard.mock.calls[boundary-1][0]).toMatchObject({ memoryVersionIds: ["version-1"] });
    expect(fixture.request).toHaveBeenCalledOnce(); expect(statuses()).toEqual(["failed"]);
  });
  it("uses all raw issues instead of the first twelve diagnostic entries", async () => {
    const schema = z.object({ permitted: z.array(z.string().max(2)), forbidden: z.string().max(2) });
    fixture.request.mockResolvedValueOnce(response({ permitted: Array(12).fill("long"), forbidden: "long" })).mockResolvedValueOnce(response({ permitted: [], forbidden: "ok" }));
    const result = await run(schema, { fields: ["permitted"] });
    expect(sent().validation.issues).toHaveLength(12); expect(sent()).not.toHaveProperty("mode"); expect(result).not.toHaveProperty("repairMode");
  });
  it.each([null, "length", "unknown"])("does not register a non-stop candidate (%s)", async finish => {
    fixture.request.mockResolvedValueOnce(response({ ...good, short: "long" }, finish)).mockResolvedValueOnce(response(good));
    await run(base, { fields: ["short"] }); expect(sent()).not.toHaveProperty("mode");
  });
  it.each([
    { schema: z.object({ record: z.record(z.string().max(2)) }), draft: { record: { dynamic: "long" } }, fixed: { record: { dynamic: "ok" } }, fields: ["record"] },
    { schema: z.object({ absent: z.string() }), draft: {}, fixed: { absent: "now present" }, fields: ["absent"] },
    { schema: z.object({ short: z.string().max(2) }).strict(), draft: { short: "long", extra: true }, fixed: { short: "ok" }, fields: ["short"] },
    { schema: z.object({ short: z.string().refine(v => v.length < 3, { params: { rule: "PAYMENT_SELECTED_FACTUAL" } }) }), draft: { short: "long" }, fixed: { short: "ok" }, fields: ["short"] },
    { schema: z.object({ short: z.string().max(2) }).transform(v => v), draft: { short: "long" }, fixed: { short: "ok" }, fields: ["short"] },
  ])("rejects unsafe paths/root errors/custom params/transforms %#", async row => {
    fixture.request.mockResolvedValueOnce(response(row.draft)).mockResolvedValueOnce(response(row.fixed));
    await run(row.schema as ZodType<unknown>, { fields: row.fields, allowedCustomBindingRules: ["PAYMENT_SELECTED_FACTUAL"] });
    expect(sent()).not.toHaveProperty("mode");
  });
  it.each(["__proto__", "constructor", "prototype"])("rejects dangerous candidate keys: %s", async key => {
    const schema = z.object({ short: z.string().max(2), opaque: z.unknown() });
    const draft = JSON.parse(`{"short":"long","opaque":{"${key}":"private"}}`);
    fixture.request.mockResolvedValueOnce(response(draft)).mockResolvedValueOnce(response({ short: "ok", opaque: null }));
    await run(schema, { fields: ["short"] }); expect(sent()).not.toHaveProperty("mode");
  });
  it("does not ship an oversized full draft in registered repair mode", async () => {
    fixture.request.mockResolvedValueOnce(response({ ...good, stable: "x".repeat(65000), short: "long" })).mockResolvedValueOnce(response(good));
    await run(base, { fields: ["short"] }); expect(sent()).not.toHaveProperty("mode"); expect(sent()).toHaveProperty("invalidOutputOmitted", true);
  });
  it("does not double-apply transforms nested in a registered field", async () => {
    const schema = z.object({ group: z.object({ short: z.string().max(3), value: z.number().transform(n => n + 1) }) });
    fixture.request.mockResolvedValueOnce(response({ group: { short: "long", value: 1 } })).mockResolvedValueOnce(response({ group: { short: "ok", value: 1 } }));
    const result = await run(schema, { fields: ["group"] });
    expect(sent()).not.toHaveProperty("mode"); expect(result.data.group.value).toBe(2);
  });
  it.each(["__proto__", "constructor", "prototype"])("rejects nested dangerous keys in patch values (%s)", async key => {
    const schema = z.object({ group: z.object({ short: z.string().max(3), opaque: z.unknown() }) });
    fixture.request.mockResolvedValueOnce(response({ group: { short: "long", opaque: null } })).mockResolvedValueOnce(response(JSON.parse(`{"action":"replace","replacements":{"f0":{"short":"ok","opaque":{"${key}":true}}}}`)));
    await expect(run(schema, { fields: ["group"] })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect(statuses()).toEqual(["failed", "failed"]); expect(fixture.request).toHaveBeenCalledTimes(2);
  });
});

function paymentSchema(trusted = true) {
  return z.object({ fixed: z.string(), paymentRefs: z.array(z.enum(["q0", "q1", "q2"])).superRefine((refs, ctx) => refs.forEach((ref, index) => {
    if (ref === "q1") ctx.addIssue({ code: "custom", path: [index], message: "Not selected factual evidence", params: trusted ? researchBindingIssueParams({ rule: "PAYMENT_SELECTED_FACTUAL", scope: {}, reference: ref, allowedRefs: ["q0", "q2"] }, { hypothesisRefs: new Set(), marketRefs: new Set(), gapRefs: new Set(), quoteRefs: new Set(["q0", "q1", "q2"]) }) : { rule: "PAYMENT_SELECTED_FACTUAL" } });
  })) });
}
describe("trusted citation binding and valid-array preservation", () => {
  it("permits only explicitly allowlisted trusted binding failures", async () => {
    fixture.request.mockResolvedValueOnce(response({ fixed: "unchanged", paymentRefs: ["q0", "q1", "q2"] })).mockResolvedValueOnce(response({ action: "replace", replacements: { f0: ["q0", "q2"] } }));
    const result = await run(paymentSchema(), { fields: ["paymentRefs"], allowedCustomBindingRules: ["PAYMENT_SELECTED_FACTUAL"], customOnlyFields: ["paymentRefs"], preserveValidArrayValues: ["paymentRefs"] });
    expect(result.data).toEqual({ fixed: "unchanged", paymentRefs: ["q0", "q2"] }); expect(result.repairMode).toBe("registered_fields");
  });
  it.each([["q999"], [null], "q1", ["q1", "q999"]])("does not locally repair ordinary shape/enum issues in a custom-only field %#", async paymentRefs => {
    fixture.request.mockResolvedValueOnce(response({ fixed: "same", paymentRefs })).mockResolvedValueOnce(response({ fixed: "same", paymentRefs: ["q0"] }));
    await run(paymentSchema(), { fields: ["paymentRefs"], allowedCustomBindingRules: ["PAYMENT_SELECTED_FACTUAL"], customOnlyFields: ["paymentRefs"], preserveValidArrayValues: ["paymentRefs"] });
    expect(sent()).not.toHaveProperty("mode");
  });
  it.each([true, false])("does not infer a custom rule without trusted allowlist (%s)", async trusted => {
    const fixed = { fixed: "unchanged", paymentRefs: ["q0"] };
    fixture.request.mockResolvedValueOnce(response({ ...fixed, paymentRefs: ["q1"] })).mockResolvedValueOnce(response(fixed));
    await run(paymentSchema(trusted), { fields: ["paymentRefs"], allowedCustomBindingRules: trusted ? [] : ["PAYMENT_SELECTED_FACTUAL"] });
    expect(sent()).not.toHaveProperty("mode");
  });
  it.each([[], ["q2", "q0"], ["q0"]])("rejects deletion/reordering of valid payment values %#", async replacement => {
    fixture.request.mockResolvedValueOnce(response({ fixed: "same", paymentRefs: ["q0", "q1", "q2"] })).mockResolvedValueOnce(response({ action: "replace", replacements: { f0: replacement } }));
    await expect(run(paymentSchema(), { fields: ["paymentRefs"], allowedCustomBindingRules: ["PAYMENT_SELECTED_FACTUAL"], preserveValidArrayValues: ["paymentRefs"] })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect(statuses()).toEqual(["failed", "failed"]);
  });
  it("retains valid duplicate count in an ordered-subsequence value policy", async () => {
    fixture.request.mockResolvedValueOnce(response({ fixed: "same", paymentRefs: ["q0", "q1", "q0"] })).mockResolvedValueOnce(response({ action: "replace", replacements: { f0: ["q0"] } }));
    await expect(run(paymentSchema(), { fields: ["paymentRefs"], allowedCustomBindingRules: ["PAYMENT_SELECTED_FACTUAL"], preserveValidArrayValues: ["paymentRefs"] })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });
  it.each([
    { original: ["q0", "q1", "q2"], replacement: ["q0", "q0", "q2", "q2"] },
    { original: ["q1"], replacement: ["q0", "q2"] },
  ])("does not amplify payment references beyond failed replacement slots %#", async ({ original, replacement }) => {
    fixture.request.mockResolvedValueOnce(response({ fixed: "same", paymentRefs: original })).mockResolvedValueOnce(response({ action: "replace", replacements: { f0: replacement } }));
    await expect(run(paymentSchema(), { fields: ["paymentRefs"], allowedCustomBindingRules: ["PAYMENT_SELECTED_FACTUAL"], customOnlyFields: ["paymentRefs"], preserveValidArrayValues: ["paymentRefs"] })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect(statuses()).toEqual(["failed", "failed"]); expect(fixture.request).toHaveBeenCalledTimes(2);
  });
  const actions = z.object({ nextActions: z.array(z.string().trim().max(3)), fixed: z.literal("same") });
  it("changes only invalid action indices without truncating or rewriting valid ones", async () => {
    fixture.request.mockResolvedValueOnce(response({ fixed: "same", nextActions: [" a ", "long", "c"] })).mockResolvedValueOnce(response({ action: "replace", replacements: { f0: [" a ", "b", "c"] } }));
    const result = await run(actions, { fields: ["nextActions"], preserveValidArrayItems: ["nextActions"] });
    expect(result.data.nextActions).toEqual(["a", "b", "c"]); // Original schema trim, not repair rewriting.
    expect(sent().protectedArrayItems).toEqual([{ field: "nextActions", mode: "items", failedIndices: [1], length: 3 }]);
  });
  it.each([[], ["a", "b"], ["c", "b", "a"], ["new", "b", "c"]])("rejects dropping or changing valid action entries %#", async replacement => {
    fixture.request.mockResolvedValueOnce(response({ fixed: "same", nextActions: ["a", "long", "c"] })).mockResolvedValueOnce(response({ action: "replace", replacements: { f0: replacement } }));
    await expect(run(actions, { fields: ["nextActions"], preserveValidArrayItems: ["nextActions"] })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });
  it.each([{ first: "not array" }, "not array"])("does not target a protected non-array field %#", async draft => {
    fixture.request.mockResolvedValueOnce(response({ fixed: "same", nextActions: draft })).mockResolvedValueOnce(response({ fixed: "same", nextActions: ["ok"] }));
    await run(actions, { fields: ["nextActions"], preserveValidArrayItems: ["nextActions"] }); expect(sent()).not.toHaveProperty("mode");
  });
  it("does not target protected array count errors without erroneous item indices", async () => {
    const schema = z.object({ nextActions: z.array(z.string()).max(1) });
    fixture.request.mockResolvedValueOnce(response({ nextActions: ["a", "b"] })).mockResolvedValueOnce(response({ nextActions: ["a"] }));
    await run(schema, { fields: ["nextActions"], preserveValidArrayItems: ["nextActions"] }); expect(sent()).not.toHaveProperty("mode");
  });
});

describe("unambiguous JSON repair envelopes", () => {
  it.each([
    '{"action":"replace","action":"replace","replacements":{"f0":"ok"}}',
    '{"action":"replace","replacements":{"f0":"bad","f0":"ok"}}',
    '{"action":"replace","replacements":{"f0":"bad","f\\u0030":"ok"}}',
  ])("rejects duplicate envelope or escaped alias keys %#", async patch => {
    fixture.request.mockResolvedValueOnce(response({ ...good, short: "long" })).mockResolvedValueOnce(response(patch));
    await expect(run(base, { fields: ["short"] })).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" }); expect(statuses()).toEqual(["failed", "failed"]);
  });
  it("does not register an ambiguous first draft", async () => {
    fixture.request.mockResolvedValueOnce(response('{"stable":"same","short":"bad","short":"long","other":"ok"}')).mockResolvedValueOnce(response(good));
    await run(base, { fields: ["short"] }); expect(sent()).not.toHaveProperty("mode"); expect(sent().validation.failureKind).toBe("json_parse");
  });
  it.each([
    { text: '{"a":{"key":1},"b":{"key":2}}', duplicate: false },
    { text: JSON.stringify({ a: 'string with "a":1, braces {}', b: 2 }), duplicate: false },
    { text: '{"a":[{"key":1,"key":2}]}', duplicate: true },
    { text: '{"a":{"x\\u0079":1,"xy":2}}', duplicate: true },
  ])("scans nested keys without confusing quoted data %#", ({ text, duplicate }) => {
    expect(() => JSON.parse(text)).not.toThrow();
    expect(hasDuplicateJsonKeys(text)).toBe(duplicate);
  });
});
