import { NextResponse } from "next/server";
import { authorizeResearchRun, researchApiError } from "@/lib/research/api";
import { exportResearchSnapshot } from "@/lib/research/v3/snapshot-export";

type Params={params:Promise<{projectId:string;runId:string;snapshotId:string}>};
export async function GET(_req:Request,{params}:Params){
  try{
    const {userId,run}=await authorizeResearchRun(params),{snapshotId}=await params;
    const snapshot=await exportResearchSnapshot(userId,run.projectId,run.id,snapshotId);
    return NextResponse.json(snapshot,{headers:{"Cache-Control":"private, no-store","Content-Disposition":`attachment; filename="research-r${snapshot.revision}-audit.json"`}});
  }catch(error){return researchApiError(error);}
}
