import { z } from "zod";
import { researchNarrativeText, type ResearchTextPolicy } from "../text-contract";
import { boundHash } from "./bound-evaluation-identity";
import type { BoundStatement, BOUND_STATEMENT_SEMANTIC_POLICY } from "./bound-evaluation-types";
import { qualificationCheckSchema } from "./bound-statement-qualifications";

export const BOUND_LOCATOR_PROTOCOL = "bound-statement-locators-v2" as const;

/** Lossless UTF-16 intervals; never trim, normalize case, or split a surrogate.
 * Natural punctuation is preferred. Fragment count is bounded without dropping
 * any character: adjacent intervals are merged when a text is punctuation-rich. */
export function registeredTextSlices(text: string, maxLength = 400, maxFragments = 16) {
  if (!text.trim() || !Number.isSafeInteger(maxLength) || maxLength < 2 || maxFragments < 1) throw Error("BOUND_LOCATOR_INVALID_TEXT");
  const ends: number[] = []; let start = 0, at = 0;
  for (const char of text) {
    at += char.length;
    if (at - start >= maxLength || /[。！？!?；;\n]/u.test(char) || char === "." && /\s/u.test(text[at] || "")) {
      ends.push(at); start = at;
    }
  }
  if (start < text.length) ends.push(text.length);
  const raw = ends.map((end, index) => ({ start: index ? ends[index - 1] : 0, end }));
  // Attach whitespace-only tails to the preceding fragment.
  for (let i = raw.length - 1; i > 0; i--) if (!text.slice(raw[i].start, raw[i].end).trim()) { raw[i - 1].end = raw[i].end; raw.splice(i, 1); }
  // A leading newline must remain byte-identical, attached to the first real
  // fragment rather than rejected or trimmed away as a non-proof quote.
  if (raw.length > 1 && !text.slice(raw[0].start, raw[0].end).trim()) { raw[1].start = raw[0].start; raw.shift(); }
  while (raw.length > maxFragments) {
    let best = 0;
    for (let i = 1; i < raw.length - 1; i++) if (raw[i + 1].end - raw[i].start < raw[best + 1].end - raw[best].start) best = i;
    raw[best].end = raw[best + 1].end; raw.splice(best + 1, 1);
  }
  const slices = raw.map(range => ({ ...range, text: text.slice(range.start, range.end) }));
  if (slices.map(s => s.text).join("") !== text) throw Error("BOUND_LOCATOR_COVERAGE");
  return slices;
}

export function registerBoundStatement(statement: BoundStatement, index: number) {
  const statementRef = `s${index}`;
  return { statementRef, statementId: statement.id,
    ...(statement.qualifications?{qualifications:statement.qualifications.map((q,i)=>({qualificationRef:`${statementRef}:l${i}`,...q}))}:{}),
    fragments: registeredTextSlices(statement.text).map((slice, i) => ({ fragmentRef: `${statementRef}:f${i}`, ...slice })),
    originals: statement.bindings.map((binding, bi) => ({ selectionRef: binding.ref, role: binding.role, sourceRef: binding.sourceRef, source: binding.source,
      context: binding.context, quotes: registeredTextSlices(binding.quote, 600, 64).map((slice, qi) => ({ quoteRef: `${statementRef}:b${bi}:q${qi}`, ...slice })) })) };
}
export type BoundLocatorUnit = ReturnType<typeof registerBoundStatement>;
const preservation = z.enum(["preserved", "violated", "uncertain"]);
export const boundLocatorCheckSchemaFor = (textPolicy?:ResearchTextPolicy,counterevidencePolicy?:"visible-omission-witness-v1",statementSemanticPolicy?:typeof BOUND_STATEMENT_SEMANTIC_POLICY) => z.object({
  statementRef: z.string().min(1).max(40), atomic: z.boolean(),
  assertions: z.array(z.object({ fragmentRef: z.string().min(1).max(80), assessment: z.enum(["supported", "unsupported", "uncertain"]),
    quoteRefs: z.array(z.string().min(1).max(80)).max(64) }).strict()).min(1).max(16),
  applicability: z.object({ hypothesisFit: z.enum(["direct", "contextual", "irrelevant", "uncertain"]), audienceFit: z.enum(["match", "mismatch", "uncertain", "not_required"]),
    actor: preservation, market: preservation, role: preservation, modality: preservation, counterevidence: counterevidencePolicy?z.enum(["addressed", "not_applicable", "not_available", "omitted", "uncertain"]):z.enum(["addressed", "not_applicable", "omitted", "uncertain"]) }).strict(),
  ...(counterevidencePolicy?{omissionWitnesses:z.array(z.object({fragmentRef:z.string().min(1).max(80),quoteRef:z.string().min(1).max(80),explanation:z.string().trim().min(24).max(2048)}).strict()).max(16)}:{}),
  ...(statementSemanticPolicy?{qualificationChecks:z.array(qualificationCheckSchema).max(16)}:{}),
  reason: researchNarrativeText({family:"review_reason",targetCharacters:900,legacyMaxCharacters:900,trim:true,min:1},textPolicy), limitations: z.array(researchNarrativeText({family:"short_annotation",targetCharacters:480,legacyMaxCharacters:480,trim:true,min:1},textPolicy)).max(6),
}).strict();
export const boundLocatorCheckSchema=boundLocatorCheckSchemaFor();
export type BoundLocatorCheck = z.infer<ReturnType<typeof boundLocatorCheckSchemaFor>>;

/** Model only selects locators. Exact checked bytes and hashes are server-owned. */
export function normalizeBoundLocatorCheck(statement: BoundStatement, unit: BoundLocatorUnit, value: BoundLocatorCheck) {
  if (value.statementRef !== unit.statementRef || unit.statementId !== statement.id || value.assertions.length !== unit.fragments.length ||
    new Set(value.assertions.map(a => a.fragmentRef)).size !== unit.fragments.length) throw Error("BOUND_LOCATOR_INCOMPLETE");
  const byRef = new Map(value.assertions.map(a => [a.fragmentRef, a]));
  const quotes = new Map(unit.originals.flatMap(original => original.quotes.map(q => [q.quoteRef, { selectionRef: original.selectionRef, text: q.text }] as const)));
  const assertions = unit.fragments.map(fragment => {
    const assertion = byRef.get(fragment.fragmentRef);
    if (!assertion || new Set(assertion.quoteRefs).size !== assertion.quoteRefs.length || assertion.quoteRefs.some(ref => !quotes.has(ref)) ||
      assertion.assessment === "supported" && !assertion.quoteRefs.length) throw Error("BOUND_LOCATOR_UNREGISTERED_ANCHOR");
    return { fragment: fragment.text, assessment: assertion.assessment, quoteSnippets: assertion.quoteRefs.map(ref => quotes.get(ref)!) };
  });
  return { statementId: statement.id, statementSha256: boundHash(statement), bindingsSha256: boundHash(statement.bindings),
    atomic: value.atomic, assertions, applicability: value.applicability, reason: value.reason, limitations: value.limitations,
    ...(value.omissionWitnesses?{omissionWitnesses:value.omissionWitnesses}:{}),...(value.qualificationChecks?{qualificationChecks:value.qualificationChecks}:{}) };
}
