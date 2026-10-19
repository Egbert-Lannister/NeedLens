import { createHash } from "node:crypto";
import type { EvidenceInput } from "../types";

export class MemoryError extends Error {
  constructor(message: string, public status = 400, public code = "MEMORY_INVALID_INPUT") { super(message); }
}

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
export function memoryTokens(text: string): string[] {
  const normalized = text.normalize("NFKC").toLowerCase();
  const words = normalized.match(/[a-z0-9_]+|[\p{Script=Han}]+/gu) || [];
  const tokens: string[] = [];
  for (const word of words) {
    if (/\p{Script=Han}/u.test(word)) {
      const chars = [...word];
      if (chars.length === 1) tokens.push(word);
      for (let i = 0; i < chars.length - 1; i++) tokens.push(chars[i] + chars[i + 1]);
    } else if (word.length > 1) tokens.push(word);
  }
  return [...new Set(tokens)];
}
export function memorySearchExpression(query: string) {
  return memoryTokens(query).slice(0, 32).map(word => `"${word.replace(/"/g, '""')}"`).join(" OR ");
}

export function evidenceVisibility(evidence: EvidenceInput): "public" | "private" {
  // A user assertion is not permission to publish private imports to a group.
  if (["manual", "survey"].includes(evidence.kind) || evidence.sourceId === "manual" || evidence.metadata?.private === true || evidence.metadata?.visibility === "private") return "private";
  try {
    const url = new URL(evidence.canonicalUrl || evidence.url);
    return ["http:", "https:"].includes(url.protocol) && !evidence.metadata?.requiresPrivateAuthorization ? "public" : "private";
  } catch { return "private"; }
}
export function evidenceIdentity(projectId: string, evidence: EvidenceInput) {
  let url = evidence.canonicalUrl || evidence.url;
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    for (const key of [...parsed.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$)/i.test(key)) parsed.searchParams.delete(key);
    url = parsed.toString();
  } catch { /* Private imported identifiers need not be URLs. */ }
  return sha256(`${projectId}\n${evidence.sourceId}\n${evidence.externalId || url}\n${evidence.kind}`);
}
export function evidenceContentHash(evidence: EvidenceInput) {
  // Collection timestamps, counters and model annotations do not invent content changes.
  return sha256(JSON.stringify({ text: evidence.text, title: evidence.title, author: evidence.author, parentId: evidence.parentId,
    publishedAt: evidence.publishedAt, translation: evidence.translation, deleted: evidence.metadata?.deleted === true }));
}
export function freshnessLimitations(evidence: EvidenceInput, now = new Date()) {
  const time = Date.parse(evidence.publishedAt || evidence.retrievedAt);
  const days = Number.isFinite(time) ? Math.max(0, (now.getTime() - time) / 86_400_000) : null;
  return ["Reused source material; prior project conclusions are not evidence for this question.",
    "Current availability and publication authorization are not re-proven by the stored copy.",
    ...(days === null ? ["Source date is unknown."] : days > 180 ? [`Material is approximately ${Math.floor(days)} days old; current applicability needs confirmation.`] : []),
    ...(evidence.completeness !== "full" ? ["Original collection was incomplete; missing context remains unknown."] : [])];
}
