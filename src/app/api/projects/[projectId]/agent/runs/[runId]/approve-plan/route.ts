import { z } from "zod";
import { researchAction } from "@/lib/research/api";
import { approveResearchPlan } from "@/lib/research/controller";
export const POST = researchAction((id, body) => approveResearchPlan(id, z.number().int().positive().parse(body.plan_version)));
