import type { ConnectorResult, SourceStatus } from "../types";

export type DeepInput = { kind: "discover" | "extract" | "replies"; query?: string; url?: string; urls?: string[]; language: string; region?: string };
export type DeepCoverage = {
  body: "complete" | "partial" | "unavailable" | "unknown";
  replies: "none_confirmed" | "unavailable" | "partial" | "complete_for_requested_scope" | "unknown";
  scope: string; reason?: string;
};
export type SourceChange = { externalId: string; url?: string; updatedAt?: string; deleted?: boolean; observedAt: string };
export type DeepCollectionResult = ConnectorResult & { continuation?: unknown; coverage: DeepCoverage; changes?: SourceChange[] };
export type DeepSourceStatus = SourceStatus & {
  service?: "reachable" | "unavailable" | "not_required";
  session?: "authenticated" | "needs_login" | "unverified" | "not_required";
  qualification?: "verified" | "unverified" | "needs_configuration" | "not_required";
  target?: "unverified";
};
/** Stored server-side only. Never copy a model-supplied object into this field. */
export type DeepCheckpoint = { v: 1; binding: string; phase: string; page?: number; next?: string; ids?: string[]; seen?: string[]; count?: number; total?: number; rootId?: string; pending?: string[]; exhausted?: boolean };
