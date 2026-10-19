import { createHash } from "node:crypto";
import { htmlToMarkdown } from "@/lib/discovery/html-extract";
import { contentLanguage } from "../connectors/language";
import { ConnectorError, safeFetch, responseText } from "../connectors/transport";
import type { ConnectorContext, EvidenceInput } from "../types";
import type { DeepCheckpoint, DeepCoverage, DeepInput, DeepCollectionResult } from "./types";

export type Json = Record<string, unknown>;
export const obj = (v: unknown): Json => v && typeof v === "object" && !Array.isArray(v) ? v as Json : {};
export const arr = (v: unknown): Json[] => Array.isArray(v) ? v.map(obj) : [];
export const str = (v: unknown) => typeof v === "string" ? v : "";
export const text = (v: unknown) => htmlToMarkdown(str(v));
export const date = (v: unknown) => typeof v === "number" && v > 0 ? new Date(v * 1000).toISOString() : str(v) || undefined;
export const id = (v: unknown) => typeof v === "string" || typeof v === "number" ? String(v) : "";
export const ids = (v: unknown) => Array.isArray(v) ? v.map(id).filter(Boolean) : [];
export const UNKNOWN: DeepCoverage = { body: "unknown", replies: "unknown", scope: "Not yet collected" };
export function binding(source: string, input: DeepInput, owner: string) {
  return createHash("sha256").update(JSON.stringify([source, owner, input.kind, input.url, input.query, input.urls, input.language, input.region])).digest("hex");
}
export function checkpoint(source: string, input: DeepInput, owner: string, raw?: unknown): DeepCheckpoint {
  const bound = binding(source, input, owner);
  if (raw === undefined || raw === null) return { v: 1, binding: bound, phase: input.kind === "replies" ? "replies" : "body", page: 1 };
  const value = obj(raw);
  if (value.v !== 1 || value.binding !== bound || typeof value.phase !== "string" || JSON.stringify(value).length > 1_000_000) throw new ConnectorError("access_denied", "Invalid or mismatched collection checkpoint");
  if (value.page !== undefined && (!Number.isSafeInteger(value.page) || Number(value.page) < 1)) throw new ConnectorError("failed", "Invalid page checkpoint");
  return value as DeepCheckpoint;
}
export function evidence(source: string, input: DeepInput, body: string, extra: Partial<EvidenceInput> = {}): EvidenceInput {
  const lang = contentLanguage(body, input.language);
  return { sourceId: source, url: input.url || "", canonicalUrl: input.url, text: body, kind: "discussion", retrievedAt: new Date().toISOString(), language: lang.language, market: input.region, method: "public_native_api", completeness: "full", ...extra, metadata: { languageVerified: lang.verified, languageDetection: lang.method, marketVerified: false, ...extra.metadata } };
}
export function collected(items: EvidenceInput[], coverage: DeepCoverage, continuation?: DeepCheckpoint, warnings: string[] = []): DeepCollectionResult {
  const useful = items.filter(item => item.text.trim());
  return { status: useful.length ? continuation || coverage.replies === "partial" || coverage.body === "partial" ? "partial" : "available" : "empty", evidence: useful, coverage, continuation, warnings };
}
export async function pageJson(url: string, context: ConnectorContext, headers?: Record<string, string>) {
  const response = await safeFetch(url, context, headers ? { headers } : {});
  const link = response.headers.get("link") || "";
  const data: unknown = JSON.parse(await responseText(response));
  return { data, next: link.match(/<([^>]+)>;\s*rel="next"/)?.[1] };
}
export function scopedNext(next: string | undefined, allowed: (url: URL) => boolean): string | undefined {
  if (!next) return undefined;
  const parsed = new URL(next);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || !allowed(parsed)) throw new ConnectorError("access_denied", "Pagination link left its registered source scope");
  return parsed.href;
}
