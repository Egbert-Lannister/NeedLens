import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { EvidenceInput, EvidenceRecord } from "./types";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
export function canonicalEvidenceUrl(raw: string) {
  try {
    const url = new URL(raw);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
    url.searchParams.sort();
    return url.toString().replace(/\/$/, "");
  } catch { return raw.trim(); }
}

export function evidenceIdentity(input: EvidenceInput) {
  const text = input.text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  const contentHash = hash(text);
  const url = canonicalEvidenceUrl(input.canonicalUrl || input.url);
  let upstream = input.parentId || url || contentHash;
  try {
    const parsed = new URL(url);
    const reddit = parsed.pathname.match(/\/comments\/([^/]+)/);
    const github = parsed.hostname === "github.com" && parsed.pathname.split("/").filter(Boolean).slice(0, 2).join("/");
    const topic = parsed.pathname.match(/\/t\/(?:[^/]+\/)?(\d+)/);
    const video = parsed.searchParams.get("v") || (parsed.hostname === "youtu.be" ? parsed.pathname.slice(1) : "");
    // Canonical root wins over comment parent IDs so body+replies stay one upstream.
    if (github) upstream = `repo:${github}`;
    else if (reddit) upstream = `thread:${reddit[1]}`;
    else if (topic && ["v2ex", "discourse"].includes(input.sourceId)) upstream = `${parsed.hostname}/topic:${topic[1]}`;
    else if (input.sourceId === "hackernews") upstream = `thread:${parsed.searchParams.get("id") || input.parentId || url}`;
    else if (input.sourceId === "youtube" && video) upstream = `video:${video}`;
    else if (input.canonicalUrl) upstream = url;
  } catch { /* manual / survey identifiers are not HTTP URLs */ }
  return {
    contentHash,
    independentKey: `${input.sourceId}:${upstream}`,
    dedupeKey: hash(`${input.sourceId}|${input.externalId || url}|${input.kind}|${contentHash}`),
  };
}

export async function storeEvidence(tx: Prisma.TransactionClient, runId: string, revision: number, inputs: EvidenceInput[], hypothesisIds: string[]) {
  for (const input of inputs) {
    if (!input.text?.trim()) continue;
    const identity = evidenceIdentity(input);
    const key = { runId, revision, dedupeKey: identity.dedupeKey };
    const existing = await tx.researchEvidence.findUnique({ where: { runId_revision_dedupeKey: key } });
    const linked = new Set<string>(existing ? JSON.parse(existing.hypothesisIds) : []);
    hypothesisIds.forEach(id => linked.add(id));
    await tx.researchEvidence.upsert({
      where: { runId_revision_dedupeKey: key },
      create: { ...key, ...identity, sourceId: input.sourceId, kind: input.kind, url: input.url, data: JSON.stringify(input), hypothesisIds: JSON.stringify([...linked]) },
      update: { hypothesisIds: JSON.stringify([...linked]) },
    });
  }
}

export function readEvidence(rows: Array<{ id: string; data: string; contentHash: string; independentKey: string; hypothesisIds: string }>): EvidenceRecord[] {
  return rows.map(row => ({ ...JSON.parse(row.data) as EvidenceInput, id: row.id, contentHash: row.contentHash, independentKey: row.independentKey, hypothesisIds: JSON.parse(row.hypothesisIds) }));
}

export function effectiveEvidenceCount(evidence: EvidenceRecord[]) {
  return new Set(evidence.filter(e => e.kind !== "search_snippet" && e.text.trim()).map(e => e.contentHash)).size;
}
