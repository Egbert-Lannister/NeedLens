import { researchAction } from "@/lib/research/api";
import { clarifyResearch } from "@/lib/research/dispatch";
export const POST = researchAction((id, body) => clarifyResearch(id, body));
