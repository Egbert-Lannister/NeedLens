import type { Prisma } from "@prisma/client";
import type { EvidenceInput } from "../types";
import { assertMemoryVersionAccess } from "../memory/query";

/** Resolve evidence dependencies without owning transactions or scheduling model calls. */
export async function authorizedEvidence(tx:Prisma.TransactionClient,userId:string,projectId:string,evidence:EvidenceInput[]) {
  const versions=new Set(evidence.flatMap(e=>{const memory=e.metadata?.memory as {versionId?:string}|undefined;return memory?.versionId?[memory.versionId]:[];}));
  for(const versionId of versions)await assertMemoryVersionAccess(tx,userId,projectId,versionId);
}

