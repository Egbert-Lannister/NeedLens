import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fenceLegacyPrismaWrites, withLegacyWriteFence, StaleRunLeaseError } from "./write-fence";

describe("legacy write fence against a real SQLite database", () => {
  const folder = mkdtempSync(join(tmpdir(), "need2code-lease-"));
  const raw = new PrismaClient({ datasourceUrl: `file:${join(folder, "fence.db").replaceAll("\\", "/")}` });
  const fenced = fenceLegacyPrismaWrites(raw);
  beforeAll(async () => {
    await raw.$executeRawUnsafe('CREATE TABLE ValidationRun (id TEXT PRIMARY KEY, leaseToken TEXT, leaseUntil DATETIME, status TEXT, updatedAt DATETIME)');
    await raw.$executeRawUnsafe('CREATE TABLE AiOutput (id TEXT PRIMARY KEY, projectId TEXT NOT NULL, type TEXT NOT NULL, content TEXT NOT NULL, modelName TEXT, promptVersion TEXT, createdAt DATETIME, updatedAt DATETIME)');
    await raw.$executeRaw`INSERT INTO ValidationRun (id, leaseToken, leaseUntil, status) VALUES ('run', 'owner-a', ${new Date(Date.now() + 60_000)}, 'running')`;
  });
  afterAll(async () => { await raw.$disconnect(); if (resolve(folder).startsWith(resolve(tmpdir()) + sep)) rmSync(folder, { recursive: true, force: true }); });

  it("commits delegated business writes only for the current owner", async () => {
    await withLegacyWriteFence("run", "owner-a", () => fenced.aiOutput.create({ data: { id: "valid", projectId: "p", type: "prd", content: "valid output" } }));
    expect(await raw.aiOutput.count()).toBe(1);
    await raw.$executeRaw`UPDATE ValidationRun SET leaseToken = 'owner-b' WHERE id = 'run'`;
    await expect(withLegacyWriteFence("run", "owner-a", () => fenced.aiOutput.update({ where: { id: "valid" }, data: { content: "stale overwrite" } }))).rejects.toBeInstanceOf(StaleRunLeaseError);
    expect((await raw.aiOutput.findUnique({ where: { id: "valid" } }))?.content).toBe("valid output");
  });

  it("fences transaction callbacks and catch/failure writes after takeover", async () => {
    await expect(withLegacyWriteFence("run", "owner-a", () => fenced.$transaction(async tx => tx.aiOutput.deleteMany()))).rejects.toBeInstanceOf(StaleRunLeaseError);
    await expect(withLegacyWriteFence("run", "owner-a", () => fenced.validationRun.updateMany({ where: { id: "run" }, data: { status: "failed" } }))).rejects.toBeInstanceOf(StaleRunLeaseError);
    expect(await raw.aiOutput.count()).toBe(1);
  });

  it("rejects expired leases even when the owner token matches", async () => {
    await raw.$executeRaw`UPDATE ValidationRun SET leaseUntil = ${new Date(Date.now() - 1)} WHERE id = 'run'`;
    await expect(withLegacyWriteFence("run", "owner-b", () => fenced.aiOutput.deleteMany())).rejects.toBeInstanceOf(StaleRunLeaseError);
  });

  it("rejects paused or cancelled commits and leaves manual writes unaffected", async () => {
    for (const status of ["paused", "cancelled"]) {
      await raw.$executeRaw`UPDATE ValidationRun SET leaseUntil = ${new Date(Date.now() + 60_000)}, status = ${status} WHERE id = 'run'`;
      await expect(withLegacyWriteFence("run", "owner-b", () => fenced.aiOutput.deleteMany())).rejects.toBeInstanceOf(StaleRunLeaseError);
    }
    await fenced.aiOutput.update({ where: { id: "valid" }, data: { content: "manual" } });
    expect((await raw.aiOutput.findUnique({ where: { id: "valid" } }))?.content).toBe("manual");
  });
});
