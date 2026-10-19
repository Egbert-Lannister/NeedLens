import { createHash } from "node:crypto";
import { z } from "zod";
import { ResearchModelError } from "../model";
import type { QuoteFidelityReviewScope, ResearchClaim } from "./types";
import type { SemanticReviewUnit } from "./semantic-review";

/** A failed check is terminal work for this revision, never evidence permission.
 * Absence of this server-owned policy preserves the old fail-the-run behavior. */
export const ISOLATED_REVIEW_FAILURE_POLICY = "isolated-check-failures-v1" as const;
export type ReviewFailurePolicy = typeof ISOLATED_REVIEW_FAILURE_POLICY;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const scopeSchema = z.object({ runId: z.string().min(1).max(256), revision: z.number().int().positive() }).strict();
const pathPart = z.union([z.number().int().nonnegative().max(100_000), z.enum([
  "reviews", "unitRef", "audienceFit", "grounding", "role", "groundedStatement", "reason", "limitations", "[key]",
])]);
const issueSchema = z.object({
  code: z.enum(["invalid_type", "invalid_literal", "custom", "invalid_union", "invalid_union_discriminator", "invalid_enum_value", "unrecognized_keys", "invalid_arguments", "invalid_return_type", "invalid_date", "invalid_string", "too_small", "too_big", "invalid_intersection_types", "not_multiple_of", "not_finite"]),
  path: z.array(pathPart).max(12),
  constraints: z.object({ maximum: z.number().finite().optional(), minimum: z.number().finite().optional(), expected: z.enum(["string", "number", "array", "object", "undefined", "null", "boolean", "enum"]).optional(), type: z.enum(["string", "number", "array", "object", "undefined", "null", "boolean", "enum"]).optional(), inclusive: z.boolean().optional(), exact: z.boolean().optional() }).strict().optional(),
}).strict();
export const reviewFailureAttemptSchemaFor = (additionalPaths:string[] = []) => z.object({
  finishReason: z.enum(["stop", "length"]), outputTokens: z.number().int().nonnegative(), outputCharacters: z.number().int().nonnegative(),
  failureKind: z.enum(["schema", "json_parse", "truncated"]), jsonFailure: z.enum(["duplicate_keys", "nesting_limit"]).optional(),
  issues: z.array(issueSchema.extend({path:z.array(z.union([pathPart,additionalPaths.length?z.enum(additionalPaths as [string,...string[]]):z.never()])).max(12)})).max(24).optional(), issueCount: z.number().int().nonnegative().optional(), issuesTruncated: z.boolean().optional(), responseSha256: digest,
}).strict().superRefine((value, ctx) => {
  if ((value.failureKind === "truncated") !== (value.finishReason === "length")) ctx.addIssue({ code: "custom", message: "Only definite malformed responses are terminal" });
});
const attemptSchema = reviewFailureAttemptSchemaFor();
export const semanticReviewFailureSchema = z.object({
  protocolVersion: z.literal(1), policyRevision: z.literal(ISOLATED_REVIEW_FAILURE_POLICY), status: z.literal("check_failed"), ...scopeSchema.shape,
  claimId: z.string().min(1).max(256), citationIndex: z.number().int().nonnegative(), evidenceId: z.string().min(1).max(256), hypothesisId: z.string().min(1).max(256),
  fingerprint: digest, semanticFingerprint: digest, exactQuoteHash: digest,
  requestPayloadSha256: digest, batchFingerprint: digest, batchUnitFingerprints: z.array(digest).min(1).max(8), unitRef: z.string().regex(/^u[0-7]$/),
  errorCode: z.enum(["INVALID_MODEL_OUTPUT", "MODEL_OUTPUT_TRUNCATED"]), attempts: z.array(attemptSchema).length(2), failedAt: z.string().datetime(),
}).strict();
export type SemanticReviewFailure = z.infer<typeof semanticReviewFailureSchema>;
// Summary carries the exact registered original for readable audit and
// substring/hash validation. It is not a successful model interpretation.
const failureAuditSchema = semanticReviewFailureSchema.extend({ quote: z.string().min(1).refine(value => Boolean(value.trim()), "Original quote cannot be whitespace only") }).superRefine((value, ctx) => {
  if (hash(value.quote) !== value.exactQuoteHash) ctx.addIssue({ code: "custom", path: ["quote"], message: "Failure audit must retain the exact registered original bytes" });
});
export const semanticReviewFailureSummarySchema = z.object({
  policyRevision: z.literal(ISOLATED_REVIEW_FAILURE_POLICY), failedCitationUnits: z.number().int().nonnegative(), audits: z.array(failureAuditSchema),
}).strict().superRefine((value, ctx) => {
  if (value.failedCitationUnits !== value.audits.length || new Set(value.audits.map(a => a.fingerprint)).size !== value.audits.length)
    ctx.addIssue({ code: "custom", message: "Failed check accounting must cover each registered unit exactly once" });
});
export type SemanticReviewFailureSummary = z.infer<typeof semanticReviewFailureSummarySchema>;

