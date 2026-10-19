/** Legacy usage rows cannot distinguish a reported zero from absent token data.
 * Expose that ambiguity; never infer zero-cost execution from a timeout row. */
export function usageDisclosure(rows: ReadonlyArray<{ model: string; inputTokens: number; outputTokens: number; totalTokens: number }>) {
  return {
    tokenTotalsAreRecordedOnly: true as const,
    zeroRecordedTokenModelCalls: rows.filter(row => !row.model.startsWith("source/") &&
      row.inputTokens === 0 && row.outputTokens === 0 && row.totalTokens === 0).length,
  };
}
