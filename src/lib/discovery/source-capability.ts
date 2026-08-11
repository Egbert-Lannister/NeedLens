/**
 * Single source of truth for trial-facing source capability.
 * Keep aligned with docs/IMPROVEMENT_PLAN_v1.md Phase B1.
 */

export type SourceCapabilityTier = "recommended" | "needs_config" | "paste_only";

export type SourceCapability = {
  id: string;
  tier: SourceCapabilityTier;
  /** i18n key under discovery.capability.* */
  noteKey: string;
};

export const SOURCE_CAPABILITIES: SourceCapability[] = [
  { id: "github", tier: "recommended", noteKey: "github" },
  { id: "stackoverflow", tier: "recommended", noteKey: "stackoverflow" },
  { id: "appstore", tier: "recommended", noteKey: "appstore" },
  { id: "hackernews", tier: "recommended", noteKey: "hackernews" },
  { id: "producthunt", tier: "needs_config", noteKey: "producthunt" },
  { id: "zhihu", tier: "needs_config", noteKey: "zhihu" },
  { id: "googleplay", tier: "needs_config", noteKey: "googleplay" },
  { id: "chromestore", tier: "needs_config", noteKey: "chromestore" },
  { id: "indiehackers", tier: "needs_config", noteKey: "indiehackers" },
  { id: "reddit", tier: "paste_only", noteKey: "reddit" },
  { id: "linkedin", tier: "paste_only", noteKey: "linkedin" },
  { id: "g2", tier: "paste_only", noteKey: "g2" },
  { id: "capterra", tier: "paste_only", noteKey: "capterra" },
  { id: "xiaohongshu", tier: "paste_only", noteKey: "xiaohongshu" },
  { id: "twitter", tier: "paste_only", noteKey: "twitter" },
];

export function capabilitiesByTier(tier: SourceCapabilityTier) {
  return SOURCE_CAPABILITIES.filter((s) => s.tier === tier);
}
