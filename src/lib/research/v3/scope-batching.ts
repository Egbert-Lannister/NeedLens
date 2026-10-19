/** Scheduling policy only: does not grant source access, change evidence meaning,
 * merge identities, or invalidate already completed per-scope work. */
export const SCOPE_BATCH_POLICY = "scope-multiplex-v1";
export type ScopeBatchPolicy = typeof SCOPE_BATCH_POLICY;
export const SCOPE_BATCH_LIMITS = Object.freeze({ originalChunks: 2, hypotheses: 3, semanticUnits: 8, fidelityUnits: 4, claimsPerHypothesis: 8 });
export const SCOPE_BATCH_PAYLOAD_BYTES = 128 * 1024;
export function assertScopeBatchPolicy(value?: ScopeBatchPolicy): void {
  if (value !== undefined && value !== SCOPE_BATCH_POLICY) throw Error("UNREGISTERED_SCOPE_BATCH_POLICY");
}
/** Per-call resource guard, never truncation or a total research limit. A caller
 * must split/replan explicitly if its complete authorized context cannot fit. */
export function assertScopeBatchPayload(payload: unknown, policy?: ScopeBatchPolicy): void {
  assertScopeBatchPolicy(policy);
  if (policy === SCOPE_BATCH_POLICY && Buffer.byteLength(JSON.stringify(payload), "utf8") > SCOPE_BATCH_PAYLOAD_BYTES)
    throw Error("SCOPE_BATCH_PAYLOAD_TOO_LARGE_NO_TRUNCATION");
}
export const sameScopeRegion = (value?: string) => (value || "").normalize("NFKC").trim().toLowerCase();

/** Keep one immutable quotation/original/market boundary. Hypotheses remain
 * independently registered on every unit; their judgments are never merged. */
export function sameQuoteScopeBatch<T extends { claim: { hypothesisId: string; language: string; region?: string; citations: Array<{ quote: string }> }; citationIndex: number; record: { id: string } }>(pending: T[], limit: number): T[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > SCOPE_BATCH_LIMITS.semanticUnits) throw Error("INVALID_SCOPE_BATCH_UNIT_LIMIT");
  const first = pending[0];
  if (!first) return [];
  const hypotheses = new Set<string>(), result: T[] = [];
  for (const unit of pending) {
    if (unit.record.id !== first.record.id || unit.claim.language !== first.claim.language || sameScopeRegion(unit.claim.region) !== sameScopeRegion(first.claim.region)
      || unit.claim.citations[unit.citationIndex].quote !== first.claim.citations[first.citationIndex].quote) continue;
    if (!hypotheses.has(unit.claim.hypothesisId) && hypotheses.size === SCOPE_BATCH_LIMITS.hypotheses) continue;
    hypotheses.add(unit.claim.hypothesisId); result.push(unit);
    if (result.length === limit) break;
  }
  return result;
}
