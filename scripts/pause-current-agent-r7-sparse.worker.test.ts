import { test, expect, vi } from "vitest";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { ROOT, OWNER, FIXTURES, safeFolder, verifyPrepared, objectiveFor, ensure, writeNew, fileHash, sha } from "./current-agent-acceptance-v07.mjs";
import { PIN, PROTECTED_TABLES, inspectPinnedR7Failure } from "./inspect-failed-r7-sparse-v07.mjs";
import { BATCH, SOURCE_SHA256, REASON, assertPauseManifest } from "./pause-current-agent-r7-sparse.mjs";
test.skipIf(process.env.N2C_PAUSE_R7_SPARSE_AUTHORIZED !== "1")("owner-scoped production pause, without source/model calls or raw SQL writes", async () => {
  const folder = await safeFolder(BATCH), caseId = process.env.N2C_PAUSE_R7_SPARSE_CASE as keyof typeof FIXTURES;
  ensure(caseId === "sparse" && Object.hasOwn(FIXTURES, caseId), "UNKNOWN_CASE");
  await inspectPinnedR7Failure();
  const manifest = JSON.parse(await readFile(path.join(folder, "manifest.json"), "utf8"));
  assertPauseManifest(manifest);
  const { snapshot } = await verifyPrepared(manifest);
  ensure(snapshot === process.env.N2C_PAUSE_R7_SPARSE_SNAPSHOT, "WRONG_PAUSE_RUNTIME");
  const output = path.resolve(process.env.N2C_PAUSE_R7_SPARSE_OUTPUT!), controlBase = path.join(folder, "operator-controls");
  ensure(output.startsWith(controlBase + path.sep) && path.basename(output) === caseId && (await realpath(output)).toLowerCase() === output.toLowerCase(), "WRONG_CONTROL_OUTPUT");
  const arm = path.join(folder, `${caseId}-engine3`), database = path.join(arm, "research.db");
  ensure((await realpath(database)).toLowerCase() === database.toLowerCase(), "DATABASE_PATH_ALIAS_FORBIDDEN");
  const identity = JSON.parse(await readFile(path.join(arm, "identity.json"), "utf8"));
  ensure(identity.caseId === caseId && identity.sourceSha256 === SOURCE_SHA256, "WRONG_FIXTURE_IDENTITY");
  ensure(!Object.entries(process.env).some(([k, v]) => /(?:API_KEY|TOKEN|SECRET|COOKIE)$/.test(k) && v), "PAUSE_MUST_NOT_RECEIVE_CREDENTIALS");
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  let attemptedNetworkCalls = 0;
  const oldFetch = globalThis.fetch; globalThis.fetch = async () => { attemptedNetworkCalls++; throw Error("NETWORK_FORBIDDEN_IN_PAUSE"); };
  const globals = globalThis as unknown as { prisma?: PrismaClient }, previous = globals.prisma;
  const client = await vi.importActual<{ PrismaClient: new (options: { datasourceUrl: string }) => PrismaClient }>(path.join(ROOT, "node_modules/@prisma/client/default.js"));
  const db = new client.PrismaClient({ datasourceUrl: process.env.DATABASE_URL }); globals.prisma = db;
  try {
    ensure(await db.user.count() === 1 && await db.project.count() === 1 && await db.validationRun.count() === 1, "ISOLATED_FIXTURE_REQUIRED");
    const record = await db.validationRun.findUniqueOrThrow({ where: { id: identity.runId }, include: { project: true } });
    ensure(record.project.userId === OWNER && record.projectId === identity.projectId && record.engineVersion === 3 && record.objective === objectiveFor(caseId) && !record.serverAdvance, "OWNER_OR_FIXTURE_MISMATCH");
    const actualDb = await vi.importActual<{ prisma: PrismaClient }>(path.join(snapshot, "src/lib/db.ts"));
    const target = await actualDb.prisma.$queryRawUnsafe<Array<{ name: string; file: string }>>("PRAGMA database_list");
    ensure(path.resolve(target.find(t => t.name === "main")!.file).toLowerCase() === database.toLowerCase(), "DATABASE_ISOLATION_FAILED");
    const revision = JSON.parse(record.researchState).revision;
    const failedStepsBefore = await db.agentStep.findMany({ where: { runId: record.id, status: "failed" }, orderBy: { sequence: "asc" } });
    const protectedDigest = async () => Object.fromEntries(await Promise.all(PROTECTED_TABLES.map(async table => {
      // Fixed local table names, read-only SELECT. The only mutation below is the formal production API.
      const rows = await db.$queryRawUnsafe<Array<Record<string, unknown>>>(`SELECT * FROM "${table}" ORDER BY id`);
      return [table, { rows: rows.length, sha256: sha(JSON.stringify(rows, (_key, value) => typeof value === "bigint" ? value.toString() : value)) }];
    })));
    const protectedBefore = await protectedDigest();
    const before = { runId: record.id, projectId: record.projectId, owner: record.project.userId, status: record.status, stage: record.currentStage, revision, error: record.error, databaseSha256: await fileHash(database), leaseHeld: Boolean(record.leaseToken), leaseUntil: record.leaseUntil?.toISOString(), observedAt: new Date().toISOString() };
    ensure(before.status === "failed" && before.stage === "analyzing" && before.revision === 1 && before.databaseSha256 === PIN.beforeDatabaseSha256 && !before.leaseHeld && !before.leaseUntil, "R7_FAILED_CHECKPOINT_CHANGED_BEFORE_PAUSE");
    await writeNew(path.join(output, "before.json"), { ...before, reason: REASON, sourceSha256: SOURCE_SHA256 });
    const controller = await vi.importActual<typeof import("../src/lib/research/dispatch")>(path.join(snapshot, "src/lib/research/dispatch.ts"));
    const request = await vi.importActual<typeof import("../src/lib/research/v3/request")>(path.join(snapshot, "src/lib/research/v3/request.ts"));
    const body = { expectedRevision: revision, expectedUpdatedAt: record.updatedAt.toISOString(), idempotencyKey: `operator-${path.basename(path.dirname(output))}-${caseId}` };
    const after = await request.researchMutation(record, OWNER, "pause", body, () => controller.controlResearch(record.id, "pause", {}), () => controller.getResearchRun(record.id));
    const committed = await db.validationRun.findUniqueOrThrow({ where: { id: record.id } });
    expect(committed.error).toBe(record.error);
    expect(await db.agentStep.findMany({ where: { runId: record.id, status: "failed" }, orderBy: { sequence: "asc" } })).toEqual(failedStepsBefore);
    const protectedAfter = await protectedDigest(); expect(protectedAfter).toEqual(protectedBefore);
    expect(after.current_stage).toBe(before.stage); expect(after.research.revision).toBe(before.revision);
    await db.$disconnect();
    await writeNew(path.join(output, "result.json"), { runId: record.id, caseId, action: "pause", before, after: { status: after.status, stage: after.current_stage, revision: after.research.revision, error: committed.error, databaseSha256: await fileHash(database), leaseHeld: Boolean(committed.leaseToken), leaseUntil: committed.leaseUntil?.toISOString() }, reason: REASON, sourceSha256: SOURCE_SHA256, command: body, preservedFailedSteps: failedStepsBefore.length, failureErrorPreserved: committed.error === record.error, protectedResearchTables: { before: protectedBefore, after: protectedAfter, unchanged: true }, attemptedNetworkCalls, pausedAt: new Date().toISOString(), alreadyTerminal: ["completed", "cancelled"].includes(after.status), note: "No evidence, claims, plan, failed step or report edited. The pinned executor had already exited naturally before this formal pause." });
    expect(after.status).toBe("paused");
    if (after.status === "paused") { expect(committed.leaseToken).toBeNull(); expect(committed.leaseUntil).toBeNull(); }
    expect(attemptedNetworkCalls).toBe(0);
    console.log("R7_SPARSE_OPERATOR_PAUSE", JSON.stringify({ caseId, runId: record.id, status: after.status, stage: after.current_stage, sourceSha256: SOURCE_SHA256, attemptedNetworkCalls }));
  } finally { await db.$disconnect(); globals.prisma = previous; globalThis.fetch = oldFetch; }
});
