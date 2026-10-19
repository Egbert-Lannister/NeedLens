import { z } from "zod";

/** Browser-safe, explicit opt-in schema policy. No ambient execution state. */
export const RESEARCH_TEXT_POLICY = "bounded-narrative-v1" as const;
export type ResearchTextPolicy = typeof RESEARCH_TEXT_POLICY;
export type ResearchTextFamily = "atomic_statement" | "short_annotation" | "review_reason" | "design_text" | "plan_text";
export const RESEARCH_TEXT_CAPS = Object.freeze({atomic_statement:2048,short_annotation:1024,review_reason:2048,design_text:2048,plan_text:4096});
export const RESEARCH_AUTHORED_TEXT_BYTES = 64*1024;
export const RESEARCH_RESPONSE_BYTES = 256*1024;
export const RESEARCH_TEXT_SCHEMA_TAG = "n2c-authored-text-v1:";
export type TextSpec = {family:ResearchTextFamily;targetCharacters?:number;legacyMaxCharacters?:number;trim?:boolean;min?:number};
export function assertResearchTextPolicy(value:unknown):asserts value is ResearchTextPolicy|undefined {
  if(value!==undefined&&value!==RESEARCH_TEXT_POLICY)throw Error("UNREGISTERED_RESEARCH_TEXT_POLICY");
}
export function researchTextContract(spec:TextSpec,policy?:ResearchTextPolicy){
  assertResearchTextPolicy(policy);
  return {family:spec.family,unit:"UTF-16 code units" as const,normalization:spec.trim?"trim" as const:"none" as const,
    targetCharacters:spec.targetCharacters??spec.legacyMaxCharacters,hardMaxCharacters:policy?RESEARCH_TEXT_CAPS[spec.family]:spec.legacyMaxCharacters,
    ...(policy?{policy,overflow:"Preserve the complete text; display targets are not validation limits. Do not remove qualifiers, uncertainty or counterevidence to fit a target."}:{})};
}
export function researchNarrativeText(spec:TextSpec,policy?:ResearchTextPolicy){
  const contract=researchTextContract(spec,policy);let schema=z.string();
  if(spec.trim)schema=schema.trim();if(spec.min!==undefined)schema=schema.min(spec.min);
  if(contract.hardMaxCharacters!==undefined)schema=schema.max(contract.hardMaxCharacters);
  return policy?schema.describe(RESEARCH_TEXT_SCHEMA_TAG+JSON.stringify(contract)):schema;
}