function binding(unit: SemanticReviewUnit, scope: QuoteFidelityReviewScope) {
  const quote = unit.claim.citations[unit.citationIndex]?.quote;
  if (!unit.claim.id || typeof quote !== "string" || !quote.trim() || !unit.record.text.includes(quote) ||
    unit.claim.citations[unit.citationIndex].evidenceId !== unit.record.id || !unit.record.hypothesisIds.includes(unit.claim.hypothesisId) || !digest.safeParse(unit.fingerprint).success) return;
  const exactQuoteHash = hash(quote), semanticFingerprint = unit.fingerprint;
  return { exactQuoteHash, semanticFingerprint, fingerprint: hash({ policyRevision: ISOLATED_REVIEW_FAILURE_POLICY, ...scope, claimId: unit.claim.id, citationIndex: unit.citationIndex, evidenceId: unit.record.id, hypothesisId: unit.claim.hypothesisId, semanticFingerprint, exactQuoteHash }) };
}
function batchHash(scope: QuoteFidelityReviewScope, requestPayloadSha256: string, batchUnitFingerprints: string[]) {
  return hash({ policyRevision: ISOLATED_REVIEW_FAILURE_POLICY, ...scope, requestPayloadSha256, batchUnitFingerprints });
}
function validAttempts(code: string, value: unknown, additionalPaths:string[] = []) {
  const parsed = z.array(reviewFailureAttemptSchemaFor(additionalPaths)).length(2).safeParse(value);
  if (!parsed.success || ((parsed.data[1].failureKind === "truncated") !== (code === "MODEL_OUTPUT_TRUNCATED"))) return;
  return parsed.data;
}

/** Shared eligibility for phase-one and bound review failures; scope receipts
 * stay distinct. Unknown/guard/transport errors are never content outcomes. */
export function definiteReviewFailure(error:unknown,additionalPaths:string[] = []) {
  if(!(error instanceof ResearchModelError)||!["INVALID_MODEL_OUTPUT","MODEL_OUTPUT_TRUNCATED"].includes(error.code)||error.diagnostics?.validationTrace?.finalFailure)return;
  const attempts=validAttempts(error.code,error.diagnostics?.attempts,additionalPaths);
  return attempts?{errorCode:error.code as "INVALID_MODEL_OUTPUT"|"MODEL_OUTPUT_TRUNCATED",attempts}:undefined;
}

