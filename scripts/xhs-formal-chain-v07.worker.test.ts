import { test, vi } from "vitest";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ORIGIN, sha, targetIdentity, verifyManifest, sourceIdentity } from "./xhs-formal-chain-v07.mjs";
import type { EvidenceInput, ResearchPlan, ResearchTaskSpec } from "../src/lib/research/types";

const holder = vi.hoisted(() => ({ db: null as unknown as PrismaClient, modelAttempts: 0 }));
// Only the database target and forbidden model entry are substituted. The real
// request journal, controller, leases, collectDeepPage and persistence all run.
vi.mock("@/lib/db", () => ({ get prisma() { return holder.db; } }));
vi.mock("@/lib/ai/provider", () => ({ getAiClient: () => { holder.modelAttempts++; throw Error("XHS_MODEL_USE_FORBIDDEN"); } }));
import { advanceResearchRun, getResearchRun } from "../src/lib/research/v3/controller";
import { researchMutation } from "../src/lib/research/v3/request";
import { planSchema, researchTaskKey } from "../src/lib/research/v3/planning";
import { createInformationProgress } from "../src/lib/research/v3/information-progress";
import { binding } from "../src/lib/research/deep-connectors/common";
import { matchesRequestedResource } from "../src/lib/research/connectors/catalog";

