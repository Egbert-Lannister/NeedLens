import { z } from "zod";
import { researchAction } from "@/lib/research/api";
import { controlResearch } from "@/lib/research/dispatch";
const input = z.object({ supplement: z.string().max(200_000).optional(), direct_feedback_confirmed: z.boolean().optional(), research_again: z.boolean().optional(), retry_failed: z.boolean().optional(), upgrade_execution_policy: z.boolean().optional() });
export const POST = researchAction((id, body) => controlResearch(id, "resume", input.parse(body)));