/** Must receive a freshly owner-authorized unit; shape/hash alone grants no access. */
export function currentSemanticReviewFailure(unit: SemanticReviewUnit, scope?: QuoteFidelityReviewScope, policy?: ReviewFailurePolicy): SemanticReviewFailure | undefined {
  if (policy !== ISOLATED_REVIEW_FAILURE_POLICY || !scopeSchema.safeParse(scope).success || unit.review) return;
  const expected = binding(unit, scope!); if (!expected) return;
  const matches = (Array.isArray(unit.claim.semanticReviewFailures) ? unit.claim.semanticReviewFailures : []).filter(f => f && f.fingerprint === expected.fingerprint);
  if (matches.length !== 1) return;
  const parsed = semanticReviewFailureSchema.safeParse(matches[0]); if (!parsed.success) return;
  const failure = parsed.data, index = Number(failure.unitRef.slice(1));
  if (failure.runId !== scope!.runId || failure.revision !== scope!.revision || failure.claimId !== unit.claim.id || failure.citationIndex !== unit.citationIndex || failure.evidenceId !== unit.record.id || failure.hypothesisId !== unit.claim.hypothesisId ||
    Object.entries(expected).some(([key, value]) => failure[key as keyof SemanticReviewFailure] !== value) || failure.batchUnitFingerprints[index] !== expected.fingerprint ||
    new Set(failure.batchUnitFingerprints).size !== failure.batchUnitFingerprints.length || failure.batchFingerprint !== batchHash(scope!, failure.requestPayloadSha256, failure.batchUnitFingerprints) || !validAttempts(failure.errorCode, failure.attempts)) return;
  return failure;
}

/** No partial parse, no merging duplicate keys, no synthesized review, no retry.
 * Guard/network/post-validation failures remain exceptions for the controller. */
export function recordSemanticReviewBatchFailure(input: {
  claims: ResearchClaim[]; scope?: QuoteFidelityReviewScope; policy?: ReviewFailurePolicy; batch: SemanticReviewUnit[]; payload: unknown; error: unknown;
}) {
  const { error, scope, policy, batch } = input;
  if (policy !== ISOLATED_REVIEW_FAILURE_POLICY || !scopeSchema.safeParse(scope).success) return;
  const eligible=definiteReviewFailure(error);if(!eligible)return;
  const attempts=eligible.attempts;
  if (!attempts || !batch.length || batch.length > 8 || batch.some(u => u.review || input.claims[u.claimIndex] !== u.claim || currentSemanticReviewFailure(u, scope, policy))) return;
  const bindings = batch.map(u => binding(u, scope!)); if (bindings.some(b => !b)) return;
  const batchUnitFingerprints = bindings.map(b => b!.fingerprint);
  if (new Set(batchUnitFingerprints).size !== batch.length || new Set(batch.map(u => `${u.claim.id}:${u.citationIndex}`)).size !== batch.length) return;
  const requestPayloadSha256 = hash(input.payload), batchFingerprint = batchHash(scope!, requestPayloadSha256, batchUnitFingerprints), failedAt = new Date().toISOString();
  const updated = new Map<number, ResearchClaim>();
  for (const [i, unit] of batch.entries()) {
    const claim = updated.get(unit.claimIndex) || { ...unit.claim };
    const failure: SemanticReviewFailure = { protocolVersion: 1, policyRevision: ISOLATED_REVIEW_FAILURE_POLICY, status: "check_failed", ...scope!,
      claimId: unit.claim.id!, citationIndex: unit.citationIndex, evidenceId: unit.record.id, hypothesisId: unit.claim.hypothesisId, ...bindings[i]!,
      requestPayloadSha256, batchFingerprint, batchUnitFingerprints: [...batchUnitFingerprints], unitRef: `u${i}`, errorCode: eligible.errorCode, attempts: structuredClone(attempts), failedAt };
    claim.semanticReviewFailures = [...(Array.isArray(claim.semanticReviewFailures) ? claim.semanticReviewFailures : []), failure]; updated.set(unit.claimIndex, claim);
  }
  return { claims: input.claims.map((claim, i) => updated.get(i) || claim), reviewedUnits: 0, technicalFailedUnits: batch.length, usage: [] };
}
