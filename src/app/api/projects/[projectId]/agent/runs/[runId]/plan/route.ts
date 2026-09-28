import { researchAction } from "@/lib/research/api";
import { editResearchPlan } from "@/lib/research/controller";
export const PUT = researchAction((id, body) => editResearchPlan(id, body.plan));
