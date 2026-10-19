import type { EvidenceRecord } from "./types";

/** Bounded model/display disclosure. The legacy marketVerified flag permits
 * routing, not independent verification. Never expose the attestor audit. */
export function marketAttributionContext(metadata: EvidenceRecord["metadata"]) {
  const attribution = metadata?.marketAttribution;
  if (attribution !== "user_attested" && attribution !== "unknown") return {};
  return { marketAttribution: attribution, marketIndependentlyVerified: false as const };
}
