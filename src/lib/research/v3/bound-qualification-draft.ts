import { z, type ZodIssue } from "zod";
import type { ResearchFieldRepairOptions } from "../model";
import { researchNarrativeText, type ResearchTextPolicy } from "../text-contract";
import { boundHash } from "./bound-evaluation-identity";
import { BOUND_QUALIFICATION_DRAFT_POLICY, type BoundSelection } from "./bound-evaluation-types";
import { OPTIONAL_QUALIFICATION_CODES, mandatoryQualification, qualificationRegistry, qualificationRefsForChoices } from "./bound-statement-qualifications";

export const QUALIFICATION_CHOICE_DRAFT_INSTRUCTION = `QUALIFICATION DRAFT CONTRACT bound-qualification-choice-v1: Return only {statements:[{kind:"fact"|"inference",role:"support"|"oppose"|"context",text,selectionRefs:[],optionalQualifications:[{selectionRef,code}]}]}. Never return qualificationRefs or long qualification IDs. Every optionalQualifications entry must select one exact pair from optionalQualificationCatalog, for a selectionRef already chosen by that same statement. The only optional codes are quote_lacks_target_observation and quote_lacks_payment_observation. They assert absence ONLY in that exact selected quotation, not the whole source, market or real world. Read the quote: do not select an absence if it contains the observation. Return optionalQualifications:[] when no optional absence is warranted. The server automatically appends context_not_observation and supplier_claim_not_verified where applicable; never select these mandatory codes. text remains ONE source-grounded core proposition with attribution, modality and uncertainty; do not append evidence-use disclaimers or absence assertions as another factual clause. All qualification text and canonical identities are server-owned. Qualifications are separately reviewed and never establish need, observed use or payment. Preserve decisive opposition.`;

/** Versioned model-facing choice contract. Canonical hash IDs stay server-side. */
export function boundQualificationDraftContract(selections:readonly BoundSelection[],textPolicy?:ResearchTextPolicy){
  const refs=selections.map(s=>s.ref);
  const pick=refs.length?z.enum(refs as [string,...string[]]):z.never();
  const fields={
    kind:z.enum(["fact","inference"]),role:z.enum(["support","oppose","context"]),
    text:researchNarrativeText({family:"atomic_statement",targetCharacters:700,legacyMaxCharacters:700,min:1},textPolicy),
    selectionRefs:z.array(pick).min(1).max(4),
  };
  const choice=z.object({selectionRef:pick,code:z.enum(OPTIONAL_QUALIFICATION_CODES)}).strict();
  const catalog=qualificationRegistry(selections).filter(q=>!mandatoryQualification(q.code)).map(q=>({
    selectionRef:q.selectionRef,code:q.code as typeof OPTIONAL_QUALIFICATION_CODES[number],scope:q.scope,text:q.text,
  }));
  const loose=z.object({statements:z.array(z.object({...fields,optionalQualifications:z.array(z.unknown()).max(16)}).strict()).max(12)}).strict();
  // Inspect all binding constraints even when an invalid child enum prevents
  // Zod from running a parent refinement. Missing/unsafe structure is closed.
  const inspect=(value:unknown):{issues:ZodIssue[];complete:boolean}=>{
    const parsed=loose.safeParse(value);
    if(!parsed.success)return {issues:parsed.error.issues,complete:false};
    const issues:ZodIssue[]=[],seenStatements=new Set<string>();
    const issue=(path:(string|number)[],message:string)=>issues.push({code:"custom",path,message});
    for(const [i,s] of parsed.data.statements.entries()){
      if(!s.text.trim()||/\[(?:evidence|hypothesis|market|gap):[^\]]*\]/.test(s.text))issue(["statements",i,"text"],"Only atomic text; identities belong to registered bindings");
      if(new Set(s.selectionRefs).size!==s.selectionRefs.length||s.selectionRefs.some(ref=>selections.find(b=>b.ref===ref)?.role!==s.role))issue(["statements",i,"selectionRefs"],"Unique same-role registered bindings required");
      const seenChoices=new Set<string>();
      for(const [j,value] of s.optionalQualifications.entries()){
        const path=["statements",i,"optionalQualifications",j],parsedChoice=choice.safeParse(value);
        if(!parsedChoice.success){issues.push(...parsedChoice.error.issues.map(e=>({...e,path:[...path,...e.path]})));continue;}
        const c=parsedChoice.data,key=JSON.stringify(c);
        if(!s.selectionRefs.includes(c.selectionRef)||!catalog.some(q=>q.selectionRef===c.selectionRef&&q.code===c.code))issue(path,"Qualification choice must belong to this statement's actual bindings");
        if(seenChoices.has(key))issue(path,"Duplicate qualification choice");
        seenChoices.add(key);
      }
      const hash=boundHash(s);if(seenStatements.has(hash))issue(["statements",i],"Duplicate atomic statement");seenStatements.add(hash);
    }
    return {issues,complete:true};
  };
  const schema=z.object({statements:z.array(z.object({...fields,optionalQualifications:z.array(choice).max(16)}).strict()).max(12)}).strict().superRefine((value,ctx)=>{
    for(const issue of inspect(value).issues)ctx.addIssue(issue);
  });
  const fieldRepair:ResearchFieldRepairOptions={
    fields:["statements"],registeredOnly:true,candidateValidation:inspect,
    qualificationChoices:catalog.map(({selectionRef,code})=>({selectionRef,code})),
  };
  return {
    schema,fieldRepair,
    payload:{qualificationDraftPolicy:BOUND_QUALIFICATION_DRAFT_POLICY,optionalQualificationCatalog:catalog},
    canonicalize(value:z.infer<typeof schema>){
      const draft=schema.parse(value);
      const qualificationMapping:Array<{statementIndex:number;choiceIndex:number;selectionRef:string;code:typeof OPTIONAL_QUALIFICATION_CODES[number];qualificationRef:string}>=[];
      const statements=draft.statements.map(({optionalQualifications,...statement},statementIndex)=>{
        const bindings=selections.filter(s=>statement.selectionRefs.includes(s.ref));
        const qualificationRefs=qualificationRefsForChoices(bindings,optionalQualifications);
        optionalQualifications.forEach((choice,choiceIndex)=>qualificationMapping.push({statementIndex,choiceIndex,...choice,qualificationRef:qualificationRefs[choiceIndex]}));
        return {...statement,qualificationRefs};
      });
      return {statements,qualificationMapping};
    },
  };
}
