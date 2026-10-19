import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ValidationRun } from "@prisma/client";
const holder = vi.hoisted(() => ({ run: null as unknown as ValidationRun & { project: { userId: string } }, journal: new Map<string, { requestHash: string; result: string }>(), tick: 0 }));
const recordKey = (where: { userId_scope_key: { userId: string; scope: string; key: string } }) => JSON.stringify(where.userId_scope_key);
vi.mock("@/lib/db", () => ({ prisma: {
  validationRun: {
    findUniqueOrThrow: async () => structuredClone(holder.run),
    updateMany: async ({ where, data }: { where: { updatedAt?: Date; leaseToken?: string }; data: Record<string, unknown> }) => {
      if (where.updatedAt && where.updatedAt.getTime() !== holder.run.updatedAt.getTime()) return { count: 0 };
      if (where.leaseToken && where.leaseToken !== holder.run.leaseToken) return { count: 0 };
      Object.assign(holder.run, data, { updatedAt: new Date(Date.now() + ++holder.tick) }); return { count: 1 };
    },
  },
  researchMemoryOperation: {
    findUnique: async ({ where }: { where: Parameters<typeof recordKey>[0] }) => holder.journal.get(recordKey(where)) || null,
    create: async ({ data }: { data: { userId: string; scope: string; key: string; requestHash: string; result: string } }) => {
      const key = recordKey({ userId_scope_key: { userId: data.userId, scope: data.scope, key: data.key } });
      if (holder.journal.has(key)) throw new Error("Unique constraint");
      holder.journal.set(key, data); return data;
    },
    update: async ({ where, data }: { where: Parameters<typeof recordKey>[0]; data: { result: string } }) => { Object.assign(holder.journal.get(recordKey(where))!, data); return data; },
  },
} }));
import { researchMutation, assertRequestVersion, requestLeaseTimestamp } from "./request";
import { tryAcquireRunLease } from "@/lib/agent/lease";

beforeEach(() => { holder.journal.clear(); holder.tick = 0; holder.run = { id: "run", projectId: "project", engineVersion: 3, updatedAt: new Date("2026-09-28T00:00:00.000Z"), researchState: '{"revision":2}', status: "running", leaseToken: null, leaseUntil: null, project: { userId: "owner" } } as typeof holder.run; });
const body = () => ({ expectedRevision: 2, expectedUpdatedAt: holder.run.updatedAt.toISOString(), idempotencyKey: crypto.randomUUID() });

describe("v3 HTTP request guard and legacy-compatible lease CAS", () => {
  it("rejects stale revision, timestamp and wrong owner before work", async () => {
    const work = vi.fn(async () => "work"), replay = async () => "current";
    await expect(researchMutation(holder.run, "owner", "advance", { ...body(), expectedRevision: 1 }, work, replay)).rejects.toMatchObject({ code: "STALE_RESEARCH" });
    await expect(researchMutation(holder.run, "owner", "advance", { ...body(), expectedUpdatedAt: "2026-09-27T00:00:00.000Z" }, work, replay)).rejects.toMatchObject({ code: "STALE_RESEARCH" });
    await expect(researchMutation(holder.run, "other", "advance", body(), work, replay)).rejects.toMatchObject({ code: "STALE_RESEARCH" });
    expect(work).not.toHaveBeenCalled();
  });
  it("replays duplicate requests without executing another logical task", async () => {
    const command = body(), work = vi.fn(async () => "first"), replay = vi.fn(async () => "latest");
    expect(await researchMutation(holder.run, "owner", "advance", command, work, replay)).toBe("first");
    expect(await researchMutation(holder.run, "owner", "advance", command, work, replay)).toBe("latest");
    expect(work).toHaveBeenCalledTimes(1);
    await expect(researchMutation(holder.run, "owner", "advance", { ...command, extra: "changed" }, work, replay)).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });
  it.each(["pause","/api/projects/project/agent/runs/run/cancel"])("allows same-revision emergency %s despite a lease timestamp change",async action=>{
    const command=body(),work=vi.fn(async()=>"stopped");
    holder.run.updatedAt=new Date("2026-09-28T00:01:00.000Z");holder.run.leaseToken="in-flight";
    expect(await researchMutation(holder.run,"owner",action,command,work,async()=>"latest")).toBe("stopped");
    expect(work).toHaveBeenCalledOnce();
    await expect(researchMutation(holder.run,"other",action,{...command,idempotencyKey:crypto.randomUUID()},work,async()=>"latest")).rejects.toMatchObject({code:"STALE_RESEARCH"});
    await expect(researchMutation(holder.run,"owner",action,{...command,expectedRevision:1,idempotencyKey:crypto.randomUUID()},work,async()=>"latest")).rejects.toMatchObject({code:"STALE_RESEARCH"});
    await expect(researchMutation(holder.run,"owner","resume",{...command,idempotencyKey:crypto.randomUUID()},work,async()=>"latest")).rejects.toMatchObject({code:"STALE_RESEARCH"});
    expect(work).toHaveBeenCalledOnce();
  });
  it("does not retry an interrupted mutation into the next task", async () => {
    const command = body(), work = vi.fn(async () => { throw Error("response interrupted after commit"); });
    await expect(researchMutation(holder.run, "owner", "advance", command, work, async () => "latest")).rejects.toThrow("interrupted");
    expect(await researchMutation(holder.run, "owner", "advance", command, work, async () => "latest")).toBe("latest");
    expect(work).toHaveBeenCalledTimes(1);
    expect([...holder.journal.values()][0].result).toContain("interrupted");
  });
  it("passes the original timestamp to atomic acquisition and tolerates its own lease timestamp change", async () => {
    const command = body();
    await researchMutation(holder.run, "owner", "advance", command, async () => {
      expect(requestLeaseTimestamp()?.toISOString()).toBe(command.expectedUpdatedAt);
      const token = await tryAcquireRunLease("run", undefined, ["running"], requestLeaseTimestamp());
      expect(token).toBeTruthy();
      expect(() => assertRequestVersion(holder.run, "owner", true)).not.toThrow();
      expect(await tryAcquireRunLease("run", undefined, ["running"], new Date(command.expectedUpdatedAt))).toBeNull();
      return "done";
    }, async () => "current");
  });
  it("keeps v2 callers and legacy acquisition compatible without new fields", async () => {
    holder.run.engineVersion = 2;
    expect(await researchMutation(holder.run, "owner", "advance", {}, async () => "v2", async () => "replay")).toBe("v2");
    expect(holder.journal.size).toBe(0);
    expect(await tryAcquireRunLease("run")).toBeTruthy();
  });
});
