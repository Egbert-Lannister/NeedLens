import { prisma } from "@/lib/db";
import { randomUUID } from "node:crypto";

const DEFAULT_LEASE_MS = 180_000;

export async function tryAcquireRunLease(
  runId: string,
  leaseMs = DEFAULT_LEASE_MS,
  statuses = ["pending", "running", "failed"],
  expectedUpdatedAt?: Date
) {
  const now = new Date();
  const token = randomUUID();
  const result = await prisma.validationRun.updateMany({
    where: {
      id: runId,
      status: { in: statuses },
      ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}),
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
    },
    data: { leaseToken: token, leaseUntil: new Date(Date.now() + leaseMs) },
  });
  return result.count === 1 ? token : null;
}

export async function releaseRunLease(runId: string, token: string, tick = true) {
  await prisma.validationRun.updateMany({
    where: { id: runId, leaseToken: token },
    data: {
      leaseToken: null,
      leaseUntil: null,
      ...(tick ? { lastServerTickAt: new Date() } : {}),
    },
  });
}

export async function renewRunLease(runId: string, token: string, leaseMs = DEFAULT_LEASE_MS) {
  const result = await prisma.validationRun.updateMany({
    where: { id: runId, leaseToken: token, leaseUntil: { gt: new Date() } },
    data: { leaseUntil: new Date(Date.now() + leaseMs) },
  });
  return result.count === 1;
}

export function maintainRunLease(runId: string, token: string) {
  const timer = setInterval(() => { void renewRunLease(runId, token).catch(() => undefined); }, DEFAULT_LEASE_MS / 3);
  timer.unref?.();
  return () => clearInterval(timer);
}

export { DEFAULT_LEASE_MS };
