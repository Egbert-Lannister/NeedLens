import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { ValidationRun } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ResearchError } from "../controller";

const context = new AsyncLocalStorage<{ userId:string; revision:number; updatedAt:string }>();
export const requestLeaseTimestamp = () => context.getStore()?.updatedAt ? new Date(context.getStore()!.updatedAt) : undefined;
export function assertRequestVersion(run: ValidationRun, userId: string, acquired = false) {
  const expected = context.getStore();
  if (!expected) return; // Internal harnesses still enter owner-scoped controller locks.
  if (expected.userId !== userId || JSON.parse(run.researchState).revision !== expected.revision || (!acquired && run.updatedAt.toISOString() !== expected.updatedAt))
    throw new ResearchError("Research changed in another tab. Refresh before applying this operation.","STALE_RESEARCH",409);
}

/** Request journal stores control identifiers, never original research text. */
export async function researchMutation<T>(run: ValidationRun, userId: string, action: string, body: Record<string,unknown>, fn:()=>Promise<T>, replay:()=>Promise<T>) {
  if (run.engineVersion !== 3) return fn();
  const input = z.object({expectedRevision:z.number().int().positive(),expectedUpdatedAt:z.string().datetime(),idempotencyKey:z.string().min(8).max(160)}).parse(body);
  const scope=`research-run:${run.id}:${action}`;
  const requestHash=createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const prior=await prisma.researchMemoryOperation.findUnique({where:{userId_scope_key:{userId,scope,key:input.idempotencyKey}}});
  if(prior){if(prior.requestHash!==requestHash)throw new ResearchError("Idempotency key was reused with different content.","IDEMPOTENCY_CONFLICT");return replay();}
  return context.run({userId,revision:input.expectedRevision,updatedAt:input.expectedUpdatedAt},async()=>{
    const current=await prisma.validationRun.findUniqueOrThrow({where:{id:run.id},include:{project:true}});
    // Stop controls must be able to revoke an in-flight lease whose acquisition or
    // heartbeat changed updatedAt. They still require the same owner and revision.
    const emergencyStop=/(?:^|\/)(?:pause|cancel)$/.test(action);
    assertRequestVersion(current,current.project.userId,emergencyStop);
    try {await prisma.researchMemoryOperation.create({data:{userId,scope,key:input.idempotencyKey,requestHash,result:JSON.stringify({runId:run.id,revision:input.expectedRevision,status:"accepted"})}});}
    catch(error){const duplicate=await prisma.researchMemoryOperation.findUnique({where:{userId_scope_key:{userId,scope,key:input.idempotencyKey}}});if(duplicate?.requestHash===requestHash)return replay();throw error;}
    try {
      const result=await fn();
      await prisma.researchMemoryOperation.update({where:{userId_scope_key:{userId,scope,key:input.idempotencyKey}},data:{result:JSON.stringify({runId:run.id,status:"completed"})}});
      return result;
    } catch(error) {
      // A failed action can have committed a checkpoint before an interrupted response.
      // Never replay the same key into the next logical task; refresh + a new key resumes.
      await prisma.researchMemoryOperation.update({where:{userId_scope_key:{userId,scope,key:input.idempotencyKey}},data:{result:JSON.stringify({runId:run.id,status:"interrupted"})}});
      throw error;
    }
  });
}
