import { AsyncLocalStorage } from "node:async_hooks";
import type { Prisma, PrismaClient } from "@prisma/client";

type Fence = { runId: string; token: string };
const leaseContext = new AsyncLocalStorage<Fence>();
const writeMethods = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert", "delete", "deleteMany"]);
export class StaleRunLeaseError extends Error {
  constructor() { super("Research lease expired or was replaced; stale results were discarded"); this.name = "StaleRunLeaseError"; }
}

export function withLegacyWriteFence<T>(runId: string, token: string, work: () => Promise<T>) {
  return leaseContext.run({ runId, token }, work);
}

async function lockFence(tx: Prisma.TransactionClient, fence: Fence) {
  // This no-op write acquires the SQLite write lock before checking the lease.
  // Checking outside this transaction would leave a takeover/write race.
  const result = await tx.validationRun.updateMany({
    where: { id: fence.runId, leaseToken: fence.token, leaseUntil: { gt: new Date() }, status: { notIn: ["paused", "cancelled", "completed"] } },
    data: { leaseToken: fence.token },
  });
  if (result.count !== 1) throw new StaleRunLeaseError();
}

/** Covers delegated legacy import/analysis helpers as well as run/step finalization.
 * Outside an explicit legacy lease context, Prisma behavior is unchanged.
 */
export function fenceLegacyPrismaWrites(base: PrismaClient): PrismaClient {
  return new Proxy(base, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      const fence = leaseContext.getStore();
      if (!fence) return typeof value === "function" ? value.bind(target) : value;
      if (key === "$transaction") {
        return (work: unknown, options?: object) => {
          if (typeof work !== "function") throw new Error("Legacy fenced transactions must use the callback form");
          return target.$transaction(async (tx) => { await lockFence(tx, fence); return work(tx); }, options);
        };
      }
      if (key === "$executeRaw" || key === "$executeRawUnsafe") {
        return (...args: unknown[]) => target.$transaction(async (tx) => {
          await lockFence(tx, fence);
          return Reflect.apply(Reflect.get(tx, key), tx, args);
        });
      }
      if (typeof key === "string" && !key.startsWith("$") && value && typeof value === "object") {
        return new Proxy(value, {
          get(delegate, method) {
            const operation = Reflect.get(delegate, method);
            if (typeof operation !== "function") return operation;
            if (!writeMethods.has(String(method))) return operation.bind(delegate);
            return (...args: unknown[]) => target.$transaction(async (tx) => {
              await lockFence(tx, fence);
              const txDelegate = Reflect.get(tx, key);
              return Reflect.apply(Reflect.get(txDelegate, method), txDelegate, args);
            });
          },
        });
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
