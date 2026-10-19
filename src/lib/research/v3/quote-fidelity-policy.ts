import { createHash } from "node:crypto";
import { researchNarrativeText, assertResearchTextPolicy, type ResearchTextPolicy } from "../text-contract";
import { z } from "zod";
import type { CitationSemanticReview, QuoteApplicability, QuoteFidelityCheck, QuoteFidelityField, ResearchClaim } from "./types";
import type { FidelityDiagnosticRule } from "../model-fidelity-diagnostics";

export const QUOTE_FIDELITY_POLICY="2026-10-04-quote-only-applicability-v3";
export type FidelityUnit={textPolicy?:ResearchTextPolicy;fingerprint:string;claim:ResearchClaim;citationIndex:number;hypothesisRequiresDirectFeedback:boolean;review?:CitationSemanticReview};
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const assessment=z.enum(["supported","bounded_absence","interpretive","unsupported","uncertain"]);
const fieldsSchema=z.array(z.object({fieldRef:z.string().min(1),assertions:z.array(z.object({fragment:z.string().min(1).max(1200),assessment,quoteSpans:z.array(z.object({start:z.number().int().nonnegative(),end:z.number().int().positive(),text:z.string().min(1).max(1600)}).strict()).max(4)}).strict()).min(1).max(16)}).strict()).min(1).max(6);
const role=z.enum(["support","oppose","context","irrelevant"]);
export const applicabilitySchemaFor=(textPolicy?:ResearchTextPolicy)=>z.object({audienceFit:z.enum(["match","mismatch","uncertain","not_required"]),hypothesisFit:z.enum(["direct","contextual","irrelevant","uncertain"]),proposedRole:role,reason:researchNarrativeText({family:"review_reason",targetCharacters:900,legacyMaxCharacters:900,min:1},textPolicy),quoteSpans:z.array(z.object({start:z.number().int().nonnegative(),end:z.number().int().positive(),text:z.string().min(1).max(1600)}).strict()).max(4)}).strict();
export const applicabilitySchema=applicabilitySchemaFor();
export const quoteFidelityCheckSchemaFor=(textPolicy?:ResearchTextPolicy)=>z.object({protocolVersion:z.literal(1),textPolicy:z.literal("bounded-narrative-v1").optional(),policyRevision:z.string().min(1),citationIndex:z.number().int().nonnegative(),fingerprint:z.string().regex(/^[a-f0-9]{64}$/),semanticFingerprint:z.string().regex(/^[a-f0-9]{64}$/),phase1OutputHash:z.string().regex(/^[a-f0-9]{64}$/),exactQuoteHash:z.string().regex(/^[a-f0-9]{64}$/),candidateRelation:z.enum(["preserved","narrowed","changed","uncertain"]),verdict:z.enum(["passed","rejected","uncertain"]),fields:fieldsSchema,applicability:applicabilitySchemaFor(textPolicy),effectiveRole:role,model:z.string().min(1),checkedAt:z.string().datetime()}).strict();
export const quoteFidelityCheckSchema=quoteFidelityCheckSchemaFor();
/** Role proposals are a fallible second opinion, never permission to flip or
 * promote the first review. Text can pass while factual eligibility is withheld. */
