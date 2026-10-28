import { z } from "zod";
import type { ExtractedDocument } from "./document-extraction";

export function pythonExtractionConfig() {
  const token = process.env.DOCUMENT_EXTRACT_TOKEN?.trim() ?? "";
  const base = new URL(process.env.DOCUMENT_EXTRACT_URL || "http://127.0.0.1:8767");
  if (base.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(base.hostname) || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
    throw new Error("DOCUMENT_EXTRACT_URL must be an HTTP loopback origin");
  }
  if (!/^[\x21-\x7e]{24,}$/.test(token)) throw new Error("DOCUMENT_EXTRACT_TOKEN must contain at least 24 non-whitespace ASCII characters");
  return { endpoint: new URL("/extract", base).href, token };
}

const responseSchema = z.object({ protocol: z.literal("document-extract-v1"), title: z.string(), content: z.string() }).strict();

export async function extractWithPython(html: string, signal?: AbortSignal): Promise<ExtractedDocument> {
  const { endpoint, token } = pythonExtractionConfig();
  if (Buffer.byteLength(html, "utf8") > 2_000_000) throw new Error("Python extraction HTML exceeds 2 MB");
  const body = JSON.stringify({ html });
  if (Buffer.byteLength(body, "utf8") > 4_000_000) throw new Error("Python extraction request exceeds 4 MB");
  const deadline = AbortSignal.timeout(15_000);
  const res = await fetch(endpoint, {
    method: "POST", redirect: "error",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body, signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`Python extraction failed (HTTP ${res.status})`);
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error("Python extraction returned no response");
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 4_000_000) throw new Error("Python extraction response exceeds 4 MB");
      chunks.push(next.value);
    }
  } finally { await reader.cancel(); reader.releaseLock(); }
  const parsed = responseSchema.safeParse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  if (!parsed.success) throw new Error("Python extraction returned an invalid protocol response");
  return { title: parsed.data.title, content: parsed.data.content };
}
