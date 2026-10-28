import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { timeResearchTransactionPhase } from "../model-recovery";
import { ResearchError } from "../controller";

/** Single transaction boundary for v3 writes. Callers authorize and write using this same tx. */
export async function fenced<T>(runId: string, token: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return timeResearchTransactionPhase("controller.commit", () => prisma.$transaction(async tx => {
    // Take SQLite's write lock before reading authorization or committing results.
    // A read-only lease check leaves the ownership check separate from the write boundary.
    const current=()=>({id:runId,engineVersion:3,leaseToken:token,leaseUntil:{gt:new Date()},status:{notIn:["cancelled","paused"]}});
    const lease=await timeResearchTransactionPhase("controller.commit.fence", () => tx.validationRun.updateMany({where:current(),data:{leaseToken:token}}));
    if (lease.count!==1) throw new ResearchError("Research was paused, cancelled, or taken over. This result was not committed.", "STALE_EXECUTION");
    const result=await timeResearchTransactionPhase("controller.commit.work", () => fn(tx));
    // The transaction may outlive a short/expired lease; rollback every business write.
    if(!await timeResearchTransactionPhase("controller.commit.final_fence", () => tx.validationRun.findFirst({where:current(),select:{id:true}})))throw new ResearchError("Research lease expired before commit. This result was not committed.","STALE_EXECUTION");
    return result;
  }, { timeout: 15_000 }));
}

