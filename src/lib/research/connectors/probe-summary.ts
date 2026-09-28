import type { ConnectorResult, EvidenceInput, SourceAvailability, SourceDefinition } from "../types";

const replyKinds = new Set(["stackoverflow_answer", "reddit_comment", "hackernews_comment", "producthunt_comment", "zhihu_answer", "appstore_review", "googleplay_review"]);

/** A discussion body is not proof that the connector retrieved any replies. */
export function isVerifiedReply(item: EvidenceInput): boolean {
  return item.kind === "review" || (item.kind === "discussion" && (Boolean(item.parentId) || replyKinds.has(String(item.metadata?.adapterKind))));
}

export function summarizeReplies(source: SourceDefinition, detail?: ConnectorResult) {
  const replyEvidenceCount = detail?.evidence?.filter(isVerifiedReply).length || 0;
  if (!detail) return { status: "not_attempted", replyEvidenceCount, verified: false } as const;
  if (replyEvidenceCount) return { status: "partial", replyEvidenceCount, verified: true } as const;
  if (source.replies === "unsupported") return { status: "unsupported", replyEvidenceCount, verified: false } as const;
  if (!["available", "partial", "empty"].includes(detail.status)) return { status: detail.status, replyEvidenceCount, verified: false };
  // Without explicit operation telemetry, an absent reply can be disabled,
  // blocked, empty, or unattempted. Do not promote any of those to a pass.
  return { status: "unverified", replyEvidenceCount, verified: false } as const;
}

export function connectorRepliesStatus(source: SourceDefinition, detail?: ConnectorResult): SourceAvailability {
  const summary = summarizeReplies(source, detail);
  return summary.status === "not_attempted" ? "unverified" : summary.status;
}

/** Share links sometimes contain session/signature tokens: do not persist them. */
export function probeSafeUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    for (const name of [...url.searchParams.keys()]) if (/token|key|secret|auth|sign|session|cookie/i.test(name)) url.searchParams.delete(name);
    url.username = ""; url.password = "";
    return url.href;
  } catch { return undefined; }
}