export function constrainedQuoteRole(prior:CitationSemanticReview["role"],application:QuoteApplicability,requiresDirectFeedback=false):CitationSemanticReview["role"]{
  if(prior==="irrelevant"||application.hypothesisFit==="irrelevant"||application.proposedRole==="irrelevant")return "irrelevant";
  if(requiresDirectFeedback&&application.audienceFit==="not_required")return "context";
  if(["support","oppose"].includes(prior)&&application.proposedRole===prior&&application.hypothesisFit==="direct"&&["match","not_required"].includes(application.audienceFit)&&application.quoteSpans.length)return prior;
  return "context";
}
export function validApplicability(quote:string,application:QuoteApplicability){
  return application.quoteSpans.every(s=>s.start>=0&&s.end>s.start&&s.end<=quote.length&&quote.slice(s.start,s.end)===s.text)&&(!["support","oppose"].includes(application.proposedRole)||application.quoteSpans.length>0);
}
export function fidelityFields(review:CitationSemanticReview){
  return [...(review.groundedStatement?[{fieldRef:"statement",text:review.groundedStatement}]:[]),{fieldRef:"reason",text:review.reason},...review.limitations.map((text,index)=>({fieldRef:`limitation${index}`,text}))];
}
export function fidelityBinding(unit:FidelityUnit){
  assertResearchTextPolicy(unit.textPolicy);
  if(!unit.review)throw Error("Quote fidelity requires a currently authorized phase-one review");
  const {citationIndex:_index,...review}=unit.review;void _index;
  const binding={...(unit.textPolicy?{textPolicy:unit.textPolicy}:{}),policyRevision:QUOTE_FIDELITY_POLICY,semanticFingerprint:unit.fingerprint,phase1OutputHash:hash(review),exactQuoteHash:hash(unit.claim.citations[unit.citationIndex].quote)};
  return {...binding,fingerprint:hash(binding)};
}
export function fidelityVerdict(fields:QuoteFidelityField[],candidateRelation:QuoteFidelityCheck["candidateRelation"],role:CitationSemanticReview["role"]):QuoteFidelityCheck["verdict"]{
  const all=fields.flatMap(f=>f.assertions);
  if(candidateRelation==="changed"||(candidateRelation==="narrowed"&&["support","oppose"].includes(role))||all.some(a=>a.assessment==="unsupported"))return "rejected";
  return candidateRelation==="uncertain"||all.some(a=>a.assessment==="uncertain")?"uncertain":"passed";
}
/** Exact anchors establish localization/coverage only, never semantic truth. */
export function fidelityFieldIssues(review:CitationSemanticReview,quote:string,fields:QuoteFidelityField[]):Array<{rule:FidelityDiagnosticRule;path:Array<string|number>;fieldRef?:string}>{
  const originals=fidelityFields(review);
  if(fields.length!==originals.length||new Set(fields.map(f=>f.fieldRef)).size!==fields.length)return [{rule:"field_set",path:["fields"]}];
  const issues:Array<{rule:FidelityDiagnosticRule;path:Array<string|number>;fieldRef?:string}>=[];
  for(const original of originals){
    const index=fields.findIndex(f=>f.fieldRef===original.fieldRef),field=fields[index];
    if(!field){issues.push({rule:"field_set",path:["fields"],fieldRef:original.fieldRef});continue;}
    const fail=(rule:FidelityDiagnosticRule,path:Array<string|number>)=>issues.push({rule,path:["fields",index,...path],fieldRef:original.fieldRef});
    const covered=new Uint8Array(original.text.length);
    const initialCount=issues.length;
    for(const [assertionIndex,assertion] of field.assertions.entries()){
      if(!original.text.includes(assertion.fragment)){fail("nonliteral_fragment",["assertions",assertionIndex,"fragment"]);break;}
      // An anchor may repeat; cover all exact occurrences without changing text.
      let from=0;for(;;){const at=original.text.indexOf(assertion.fragment,from);if(at<0)break;covered.fill(1,at,at+assertion.fragment.length);from=at+1;}
      if(assertion.assessment==="supported"&&!assertion.quoteSpans.length){fail("missing_support_anchor",["assertions",assertionIndex,"quoteSnippets"]);break;}
      const invalidSpan=assertion.quoteSpans.findIndex(s=>s.start<0||s.end<=s.start||s.end>quote.length||quote.slice(s.start,s.end)!==s.text);
      if(invalidSpan>=0){fail("nonliteral_quote_snippet",["assertions",assertionIndex,"quoteSnippets",invalidSpan]);break;}
    }
    // Punctuation/whitespace need not be assertions; all substantive characters do.
    if(issues.length===initialCount)for(let i=0;i<original.text.length;i++)if(/[\p{L}\p{N}]/u.test(original.text[i])&&!covered[i]){fail("field_coverage",["assertions"]);break;}
  }
  return issues;
}
export function validFidelityFields(review:CitationSemanticReview,quote:string,fields:QuoteFidelityField[]){
  return fidelityFieldIssues(review,quote,fields).length===0;
}
export function currentQuoteFidelity(unit:FidelityUnit):QuoteFidelityCheck|undefined{
  if(!unit.review)return undefined;const binding=fidelityBinding(unit),quote=unit.claim.citations[unit.citationIndex].quote;
  const matches=(Array.isArray(unit.claim.quoteFidelityChecks)?unit.claim.quoteFidelityChecks:[]).filter(c=>c&&c.citationIndex===unit.citationIndex&&c.fingerprint===binding.fingerprint);
  if(matches.length!==1)return undefined;const parsed=quoteFidelityCheckSchemaFor(unit.textPolicy).safeParse(matches[0]);if(!parsed.success||parsed.data.textPolicy!==unit.textPolicy)return undefined;
  const c=parsed.data;
  if(c.policyRevision!==QUOTE_FIDELITY_POLICY||c.semanticFingerprint!==binding.semanticFingerprint||c.phase1OutputHash!==binding.phase1OutputHash||c.exactQuoteHash!==binding.exactQuoteHash||c.verdict!==fidelityVerdict(c.fields,c.candidateRelation,unit.review.role)||!validFidelityFields(unit.review,quote,c.fields)||!validApplicability(quote,c.applicability)||c.effectiveRole!==constrainedQuoteRole(unit.review.role,c.applicability,unit.hypothesisRequiresDirectFeedback))return undefined;
  return c;
}
export const hasCurrentQuoteFidelity=(unit:FidelityUnit)=>currentQuoteFidelity(unit)?.verdict==="passed";
/** Derived consumer view only. Never persist it over the original phase-one audit. */
export function effectiveQuoteReview(unit:FidelityUnit):CitationSemanticReview|undefined{
  const check=currentQuoteFidelity(unit);if(!unit.review||check?.verdict!=="passed")return undefined;
  const fit=check.applicability!.audienceFit;
  return {...unit.review,role:check.effectiveRole!,audienceFit:fit==="not_required"?"uncertain":fit};
}
