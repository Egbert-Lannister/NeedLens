import { prisma } from "@/lib/db";
import { timingSafeEqual } from "node:crypto";
import { getProjectForUser } from "@/lib/project-access";
import { advanceValidationRun } from "@/lib/agent/orchestrator";
import {
  DEFAULT_LEASE_MS,
  releaseRunLease,
  tryAcquireRunLease,
  maintainRunLease,
} from "@/lib/agent/lease";

const DEFAULT_BATCH = 2;

export type AgentQueueTickResult = {
  scanned: number;
  advanced: number;
  skipped: number;
  errors: Array<{ run_id: string; error: string }>;
  results: Array<{
    run_id: string;
    project_id: string;
    status: string;
    current_stage: string;
  }>;
};

/**
 * Advance a small batch of server-driven validation runs.
 * Safe to call from cron every 30–60s; leases prevent double-advance.
 */
export async function tickAgentQueue(input?: {
  limit?: number;
  leaseMs?: number;
}): Promise<AgentQueueTickResult> {
  const limit = Math.min(Math.max(input?.limit ?? DEFAULT_BATCH, 1), 5);
  const leaseMs = input?.leaseMs ?? DEFAULT_LEASE_MS;
  const now = new Date();

  const candidates = await prisma.validationRun.findMany({
    where: {
      serverAdvance: true,
      engineVersion: 1,
      status: { in: ["pending", "running"] },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
    },
    orderBy: { updatedAt: "asc" },
    take: limit,
    select: {
      id: true,
      projectId: true,
      project: { select: { userId: true } },
    },
  });

  const out: AgentQueueTickResult = {
    scanned: candidates.length,
    advanced: 0,
    skipped: 0,
    errors: [],
    results: [],
  };

  for (const candidate of candidates) {
    const acquired = await tryAcquireRunLease(candidate.id, leaseMs);
    if (!acquired) {
      out.skipped += 1;
      continue;
    }

    const stopHeartbeat = maintainRunLease(candidate.id, acquired);
    try {
      const project = await getProjectForUser(
        candidate.projectId,
        candidate.project.userId
      );
      if (!project) {
        out.errors.push({
          run_id: candidate.id,
          error: "Project not found for run owner",
        });
        continue;
      }

      const run = await advanceValidationRun({
        runId: candidate.id,
        project,
        skipLease: true,
        leaseToken: acquired,
      });
      out.advanced += 1;
      out.results.push({
        run_id: run.id,
        project_id: run.projectId,
        status: run.status,
        current_stage: run.currentStage,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Agent queue tick failed";
      if (
        message.includes("approval") ||
        message.includes("not found") ||
        message.includes("already being advanced")
      ) {
        out.skipped += 1;
      } else {
        out.errors.push({ run_id: candidate.id, error: message });
      }
    } finally {
      stopHeartbeat();
      await releaseRunLease(candidate.id, acquired).catch(() => undefined);
    }
  }

  return out;
}

export function assertCronAuthorized(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return {
      ok: false as const,
      status: 503,
      error:
        "CRON_SECRET is not configured. Set it to enable server-side agent advance.",
    };
  }
  const header =
    req.headers.get("authorization")?.trim() ||
    req.headers.get("x-cron-secret")?.trim() ||
    "";
  const bearer = header.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : header;
  // URL credentials leak through browser history, access logs and referrers.
  const provided = Buffer.from(bearer), expected = Buffer.from(secret);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return { ok: false as const, status: 401, error: "Unauthorized cron call" };
  }
  return { ok: true as const };
}
