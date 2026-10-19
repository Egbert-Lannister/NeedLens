import { createHash } from "node:crypto";
import { z } from "zod";
import * as base from "../planner";
import type { ResearchPlan, ResearchTaskSpec } from "../types";
import { GAP_KINDS, type ResearchGap } from "./types";
import { deepSourceCatalog } from "../deep-connectors";
export { marketSchema } from "../planner";

export function stripTask(task: ResearchTaskSpec): ResearchTaskSpec {
  const { gapId: _g, expectedInformation: _e, intent: _i, checkpointId: _c, ...rest } = task;
  void _g; void _e; void _i; void _c;
  return rest;
}
export const gapKey = (hypothesisId: string, kind: string, language: string, region?: string) => createHash("sha256").update(JSON.stringify([hypothesisId,kind,language,region||""])).digest("hex").slice(0,24);
export function initialGaps(plan: ResearchPlan): ResearchGap[] {
  return plan.hypotheses.flatMap(h => plan.markets.flatMap(m => GAP_KINDS.map(kind => ({ id:gapKey(h.id,kind,m.language,m.region), hypothesisId:h.id, kind, language:m.language, region:m.region, question:h.question, expectedInformation:`${kind}: ${h.question}`, status:"open" as const }))));
}
const extras = z.object({gapId:z.string().min(1).optional(),expectedInformation:z.string().min(1).optional(),intent:z.enum(["support","challenge","context"]).optional(),checkpointId:z.string().min(1).optional()});
export const planSchema = z.unknown().transform((value,ctx) => {
  try {
    const raw = value as ResearchPlan;
    const parsed = base.planSchema.parse({...raw,tasks:[]});
    if(!Array.isArray(raw.tasks)||raw.tasks.length>48)throw Error("An initial plan may contain at most 48 tasks; further tasks are planned from actual gaps.");
    return {...parsed,tasks:validateResearchTasks(raw.tasks,parsed)} as ResearchPlan;
  } catch(error) { ctx.addIssue({code:z.ZodIssueCode.custom,message:error instanceof Error?error.message:"Invalid plan"}); return z.NEVER; }
});
export function researchTaskKey(task: ResearchTaskSpec) {
  const key=base.researchTaskKey(stripTask(task));
  return task.checkpointId ? `${key}|checkpoint:${task.checkpointId}` : key;
}
export function validateResearchTasks(tasks:ResearchTaskSpec[],plan:Pick<ResearchPlan,"sourceIds"|"markets"|"hypotheses">,completed:string[]=[]):ResearchTaskSpec[] {
  const seen = new Map<string,ResearchTaskSpec>();
  for(const raw of tasks){const task={...base.validateResearchTasks([stripTask(raw)],plan)[0],...extras.parse(raw)};const key=researchTaskKey(task);if(completed.includes(key))continue;const prior=seen.get(key);if(prior)prior.hypothesisIds=[...new Set([...prior.hypothesisIds,...task.hypothesisIds])];else seen.set(key,task);}
  return [...seen.values()];
}
export async function planResearch(input:base.PlanResearchInput) {
  const result=await base.planResearch({...input,sourceDefinitions:deepSourceCatalog(),history:[...(input.history||[]),{role:"system",content:"For every core hypothesis in every approved language/region, seek counterexamples, successful alternatives and alternative explanations as well as supporting evidence. Include a focused challenge task in the first batch where informative and available; defer remaining checks explicitly to gap-driven rounds rather than generating every combination upfront. Set each task's intent and expectedInformation to the specific unresolved observation it tests. Unavailable or not-yet-collected counterevidence must remain an open limitation, never imply absence of counterevidence."}]});
  if(!result.plan)return result;
  const plan=result.plan;
  plan.tasks=plan.tasks.map(task=>({...task,gapId:gapKey(task.hypothesisIds[0],task.intent==="challenge"?"counterevidence":"pain_intensity",task.language,task.region),expectedInformation:task.expectedInformation||task.rationale,intent:task.intent||"context" as const}));
  // The planner authors focused challenge queries. Never copy a broad query and
  // append negative keywords: that changes search semantics and biases results.
  // initialGaps retains every hypothesis/market's counterevidence requirement.
  const deferred: string[]=[];
  for(const h of plan.hypotheses.filter(h=>h.importance==="core")){
    for(const market of plan.markets){
      const planned=plan.tasks.some(t=>t.intent==="challenge"&&t.hypothesisIds.includes(h.id)&&t.language===market.language&&t.region===market.region);
      if(!planned)deferred.push(`${h.id}/${market.language}${market.region?`/${market.region}`:""}`);
    }
  }
  if(deferred.length){
    const note=`Counterevidence checks remain open beyond this first batch for ${deferred.join(", ")}. Revisit them in gap-driven rounds using approved available sources or record explicit access/user-evidence limitations; no query was mechanically expanded and no uncollected check counts as complete.`;
    // Preserve the historical 20-assumption schema without discarding user/model assumptions.
    if(plan.assumptions.length<20)plan.assumptions.push(note);
    else plan.assumptions[19]+=`\n${note}`;
  }
  plan.tasks=validateResearchTasks(plan.tasks,plan);
  return {...result,plan};
}
