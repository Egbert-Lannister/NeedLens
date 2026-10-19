import { researchAction } from "@/lib/research/api";
import { editResearchPlan } from "@/lib/research/dispatch";
export const PUT = researchAction((id, body) => editResearchPlan(id, body.plan));
