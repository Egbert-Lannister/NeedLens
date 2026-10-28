import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { readFileSync } from "node:fs";
import { extractWithPython, pythonExtractionConfig } from "./python-extract";

const nativeFetch = globalThis.fetch;
const token = "integration-test-only-extract-token";
let child: ChildProcess;
let base: string;
let logs = "";

beforeAll(async () => {
  const socket = createServer();
  await new Promise<void>(resolve => socket.listen(0, "127.0.0.1", resolve));
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  base = `http://127.0.0.1:${port}`;
  child = spawn("python", ["sidecars/document-extract/server.py"], { env: { ...process.env, DOCUMENT_EXTRACT_TOKEN: token, DOCUMENT_EXTRACT_PORT: String(port) }, stdio: ["ignore", "ignore", "pipe"] });
  child.stderr?.on("data", data => { logs += data.toString(); });
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`Extractor exited: ${logs}`);
    try {
      const response = await nativeFetch(`${base}/health`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(500) });
      if (response.ok) return;
    } catch { /* Wait only for this test's loopback service. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Extractor did not start: ${logs}`);
}, 20_000);

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
afterAll(async () => {
  if (child && child.exitCode === null) {
    const stopped = new Promise<void>(resolve => child.once("exit", () => resolve()));
    child.kill(); await stopped;
  }
});
function configure() {
  vi.stubEnv("DOCUMENT_EXTRACT_URL", base);
  vi.stubEnv("DOCUMENT_EXTRACT_TOKEN", token);
  vi.stubEnv("WEB_SCRAPE_PROVIDER", "python");
}

describe("Python extraction over real loopback HTTP", () => {
  it("processes every fixed real material through FastAPI", async () => {
    configure();
    const root = "docs/artifacts/extraction-corpus";
    const entries = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as Array<{ name: string }>;
    for (const entry of entries) {
      const result = await extractWithPython(readFileSync(`${root}/${entry.name}.html`, "utf8"));
      expect(result.title.length).toBeGreaterThan(0);
      expect(result.content.length).toBeGreaterThan(80);
    }
  });
  it("uses Python through the existing scrape dispatcher and reports its provider", async () => {
    configure();
    vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => String(input).startsWith(base) ? nativeFetch(input, init) : Promise.resolve(new Response(`<title>Integration</title><article>${"Research evidence. ".repeat(15)}</article>`, { headers: { "Content-Type": "text/html" } })));
    const { scrapeUrl } = await import("./web-scrape-provider");
    const result = await scrapeUrl("https://example.com/article");
    expect(result.provider).toBe("python");
    expect(result.title).toBe("Integration");
  });
  it("rejects authentication errors and cancellation without fallback", async () => {
    configure(); vi.stubEnv("DOCUMENT_EXTRACT_TOKEN", "wrong-token-still-long-enough");
    await expect(extractWithPython("x")).rejects.toThrow("401");
    configure();
    await expect(extractWithPython("x", AbortSignal.abort())).rejects.toThrow();
    await expect(extractWithPython("x".repeat(2_000_001))).rejects.toThrow("2 MB");
  });
  it("uses FastAPI in research public-page extraction and preserves method provenance", async () => {
    configure();
    vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => String(input).startsWith(base) ? nativeFetch(input, init) : Promise.resolve(new Response(`<title>Research</title><article>${"Research evidence from a public page. ".repeat(10)}</article>`)));
    const { extractSource } = await import("@/lib/research/connectors");
    const input = { url: "https://93.184.216.34/article", language: "en" };
    const result = await extractSource("web", input, { userId: "integration-test" });
    expect(result.status).toBe("partial");
    expect(result.evidence?.[0].method).toBe("public_html:python:document-extract-v1");
    vi.stubEnv("DOCUMENT_EXTRACT_TOKEN", "wrong-token-still-long-enough");
    const failed = await extractSource("web", input, { userId: "integration-test" });
    expect(failed.status).toBe("needs_configuration");
    expect(failed.evidence ?? []).toHaveLength(0);
  });
  it("rejects remote endpoints, redirect responses, and invalid response schemas", async () => {
    configure(); vi.stubEnv("DOCUMENT_EXTRACT_URL", "http://example.com");
    expect(pythonExtractionConfig).toThrow("loopback");
    configure();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ title: "missing protocol", content: "x" }))));
    await expect(extractWithPython("x")).rejects.toThrow("invalid protocol");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302 })));
    await expect(extractWithPython("x")).rejects.toThrow("302");
  });
});
