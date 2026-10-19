import { test, expect, vi } from "vitest";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import type { ResearchRunView } from "../src/lib/research/types";
import { ROOT, OWNER, KIND, TARGET, FIXTURES, objectiveFor, ensure, assertNoSecrets, safeFailure, sha, treeDigest } from "./current-agent-acceptance-v07.mjs";
import { verifyExperiment, assertExperimentScope, assertExperimentEvidence, HISTORY_TABLES, preservedHistory, assertHistoryPreserved, evidenceMapping, assertExperimentWorker, bindExperimentTransport, auditPhaseTwo, assertPhaseTwoComplete, modelRequestHypotheses, readExperimentAuthorization, assertSyntheticEvidence, auditSyntheticConclusion, MARKER } from "./experiment-result-timeout-acceptance-v07.mjs";
import { assertClientTarget } from "./continue-benchmark-v07.mjs";

type Json = Record<string, unknown>;
test.skipIf(process.env.N2C_EXPERIMENT_AUTHORIZED !== "1")("synthetic self-report through real production experiment revision, idempotency and scoped model continuation", async () => {
  const network = createRequire(import.meta.url)("./experiment-result-network-v07.cjs") as {policy:string;state:{denied:boolean;attempts:number};withModelEgress:<T>(fn:()=>T)=>T};
  ensure(network.policy === "model_only_v1" && process.env.NODE_OPTIONS?.includes("experiment-result-network-v07.cjs"),"EXPERIMENT_PRELOADED_NETWORK_GUARD_REQUIRED");
  const { folder, manifest, source, input } = await verifyExperiment(process.env.N2C_EXPERIMENT_BATCH!, process.env.N2C_EXPERIMENT_MANIFEST_SHA!);
  await readExperimentAuthorization(process.env.N2C_EXPERIMENT_AUTH_FILE!, process.env.N2C_EXPERIMENT_AUTH_SHA!, manifest, process.env.N2C_EXPERIMENT_MANIFEST_SHA!);
  const execution = process.env.N2C_EXPERIMENT_EXECUTION!; ensure(/^[\w-]+$/.test(execution), "EXPERIMENT_EXECUTION_REQUIRED");
  const arm = path.join(folder, `${source.caseId}-engine3`), output = path.join(arm, execution), snapshot = manifest.runtime.root, database = path.join(arm, "research.db");
  ensure(process.env.N2C_EXPERIMENT_SNAPSHOT === snapshot && process.env.DEBUG === "false" && process.env.WEB_SEARCH_PROVIDER === manifest.sourceConfiguration.searchProvider && process.env.RESEARCH_AGENT_ENGINE === "v3", "EXPERIMENT_RUNTIME_CONFIGURATION_CHANGED");
  ensure((await realpath(database)).toLowerCase() === database.toLowerCase(), "EXPERIMENT_DATABASE_PATH_ALIAS");
  const lock = JSON.parse(await readFile(path.join(arm, ".active-execution/owner.json"), "utf8")), registeredChild = JSON.parse(await readFile(path.join(arm, ".active-execution/child.json"), "utf8"));
  const workerIdentity = assertExperimentWorker(lock, registeredChild, execution);
  const secrets = Object.entries(process.env).filter(([k, v]) => /API_KEY|TOKEN|SECRET|COOKIE|STACKEXCHANGE_KEY/i.test(k) && v && v.length >= 8).map(([, v]) => v!);
  const bytes = (value: unknown) => { const b = Buffer.from(JSON.stringify(value, (_k, v) => typeof v === "bigint" ? Number(v) : v, 2) + "\n"); assertNoSecrets(b, secrets); return b; };
  const save = (name: string, value: unknown) => writeFile(path.join(output, name), bytes(value), { flag: "wx" });
  await mkdir(path.join(output, "calls")); await mkdir(path.join(output, "checkpoints"));
  await save("worker-identity.json", workerIdentity);
  const globals = globalThis as unknown as { prisma?: PrismaClient }, previous = globals.prisma, originalUrl = process.env.DATABASE_URL, realFetch = globalThis.fetch;
  process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
  const actualClient = await vi.importActual<{ PrismaClient: new (options: { datasourceUrl: string }) => PrismaClient }>(path.join(snapshot, "node_modules/@prisma/client/default.js"));
  const db = new actualClient.PrismaClient({ datasourceUrl: process.env.DATABASE_URL }); globals.prisma = db;
  const started = Date.now(), approvals: Json[] = [], transitions: Json[] = [], calls: Json[] = [], observedHypotheses = new Set<string>();
  let resultBinding: { resultId: string; experimentId: string; experimentVersion: number } | undefined, sourceBlocked = false;
  let experimentDirty: string[] = [], phase2Final: ReturnType<typeof auditPhaseTwo> | undefined;
  let status = "initializing", failure: ReturnType<typeof safeFailure> | undefined, last: ResearchRunView | undefined, sequence = 0, actions = 0, currentPurpose = "configuration", currentDirty: string[] = [];
  const target = { endpoint: TARGET.endpoint, gatewayDeclaredModel: TARGET.model, adapterModelLabel: `openai/${TARGET.model}` };
  const historyRows = async (revision: number) => Object.fromEntries(await Promise.all(HISTORY_TABLES.map(async (table: string) => [table, await db.$queryRawUnsafe(`SELECT * FROM "${table}" WHERE runId=? AND revision<=? ORDER BY id`, source.runId, revision)])));
  const observe = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    ensure(!sourceBlocked && !network.state.denied,"SOURCE_EGRESS_NOT_AUTHORIZED");
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    ensure(url === `${TARGET.endpoint}/chat/completions` && init?.method?.toUpperCase() === "POST", "EXPERIMENT_MODEL_ENDPOINT_OR_METHOD_REJECTED");
    const stem = String(++sequence).padStart(6, "0"), began = Date.now(), request = Buffer.from(typeof init?.body === "string" ? init.body : ""); assertNoSecrets(request, secrets);
    await writeFile(path.join(output, "calls", `${stem}.request.json`), request, { flag: "wx" });
    ensure(!sourceBlocked, "SOURCE_EGRESS_NOT_AUTHORIZED");
    const requestHypothesisIds: string[] = modelRequestHypotheses(JSON.parse(request.toString("utf8")), source.plan.hypotheses); requestHypothesisIds.forEach(id => observedHypotheses.add(id));
    const record: Json = { hypothesisIds: requestHypothesisIds, number: sequence, purpose: currentPurpose, dirtyHypothesisIds: currentDirty, revision: source.revision + 1, startedAt: new Date().toISOString(), requestSha256: sha(request), requestBytes: request.length, outcome: "started", costUsd: null, retryOwner: "unmodified production research/model.ts" }; await save(`calls/${stem}.started.json`, record);
    try { const response = await network.withModelEgress(() => realFetch(input, {...init,credentials:"omit",redirect:"error"})); ensure(!response.redirected && ![301,302,303,307,308].includes(response.status),"EXPERIMENT_MODEL_REDIRECT_REJECTED"); const raw = Buffer.from(await response.arrayBuffer()); assertNoSecrets(raw, secrets); await writeFile(path.join(output, "calls", `${stem}.response.raw.json`), raw, { flag: "wx" }); Object.assign(record, { httpStatus: response.status, responseSha256: sha(raw), outcome: "http_response_not_semantic_acceptance" }); try { const body = JSON.parse(raw.toString("utf8")); Object.assign(record, { reportedUsage: body.usage || null, reportedModel: body.model || null, usageKnown: Boolean(body.usage) }); } catch { record.usageKnown = false; } return new Response(raw, { status: response.status, statusText: response.statusText, headers: response.headers }); }
    catch (error) { Object.assign(record, { failure: safeFailure(error), usageKnown: false }); throw error; }
    finally { Object.assign(record, { elapsedMs: Date.now() - began, endedAt: new Date().toISOString() }); await save(`calls/${stem}.finished.json`, record); calls.push(record); }
  };
  globalThis.fetch = async (url, init) => {
    sourceBlocked = true;
    const address = new URL(typeof url === "string" ? url : url instanceof URL ? url.href : url.url);
    await save(`source-egress-blocked-${randomUUID()}.json`, {status: "source_egress_not_authorized", origin: address.origin, requestSha256: sha(address.href + String(init?.body || "")), externalCallPerformed: false});
    throw Object.assign(Error("source_egress_not_authorized"), {code: "SOURCE_EGRESS_NOT_AUTHORIZED"});
  };
  try {
    const actualDb = await vi.importActual<{ prisma: PrismaClient }>(path.join(snapshot, "src/lib/db.ts")), targets = await actualDb.prisma.$queryRawUnsafe<Array<{ name: string; file: string }>>("PRAGMA database_list");
    ensure(path.resolve(targets.find(t => t.name === "main")!.file).toLowerCase() === database.toLowerCase(), "EXPERIMENT_DATABASE_ISOLATION_FAILED");
    const user = await db.user.findUniqueOrThrow({ where: { id: OWNER } }), project = await db.project.findUniqueOrThrow({ where: { id: source.projectId } });
    ensure(await db.user.count() === 1 && await db.project.count() === 1 && await db.validationRun.count() === 1 && project.userId === OWNER && project.ideaDescription === objectiveFor(source.caseId) && !user.llmApiKey && !user.tavilyApiKey && !user.firecrawlApiKey && !user.githubToken, "EXPERIMENT_OWNER_OR_CONFIG_CHANGED");
    assertHistoryPreserved(source.history, preservedHistory(await historyRows(source.revision)));
    const providerPath = path.join(snapshot, "src/lib/ai/provider.ts"), provider = await vi.importActual<typeof import("../src/lib/ai/provider")>(providerPath); assertClientTarget(await provider.getAiClient(OWNER), target);
    vi.doMock(providerPath, () => ({ ...provider, getAiClient: async (userId?: string) => bindExperimentTransport(await provider.getAiClient(userId), target, observe, secrets) }));
    const model = await vi.importActual<typeof import("../src/lib/research/model")>(path.join(snapshot, "src/lib/research/model.ts")), controller = await vi.importActual<typeof import("../src/lib/research/dispatch")>(path.join(snapshot, "src/lib/research/dispatch.ts")), revisions = await vi.importActual<typeof import("../src/lib/research/v3/revisions")>(path.join(snapshot, "src/lib/research/v3/revisions.ts")), request = await vi.importActual<typeof import("../src/lib/research/v3/request")>(path.join(snapshot, "src/lib/research/v3/request.ts"));
    const scope = async () => {
      const view = await controller.getResearchRun(source.runId); assertExperimentScope(view, source);
      if (!resultBinding) {
        const resultRow = await db.researchExperimentResultV3.findFirst({where: {runId: source.runId, operationKey: `${manifest.batch}:synthetic-result`}});
        if (resultRow) resultBinding = {resultId: resultRow.id, experimentId: resultRow.experimentId, experimentVersion: resultRow.experimentVersion};
      }
      assertExperimentEvidence(view.research.evidence, input, view.research.revision === source.revision + 1 ? resultBinding : undefined);
      return view;
    };
    const guard = async (context: { userId: string; purpose: string; memoryVersionIds: readonly string[] }) => { ensure(!sourceBlocked && !network.state.denied, "SOURCE_EGRESS_NOT_AUTHORIZED"); await readExperimentAuthorization(process.env.N2C_EXPERIMENT_AUTH_FILE!, process.env.N2C_EXPERIMENT_AUTH_SHA!, manifest, process.env.N2C_EXPERIMENT_MANIFEST_SHA!); ensure(context.userId === OWNER && context.memoryVersionIds.length === 0, "EXPERIMENT_MODEL_OWNER_OR_SHARED_DATA_REJECTED"); const view = await scope(); ensure(view.research.revision === source.revision + 1, "EXPERIMENT_MODEL_BEFORE_NEW_REVISION_FORBIDDEN"); const row = await db.validationRun.findUniqueOrThrow({ where: { id: source.runId } }); currentDirty = JSON.parse(row.researchState).dirtyHypothesisIds || []; currentPurpose = context.purpose; assertClientTarget(await provider.getAiClient(OWNER), target); };
    const phaseTwoAudit = async (view: ResearchRunView) => {
      const semantic = await vi.importActual<typeof import("../src/lib/research/v3/semantic-review")>(path.join(snapshot, "src/lib/research/v3/semantic-review.ts"));
      const fidelity = await vi.importActual<typeof import("../src/lib/research/v3/quote-fidelity-policy")>(path.join(snapshot, "src/lib/research/v3/quote-fidelity-policy.ts"));
      const failures = await vi.importActual<typeof import("../src/lib/research/v3/quote-fidelity-failure")>(path.join(snapshot, "src/lib/research/v3/quote-fidelity-failure.ts"));
      const identity = await vi.importActual<typeof import("../src/lib/research/v3/claims")>(path.join(snapshot, "src/lib/research/v3/claims.ts"));
      ensure(fidelity.QUOTE_FIDELITY_POLICY === manifest.phase2.policy, "EXPERIMENT_V2_RUNTIME_POLICY_MISMATCH");
      const head = await db.validationRun.findUniqueOrThrow({ where: { id: source.runId } }), state = JSON.parse(head.researchState);
      ensure(state.revision === source.revision + 1, "EXPERIMENT_V2_PHASE2_REVISION");
      const claimRows = await db.researchClaimV3.findMany({ where: { runId: source.runId, revision: state.revision }, orderBy: { createdAt: "asc" } });
      const claims = claimRows.map(row => ({...JSON.parse(row.data), id: row.id})).filter(identity.hasCurrentClaimIdentity);
      const reviewScope = {runId: source.runId, revision: state.revision};
      const reviewInput = {plan: view.research.plan!, evidence: view.research.evidence, claims, corrections: state.corrections, reviewScope};
      const units = semantic.semanticReviewUnits(reviewInput).map(unit => ({revision: state.revision, claimId: unit.claim.id!, citationIndex: unit.citationIndex, hypothesisId: unit.claim.hypothesisId, evidenceId: unit.record.id, quote: unit.claim.citations[unit.citationIndex].quote, language: unit.claim.language, region: unit.claim.region, phaseOneRole: unit.review?.role, role: fidelity.effectiveQuoteReview(unit)?.role || unit.review?.role, grounding: unit.review?.grounding, phaseOneCurrent: Boolean(unit.review), binding: unit.review ? fidelity.fidelityBinding(unit) : undefined, check: fidelity.currentQuoteFidelity(unit), failure: failures.currentQuoteFidelityFailure(unit, reviewScope)}));
      const findings = view.research.evaluation?.hypotheses || [];
      const citations = findings.flatMap(finding => [
        ...(finding.citations || []).map(citation => ({...citation, hypothesisId: finding.hypothesisId, allowedRoles: [...(finding.supportingEvidenceIds.includes(citation.evidenceId) ? ["support"] : []), ...(finding.opposingEvidenceIds.includes(citation.evidenceId) ? ["oppose"] : [])]})),
        ...(finding.contextCitations || []).map(citation => ({...citation, hypothesisId: finding.hypothesisId, role: "context"}))
      ]);
      const requiredEvidenceRoles = findings.flatMap(finding => [...finding.supportingEvidenceIds.map(evidenceId => ({hypothesisId: finding.hypothesisId, evidenceId, role: "support"})), ...finding.opposingEvidenceIds.map(evidenceId => ({hypothesisId: finding.hypothesisId, evidenceId, role: "oppose"}))]);
      return auditPhaseTwo({runId: source.runId, revision: state.revision, baseRevision: source.revision, policy: fidelity.QUOTE_FIDELITY_POLICY, units, citations, conclusion: view.research.evaluation, requiredEvidenceRoles, rawClaimCount: claimRows.length, dirtyHypothesisIds: experimentDirty, modelHypothesisIds: [...observedHypotheses]});
    };
    last = await scope();
    const insight = async (label: string, command: Json) => {
      await save(`${label}-command.json`, {command, provenance: MARKER, realParticipant: false, verifiedPayment: false});
      const first = await model.withResearchModelGuard(guard, () => revisions.mutateResearchInsights(OWNER, source.runId, command, source.projectId));
      const beforeReplay = preservedHistory(await historyRows(source.revision + 1));
      const duplicate = await model.withResearchModelGuard(guard, () => revisions.mutateResearchInsights(OWNER, source.runId, command, source.projectId));
      ensure(JSON.stringify(first.result) === JSON.stringify(duplicate.result) && JSON.stringify(preservedHistory(await historyRows(source.revision + 1))) === JSON.stringify(beforeReplay), "EXPERIMENT_INSIGHT_NOT_IDEMPOTENT");
      await save(`${label}-result.json`, {result:first.result, duplicate:duplicate.result, idempotent:true});
      return first;
    };
    const draft = await insight("experiment-draft", {action:"saveExperiment", expectedRevision:source.revision, idempotencyKey:`${manifest.batch}:synthetic-draft`, expectedExperimentVersion:0, card:input.cardDraft, thresholdsConfirmed:false});
    ensure(draft.result.experimentId && draft.result.version === 1, "EXPERIMENT_DRAFT_NOT_CREATED");
    const ready = await insight("experiment-edit", {action:"saveExperiment", expectedRevision:source.revision, idempotencyKey:`${manifest.batch}:synthetic-edit`, experimentId:draft.result.experimentId, expectedExperimentVersion:1, card:input.cardReady, thresholdsConfirmed:true});
    ensure(ready.result.version === 2, "EXPERIMENT_EDIT_VERSION_NOT_PRESERVED");
    const applied = await insight("experiment-result", {action:"submitExperimentResult", expectedRevision:source.revision, idempotencyKey:`${manifest.batch}:synthetic-result`, experimentId:draft.result.experimentId, experimentVersion:2, language:input.language, directObservationConfirmed:false, result:input.result});
    ensure(applied.result.revision === source.revision + 1 && applied.result.resultId, "EXPERIMENT_REVISION_NOT_CREATED");
    resultBinding = {resultId:applied.result.resultId, experimentId:draft.result.experimentId, experimentVersion:2};
    const row = await db.researchExperimentResultV3.findUniqueOrThrow({where:{id:resultBinding.resultId}});
    const storedResult = JSON.parse(row.data);
    ensure(row.kind === "self_report" && row.appliedRevision === source.revision + 1 && storedResult.observations === input.result.observations && storedResult.directObservationConfirmed === false && storedResult.independentlyVerified === false && storedResult.paymentVerified === false, "EXPERIMENT_RESULT_PROVENANCE_CHANGED");
    const versions = await db.researchExperimentVersionV3.findMany({where:{experimentId:resultBinding.experimentId},orderBy:{version:"asc"}});
    ensure(versions.length === 2 && JSON.stringify(JSON.parse(versions[0].data)) === JSON.stringify(input.cardDraft) && JSON.stringify(JSON.parse(versions[1].data)) === JSON.stringify(input.cardReady) && versions[0].thresholdsConfirmedAt === null && Boolean(versions[1].thresholdsConfirmedAt), "EXPERIMENT_EDIT_HISTORY_CHANGED");
    assertHistoryPreserved(source.history, preservedHistory(await historyRows(source.revision)));
    const newEvidence = await db.$queryRawUnsafe("SELECT * FROM ResearchEvidence WHERE runId=? AND revision=? ORDER BY id", source.runId, source.revision + 1);
    const mapping = evidenceMapping(source.evidence, newEvidence);
    const revisionRecord = await db.researchRevisionV3.findUniqueOrThrow({where:{runId_revision:{runId:source.runId,revision:source.revision + 1}}});
    experimentDirty = JSON.parse(revisionRecord.changedHypothesisIds);
    ensure(revisionRecord.kind === "experiment_result" && revisionRecord.baseSnapshotId === source.snapshotId && input.cardReady.hypothesisIds.every((id:string) => experimentDirty.includes(id)), "EXPERIMENT_REVISION_LINEAGE_CHANGED");
    last = await scope();
    const material = assertExperimentEvidence(last.research.evidence, input, resultBinding);
    await save("experiment-applied-audit.json", {provenance:MARKER, material, versions, resultBinding, baseRevision:source.revision, newRevision:source.revision+1, originalSnapshot:source.originalSnapshot, evidenceMapping:mapping, actualDirtyHypothesisIds:experimentDirty, realParticipant:false, verifiedPayment:false, externallyObserved:false});
    const operation = async (action: string, body: Json, fn: () => Promise<ResearchRunView>) => { await scope(); const row = await db.validationRun.findUniqueOrThrow({ where: { id: source.runId } }); const command = { ...body, expectedRevision: source.revision + 1, expectedUpdatedAt: row.updatedAt.toISOString(), idempotencyKey: `${execution}:${++actions}:${randomUUID()}` }; await save(`checkpoints/command-${String(actions).padStart(6, "0")}.json`, { action, body: command }); return model.withResearchModelGuard(guard, () => request.researchMutation(row, OWNER, action, command, fn, () => controller.getResearchRun(source.runId))); };
    last = await scope();
    await save("phase2-after-revision-creation.json", await phaseTwoAudit(last));
    if (["failed", "paused"].includes(last.status)) { ensure(process.env.N2C_EXPERIMENT_RESUME === "1", "EXPERIMENT_EXPLICIT_RESUME_REQUIRED"); last = await operation("resume", {}, () => controller.controlResearch(source.runId, "resume", {})); }
    while (last.status !== "completed") {
      assertExperimentScope(last, source);
      if (["failed", "paused", "cancelled"].includes(last.status)) { status = last.status === "failed" ? "failed_not_accepted" : "stopped_by_operator"; break; }
      if (["clarifying", "awaiting_plan"].includes(last.status)) { status = "new_scope_requires_operator_confirmation"; break; }
      if (last.status === "awaiting_approval") { const material = assertExperimentEvidence(last.research.evidence, input, resultBinding)!; auditSyntheticConclusion(last.research.evaluation, material.evidenceId, input.cardReady.hypothesisIds[0]); const audit = await phaseTwoAudit(last); await save(`checkpoints/phase2-before-approval-${String(actions).padStart(6, "0")}.json`, audit); assertPhaseTwoComplete(audit); const snapshotId = last.research.snapshotId!; approvals.push({ kind: "conclusion", actor: "isolated_engineering_test_operator", snapshotId, scope: "Persist new report for independent review; not user quality endorsement or investment approval" }); last = await operation("approve", { snapshot_id: snapshotId, mode: "experiment", approved: true }, () => controller.approveResearchConclusion(source.runId, { snapshotId, mode: "experiment", approved: true })); }
      else { const pending = last.research.tasks.find(t => ["pending", "running"].includes(t.status)); if (pending?.nextAttemptAt && Date.parse(pending.nextAttemptAt) > Date.now()) await new Promise(resolve => setTimeout(resolve, Math.min(1000, Date.parse(pending.nextAttemptAt!) - Date.now()))); last = await operation("advance", {}, () => controller.advanceResearchRun(source.runId)); }
      if (sourceBlocked || network.state.denied) { sourceBlocked=true; status = "source_egress_not_authorized"; break; }
      const progress = { status: last.status, stage: last.current_stage, revision: last.research.revision, round: last.research.round, evidence: last.research.evidence.length, modelCalls: sequence, elapsedMs: Date.now() - started }; transitions.push(progress); await save(`checkpoints/progress-${String(actions).padStart(6, "0")}.json`, progress); console.log("EXPERIMENT_REVISION_PROGRESS", JSON.stringify({ caseId: source.caseId, ...progress }));
    }
    phase2Final = await phaseTwoAudit(last); await save("phase2-final-audit.json", phase2Final);
    if (last.status === "completed") { assertPhaseTwoComplete(phase2Final); const material=assertExperimentEvidence(last.research.evidence,input,resultBinding)!; await save("synthetic-conclusion-audit.json",auditSyntheticConclusion(last.research.evaluation,material.evidenceId,input.cardReady.hypothesisIds[0],last.research.artifacts)); status = "completed_pending_independent_semantic_review"; }
    assertHistoryPreserved(source.history, preservedHistory(await historyRows(source.revision)));
    await save("final-insights.json", await revisions.getResearchInsights(OWNER, source.runId, source.projectId));
  } catch (error) { sourceBlocked ||= network.state.denied; status = sourceBlocked ? "source_egress_not_authorized" : "failed_not_accepted"; failure = safeFailure(error); }
  finally {
    try {
      const current = await db.validationRun.findUnique({ where: { id: source.runId } });
      if (current) { const controller = await vi.importActual<typeof import("../src/lib/research/dispatch")>(path.join(snapshot, "src/lib/research/dispatch.ts")); last = await controller.getResearchRun(source.runId).catch(() => last); }
      const report = last?.research.artifacts?.report || "", evidence = last?.research.evidence || [], evaluation = last?.research.evaluation, byId = new Map(evidence.map(e => [e.id, e]));
      const citations = evaluation?.hypotheses.flatMap(h => [...(h.citations || []), ...(h.contextCitations || [])].map(c => ({ ...c, hypothesisId: h.hypothesisId }))) || [], references = [...report.matchAll(/\[evidence:([^\]\r\n]+)\]/g)].map(m => m[1]);
      const integrity = { citations: citations.length, missingIds: citations.filter(c => !byId.has(c.evidenceId)).length, nonExactQuotes: citations.filter(c => !c.quote.trim() || !byId.get(c.evidenceId)?.text.includes(c.quote) || !byId.get(c.evidenceId)?.hypothesisIds.includes(c.hypothesisId)).length, reportReferences: references.length, missingReportReferences: references.filter(id => !byId.has(id)).length };
      if (status === "completed_pending_independent_semantic_review" && (integrity.missingIds || integrity.nonExactQuotes || integrity.missingReportReferences)) { status = "failed_not_accepted"; failure = { code: "EXPERIMENT_FINAL_CITATION_INTEGRITY_FAILED" }; }
      const metrics = { kind: KIND, caseId: source.caseId, engine: 3, status, failure, runId: source.runId, projectId: source.projectId, sourceSha256: manifest.sourceSha256, sourceSnapshotUnchanged: await treeDigest(snapshot) === manifest.sourceSha256, reportsEditedByHarness: false, gateway: TARGET, freshResearch: false, researchOrigin: "synthetic_experiment_result_revision_v1", baseRevision: source.revision, revision: last?.research.revision, physicalRequestsThisExecution: sequence, usage: last?.research.usage, unknownUsageRequests: calls.filter(c => c.usageKnown !== true).length, costUsd: null, elapsedMs: Date.now() - started, evidenceRecords: evidence.length, citationIntegrity: integrity, phase2Audit: phase2Final || null, phase2Policy: manifest.phase2, modelObservedHypothesisIds: [...observedHypotheses].sort(), approvals, transitions, syntheticProvenance: MARKER, sourceEgressAllowed:false, sourceEgressBlocked:sourceBlocked, qualityAcceptance: false, humanReview: "not_performed", semanticCitationAccuracy: "pending_independent_review", browserUiAndHttpAuthenticationTested: false };
      await save("metrics.json", metrics); await save("run.json", last || null); if (report) await writeFile(path.join(output, "report.md"), report, { flag: "wx" });
      ensure(status !== "completed_pending_independent_semantic_review" || phase2Final, "EXPERIMENT_V2_PHASE2_FINAL_AUDIT_MISSING");
      const blindId = sha(`${manifest.batch}:${source.caseId}:${source.runId}`).slice(0, 12); await save(`blind-${blindId}.json`, { blindId, caseId: source.caseId, objective: objectiveFor(source.caseId), audience: FIXTURES[source.caseId as keyof typeof FIXTURES].audience, plan: last?.research.plan, report, evaluation, evidence, syntheticProvenance: MARKER, sourceEgressAllowed:false, sourceEgressBlocked:sourceBlocked, baseSnapshot: source.originalSnapshot, reviewInstructions: "Independently verify that the experiment result remains an explicitly synthetic, private, self-reported engineering fixture: no real participant, empirical demand, behavior or payment is established. Check original sources, market separation and unknowns. The fixture must never become factual support or opposition. Exact quote matching and process completion are not semantic approval." });
      await save("base-history-after.json", preservedHistory(await historyRows(source.revision)));
      for (const table of HISTORY_TABLES) await save(`database-${table}.json`, await db.$queryRawUnsafe(`SELECT * FROM "${table}" WHERE runId=? ORDER BY id`, source.runId));
      console.log("EXPERIMENT_REVISION_RESULT", JSON.stringify({ caseId: source.caseId, status, failure, baseRevision: source.revision, revision: last?.research.revision, physicalRequests: sequence, qualityAcceptance: false }));
    } finally { await db.$disconnect(); globals.prisma = previous; globalThis.fetch = realFetch; if (originalUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = originalUrl; }
  }
  expect(status).toBe("completed_pending_independent_semantic_review");
});
