import { prisma } from "@/lib/db";
import * as v2 from "./controller";
import * as v3 from "./v3/controller";

export function defaultResearchEngine(): 1 | 2 | 3 {
  return process.env.RESEARCH_AGENT_ENGINE === "legacy" ? 1 : process.env.RESEARCH_AGENT_ENGINE === "v2" ? 2 : 3;
}
async function engine(runId: string) {
  const run = await prisma.validationRun.findUniqueOrThrow({ where: { id: runId }, select: { engineVersion: true } });
  if (run.engineVersion === 3) return v3;
  if (run.engineVersion === 2) return v2;
  throw new v2.ResearchError("Use the legacy run interface for engine v1.", "LEGACY_RUN");
}
export const createResearchRun = (input: Parameters<typeof v3.createResearchRun>[0]) => (defaultResearchEngine() === 2 ? v2 : v3).createResearchRun(input);
export const getResearchRun = async (id: string) => (await engine(id)).getResearchRun(id);
export const advanceResearchRun = async (id: string) => (await engine(id)).advanceResearchRun(id);
export const clarifyResearch = async (id: string, body: Parameters<typeof v3.clarifyResearch>[1]) => (await engine(id)).clarifyResearch(id, body);
export const editResearchPlan = async (id: string, body: unknown) => (await engine(id)).editResearchPlan(id, body);
export const approveResearchPlan = async (id: string, version: number) => (await engine(id)).approveResearchPlan(id, version);
export const approveResearchConclusion = async (id: string, body: Parameters<typeof v3.approveResearchConclusion>[1]) => (await engine(id)).approveResearchConclusion(id, body);
export const controlResearch = async (id: string, action: "pause" | "resume" | "cancel", body: Parameters<typeof v3.controlResearch>[2] = {}) => (await engine(id)).controlResearch(id, action, body);
