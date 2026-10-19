import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeResearchRun, researchApiError, type ResearchRouteParams } from "@/lib/research/api";
import { createResearchRun, ResearchError } from "@/lib/research/v3/controller";

export async function POST(req:Request,{params}:ResearchRouteParams){
  try {
    const {run,userId}=await authorizeResearchRun(params);
    const input=z.object({expectedRevision:z.number().int().nonnegative(),idempotencyKey:z.string().min(8).max(160)}).parse(await req.json());
    if(run.engineVersion===3)throw new ResearchError("This run already uses v3");
    const previous=JSON.parse(run.researchState||"{}");
    if(input.expectedRevision!==(previous.revision||0))throw new ResearchError("Historical research changed; refresh first","STALE_RESEARCH");
    if(!["completed","awaiting_approval"].includes(run.status))throw new ResearchError("Complete the original research before upgrading its report");
    const result=await createResearchRun({projectId:run.projectId,objective:run.objective,ownerId:userId,originRunId:run.id,idempotencyKey:input.idempotencyKey,markets:previous.markets,sourceIds:previous.sourceIds,inputKind:previous.inputKind});
    return NextResponse.json({run:result},{status:201});
  }catch(error){return researchApiError(error);}
}
