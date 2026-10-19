import type { EvidenceRecord } from "./types";
import { marketAttributionContext } from "./market-provenance";

type Citation = { evidenceId: string; quote: string };
export type EvidenceContextLimits = { maxRecords: number; maxTextChars: number; maxRecordChars: number };
export const DEFAULT_EVIDENCE_CONTEXT_LIMITS: EvidenceContextLimits = { maxRecords: 48, maxTextChars: 64_000, maxRecordChars: 4_000 };
const EXCERPT_BOUNDARY = "\n[Intervening original source text omitted from model context]\n";

/** Newest evidence is sampled across markets and independent upstream groups. */
function diverseOrder(evidence: EvidenceRecord[]): EvidenceRecord[] {
  const markets = new Map<string, EvidenceRecord[]>();
  for (const item of [...evidence].reverse()) {
    const key = `${item.language}:${item.market ?? ""}`;
    const bucket = markets.get(key) ?? [];
    bucket.push(item); markets.set(key, bucket);
  }
  for (const [key, bucket] of markets) {
    const seen = new Set<string>();
    const first: EvidenceRecord[] = [];
    const repeated: EvidenceRecord[] = [];
    for (const item of bucket) {
      if (seen.has(item.independentKey)) repeated.push(item);
      else { first.push(item); seen.add(item.independentKey); }
    }
    markets.set(key, [...first, ...repeated]);
  }
  const ordered: EvidenceRecord[] = [];
  while ([...markets.values()].some((bucket) => bucket.length)) {
    for (const bucket of markets.values()) { const item = bucket.shift(); if (item) ordered.push(item); }
  }
  return ordered;
}

function excerpt(text: string, quotes: string[], allowance: number) {
  if (text.length <= allowance) return text;
  const anchors = quotes.filter((quote, index) => !quotes.some((other, otherIndex) => otherIndex < index && other.includes(quote))).join(EXCERPT_BOUNDARY);
  if (!anchors) return text.slice(0, allowance);
  const headroom = allowance - anchors.length - EXCERPT_BOUNDARY.length;
  if (headroom <= 0) return anchors;
  const head = text.slice(0, headroom);
  return head.includes(anchors) ? text.slice(0, allowance) : head + EXCERPT_BOUNDARY + anchors;
}

/**
 * Build a bounded per-call view without modifying stored originals. Required quotations
 * are never silently dropped; if they cannot fit, fail before calling the model.
 */
export function buildEvidenceContext(evidence: EvidenceRecord[], requiredCitations: Citation[] = [], overrides: Partial<EvidenceContextLimits> = {}) {
  const limits = { ...DEFAULT_EVIDENCE_CONTEXT_LIMITS, ...overrides };
  if (Object.values(limits).some((value) => !Number.isInteger(value) || value < 1)) throw new Error("Evidence context limits must be positive integers");
  const byId = new Map(evidence.map((item) => [item.id, item]));
  const anchors = new Map<string, string[]>();
  for (const citation of requiredCitations) {
    const record = byId.get(citation.evidenceId);
    if (!record || !citation.quote.trim() || !record.text.includes(citation.quote)) throw new Error(`Required context citation is not original evidence: ${citation.evidenceId}`);
    const quotes = anchors.get(record.id) ?? [];
    if (!quotes.includes(citation.quote)) quotes.push(citation.quote);
    anchors.set(record.id, quotes);
  }
  if (anchors.size > limits.maxRecords) throw new Error("Required evidence citations exceed the bounded record context; narrow the evaluated claims or review in batches");
  const required = [...anchors.keys()].map((id) => byId.get(id)!);
  const candidates = diverseOrder(evidence.filter((item) => !anchors.has(item.id) && item.text.trim()));
  const selected = [...required, ...candidates.slice(0, Math.max(0, limits.maxRecords - required.length))];
  const baseSizes = selected.map((item) => (anchors.get(item.id) ?? []).join(EXCERPT_BOUNDARY).length);
  if (baseSizes.some((size) => size > limits.maxRecordChars)) throw new Error("Required original quotations exceed the bounded per-record context; narrow the evaluated claims or review in batches");
  let extraBudget = limits.maxTextChars - baseSizes.reduce((sum, size) => sum + size, 0);
  if (extraBudget < 0) throw new Error("Required original quotations exceed the bounded text context; narrow the evaluated claims or review in batches");
  const truncatedEvidenceIds: string[] = [];
  const viewed = selected.map((item, index): EvidenceRecord => {
    const extra = Math.floor(extraBudget / (selected.length - index));
    const allowance = Math.max(baseSizes[index], Math.min(limits.maxRecordChars, baseSizes[index] + extra));
    const text = excerpt(item.text, anchors.get(item.id) ?? [], allowance);
    extraBudget -= Math.max(0, text.length - baseSizes[index]);
    if (text !== item.text) truncatedEvidenceIds.push(item.id);
    // Arbitrary connector metadata and translations can contain another copy of the
    // full document. Only bounded provenance needed by the evaluator is included.
    const metadata: Record<string, unknown> = {
      languageVerified: item.metadata?.languageVerified,
      marketVerified: item.metadata?.marketVerified,
      ...marketAttributionContext(item.metadata),
      directFeedbackVerified: item.metadata?.directFeedbackVerified,
      originalSourceType: typeof item.metadata?.originalSourceType === "string" ? item.metadata.originalSourceType.slice(0, 120) : undefined,
      contextExcerpted: text !== item.text,
      contextOriginalTextChars: item.text.length,
    };
    return { ...item, text, title: item.title?.slice(0, 300), author: item.author?.slice(0, 160), translation: undefined, metadata };
  }).filter((item) => item.text.trim());
  const visibleIds = new Set(viewed.map((item) => item.id));
  const visibleTruncatedEvidenceIds = truncatedEvidenceIds.filter((id) => visibleIds.has(id));
  const omittedEvidenceIds = evidence.filter((item) => !visibleIds.has(item.id)).map((item) => item.id);
  const coverage = {
    totalRecords: evidence.length, includedRecords: viewed.length, omittedRecords: omittedEvidenceIds.length,
    excerptedRecords: visibleTruncatedEvidenceIds.length,
    originalTextChars: evidence.reduce((sum, item) => sum + item.text.length, 0),
    includedTextChars: viewed.reduce((sum, item) => sum + item.text.length, 0),
    includedOriginalTextChars: viewed.reduce((sum, item) => sum + item.text.split(EXCERPT_BOUNDARY).join("").length, 0),
    omittedEvidenceIds: omittedEvidenceIds.slice(0, 48), omittedEvidenceIdListTruncated: omittedEvidenceIds.length > 48,
    truncatedEvidenceIds: visibleTruncatedEvidenceIds, limits,
  };
  const warning = coverage.omittedRecords || coverage.excerptedRecords
    ? `Bounded evidence review: the model saw ${coverage.includedRecords} of ${coverage.totalRecords} records; ${coverage.omittedRecords} records were omitted and ${coverage.excerptedRecords} were excerpted (${coverage.includedOriginalTextChars}/${coverage.originalTextChars} original-text characters in context). Findings cover only the supplied excerpts, not a comprehensive assessment of all source material. Unseen passages may contain additional or conflicting evidence.`
    : null;
  return { evidence: viewed, coverage, warning };
}
