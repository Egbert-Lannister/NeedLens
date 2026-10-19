import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const holder = vi.hoisted(() => ({ client: null as unknown as PrismaClient }));
vi.mock("@/lib/db", () => ({ get prisma() { return holder.client; } }));
import { researchMutation } from "./request";
import { locked, fenced, controlResearch } from "./controller";

const folder = mkdtempSync(path.join(tmpdir(), "need2code-request-cas-"));
const url = `file:${path.join(folder, "test.db").replaceAll("\\", "/")}`;
let userId: string, projectId: string;
beforeAll(async () => {
  holder.client = new PrismaClient({ datasourceUrl: url });
  await holder.client.$executeRawUnsafe("PRAGMA user_version = 0");
  execFileSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe", timeout: 90_000 });
  userId = (await holder.client.user.create({ data: { email: "request-cas@example.invalid", passwordHash: "fixture" } })).id;
  projectId = (await holder.client.project.create({ data: { userId, title: "CAS fixture", ideaDescription: "fixture" } })).id;
}, 120_000);
afterAll(async () => { await holder.client?.$disconnect(); if (path.resolve(folder).startsWith(path.resolve(tmpdir()) + path.sep)) rmSync(folder, { recursive: true, force: true }); });
const fixture = () => holder.client.validationRun.create({ data: { projectId, objective: "fixture", engineVersion: 3, serverAdvance: false, status: "running", currentStage: "planning", researchState: '{"revision":1}' } });
const body = (updatedAt: Date) => ({ expectedRevision: 1, expectedUpdatedAt: updatedAt.toISOString(), idempotencyKey: crypto.randomUUID() });
async function marker(runId: string, interrupt = false) {
  await locked(runId, async (run, token) => {
    await fenced(runId, token, async tx => {
      await tx.aiOutput.create({ data: { projectId: run.projectId, type: runId, content: "one committed logical task" } });
      await tx.validationRun.update({ where: { id: runId }, data: { currentStage: "executing" } });
    });
    if (interrupt) throw Error("Simulated response interruption after commit");
  });
  return "executed";
}

describe("request journal + actual SQLite controller leases", () => {
  it("same request cannot execute the next logical task after a committed response", async () => {
    const run = await fixture(), command = body(run.updatedAt);
    expect(await researchMutation(run, userId, "advance", command, () => marker(run.id), async () => "replayed")).toBe("executed");
    expect(await researchMutation(run, userId, "advance", command, () => marker(run.id), async () => "replayed")).toBe("replayed");
    expect(await holder.client.aiOutput.count({ where: { type: run.id } })).toBe(1);
  });
  it("two tabs sharing an updatedAt token can commit only one task", async () => {
    const run = await fixture();
    const results = await Promise.allSettled([1, 2].map(() => researchMutation(run, userId, "advance", body(run.updatedAt), () => marker(run.id), async () => "replayed")));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(r => r.status === "rejected")).toHaveLength(1);
    expect(await holder.client.aiOutput.count({ where: { type: run.id } })).toBe(1);
    const fresh = await holder.client.validationRun.findUniqueOrThrow({ where: { id: run.id } });
    await expect(researchMutation(fresh, userId, "advance", body(run.updatedAt), () => marker(run.id), async () => "replayed")).rejects.toMatchObject({ code: "STALE_RESEARCH" });
  });
  it("an interrupted accepted request is replayed as current state, never repeated", async () => {
    const run = await fixture(), command = body(run.updatedAt);
    await expect(researchMutation(run, userId, "advance", command, () => marker(run.id, true), async () => "current")).rejects.toThrow("interruption");
    const journal = await holder.client.researchMemoryOperation.findFirstOrThrow({ where: { userId, key: command.idempotencyKey } });
    expect(JSON.parse(journal.result).status).toBe("interrupted");
    expect(await researchMutation(run, userId, "advance", command, () => marker(run.id), async () => "current")).toBe("current");
    expect(await holder.client.aiOutput.count({ where: { type: run.id } })).toBe(1);
  });
  it("stale executor cannot commit or release a replacement lease", async () => {
    const run = await fixture();
    await expect(locked(run.id, async (_current, token) => {
      await holder.client.validationRun.update({ where: { id: run.id }, data: { leaseToken: "new-owner", leaseUntil: new Date(Date.now() + 60_000) } });
      await fenced(run.id, token, tx => tx.aiOutput.create({ data: { projectId, type: run.id, content: "stale" } }));
    })).rejects.toMatchObject({ code: "STALE_EXECUTION" });
    expect(await holder.client.aiOutput.count({ where: { type: run.id } })).toBe(0);
    expect((await holder.client.validationRun.findUniqueOrThrow({ where: { id: run.id } })).leaseToken).toBe("new-owner");
  });
  it.each(["pause","cancel"] as const)("%s interrupts an active lease using a same-revision pre-lease timestamp",async action=>{
    const run=await fixture(),command=body(run.updatedAt);
    await holder.client.validationRun.update({where:{id:run.id},data:{leaseToken:"in-flight",leaseUntil:new Date(Date.now()+60_000),updatedAt:new Date(run.updatedAt.getTime()+1000)}});
    const result=await researchMutation(run,userId,`/api/projects/${projectId}/agent/runs/${run.id}/${action}`,command,()=>controlResearch(run.id,action),()=>controlResearch(run.id,action));
    expect(result.status).toBe(action==="pause"?"paused":"cancelled");
    expect((await holder.client.validationRun.findUniqueOrThrow({where:{id:run.id}})).leaseToken).toBeNull();
    await expect(fenced(run.id,"in-flight",tx=>tx.aiOutput.create({data:{projectId,type:run.id,content:"stale result"}}))).rejects.toMatchObject({code:"STALE_EXECUTION"});
    expect(await holder.client.aiOutput.count({where:{type:run.id}})).toBe(0);
  });
});
