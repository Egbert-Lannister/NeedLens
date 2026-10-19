/** Offline only: real frozen provider/SDK/controller, fake key and blocked HTTP transport. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { FROZEN_ROOT, FROZEN_SHA, owner, targetConfig, assertClientTarget, bindClientTransport, childEnvironment, inspectDatabase, assertRetained, verifyOriginal, sourceDigest, safeFailure, transportErrorMetadata, safeTransportEnvironment, safeHeaderMetadata } from "./continue-benchmark-v07.mjs";

describe("offline continuation boundaries", () => {
  const target = targetConfig("https://sytokens.cn/v1", "deepseek-v4-1-flash");
  it("requires the explicit approved endpoint and model", () => {
    for (const endpoint of [undefined, "https://api.deepseek.com", "https://api.openai.com/v1", "https://sytokens.cn/v1?key=foo"]) expect(() => targetConfig(endpoint, "model")).toThrow();
    expect(() => targetConfig(target.endpoint, undefined)).toThrow();
    expect(target.userSelectedModel).toBe(false);
  });
  it("overrides inherited model configuration and prices without exporting the root-only key name", () => {
    const env = childEnvironment({ N2C_CONTINUATION_API_KEY: "fake-placeholder", WEB_SEARCH_PROVIDER: "tavily", TAVILY_API_KEY: "fake", FIRECRAWL_API_KEY: "fake", GITHUB_TOKEN: "fake", STACKEXCHANGE_KEY: "fake", DEEPSEEK_API_KEY: "old", DEEPSEEK_MODEL: "old", RESEARCH_MODEL_PRICES_JSON: "old", DEBUG: "true", OPENAI_LOG: "debug" }, target);
    expect(env).toMatchObject({ AI_PROVIDER: "openai", OPENAI_BASE_URL: target.endpoint, OPENAI_MODEL: target.gatewayDeclaredModel, OPENAI_API_KEY: "fake-placeholder", RESEARCH_MODEL_PRICES_JSON: "{}" });
    expect(env.DEEPSEEK_API_KEY).toBeUndefined(); expect(env.DEEPSEEK_MODEL).toBeUndefined(); expect(env.N2C_CONTINUATION_API_KEY).toBeUndefined();
    expect(env.DEBUG).toBe("false"); expect(env.OPENAI_LOG).toBeUndefined();
  });
  it("persists only allowlisted error code/status, never SDK response material", () => {
    expect(safeFailure({ status: 402, message: "key raw response", headers: { Authorization: "secret" }, code: "raw secret" })).toEqual({ code: "CONTINUATION_FAILED", httpStatus: 402 });
  });
  it("transport diagnostics allowlist names/codes without retaining cause messages", () => {
    expect(transportErrorMetadata(Object.assign(new TypeError("do not save this secret"), { cause: { name: "Error", code: "ECONNREFUSED", message: "secret" } }))).toEqual([{ name: "TypeError", code: "unclassified" }, { name: "Error", code: "ECONNREFUSED" }]);
    expect(transportErrorMetadata({ name: "secret-name", code: "secret-code" })).toEqual([{ name: "unclassified", code: "unclassified" }]);
  });
  it("reports aggregate network children and fixed categories but never raw messages or proxy auth", () => {
    const error = new TypeError("fetch failed", { cause: new AggregateError([Object.assign(Error("private address"), { code: "ECONNREFUSED" }), Object.assign(Error("bad port private detail"), { name: "InvalidArgumentError", code: "UND_ERR_INVALID_ARG" })]) });
    expect(transportErrorMetadata(error)).toEqual([{ name: "TypeError", code: "unclassified" }, { name: "AggregateError", code: "unclassified" }, { name: "Error", code: "ECONNREFUSED" }, { name: "InvalidArgumentError", code: "UND_ERR_INVALID_ARG", category: "bad_port" }]);
    const env = safeTransportEnvironment({ HTTPS_PROXY: "http://fake:private@127.0.0.1:9/path?token=secret" });
    expect(env.proxies.HTTPS_PROXY).toEqual({ configured: true, host: "127.0.0.1" }); expect(JSON.stringify(env)).not.toContain("private");
  });
  it("names only standard offending headers, never values or unknown header names", () => {
    expect(transportErrorMetadata(Object.assign(Error("invalid authorization header"), { name: "InvalidArgumentError", code: "UND_ERR_INVALID_ARG" }))).toEqual([{ name: "InvalidArgumentError", code: "UND_ERR_INVALID_ARG", category: "invalid_header", headerName: "authorization" }]);
    expect(transportErrorMetadata(Error("invalid private-secret-name header"))[0].headerName).toBe("unclassified");
    expect(transportErrorMetadata(Error("invalid headersTimeout"))[0].category).toBe("invalid_headers_timeout");
    expect(transportErrorMetadata(Error("invalid header key"))[0].category).toBe("invalid_header_key");
    const metadata = safeHeaderMetadata({ authorization: "Bearer fake-sensitive-value", "x-private-secret-name": "secret" });
    expect(metadata).toEqual({ standard: [{ name: "authorization", invalidControl: false, nonLatin1: false }], unknownHeaderCount: 1 });
    expect(JSON.stringify(metadata)).not.toContain("fake-sensitive-value"); expect(JSON.stringify(metadata)).not.toContain("x-private-secret-name");
  });
});

describe("actual frozen runtime against a disposable checkpoint copy", () => {
  const target = targetConfig("https://sytokens.cn/v1", "deepseek-v4-1-flash");
  let directory: string, database: string, db: PrismaClient, provider: typeof import("../src/lib/ai/provider"), model: typeof import("../src/lib/research/model");
  let priorPrisma: PrismaClient | undefined, original: Awaited<ReturnType<typeof verifyOriginal>>;
  const previousEnv = { ...process.env }, originalFetch = globalThis.fetch;
  const blockedFetch = vi.fn(async () => { throw Error("OFFLINE_HTTP_FORBIDDEN"); });
  let selectedTransport: typeof globalThis.fetch = blockedFetch;
  const diagnostics: object[] = [];
  beforeAll(async () => {
    expect(await sourceDigest(FROZEN_ROOT)).toBe(FROZEN_SHA);
    original = await verifyOriginal("sparse");
    directory = await mkdtemp(path.join(os.tmpdir(), "need2code-continuation-offline-"));
    database = path.join(directory, "research.db"); await copyFile(original.source, database);
    process.env.AI_PROVIDER = "openai"; process.env.OPENAI_BASE_URL = target.endpoint; process.env.OPENAI_MODEL = target.gatewayDeclaredModel; process.env.OPENAI_API_KEY = "fake-offline-key-not-a-credential";
    process.env.RESEARCH_MODEL_PRICES_JSON = "{}"; delete process.env.DEEPSEEK_API_KEY;
    process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
    globalThis.fetch = blockedFetch;
    const module = await vi.importActual<{ PrismaClient: new (options: { datasourceUrl: string }) => PrismaClient }>(path.join(FROZEN_ROOT, "node_modules/@prisma/client/default.js"));
    db = new module.PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
    const globalState = globalThis as unknown as { prisma?: PrismaClient }; priorPrisma = globalState.prisma; globalState.prisma = db;
    provider = await vi.importActual<typeof provider>(path.join(FROZEN_ROOT, "src/lib/ai/provider.ts"));
    vi.doMock(path.join(FROZEN_ROOT, "src/lib/ai/provider.ts"), () => ({ ...provider, getAiClient: async (userId?: string) => bindClientTransport(await provider.getAiClient(userId), target, (...args: Parameters<typeof fetch>) => selectedTransport(...args), () => {}, [], (event: object) => { diagnostics.push(event); }) }));
    model = await vi.importActual<typeof model>(path.join(FROZEN_ROOT, "src/lib/research/model.ts"));
  });
  it("actual SDK chat request uses bound fetch with redirect rejection and sanitizes HTTP 402", async () => {
    let observedStatus: number | undefined;
    const transport = vi.fn(async () => new Response(JSON.stringify({ error: { message: "secret-body-must-not-survive" } }), { status: 402, headers: { "x-secret": "secret-header" } }));
    const config = bindClientTransport(await provider.getAiClient(owner), target, transport, (status: number) => { observedStatus = status; });
    await expect(config.client!.chat.completions.create({ model: target.gatewayDeclaredModel, messages: [{ role: "user", content: "offline" }] })).rejects.toMatchObject({ status: 402, message: expect.not.stringContaining("secret-body") });
    expect(transport).toHaveBeenCalledOnce(); expect(transport.mock.calls[0][1].redirect).toBe("error"); expect(observedStatus).toBe(402);
  });
  it("actual SDK POST works with external Undici dispatcher and sends identical body with one computed length", async () => {
    // Full controller imports source connectors/undici before any real worker request.
    await vi.importActual(path.join(FROZEN_ROOT, "src/lib/research/v3/controller.ts"));
    const externalUndici = createRequire(path.join(FROZEN_ROOT, "package.json"))("undici");
    externalUndici.setGlobalDispatcher(new externalUndici.Agent());
    let received = 0, lengthHeaderCount = 0, receivedLength = 0, expectedBody = "";
    const receivedChunks: Buffer[] = [];
    const server = createServer((request, response) => {
      lengthHeaderCount = request.rawHeaders.filter((header, index) => index % 2 === 0 && header.toLowerCase() === "content-length").length;
      receivedLength = Number(request.headers["content-length"]);
      request.on("data", chunk => { received += chunk.length; receivedChunks.push(chunk); });
      request.on("end", () => { response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify({ id: "local-offline", choices: [{ index: 0, message: { role: "assistant", content: "{}" }, finish_reason: "stop" }] })); });
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    const native = originalFetch;
    let requestValidated = false;
    const transport: typeof fetch = async (input, init) => {
      new Request(input, init); requestValidated = true;
      expectedBody = String(init!.body); expect(new Headers(init!.headers).get("content-length")).toBeNull();
      return native(`http://127.0.0.1:${address.port}/local-offline`, init);
    };
    try {
      const config = bindClientTransport(await provider.getAiClient(owner), target, transport);
      const result = await config.client!.chat.completions.create({ model: target.gatewayDeclaredModel, messages: [{ role: "user", content: "离线请求参数兼容验证".repeat(5000) }] }, { maxRetries: 0 });
      expect(result.id).toBe("local-offline"); expect(requestValidated).toBe(true); expect(received).toBeGreaterThan(100_000);
      expect(received).toBe(Buffer.byteLength(expectedBody)); expect(Buffer.concat(receivedChunks).equals(Buffer.from(expectedBody))).toBe(true);
      expect(lengthHeaderCount).toBe(1); expect(receivedLength).toBe(received);
    } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  });
  it("refuses a known source secret in the actual model payload before transport", async () => {
    const transport = vi.fn(async () => { throw Error("must not send"); });
    const config = bindClientTransport(await provider.getAiClient(owner), target, transport, () => {}, ["fake-source-token-sensitive"]);
    await expect(config.client!.chat.completions.create({ model: target.gatewayDeclaredModel, messages: [{ role: "user", content: "source error fake-source-token-sensitive" }] }, { maxRetries: 0 })).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
  });
  afterAll(async () => {
    await db?.$disconnect(); (globalThis as unknown as { prisma?: PrismaClient }).prisma = priorPrisma;
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in previousEnv)) delete process.env[key];
    Object.assign(process.env, previousEnv);
    if (directory) await rm(directory, { recursive: true, force: true });
    await verifyOriginal("sparse");
  });
  it("actual provider plus installed frozen SDK selects exact URL/model without HTTP or stored credentials", async () => {
    const config = await provider.getAiClient(owner);
    expect(config.client?.baseURL).toBe("https://sytokens.cn/v1");
    expect(config.model).toBe("deepseek-v4-1-flash");
    expect(() => assertClientTarget(config, target)).not.toThrow(); expect(blockedFetch).not.toHaveBeenCalled();
    for (const changed of [{ ...config, model: "other" }, { ...config, provider: "deepseek" }, { ...config, client: { baseURL: "https://api.deepseek.com" } }]) expect(() => assertClientTarget(changed, target)).toThrow();
  });
  it("actual resume empty body preserves stage, failed source tasks, claims, reviews, evidence and usage", async () => {
    const before = inspectDatabase(database);
    const controller = await vi.importActual<typeof import("../src/lib/research/v3/controller")>(path.join(FROZEN_ROOT, "src/lib/research/v3/controller.ts"));
    const run = await controller.controlResearch(before.run.id, "resume", {});
    expect(run.status).toBe("running"); expect(run.current_stage).toBe("analyzing");
    assertRetained(before, inspectDatabase(database), true); expect(blockedFetch).not.toHaveBeenCalled();
    const corrupted = structuredClone(inspectDatabase(database)); corrupted.hashes.ResearchTask[0].hash = "changed";
    expect(() => assertRetained(before, corrupted, true)).toThrow();
  });
  it("actual saved sparse advance reaches bound SDK transport with full prompt and retains a sanitized fake 402", async () => {
    const controller = await vi.importActual<typeof import("../src/lib/research/v3/controller")>(path.join(FROZEN_ROOT, "src/lib/research/v3/controller.ts"));
    diagnostics.length = 0;
    let bytesReceived = 0;
    const server = createServer((request, response) => {
      request.on("data", chunk => { bytesReceived += chunk.length; });
      request.on("end", () => { response.writeHead(402, { "content-type": "application/json" }); response.end(JSON.stringify({ error: { message: "fake-private-response" } })); });
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    const transport = vi.fn(async (input, init) => {
      new Request(input, init);
      return originalFetch(`http://127.0.0.1:${address.port}/full-controller-offline`, init);
    });
    selectedTransport = transport;
    try {
      const current = inspectDatabase(database);
      const run = await model.withResearchModelGuard(async () => assertClientTarget(await provider.getAiClient(owner), target), () => controller.advanceResearchRun(current.run.id));
      expect(run.status).toBe("failed"); expect(run.error).not.toContain("fake-private-response");
      expect(transport).toHaveBeenCalledOnce();
      expect(bytesReceived).toBeGreaterThan(20_000);
      expect(diagnostics).toEqual([expect.objectContaining({ phase: "entry" }), expect.objectContaining({ phase: "validated" }), { phase: "response", httpStatus: 402 }]);
      assertRetained(current, inspectDatabase(database));
    } finally { selectedTransport = blockedFetch; await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  });
  it("rechecks actual provider before structured repair and rejects changed endpoint before second transport", async () => {
    const { z } = await vi.importActual<typeof import("zod")>(path.join(FROZEN_ROOT, "node_modules/zod/index.js"));
    let guards = 0;
    const transport = vi.fn(async () => {
      process.env.OPENAI_BASE_URL = "https://api.deepseek.com";
      return new Response(JSON.stringify({ id: "offline", choices: [{ index: 0, message: { role: "assistant", content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }), { headers: { "content-type": "application/json" } });
    });
    selectedTransport = transport;
    try {
      await expect(model.withResearchModelGuard(async () => { guards++; assertClientTarget(await provider.getAiClient(owner), target); }, () => model.researchJson(owner, "offline_contract_test", "offline test", {}, z.object({ required: z.string() })))).rejects.toThrow("CONTINUATION_PROVIDER_GUARD_REJECTED");
      expect(guards).toBe(2); expect(transport).toHaveBeenCalledTimes(1);
    } finally { process.env.OPENAI_BASE_URL = target.endpoint; selectedTransport = blockedFetch; }
  });
});
