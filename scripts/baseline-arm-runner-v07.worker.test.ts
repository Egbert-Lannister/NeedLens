// @ts-nocheck -- this harness deliberately loads the fixed baseline's generated runtime, not current app types.
import { test, expect, vi } from "vitest";
import { mkdir, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { OWNER, TARGET, FIXTURES, SOURCES, ensure, sha, fileHash, writeNew } from "./current-agent-acceptance-v07.mjs";
import { verifyComparisonArm } from "./baseline-arm-runner-v07.mjs";
import { createPublicFetch, createPinnedDispatch, assertNoCredentialReflection } from "./baseline-public-fetch-v07.mjs";
import { settleComparisonTerminal, persistComparisonTerminal } from "./comparison-terminal-v07.mjs";
import { assertUnexpandedPlan } from "./baseline-plan-review-v07.mjs";

test.skipIf(process.env.N2C_BASELINE_AUTHORIZED !== "1")("fresh fixed baseline, native workflow and no fabricated research", async () => {
  const arm = path.resolve(process.env.N2C_BASELINE_ARM), output = path.resolve(process.env.N2C_BASELINE_OUTPUT || path.join(arm, "execution")), database = path.join(arm, "research.db");
  ensure(path.dirname(output) === arm && (path.basename(output) === "execution" || /^resume-plan-[\w-]+$/.test(path.basename(output))), "BASELINE_OUTPUT_PATH_INVALID");
  ensure(await fileHash(path.join(arm, "arm-manifest.json")) === process.env.N2C_BASELINE_MANIFEST_SHA256, "BASELINE_WORKER_MANIFEST_CHANGED");
  const manifest = JSON.parse(await readFile(path.join(arm, "arm-manifest.json"), "utf8"));
  await verifyComparisonArm(manifest, arm);
  let review;
  if (process.env.N2C_BASELINE_REVIEW) {
    const file = path.resolve(process.env.N2C_BASELINE_REVIEW);
    ensure([2, 3].includes(manifest.engine) && path.dirname(file) === path.join(arm, "operator-reviews") && /^review-[\w-]+\.json$/.test(path.basename(file)) && await fileHash(file) === process.env.N2C_BASELINE_REVIEW_SHA256, "PLAN_REVIEW_WORKER_BINDING_CHANGED");
    review = JSON.parse(await readFile(file, "utf8"));
    ensure(await fileHash(database) === review.databaseSha256 && review.armManifestSha256 === process.env.N2C_BASELINE_MANIFEST_SHA256, "PLAN_REVIEW_WORKER_DATABASE_CHANGED");
  }
  ensure(manifest.baselinePath === process.env.N2C_BASELINE_SOURCE && process.env.DATABASE_URL === "file:" + database.replaceAll("\\", "/"), "BASELINE_WORKER_ISOLATION_REQUIRED");
  for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "GOOGLE_PLAY_PROXY", "NODE_OPTIONS", "NODE_PATH", "DEEPSEEK_API_KEY", "BROWSER_SIDECAR_URL", "BROWSER_SIDECAR_TOKEN"]) ensure(!process.env[name], "BASELINE_AMBIENT_ROUTE_FORBIDDEN");
  const baseline = manifest.baselinePath, credentials = { gatewayKey: process.env.OPENAI_API_KEY, TAVILY_API_KEY: process.env.TAVILY_API_KEY, FIRECRAWL_API_KEY: process.env.FIRECRAWL_API_KEY, GITHUB_TOKEN: process.env.GITHUB_TOKEN, STACKEXCHANGE_KEY: process.env.STACKEXCHANGE_KEY };
  const calls = path.join(output, "calls"); await mkdir(calls);
  const events = [], guard = createPublicFetch({ context: { caseId: manifest.caseId, ownerId: OWNER, objectiveSha256: sha(manifest.objective), publicOnly: true, credentials }, dispatch: createPinnedDispatch(baseline), journal: async event => { assertNoCredentialReflection(JSON.stringify(event), credentials); events.push({ ...event, rawResponse: undefined, rawResponseBase64: undefined, modelRequest: undefined, publicRequest: undefined }); await writeNew(path.join(calls, String(event.number).padStart(6, "0") + "." + event.type + ".json"), event); } });
  const priorFetch = globalThis.fetch, previousDb = globalThis.prisma; globalThis.fetch = guard.fetch;
  let db, run, project, failure, status = "initializing", modelLabel = "unverified", steps = 0;
  const startedAt = new Date().toISOString(), approvals = [];
  const persist = async action => writeNew(path.join(output, "step-" + String(++steps).padStart(6, "0") + ".json"), { action, at: new Date().toISOString(), run, approvals });
  try {
    // Official SDK transport shim before any provider/client import. Native retry/timeout/parser are unchanged.
    await import(pathToFileURL(path.join(baseline, "node_modules/openai/shims/web.mjs")).href);
    const schemaEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(key)));
    if (!review) execFileSync(process.execPath, [path.join(baseline, "node_modules/prisma/build/index.js"), "migrate", "deploy", "--schema", path.join(baseline, "prisma/schema.prisma")], { cwd: baseline, env: { ...schemaEnv, DATABASE_URL: process.env.DATABASE_URL }, windowsHide: true, stdio: "pipe", timeout: 90_000 });
    const client = await vi.importActual(path.join(baseline, "node_modules/@prisma/client/default.js"));
    db = new client.PrismaClient({ datasourceUrl: process.env.DATABASE_URL }); globalThis.prisma = db;
    if (review) {
      ensure(await db.user.count() === 1 && await db.project.count() === 1 && await db.validationRun.count() === 1, "PLAN_REVIEW_ISOLATED_DATABASE_REQUIRED");
      project = await db.project.findUniqueOrThrow({ where: { id: review.projectId } });
      ensure(project.userId === OWNER && project.ideaDescription === manifest.objective && project.targetUsers === manifest.audience, "PLAN_REVIEW_PROJECT_CHANGED");
    } else {
      ensure(await db.user.count() === 0 && await db.project.count() === 0 && await db.validationRun.count() === 0, "BASELINE_EMPTY_DATABASE_REQUIRED");
      await db.user.create({ data: { id: OWNER, email: "baseline-comparison@example.invalid", passwordHash: "synthetic-not-a-login" } });
      project = await db.project.create({ data: { userId: OWNER, title: "COMPARISON " + FIXTURES[manifest.caseId].title, ideaDescription: manifest.objective, targetUsers: manifest.audience } });
    }
    const actualDb = await vi.importActual(path.join(baseline, "src/lib/db.ts"));
    const targets = await actualDb.prisma.$queryRawUnsafe("PRAGMA database_list");
    ensure(path.resolve(targets.find(t => t.name === "main").file).toLowerCase() === database.toLowerCase(), "BASELINE_DATABASE_ESCAPE");
    const provider = await vi.importActual(path.join(baseline, "src/lib/ai/provider.ts")), config = await provider.getAiClient(OWNER);
    ensure(config.provider === "openai" && config.model === TARGET.model && config.client?.baseURL === TARGET.endpoint && config.client.fetch === guard.fetch, "BASELINE_REAL_MODEL_TRANSPORT_UNPROVEN"); modelLabel = config.label;
    const credential = await vi.importActual(path.join(baseline, "src/lib/credential-context.ts"));
    const controllerPath = manifest.engine === 1 ? "src/lib/agent/orchestrator.ts" : manifest.engine === 3 ? "src/lib/research/dispatch.ts" : "src/lib/research/controller.ts";
    const controller = await vi.importActual(path.join(baseline, controllerPath));
    const request = manifest.engine === 3 ? await vi.importActual(path.join(baseline, "src/lib/research/v3/request.ts")) : null;
    let actionSequence = 0;
    const operation = async (action, body, fn) => {
      if (!request) return fn();
      const record = await db.validationRun.findUniqueOrThrow({ where: { id: run.id }, include: { project: true } });
      ensure(record.engineVersion === 3 && record.project.userId === OWNER, "V3_MUTATION_OWNER_OR_ENGINE_CHANGED");
      const command = { ...body, expectedRevision: JSON.parse(record.researchState).revision, expectedUpdatedAt: record.updatedAt.toISOString(), idempotencyKey: path.basename(output) + ":" + (++actionSequence) + ":" + randomUUID() };
      await writeNew(path.join(output, "command-" + String(actionSequence).padStart(6, "0") + ".json"), { action, body: command });
      return credential.withCredentialUser(OWNER, () => request.researchMutation(record, OWNER, action, command, fn, () => controller.getResearchRun(run.id)));
    };
    run = review ? await controller.getResearchRun(review.runId) : manifest.engine === 1 ? await controller.createValidationRun({ projectId: project.id, objective: manifest.objective }) : await controller.createResearchRun({ projectId: project.id, ...(manifest.engine === 3 ? { ownerId: OWNER, idempotencyKey: "fresh-" + manifest.caseId + "-" + manifest.batch } : {}), objective: manifest.objective, inputKind: ["specific", "sparse"].includes(manifest.caseId) ? "question" : "idea", markets: [{ language: "zh", priority: 1 }, { language: "en", priority: 1 }], sourceIds: SOURCES });
    if (manifest.engine === 1) await db.validationRun.update({ where: { id: run.id }, data: { serverAdvance: false } }); // No scheduler; no other native configuration changes.
    await persist(review ? "restored_review_checkpoint" : "created");
    while (run.status !== "completed" && run.currentStage !== "complete") {
      await verifyComparisonArm(manifest, arm);
      ensure(!["failed", "cancelled", "paused"].includes(run.status), "BASELINE_TERMINAL_OR_OPERATOR_ATTENTION");
      if (manifest.engine === 1) {
        if (run.currentStage === "awaiting_approval") {
          approvals.push({ kind: "conclusion", actor: "isolated_test_operator", at: new Date().toISOString(), scope: "Native artifact measurement, not product/build decision" });
          await credential.withCredentialUser(OWNER, () => controller.approveValidationRun({ runId: run.id, projectId: project.id, approved: true, rationale: "Fixture-scoped measurement; not user content acceptance, spending, outreach or build approval." }));
        } else await credential.withCredentialUser(OWNER, () => controller.advanceValidationRun({ runId: run.id, project }));
        run = await db.validationRun.findUniqueOrThrow({ where: { id: run.id }, include: { steps: true, decisions: true } });
      } else if (run.status === "clarifying") {
        approvals.push({ kind: "clarification", actor: "isolated_test_operator", at: new Date().toISOString(), newEvidence: false });
        const body = { answers: Object.fromEntries(run.research.questions.map(q => [q.id, "Use only the fixed objective, stated audience and equal Chinese/English scope. No geography, interview, survey or payment facts are supplied; preserve unknowns and explicit assumptions."])) };
        run = await operation("clarify", body, () => controller.clarifyResearch(run.id, body));
      } else if (run.status === "awaiting_plan") {
        const plan = run.research.plan;
        assertUnexpandedPlan(plan);
        let reviewed = false;
        if (review && review.runId === run.id && review.revision === run.research.revision && review.planVersion === run.research.planVersion) {
          const row = await db.researchPlan.findUniqueOrThrow({ where: { id: review.planId } });
          ensure(row.runId === run.id && row.revision === review.revision && row.version === review.planVersion && !row.approvedAt && sha(row.data) === review.planDataSha256 && review.confirmedSemanticallySameScope && review.noTargetMarketSourceExpansion, "PLAN_REVIEW_APPROVAL_CHANGED"); reviewed = true;
        }
        ensure(reviewed || plan.objective === manifest.objective && plan.targetUsers === manifest.audience, "BASELINE_PLAN_REQUIRES_OPERATOR_SCOPE_REVIEW");
        approvals.push({ kind: "initial_plan", actor: reviewed ? "root_engineering_operator" : "isolated_test_operator", at: new Date().toISOString(), version: run.research.planVersion, objective: plan.objective, sourceIds: plan.sourceIds, reviewSha256: reviewed ? process.env.N2C_BASELINE_REVIEW_SHA256 : undefined });
        run = await operation("approve-plan", { plan_version: run.research.planVersion }, () => controller.approveResearchPlan(run.id, run.research.planVersion));
      } else if (run.status === "awaiting_approval") {
        approvals.push({ kind: "conclusion", actor: "isolated_test_operator", at: new Date().toISOString(), snapshotId: run.research.snapshotId, scope: "Preserve report for independent review, not endorsement" });
        run = await operation("approve", { snapshot_id: run.research.snapshotId, mode: "report", approved: true }, () => controller.approveResearchConclusion(run.id, { snapshotId: run.research.snapshotId, mode: "report", approved: true }));
      } else {
        const next = run.research.tasks.find(t => ["pending", "running"].includes(t.status));
        if (next?.nextAttemptAt && Date.parse(next.nextAttemptAt) > Date.now()) await new Promise(resolve => setTimeout(resolve, Math.min(1000, Date.parse(next.nextAttemptAt) - Date.now())));
        run = await operation("advance", {}, () => controller.advanceResearchRun(run.id));
      }
      await persist("foreground_advance");
    }
    status = "completed_pending_independent_review";
  } catch (error) {
    failure = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : "BASELINE_EXECUTION_FAILED_DETAILS_IN_NATIVE_RUN";
    status = failure === "BASELINE_PLAN_REQUIRES_OPERATOR_SCOPE_REVIEW" ? "needs_operator_scope_review_not_native_failure" : "failed_not_accepted";
  } finally {
    const terminal = await settleComparisonTerminal({ status, failure, run,
      readRun: db && run ? async () => manifest.engine === 1 ? db.validationRun.findUnique({ where: { id: run.id }, include: { steps: true, decisions: true } }) : (await vi.importActual(path.join(baseline, manifest.engine === 3 ? "src/lib/research/dispatch.ts" : "src/lib/research/controller.ts"))).getResearchRun(run.id) : undefined,
      readMaterials: db && project && manifest.engine === 1 ? async () => ({ comments: await db.publicComment.findMany({ where: { projectId: project.id } }), pages: await db.extractedContent.findMany({ where: { projectId: project.id } }), outputs: await db.aiOutput.findMany({ where: { projectId: project.id } }) }) : undefined,
      disconnect: db ? () => db.$disconnect() : undefined, restore: () => { globalThis.prisma = previousDb; globalThis.fetch = priorFetch; },
      verify: () => verifyComparisonArm(manifest, arm), hashDatabase: db ? () => fileHash(database) : undefined });
    status = terminal.status; failure = terminal.failure; run = terminal.run;
    const finished = events.filter(e => e.type === "finished"), terminalNumbers = new Set(finished.map(e => e.number));
    const metrics = { caseId: manifest.caseId, engine: manifest.engine, status, failure, model: modelLabel, startedAt, endedAt: new Date().toISOString(), sourceCommit: manifest.sourceCommit, sourceSha256: manifest.sourceSha256, physicalRequests: guard.status().physicalRequests, modelRequests: events.filter(e => e.type === "started" && e.service === "model").length, unknownOutcomeRequests: events.filter(e => e.type === "started" && !terminalNumbers.has(e.number)).length, recordedModelUsage: finished.filter(e => e.service === "model").map(e => ({ number: e.number, usageKnown: e.usageKnown, usage: e.usage, costUsd: null })), costUsd: null, approvals, structuredCitationSupport: manifest.engine === 1 ? "unsupported_requires_original_text_review" : "native_v2_not_semantically_accepted", freshResearch: true, qualityAcceptance: false, humanReview: "not_performed", sourceAndDependenciesUnchanged: terminal.sourceAndDependenciesUnchanged, databaseSha256: terminal.databaseSha256, terminalDiagnostics: terminal.terminalDiagnostics };
    Object.assign(metrics, { execution: path.basename(output), continuation: Boolean(review), sourceExecution: review?.sourceExecution, reviewSha256: review ? process.env.N2C_BASELINE_REVIEW_SHA256 : undefined, structuredCitationSupport: manifest.engine === 3 ? "native_v3_not_semantically_accepted" : metrics.structuredCitationSupport });
    const writeTerminal = (name, value) => writeNew(path.join(output, name), value);
    const persistenceFailures = await persistComparisonTerminal(writeTerminal, [["run.json", { run: run || null, legacyMaterials: terminal.materials || null }]]);
    if (persistenceFailures.length) {
      status = "failed_terminal_persistence_not_accepted"; failure ||= "BASELINE_TERMINAL_PERSISTENCE_FAILED";
      Object.assign(metrics, { status, failure, persistenceFailures });
    }
    persistenceFailures.push(...await persistComparisonTerminal(writeTerminal, [["metrics.json", metrics]]));
    if (persistenceFailures.length) { status = "failed_terminal_persistence_not_accepted"; console.error("BASELINE_TERMINAL_PERSISTENCE_FAILED", JSON.stringify({ originalFailure: failure, persistenceFailures })); }
    console.log("BASELINE_ARM_RESULT", JSON.stringify({ caseId: manifest.caseId, engine: manifest.engine, status, modelRequests: metrics.modelRequests, failure }));
  }
  expect(status).toBe("completed_pending_independent_review");
});
