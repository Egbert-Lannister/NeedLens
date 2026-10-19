/**
 * Factual-role permission, not a semantic verdict. The caller must additionally
 * verify the exact quote, proposition, source actor/modality and role. In
 * particular, a supplier's attributed capability claim is not observed use,
 * effectiveness, demand or payment.
 *
 * Keep the legacy policy immutable: stored reviews are interpreted under the
 * policy that produced them, never silently promoted by a new implementation.
 */
export const LEGACY_AUDIENCE_ROLE_POLICY = "target-audience-v1" as const;
export const PROPOSITION_AUDIENCE_ROLE_POLICY = "proposition-audience-v2" as const;
export type AudienceRolePolicy = typeof LEGACY_AUDIENCE_ROLE_POLICY | typeof PROPOSITION_AUDIENCE_ROLE_POLICY;
export type AudienceFit = "match" | "mismatch" | "uncertain" | "not_required";

export function audienceAllowsFactualRole(input: {
  policy: AudienceRolePolicy;
  audienceFit: AudienceFit;
  /** Read from the current authorized plan; never from a model response. */
  requiresDirectFeedback: boolean;
}): boolean {
  if (typeof input.requiresDirectFeedback !== "boolean") return false;
  if (input.policy !== LEGACY_AUDIENCE_ROLE_POLICY && input.policy !== PROPOSITION_AUDIENCE_ROLE_POLICY) return false;
  if (input.audienceFit === "match") return true;
  return input.policy === PROPOSITION_AUDIENCE_ROLE_POLICY &&
    input.requiresDirectFeedback === false && input.audienceFit === "not_required";
}

/** Same proposition-level boundary for every new-policy reviewing phase. */
export const PROPOSITION_AUDIENCE_INSTRUCTION = `Audience permission is proposition-specific. A statement explicitly limited to supplier claims or other non-population background may use role=context and audienceFit=not_required even when the research hypothesis requires direct user feedback; this background never supports or opposes that behavioral hypothesis. For factual role=support/oppose, audienceFit=not_required is allowed ONLY when the registered hypothesis.requiresDirectFeedback is false AND the complete proposition does not assert target-user pain, recurring use, behavior, adoption, migration, outcomes or payment. An explicitly attributed supplier claim may then directly support or contradict a question about what that supplier claims; it remains a supplier assertion, not verified capability, actual performance or customer behavior. This exception is not inferred from source type, missing audience metadata, or a model-proposed change to the plan. When the statement itself asserts observed target users, absent identification is uncertain, not not_required or mismatch. Affirmative incompatibility is mismatch. Independently retain exact-quote grounding, actor, role, market, modality and time qualifiers; silence is not opposition and public expression is not verified payment.`;
