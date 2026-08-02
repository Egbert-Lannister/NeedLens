export const SIGNAL_SOURCE_TYPES = [
  "public_comment",
  "competitor_review",
  "community",
  "app_store",
  "google_play",
  "xiaohongshu",
  "zhihu",
  "g2",
  "capterra",
  "chromestore",
  "indiehackers",
  "twitter",
  "linkedin",
  "github",
  "reddit",
  "other",
] as const;

export type SignalSourceType = (typeof SIGNAL_SOURCE_TYPES)[number];

export type NormalizedComment = {
  content: string;
  author?: string | null;
  rating?: number | null;
  url?: string | null;
  publishedAt?: Date | null;
  metadata?: Record<string, unknown> | null;
};

export type PublicCommentAnalysis = {
  pain_points: unknown[];
  feature_requests: unknown[];
  switching_signals: unknown[];
  pricing_objections: unknown[];
  mvp_opportunities: unknown[];
  low_priority_noise: unknown[];
  summary: string;
  confidence: "low" | "medium" | "medium_high" | "high";
  next_steps: string[];
};

export type SignalStrength = "low" | "medium" | "medium_high" | "high";
