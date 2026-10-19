import { test, expect, vi } from "vitest";
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ROOT, TARGETS, readManifest, publicRequestAllowed, sha, summarizePages } from "./source-depth-acceptance-v07.mjs";
import type { EvidenceInput, ResearchPlan, ResearchTaskSpec } from "../src/lib/research/types";

const holder = vi.hoisted(() => ({ db: null as unknown as PrismaClient }));
// Only isolate the DB and forbid model use. Collection/parser/controller are real.
vi.mock("@/lib/db", () => ({ get prisma() { return holder.db; } }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: () => { throw Error("SOURCE_PROBE_MODEL_CALL_FORBIDDEN"); } }));
import { advanceResearchRun } from "../src/lib/research/v3/controller";
import { planSchema, researchTaskKey } from "../src/lib/research/v3/planning";
import { createInformationProgress } from "../src/lib/research/v3/information-progress";

type Observation = { targetId: string; executionId: string; createdCheckpointId?: string; [key: string]: unknown };
const enabled = Boolean(process.env.N2C_SOURCE_DEPTH_BATCH);
test.skipIf(!enabled)("explicit one-page public source observation through real lease-fenced v3 persistence", async () => {
  const batch = process.env.N2C_SOURCE_DEPTH_BATCH!, mode = process.env.N2C_SOURCE_DEPTH_MODE;
  const { folder, manifest } = readManifest(batch);
  const database = path.join(folder, "source-probe.db"), databaseUrl = `file:${database.replaceAll("\\", "/")}`;
  const actualFetch = globalThis.fetch;
  // Preparation and module imports must not issue any network requests.
  globalThis.fetch = async () => { throw Error("SOURCE_PROBE_NETWORK_NOT_AUTHORIZED"); };
  const lock = path.join(folder, ".step-lock");
  expect(existsSync(lock), "An active or interrupted step requires operator inspection; no automatic lock stealing").toBe(false);
  mkdirSync(lock);
  let db: PrismaClient | undefined;
  try {
    if (mode === "prepare") {
      expect(existsSync(database)).toBe(false);
      writeFileSync(database, "", { flag: "wx" });
      execFileSync(process.execPath, [path.join(ROOT, "node_modules/prisma/build/index.js"), "migrate", "deploy"], { cwd: ROOT, env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "pipe", windowsHide: true, timeout: 120_000 });
    }
    expect(realpathSync(database).toLowerCase()).toBe(database.toLowerCase());
    db = new PrismaClient({ datasourceUrl: databaseUrl }); holder.db = db;
    const locations = await db.$queryRawUnsafe<Array<{ name: string; file: string }>>("PRAGMA database_list");
    expect(path.resolve(locations.find(row => row.name === "main")!.file).toLowerCase()).toBe(database.toLowerCase());
    const userId = "source-depth-engineering-owner";
    const specFor = (target: typeof TARGETS[number]): ResearchTaskSpec => ({ id: `root-${target.id}`, kind: "extract", sourceId: target.sourceId, url: target.url, language: target.language, region: target.region, hypothesisIds: ["source-capability"], rationale: "Engineering acceptance of exact original identity, real replies, pagination and persistence; not demand research", intent: "context", expectedInformation: "Actual access, body/replies and source-provided checkpoint" });
    if (mode === "prepare") {
      await db.user.create({ data: { id: userId, email: "source-depth-engineering@example.invalid", passwordHash: "not-a-login" } });
      for (const target of TARGETS) {
        const spec = specFor(target), projectId = `probe-project-${target.id}`, runId = `probe-run-${target.id}`;
        const plan: ResearchPlan = planSchema.parse({ objective: spec.rationale, targetUsers: "Engineering source integration only, no market conclusions", markets: [{ language: target.language, region: target.region, priority: 1 }], hypotheses: [{ id: "source-capability", question: "Can the explicitly registered public original and its accessible replies be collected accurately?", importance: "core", requiresDirectFeedback: false }], sourceIds: [target.sourceId], tasks: [spec], assumptions: ["Fixed engineering operator plan; no model planning and no user demand validation"] });
        const state = { revision: 1, inputKind: "question", markets: plan.markets, sourceIds: plan.sourceIds, answers: {}, messages: [], questions: [], planVersion: 1, round: 1, noProgressRounds: 0, lastEvidenceCount: 0, sourceStatuses: [], informationProgress: createInformationProgress(), informationKeys: [] };
        await db.project.create({ data: { id: projectId, userId, title: target.id, ideaDescription: plan.objective } });
        await db.validationRun.create({ data: { id: runId, projectId, objective: plan.objective, engineVersion: 3, serverAdvance: false, status: "running", currentStage: "executing", researchState: JSON.stringify(state) } });
        await db.researchPlan.create({ data: { runId, revision: 1, version: 1, data: JSON.stringify(plan), approvedAt: new Date() } });
        await db.researchTask.create({ data: { runId, revision: 1, taskKey: researchTaskKey(spec), spec: JSON.stringify(spec) } });
      }
      console.log("SOURCE_DEPTH_PREPARED_ZERO_NETWORK", JSON.stringify({ batch, targets: TARGETS.map(t => t.id), sourceSha256: manifest.sourceSha256 }));
      return;
    }
    expect(process.env.N2C_SOURCE_DEPTH_AUTHORIZED).toBe("1");
    expect(["step", "refresh"]).toContain(mode);
    const target = TARGETS.find(t => t.id === process.env.N2C_SOURCE_DEPTH_TARGET); expect(target).toBeTruthy();
    const runId = `probe-run-${target!.id}`, projectId = `probe-project-${target!.id}`;
    const run = await db.validationRun.findUniqueOrThrow({ where: { id: runId }, include: { project: true } });
    expect(run.projectId).toBe(projectId); expect(run.project.userId).toBe(userId); expect(run.engineVersion).toBe(3); expect(run.currentStage).toBe("executing"); expect(run.status).toBe("running"); expect(run.serverAdvance).toBe(false);
    expect(await db.user.count()).toBe(1); expect(await db.project.count()).toBe(TARGETS.length);
    loadEnvConfig(ROOT); // Existing source credentials only. DB is explicit; model requests are forbidden.
    const executionId = `${new Date().toISOString().replaceAll(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
    writeFileSync(path.join(lock, "owner.json"), JSON.stringify({ executionId, pid: process.pid, targetId: target!.id, mode }));
    const observationsDir = path.join(folder, "observations"); mkdirSync(observationsDir, { recursive: true });
    const prior: Observation[] = readdirSync(observationsDir).filter(n => n.endsWith(".json")).sort().map(n => JSON.parse(readFileSync(path.join(observationsDir, n), "utf8"))).filter(x => x.targetId === target!.id);
    let task = await db.researchTask.findFirst({ where: { runId, status: { in: ["pending", "running"] } }, orderBy: { createdAt: "asc" } });
    if (mode === "refresh") {
      expect(task, "Finish or inspect a pending task before explicit reread").toBeNull();
      const spec = { ...specFor(target!), id: `reread-${executionId}` };
      task = await db.researchTask.create({ data: { runId, revision: 1, taskKey: `engineering-explicit-reread:${executionId}`, spec: JSON.stringify(spec) } });
    } else if (!task) {
      const checkpoint = await db.collectionCheckpointV3.findFirst({ where: { runId, revision: 1, status: "available" }, orderBy: { createdAt: "asc" } });
      if (!checkpoint) { console.log("SOURCE_DEPTH_NO_REGISTERED_CONTINUATION", JSON.stringify({ targetId: target!.id, acceptance: summarizePages([], prior) })); return; }
      const request = JSON.parse(checkpoint.request) as ResearchTaskSpec;
      if (request.notBefore && request.notBefore > Date.now()) { console.log("SOURCE_DEPTH_PROVIDER_BACKOFF", JSON.stringify({ targetId: target!.id, notBefore: request.notBefore })); return; }
      const spec = { ...request, id: `continue-${checkpoint.id}`, checkpointId: checkpoint.id };
      task = await db.researchTask.create({ data: { runId, revision: 1, taskKey: researchTaskKey(spec), spec: JSON.stringify(spec) } });
    }
    expect(task).toBeTruthy();
    if (task!.nextAttemptAt && task!.nextAttemptAt.getTime() > Date.now()) { console.log("SOURCE_DEPTH_PROVIDER_BACKOFF", JSON.stringify({ targetId: target!.id, notBefore: task!.nextAttemptAt.toISOString() })); return; }
    const spec = JSON.parse(task!.spec) as ResearchTaskSpec;
    expect(spec.sourceId).toBe(target!.sourceId); expect(spec.url).toBe(target!.url); expect(spec.language).toBe(target!.language); expect(spec.region).toBe(target!.region);
    const output = path.join(folder, executionId); mkdirSync(output);
    const requests: Array<Record<string, unknown>> = [], secretValues = Object.entries(process.env).filter(([key, value]) => /API_KEY|TOKEN|SECRET|COOKIE/i.test(key) && value && value.length >= 8).map(([, value]) => value!);
    const safeBytes = (raw: Buffer) => { for (const value of secretValues) expect(raw.includes(Buffer.from(value)), "Configured secret found in response; raw persistence rejected").toBe(false); return raw; };
    globalThis.fetch = async (raw, init) => {
      const url = typeof raw === "string" ? raw : raw instanceof URL ? raw.href : raw.url;
      const method = init?.method || (raw instanceof Request ? raw.method : "GET");
      expect(publicRequestAllowed(url, method), "Nonregistered or non-GET network request forbidden").toBe(true);
      const number = requests.length + 1, record: Record<string, unknown> = { number, url, method, startedAt: new Date().toISOString() }; requests.push(record);
      try {
        const response = await actualFetch(raw, init), bytes = safeBytes(Buffer.from(await response.clone().arrayBuffer()));
        writeFileSync(path.join(output, `${number}.response.raw`), bytes, { flag: "wx" });
        Object.assign(record, { status: response.status, bytes: bytes.length, sha256: sha(bytes), responseUrl: response.url, endedAt: new Date().toISOString() });
        return response;
      } catch (error) { record.failureType = error instanceof Error ? error.name : "unknown"; throw error; }
      finally { writeFileSync(path.join(output, `${number}.request-observation.json`), JSON.stringify(record, null, 2) + "\n"); }
    };
    const before = await db.researchDocumentVersion.count();
    await advanceResearchRun(runId); // Exactly one real leased logical task. Never enter model stages.
    const finished = await db.researchTask.findUniqueOrThrow({ where: { id: task!.id } });
    const afterRun = await db.validationRun.findUniqueOrThrow({ where: { id: runId } });
    const result = finished.result ? JSON.parse(finished.result) : { status: "failed", error: "No saved task result" };
    const created = await db.collectionCheckpointV3.findUnique({ where: { runId_revision_taskKey: { runId, revision: 1, taskKey: finished.taskKey } } });
    const previousCheckpoint = spec.checkpointId ? await db.collectionCheckpointV3.findUniqueOrThrow({ where: { id: spec.checkpointId } }) : null;
    const items = (result.evidence || []) as EvidenceInput[];
    const persisted = await db.researchEvidence.findMany({ where: { runId }, include: undefined });
    const persistedData = persisted.map(e => ({ id: e.id, data: JSON.parse(e.data) as EvidenceInput }));
    const persistedAll = items.filter(e => e.text.trim()).every(item => persistedData.some(e => e.data.externalId === item.externalId && e.data.sourceId === item.sourceId && e.data.text === item.text));
    const linkCount = await db.researchEvidenceLink.count({ where: { projectId } });
    const observation = { targetId: target!.id, executionId, mode, observedAt: new Date().toISOString(), operatorPlan: "fixed_engineering_not_model_planned_research", sourceSha256: manifest.sourceSha256, status: result.status, taskStatus: finished.status, runStatus: afterRun.status, taskId: task!.id,
      consumedCheckpointId: spec.checkpointId, consumedCheckpointStatus: previousCheckpoint?.status, checkpointCreatedByExecution: prior.find(o => o.createdCheckpointId === spec.checkpointId)?.executionId,
      createdCheckpointId: created?.id, remainingCheckpoint: Boolean(created), coverage: result.coverage, retryAfterMs: result.retryAfterMs, error: result.error,
      items: items.map(item => ({ externalId: item.externalId, parentId: item.parentId, kind: item.kind, textLength: item.text.length, contentHash: sha(item.text), updatedAt: item.metadata?.updatedAt, method: item.method })),
      rawRequests: requests, persistence: { originalsMatchSavedTask: persistedAll, evidenceRows: persisted.length, linkedRows: linkCount, documentVersionsBefore: before, documentVersionsAfter: await db.researchDocumentVersion.count(), allEvidenceLinked: linkCount === persisted.length },
      limits: "Real original response + formal production execution/persistence; no model, no manual login, no original editing. A new version counts as an observed edit only if the SAME external ID has different real collected content across calls." };
    writeFileSync(path.join(observationsDir, `${executionId}.json`), safeBytes(Buffer.from(JSON.stringify(observation, null, 2) + "\n")), { flag: "wx" });
    console.log("SOURCE_DEPTH_OBSERVATION", JSON.stringify({ targetId: target!.id, status: result.status, persistence: observation.persistence, acceptance: summarizePages([observation], prior) }));
    expect(persistedAll).toBe(true); expect(linkCount).toBe(persisted.length);
    if (["available", "partial", "empty"].includes(result.status) && previousCheckpoint) expect(previousCheckpoint.status).toBe("consumed");
    expect(afterRun.currentStage).toBe("executing");
    expect(await db.researchUsage.count({ where: { runId, model: { not: `source/${target!.sourceId}` } } })).toBe(0);
  } finally {
    globalThis.fetch = actualFetch; await db?.$disconnect();
    // Remove only our exact, already-resolved lock directory; no recursive deletion.
    const { unlinkSync, rmdirSync } = await import("node:fs");
    if (existsSync(path.join(lock, "owner.json"))) unlinkSync(path.join(lock, "owner.json"));
    rmdirSync(lock);
  }
});