const enabled = ["live", "synthetic"].includes(process.env.N2C_XHS_FORMAL_MODE || "");
test.skipIf(!enabled)("bounded XHS engineering task through formal lease, checkpoint, private memory and idempotency", async () => {
  const folder = path.resolve(process.env.N2C_XHS_FORMAL_FOLDER!), mode = process.env.N2C_XHS_FORMAL_MODE;
  const manifest = verifyManifest(folder), originalSource = manifest.sourceSha256;
  const target = process.env.N2C_XHS_FORMAL_TARGET!, identity = targetIdentity(target), owner = process.env.BROWSER_COOKIE_OWNER_ID!;
  const token = process.env.BROWSER_SIDECAR_TOKEN!, batches = Number(process.env.N2C_XHS_FORMAL_BATCHES);
  const database = path.join(folder, "engineering.db"), url = `file:${database.replaceAll("\\", "/")}`;
  assert(process.env.DATABASE_URL === url, "XHS_DATABASE_URL_MISMATCH");
  assert(process.env.BROWSER_SIDECAR_URL === ORIGIN, "XHS_SIDECAR_ORIGIN_MISMATCH");
  assert(identity.originalUrlSha256 === process.env.N2C_XHS_FORMAL_TARGET_SHA256, "XHS_TARGET_HASH_MISMATCH");
  assert(!Object.entries(process.env).some(([key, value]) => value && /(?:OPENAI|DEEPSEEK|TAVILY|FIRECRAWL|GITHUB|XHS_COOKIE|XIAOHONGSHU_COOKIE|REDDIT|YOUTUBE|ZH_API)/i.test(key)), "XHS_UNRELATED_CREDENTIAL_ENV");
  assert(Number.isSafeInteger(batches) && batches >= 1 && batches <= 6, "XHS_BATCH_LIMIT");
  assert(realpathSync(database).toLowerCase() === database.toLowerCase(), "XHS_DATABASE_ALIAS");
  const lock = path.join(folder, ".execution-lock");
  assert(!existsSync(lock), "XHS_OPERATOR_INSPECTION_REQUIRED"); mkdirSync(lock);
  const db = new PrismaClient({ datasourceUrl: url }); holder.db = db;
  const actualFetch = globalThis.fetch;
  let calls = 0, leaseChecks = 0;
  const observations: Array<Record<string, unknown>> = [];
  const report: Record<string, unknown> = {
    kind: "xhs-formal-chain-v07", mode, startedAt: new Date().toISOString(), sourceSha256: originalSource,
    target: { canonicalUrl: identity.canonicalUrl, originalUrlSha256: identity.originalUrlSha256 },
    authority: "Operator-authored engineering seed, NOT real user research-plan confirmation. No product research, semantic evaluation or model use.",
    privateByDefault: true, sharingAuthorized: false, originalShareUrlStoredOnlyInIgnoredPrivateEngineeringDb: true,
    rawResponseOrWorkerLogSaved: false, formalDatabaseOpened: false, modelCalls: 0, observations,
    accepted: false, fullV07Acceptance: false,
  };
  try {
    const locations = await db.$queryRawUnsafe<Array<{ name: string; file: string }>>("PRAGMA database_list");
    assert(path.resolve(locations.find(row => row.name === "main")!.file).toLowerCase() === database.toLowerCase(), "XHS_DATABASE_ACTUAL_PATH_MISMATCH");
    assert(await db.user.count() === 0 && await db.project.count() === 0 && await db.validationRun.count() === 0, "XHS_NEW_EMPTY_DATABASE_REQUIRED");
    const projectId = "xhs-engineering-project", runId = "xhs-engineering-run";
    await db.user.create({ data: { id: owner, email: "xhs-engineering@example.invalid", passwordHash: "not-a-login" } });
    const spec: ResearchTaskSpec = { id: "xhs-engineering-root", kind: "extract", sourceId: "xiaohongshu", url: target, language: "zh", hypothesisIds: ["engineering-source-chain"], rationale: "Exact engineering sample: verify real body/replies, checkpoint, ownership and private persistence, NOT product demand", intent: "context", expectedInformation: "Source integration only; no consumer conclusion" };
    const plan: ResearchPlan = planSchema.parse({ objective: spec.rationale, targetUsers: "Engineering integration only", markets: [{ language: "zh", priority: 1 }], hypotheses: [{ id: "engineering-source-chain", question: "Does the registered original persist faithfully and privately through the formal execution chain?", importance: "core", requiresDirectFeedback: false }], sourceIds: ["xiaohongshu"], tasks: [spec], assumptions: ["ENGINEERING_SEED_NOT_USER_PLAN_APPROVAL", "No market inference, model evaluation or cross-project sharing"] });
    const state = { revision: 1, inputKind: "question", markets: plan.markets, sourceIds: plan.sourceIds, answers: {}, messages: [], questions: [], planVersion: 1, round: 1, noProgressRounds: 0, lastEvidenceCount: 0, stopReason: null, sourceStatuses: [], informationProgress: createInformationProgress(), informationKeys: [] };
    await db.project.create({ data: { id: projectId, userId: owner, title: "XHS engineering-only integration", ideaDescription: plan.objective } });
    await db.validationRun.create({ data: { id: runId, projectId, objective: plan.objective, engineVersion: 3, serverAdvance: false, status: "running", currentStage: "executing", researchState: JSON.stringify(state) } });
    // This explicit test seed exercises execution, NOT the application's plan-confirmation UI.
    await db.researchPlan.create({ data: { runId, revision: 1, version: 1, data: JSON.stringify(plan), approvedAt: new Date() } });
    let task = await db.researchTask.create({ data: { runId, revision: 1, taskKey: researchTaskKey(spec), spec: JSON.stringify(spec) } });
    const counts = async () => ({ tasks: await db.researchTask.count(), evidence: await db.researchEvidence.count(), versions: await db.researchDocumentVersion.count(), links: await db.researchEvidenceLink.count(), checkpoints: await db.collectionCheckpointV3.count(), steps: await db.agentStep.count(), usage: await db.researchUsage.count() });
    for (let number = 1; number <= batches; number++) {
      const currentSpec = JSON.parse(task.spec) as ResearchTaskSpec;
      const previous = currentSpec.checkpointId ? await db.collectionCheckpointV3.findUniqueOrThrow({ where: { id: currentSpec.checkpointId } }) : null;
      const previousState = previous ? JSON.parse(previous.state) : null;
      if (previous) assert(previous.status === "available" && previousState.binding === binding("xiaohongshu", { kind: "extract", url: target, language: "zh" }, owner), "XHS_CHECKPOINT_BINDING_MISMATCH");
      const expectedCursor = previousState?.next ? JSON.parse(previousState.next) : undefined;
      let rawResult: Record<string, unknown> | undefined;
      const requestsBefore = calls;
      globalThis.fetch = async (raw, init) => {
        const address = typeof raw === "string" ? raw : raw instanceof URL ? raw.href : raw.url;
        assert(address === `${ORIGIN}/collect` && init?.method === "POST", "XHS_NONREGISTERED_REQUEST");
        const body = JSON.parse(String(init.body));
        assert(body.userId === owner && body.sourceId === "xiaohongshu" && body.url === target && body.kind === "extract", "XHS_REQUEST_SCOPE_MISMATCH");
        assert(JSON.stringify(body.cursor) === JSON.stringify(expectedCursor), "XHS_CURSOR_NOT_FROM_REGISTERED_CHECKPOINT");
        assert(new Headers(init.headers).get("Authorization") === `Bearer ${token}`, "XHS_WRONG_LOCAL_TOKEN");
        const inFlight = await db.validationRun.findUniqueOrThrow({ where: { id: runId } });
        assert(inFlight.leaseToken && inFlight.leaseUntil && inFlight.leaseUntil.getTime() > Date.now(), "XHS_MISSING_ACTIVE_LEASE");
        assert((await db.researchTask.findUniqueOrThrow({ where: { id: task.id } })).status === "running", "XHS_TASK_NOT_RUNNING_UNDER_LEASE");
        await assert.rejects(advanceResearchRun(runId), error => Boolean(error && typeof error === "object" && "code" in error && error.code === "LEASE_BUSY"), "XHS_CONCURRENT_EXECUTOR_NOT_REJECTED");
        leaseChecks++; calls++;
        let response: Response;
        if (mode === "synthetic") {
          const common = { sourceId: "xiaohongshu", url: target, canonicalUrl: target, language: "zh", kind: "discussion", method: "manual_session_visible_dom", completeness: "partial", retrievedAt: new Date().toISOString() };
          response = Response.json({ ok: true, status: "partial", url: target, evidence: [{ ...common, externalId: `note:${identity.noteId}`, text: "Synthetic engineering note, not real feedback", kind: "user_statement" }, { ...common, externalId: `comment:synthetic-${number}`, parentId: `note:${identity.noteId}`, text: `Synthetic engineering reply ${number}`, metadata: { parentRelationship: "content_root_only" } }], ...(number === 1 ? { continuation: { offset: 400 } } : {}), coverage: { body: "partial", replies: "partial", scope: "Synthetic rendered DOM fixture" } });
        } else response = await actualFetch(raw, init);
        rawResult = await response.clone().json() as Record<string, unknown>;
        assert(!JSON.stringify(rawResult).includes(token), "XHS_RESPONSE_CONTAINS_LOCAL_SECRET");
        return response;
      };
      const beforeRun = await db.validationRun.findUniqueOrThrow({ where: { id: runId } });
      const body = { expectedRevision: 1, expectedUpdatedAt: beforeRun.updatedAt.toISOString(), idempotencyKey: `xhs-engineering-advance-${number}` };
      await researchMutation(beforeRun, owner, "advance", body, () => advanceResearchRun(runId), () => getResearchRun(runId));
      const firstCounts = await counts(), firstCalls = calls;
      await researchMutation(beforeRun, owner, "advance", body, () => advanceResearchRun(runId), () => getResearchRun(runId));
      assert(JSON.stringify(await counts()) === JSON.stringify(firstCounts) && calls === firstCalls, "XHS_DUPLICATE_REQUEST_CHANGED_STATE");
      assert(calls === requestsBefore + 1, "XHS_EXPECTED_ONE_PHYSICAL_COLLECTION");
      const finished = await db.researchTask.findUniqueOrThrow({ where: { id: task.id } });
      const result = JSON.parse(finished.result || "{}");
      const items: EvidenceInput[] = result.evidence || [];
      const rows = await db.researchEvidence.findMany({ where: { runId } });
      const saved = rows.map(row => JSON.parse(row.data) as EvidenceInput);
      const originals = (rawResult?.evidence || []) as EvidenceInput[];
      assert(items.every(item => originals.some(original => original.externalId === item.externalId && original.text === item.text)), "XHS_ORIGINAL_TASK_TEXT_MISMATCH");
      assert(items.every(item => saved.some(row => row.externalId === item.externalId && row.text === item.text)), "XHS_PERSISTED_TASK_TEXT_MISMATCH");
      assert(items.every(item => item.sourceId === "xiaohongshu" && matchesRequestedResource("xiaohongshu", target, item.url) && item.metadata?.requiresPrivateAuthorization === true), "XHS_IDENTITY_OR_PRIVATE_METADATA_MISMATCH");
      const documents = await db.researchDocument.findMany();
      assert(documents.every(doc => doc.userId === owner && doc.originProjectId === projectId && doc.visibility === "private"), "XHS_PRIVATE_DOCUMENT_DEFAULT_FAILED");
      assert(await db.researchMemoryGrant.count() === 0 && await db.researchGroupMembership.count() === 0, "XHS_UNAUTHORIZED_SHARING");
      const links = await db.researchEvidenceLink.findMany({ include: { version: true } });
      assert(links.length === rows.length, "XHS_EVIDENCE_LINK_MISSING");
      assert(links.every(link => {
        const evidenceRow = rows.find(row => row.id === link.evidenceId);
        if (!evidenceRow || link.projectId !== projectId) return false;
        const original = JSON.parse(evidenceRow.data) as EvidenceInput, version = JSON.parse(link.version.data) as EvidenceInput;
        return original.externalId === version.externalId && original.text === version.text && original.sourceId === version.sourceId;
      }), "XHS_CONTENT_VERSION_TEXT_MISMATCH");
      const checkpoint = await db.collectionCheckpointV3.findUnique({ where: { runId_revision_taskKey: { runId, revision: 1, taskKey: task.taskKey } } });
      const afterRun = await db.validationRun.findUniqueOrThrow({ where: { id: runId } });
      assert(afterRun.currentStage === "executing" && !afterRun.leaseToken && !afterRun.leaseUntil, "XHS_UNEXPECTED_STAGE_OR_HELD_LEASE");
      const successful = ["available", "partial", "empty"].includes(result.status);
      if (successful && previous) assert((await db.collectionCheckpointV3.findUniqueOrThrow({ where: { id: previous.id } })).status === "consumed", "XHS_CHECKPOINT_NOT_CONSUMED");
      if (successful && rawResult?.continuation) {
        assert(checkpoint && JSON.parse(checkpoint.state).next === JSON.stringify(rawResult.continuation), "XHS_CHECKPOINT_NOT_ATOMICALLY_PERSISTED");
      }
      observations.push({ batch: number, status: result.status || "unknown", taskStatus: finished.status, records: items.length, bodyRecords: items.filter(item => !item.parentId).length, replyRecords: items.filter(item => item.parentId).length, totalEvidenceRows: rows.length, totalPrivateDocuments: documents.length,
        recordsFingerprint: sha(JSON.stringify(items.map(item => [sha(item.externalId || ""), sha(item.text)]))), originalAndPersistedTextMatch: true, linkedContentVersionsMatch: true, correctOriginalIdentity: true, privateMetadataAndDocuments: true,
        checkpointConsumed: Boolean(previous && successful), checkpointCreated: Boolean(checkpoint), checkpointPagesRead: checkpoint?.pagesRead || null, cursorFromRegisteredCheckpoint: true, duplicateRequestNoCallOrMutation: true, activeLeaseAndConcurrentRejection: true,
        coverage: result.coverage, scrollGeometry: rawResult?.scrollGeometry || null,
      });
      if (!successful || finished.status !== "completed" || !checkpoint || number === batches) break;
      const request = JSON.parse(checkpoint.request) as ResearchTaskSpec;
      const nextSpec = { ...request, id: `engineering-continuation-${number}`, checkpointId: checkpoint.id };
      task = await db.researchTask.create({ data: { runId, revision: 1, taskKey: researchTaskKey(nextSpec), spec: JSON.stringify(nextSpec) } });
    }
    assert(holder.modelAttempts === 0 && await db.researchUsage.count({ where: { model: { not: "source/xiaohongshu" } } }) === 0, "XHS_MODEL_CALL_OCCURRED");
    assert(await db.user.count() === 1 && await db.project.count() === 1 && await db.validationRun.count() === 1, "XHS_SCOPE_EXPANDED");
    assert(sourceIdentity() === originalSource, "XHS_SOURCE_CHANGED_DURING_EXECUTION");
    Object.assign(report, { finishedAt: new Date().toISOString(), calls, leaseChecks, modelAttempts: holder.modelAttempts, remainingCheckpointCount: await db.collectionCheckpointV3.count({ where: { status: "available" } }),
      engineeringChecksPassed: true, actualBodyAndReplyObserved: mode === "live" && observations.some(item => Number(item.bodyRecords) > 0 && Number(item.replyRecords) > 0),
      syntheticBodyAndReplyObserved: mode === "synthetic" && observations.some(item => Number(item.bodyRecords) > 0 && Number(item.replyRecords) > 0),
      accepted: mode === "live" && observations.every(item => ["available", "partial", "empty"].includes(String(item.status))) && observations.some(item => Number(item.bodyRecords) > 0 && Number(item.replyRecords) > 0),
      acceptanceScope: "Only exact-source collection, private persistence, lease exclusion and duplicate-request idempotency. Not full reply completeness, true double-tab UI, product research or semantic acceptance." });
  } catch (error) {
    report.failure = error instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : "XHS_ENGINEERING_CHECK_FAILED";
    throw new Error(String(report.failure));
  } finally {
    globalThis.fetch = actualFetch;
    await db.$disconnect();
    // No stdout/report carries raw task input, original text, owner, Cookie or token.
    const serialized = JSON.stringify(report, null, 2);
    const shareQuery = new URL(target).search;
    const safe = !serialized.includes(token) && !serialized.includes(owner) && (!shareQuery || !serialized.includes(shareQuery)) && !serialized.includes("xsec_token=");
    writeFileSync(path.join(folder, "report.json"), (safe ? serialized : JSON.stringify({ accepted: false, failure: "XHS_REPORT_REDACTION_REJECTED", rawOutputSaved: false })) + "\n", { flag: "wx" });
    assert(safe, "XHS_REPORT_REDACTION_REJECTED");
    // Preserve lock and execution-started marker; this harness is never silently rerun.
  }
});
