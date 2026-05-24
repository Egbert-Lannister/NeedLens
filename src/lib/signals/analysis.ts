import { parseJson } from "@/lib/utils";
import type { PublicCommentAnalysis, SignalStrength } from "./types";

export const EMPTY_PUBLIC_COMMENT_ANALYSIS: PublicCommentAnalysis = {
  pain_points: [],
  feature_requests: [],
  switching_signals: [],
  pricing_objections: [],
  mvp_opportunities: [],
  low_priority_noise: [],
  summary: "No reliable public comment analysis is available yet.",
  confidence: "low",
  next_steps: ["Import more relevant comments and run analysis again."],
};

export function safeParseAiJson<T>(raw: string, fallback: T): T {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const candidate = fenced ?? trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  const jsonText =
    firstBrace >= 0 && lastBrace > firstBrace
      ? candidate.slice(firstBrace, lastBrace + 1)
      : candidate;
  return parseJson<T>(jsonText, fallback);
}

export function normalizePublicCommentAnalysis(value: Partial<PublicCommentAnalysis>) {
  const confidence = ["low", "medium", "medium_high", "high"].includes(
    String(value.confidence)
  )
    ? (value.confidence as PublicCommentAnalysis["confidence"])
    : "low";

  return {
    ...EMPTY_PUBLIC_COMMENT_ANALYSIS,
    ...value,
    pain_points: Array.isArray(value.pain_points) ? value.pain_points : [],
    feature_requests: Array.isArray(value.feature_requests) ? value.feature_requests : [],
    switching_signals: Array.isArray(value.switching_signals) ? value.switching_signals : [],
    pricing_objections: Array.isArray(value.pricing_objections)
      ? value.pricing_objections
      : [],
    mvp_opportunities: Array.isArray(value.mvp_opportunities)
      ? value.mvp_opportunities
      : [],
    low_priority_noise: Array.isArray(value.low_priority_noise)
      ? value.low_priority_noise
      : [],
    summary: String(value.summary ?? EMPTY_PUBLIC_COMMENT_ANALYSIS.summary),
    confidence,
    next_steps: Array.isArray(value.next_steps) ? value.next_steps.map(String) : [],
  } satisfies PublicCommentAnalysis;
}

export function evidenceStrength(
  count: number,
  confidence?: string | null
): SignalStrength {
  if (confidence === "high" && count >= 50) return "high";
  if ((confidence === "high" || confidence === "medium_high") && count >= 20) {
    return "medium_high";
  }
  if (count >= 10 || confidence === "medium") return "medium";
  return "low";
}

export function pickEvidenceItems(analysis: PublicCommentAnalysis): string[] {
  const buckets = [
    ...analysis.pain_points,
    ...analysis.switching_signals,
    ...analysis.mvp_opportunities,
  ];
  return buckets
    .slice(0, 6)
    .map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        return String(
          record.theme ?? record.signal ?? record.opportunity ?? record.rationale ?? ""
        );
      }
      return "";
    })
    .filter(Boolean);
}
