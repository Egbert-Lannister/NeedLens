import { prisma } from "@/lib/db";
import { ResearchError } from "../controller";
import { assertMemoryVersionAccess } from "../memory/query";
import type { EvidenceRecord, ResearchEvaluation, ResearchArtifacts } from "../types";
import { researchAuditBundle } from "./report-audit-bundle";
import { assertDecisionBrief } from "./decision-brief";

/** Read the saved snapshot, never reconstruct it from current claims or policies.
 * Export permission is checked again so an old UI cannot export revoked memory. */
export async function exportResearchSnapshot(userId:string,projectId:string,runId:string,snapshotId:string){
  return prisma.$transaction(async tx=>{
    const run=await tx.validationRun.findFirst({where:{id:runId,projectId,engineVersion:3,project:{userId}}});
    if(!run)throw new ResearchError("Research snapshot not found.","NOT_FOUND",404);
    const snapshot=await tx.researchSnapshot.findFirst({where:{id:snapshotId,runId}});
    if(!snapshot)throw new ResearchError("Research snapshot not found.","NOT_FOUND",404);
    const evaluation=JSON.parse(snapshot.evaluation) as ResearchEvaluation & {purged?:boolean};
    if(JSON.parse(run.researchState).purged||evaluation.purged)throw new ResearchError("This snapshot was invalidated after source deletion.","SOURCE_PURGED",410);
    const evidence=JSON.parse(snapshot.evidence) as EvidenceRecord[];
    const versionIds=new Set(evidence.flatMap(e=>{
      const memory=e.metadata?.memory as {versionId?:string}|undefined;
      return memory?.versionId?[memory.versionId]:[];
    }));
    const links=await tx.researchEvidenceLink.findMany({where:{evidenceId:{in:evidence.map(e=>e.id).filter(Boolean)}}});
    for(const link of links)versionIds.add(link.versionId);
    for(const versionId of versionIds)await assertMemoryVersionAccess(tx,userId,projectId,versionId);
    const artifacts:ResearchArtifacts|null=snapshot.artifacts?JSON.parse(snapshot.artifacts):null;
    if(artifacts?.decisionBrief)assertDecisionBrief(artifacts.decisionBrief,JSON.parse(snapshot.plan),evaluation,evidence);
    return {protocol:"research-snapshot-export-v1",runId,projectId,snapshotId:snapshot.id,revision:snapshot.revision,
      createdAt:snapshot.createdAt.toISOString(),approvedAt:snapshot.approvedAt?.toISOString()||null,
      plan:JSON.parse(snapshot.plan),evidence,evaluation,report:snapshot.report,
      artifacts,
      audit:evaluation.boundEvaluation?researchAuditBundle(evaluation):null,
      notice:"Saved research snapshot, including withheld candidates and model audit records. This export is not an independent review or human acceptance. Previously exported copies are not automatically deleted when local sources are revoked or removed.",
    };
  },{timeout:15000});
}
