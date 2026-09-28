import { researchAction } from "@/lib/research/api";
import { controlResearch } from "@/lib/research/controller";
export const POST = researchAction(id => controlResearch(id, "cancel"));
