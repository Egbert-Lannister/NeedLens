import { prisma } from "@/lib/db";

const DEFAULT_LEASE_MS = 180_000;

export async function tryAcquireRunLease(
  runId: string,
  leaseMs = DEFAULT_LEASE_MS
) {
  const now = new Date();
  const result = await prisma.validationRun.updateMany({
    where: {
      id: runId,
      status: { in: ["pending", "running"] },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
    },
    data: { leaseUntil: new Date(Date.now() + leaseMs) },
  });
  return result.count === 1;
}

export async function releaseRunLease(runId: string, tick = true) {
  await prisma.validationRun.update({
    where: { id: runId },
    data: {
      leaseUntil: null,
      ...(tick ? { lastServerTickAt: new Date() } : {}),
    },
  });
}

export { DEFAULT_LEASE_MS };
