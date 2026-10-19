/** Input-isolation fixtures only, not real model or experiment acceptance. */
import { expect, it, vi } from "vitest";
import { researchJson } from "../model";
import type { ResearchEvaluation, ResearchPlan } from "../types";
import { draftExperiments } from "./experiments";
vi.mock("../model",()=>({researchJson:vi.fn()}));

it("designs experiments from conclusions without reintroducing rejected audit interpretations",async()=>{
  const plan:ResearchPlan={objective:"Test stock planning",targetUsers:"Vendors",markets:[{language:"en",priority:1}],hypotheses:[{id:"pain",question:"Do vendors need help?",importance:"core",requiresDirectFeedback:true}],sourceIds:["web"],tasks:[],assumptions:[]};
  const evaluation:ResearchEvaluation={hypotheses:[{hypothesisId:"pain",status:"insufficient",supportingEvidenceIds:[],opposingEvidenceIds:[],citations:[],rationale:"Real target-user behavior remains unknown",gaps:["Observe actual stock handling"]}],sufficiency:"insufficient",opportunity:"uncertain",summary:"No confirmed demand",marketFindings:[],conflicts:[],unknowns:["Payment is unverified"],nextActions:["Observe consenting vendors"],needsUserEvidence:true,suggestedTasks:[],semanticReviewSummary:{reviewer:"ai",protocolVersion:1,totalCitationUnits:1,reviewedCitationUnits:1,pendingCitationUnits:0,limitations:["AI review is not human acceptance"],audits:[{hypothesisId:"pain",evidenceId:"game",quote:"AUDIT_ONLY_GAME_COPY",originalStatement:"WRONGLY_INFERRED_REAL_DEMAND",audienceFit:"mismatch",grounding:"unsupported",role:"irrelevant",reason:"Simulation is not real vendor behavior",limitations:[],model:"fixture-model",reviewedAt:new Date(0).toISOString()}]}};
  vi.mocked(researchJson).mockRejectedValueOnce(new Error("fixture: captured input only"));
  await expect(draftExperiments("fixture",plan,evaluation)).rejects.toThrow("captured input only");
  const input=vi.mocked(researchJson).mock.calls.at(-1)![3] as {evaluation:Record<string,unknown>};
  expect(input.evaluation.semanticReviewSummary).not.toHaveProperty("audits");
  expect(input.evaluation.semanticReviewSummary).toMatchObject({reviewer:"ai",reviewedCitationUnits:1,limitations:["AI review is not human acceptance"]});
  expect(JSON.stringify(input)).not.toMatch(/AUDIT_ONLY_GAME_COPY|WRONGLY_INFERRED_REAL_DEMAND/);
  expect(JSON.stringify(input)).toContain("Real target-user behavior remains unknown");
  expect(evaluation.semanticReviewSummary!.audits).toHaveLength(1);
});
