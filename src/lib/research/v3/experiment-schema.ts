import { z } from "zod";
import { researchNarrativeText, assertResearchTextPolicy, type ResearchTextPolicy } from "../text-contract-schema";

/** Shared protocol only: safe in the editor without importing model or database code. */
export function experimentSchemaFor(textPolicy?:ResearchTextPolicy) {
  const text=(min?:number)=>researchNarrativeText({family:"design_text",targetCharacters:600,min},textPolicy);
  return z.object({
    template:z.enum(["interview","prototype","concierge_trial","behavior_payment"]),title:text(1),hypothesisIds:z.array(z.string()).min(1),
    audience:text(1),recruitment:text(1),steps:z.array(text(1)).min(1),questions:z.array(text()),
    metrics:z.array(z.object({name:text(1),definition:text(1),decisionRule:text(1),proposed:z.literal(true)})).min(1),
    risks:z.array(text()),materials:z.array(text()),
    features:z.array(z.object({name:text(1),hypothesisId:z.string().min(1),kind:z.enum(["experiment","infrastructure"]),measurement:text(1)})).min(1),
    limitations:z.array(text()),
  }).strict();
}
export type ExperimentCard=z.infer<ReturnType<typeof experimentSchemaFor>>&{textPolicy?:ResearchTextPolicy};
/** Read stored policy explicitly. Authorization additionally compares this
 * marker with the run policy in validateExperiment; ambient policy grants none. */
export const experimentSchema=z.unknown().transform((value,ctx):ExperimentCard=>{
  if(!value||typeof value!=="object"||Array.isArray(value)){ctx.addIssue({code:"custom",message:"Invalid experiment object"});return z.NEVER;}
  const {textPolicy,...card}=value as Record<string,unknown>;
  try{assertResearchTextPolicy(textPolicy);}catch{ctx.addIssue({code:"custom",message:"Unregistered experiment text policy"});return z.NEVER;}
  const parsed=experimentSchemaFor(textPolicy).safeParse(card);
  if(!parsed.success){for(const issue of parsed.error.issues)ctx.addIssue(issue);return z.NEVER;}
  return {...parsed.data,...(textPolicy?{textPolicy}:{})};
});
