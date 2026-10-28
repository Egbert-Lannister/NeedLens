import { describe, it, expect, vi } from 'vitest';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { EvidenceInput, ResearchRunView, ResearchPlan } from '../src/lib/research/types';
import { ROOT, OWNER, KIND, sha, ensure, exists, noSecrets, writeJson, digestTree } from './designer-brief-comparison.mjs';

type Controller = typeof import('../src/lib/research/v3/controller');
const enabled = process.env.N2C_DESIGNER_ENABLED === '1';
describe.skipIf(!enabled)('fixed public excerpts through the actual research engine', () => {
  it('preserves one sealed evaluation for the old report and new decision brief', async () => {
    const folder = process.env.N2C_DESIGNER_FOLDER!, snapshot = process.env.N2C_DESIGNER_SNAPSHOT!;
    const manifest = JSON.parse(await readFile(path.join(folder, 'manifest.json'), 'utf8'));
    const input = JSON.parse(await readFile(path.join(folder, 'input.json'), 'utf8'));
    ensure(manifest.kind === KIND && sha(JSON.stringify(input)) === manifest.inputSha256, 'FIXTURE_CHANGED');
    ensure(await digestTree(path.join(snapshot, 'src')) === manifest.sourceSha256, 'SNAPSHOT_CHANGED');
    const resume = process.env.N2C_DESIGNER_RESUME === '1', started = Date.now();
    const maxCalls = Number(process.env.N2C_DESIGNER_MAX_CALLS), deadline = started + Number(process.env.N2C_DESIGNER_MAX_MINUTES) * 60_000;
    const execution = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
    const output = path.join(folder, 'executions', execution), calls = path.join(folder, 'calls');
    await mkdir(output, { recursive: true }); await mkdir(calls, { recursive: true });
    const secrets = [process.env.DEEPSEEK_API_KEY!].filter(Boolean);
    const save = (name: string, value: unknown) => writeJson(path.join(output, name), value, secrets);
    const saveText = async (name: string, text: string) => { noSecrets(Buffer.from(text), secrets); await writeFile(path.join(output, name), text); };
    let callCount = (await readdir(calls)).filter(name => name.endsWith('.started.json')).length;
    const previousCallCount = callCount;
    const harnessFiles = ['designer-brief-comparison.mjs', 'designer-brief-comparison.worker.test.ts', 'designer-brief-comparison.config.ts', 'designer-brief-comparison.preload.cjs'];
    const harnessHashes = Object.fromEntries(await Promise.all(harnessFiles.map(async name => [name, sha(await readFile(path.join(ROOT, 'scripts', name)))])));
    await save('execution.json', { protocol: KIND, execution, resume, startedAt: new Date(started).toISOString(), inputSha256: manifest.inputSha256,
      sourceSha256: manifest.sourceSha256, harnessHashes, target: manifest.target, maxCallsCumulative: maxCalls, maxMinutesThisExecution: Number(process.env.N2C_DESIGNER_MAX_MINUTES), previousCallCount,
      scope: 'No discovery or planning model calls. Original excerpts are fixture inputs, not prevalidated claims. No output or audit is mocked.' });
    const globals = globalThis as unknown as { prisma?: PrismaClient }, previousDb = globals.prisma, originalFetch = globalThis.fetch;
    let db: PrismaClient | undefined, controller: Controller | undefined, last: ResearchRunView | undefined, runId: string | undefined;
    let purpose = 'initialization', action = 0, status = 'initializing', failure: { code: string } | undefined, budgetReached = false;
    const budget = () => { if (callCount >= maxCalls || Date.now() >= deadline) { budgetReached = true; throw Error('COMPARISON_BUDGET_REACHED'); } };
    const modelEndpoint = new URL(manifest.target.endpoint);
    globalThis.fetch = async (request, init) => {
      budget();
      const url = new URL(typeof request === 'string' ? request : request instanceof URL ? request.href : request.url);
      ensure(url.origin === modelEndpoint.origin && url.pathname.startsWith(modelEndpoint.pathname.replace(/\/$/, '') + '/') && url.pathname.endsWith('/chat/completions'), 'NON_MODEL_NETWORK_FORBIDDEN');
      const number = ++callCount, stem = String(number).padStart(6, '0'), callStarted = Date.now();
      const body = typeof init?.body === 'string' ? init.body : request instanceof Request ? await request.clone().text() : '';
      noSecrets(Buffer.from(body), secrets);
      await writeFile(path.join(calls, `${stem}.request.json`), body, { flag: 'wx' });
      const audit: Record<string, unknown> = { number, execution, purpose, startedAt: new Date().toISOString(), requestHash: sha(body), outcome: 'started', usageKnown: false };
      await writeJson(path.join(calls, `${stem}.started.json`), audit, secrets);
      console.log('DESIGNER_MODEL_REQUEST', JSON.stringify({ number, purpose }));
      try {
        const timeout = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
        const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
        // Keep request bytes unchanged; native fetch owns its one content-length header.
        const headers = new Headers(init?.headers); headers.delete('content-length');
        const response = await originalFetch(request, { ...init, headers, signal, redirect: 'error' });
        const bytes = Buffer.from(await response.arrayBuffer()); noSecrets(bytes, secrets);
        await writeFile(path.join(calls, `${stem}.response.json`), bytes, { flag: 'wx' });
        Object.assign(audit, { outcome: 'http_response_not_semantic_acceptance', httpStatus: response.status, responseHash: sha(bytes) });
        try { const data = JSON.parse(bytes.toString()); Object.assign(audit, { reportedModel: data.model || null, usage: data.usage || null, usageKnown: Boolean(data.usage) }); } catch { /* Preserve raw response. */ }
        return new Response(bytes, { status: response.status, statusText: response.statusText, headers: response.headers });
      } catch (error) {
        const cause = (error as { cause?: { code?: string; name?: string } })?.cause;
        Object.assign(audit, { outcome: 'transport_failed_or_deadline', errorName: error instanceof Error ? error.name : 'UnknownError', causeCode: /^[A-Z0-9_]+$/.test(cause?.code || '') ? cause!.code : null }); throw error;
      }
      finally { Object.assign(audit, { elapsedMs: Date.now() - callStarted }); await writeJson(path.join(calls, `${stem}.finished.json`), audit, secrets); }
    };
    const checkpoint = async (label: string) => {
      if (!last) return;
      await save(`checkpoint-${String(++action).padStart(5, '0')}.json`, { label, run: last });
      console.log('DESIGNER_PROGRESS', JSON.stringify({ label, runId, status: last.status, stage: last.current_stage, calls: callCount, evidence: last.research.evidence.length, elapsedSeconds: Math.round((Date.now() - started) / 1000) }));
    };
    try {
      const database = path.join(folder, 'research.db');
      ensure(process.env.DATABASE_URL === `file:${database.replaceAll('\\', '/')}`, 'WRONG_DATABASE_ENV');
      ensure(resume === await exists(database), resume ? 'RESUME_DATABASE_MISSING' : 'NEW_RUN_DATABASE_EXISTS');
      if (!resume) execFileSync(process.execPath, [path.join(ROOT, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy', '--schema', path.join(snapshot, 'prisma/schema.prisma')], { cwd: output, env: { ...process.env }, stdio: 'pipe', timeout: 90_000, windowsHide: true });
      const client = await vi.importActual<{ PrismaClient: new (options: { datasourceUrl: string }) => PrismaClient }>(path.join(ROOT, 'node_modules/@prisma/client/default.js'));
      db = new client.PrismaClient({ datasourceUrl: process.env.DATABASE_URL! }); globals.prisma = db;
      const actualDb = await vi.importActual<{ prisma: PrismaClient }>(path.join(snapshot, 'src/lib/db.ts'));
      const targets = await actualDb.prisma.$queryRawUnsafe<Array<{ name: string; file: string }>>('PRAGMA database_list');
      ensure(path.resolve(targets.find(row => row.name === 'main')!.file).toLowerCase() === database.toLowerCase(), 'DATABASE_ISOLATION_FAILED');
      const providerPath = path.join(snapshot, 'src/lib/ai/provider.ts');
      const provider = await vi.importActual<typeof import('../src/lib/ai/provider')>(providerPath);
      // Observe only the real SDK transport. Provider choice, model, request,
      // response, parser, retries and all business/verification outputs stay real.
      vi.doMock(providerPath, () => ({ ...provider, getAiClient: async (userId?: string) => {
        const config = await provider.getAiClient(userId);
        ensure(config.client && config.model === manifest.target.model && config.client.baseURL.replace(/\/$/, '') === manifest.target.endpoint.replace(/\/$/, ''), 'MODEL_CONFIGURATION_MISMATCH');
        config.client!.fetch = globalThis.fetch as typeof config.client.fetch;
        return config;
      } }));
      controller = await vi.importActual<Controller>(path.join(snapshot, 'src/lib/research/v3/controller.ts'));
      const model = await vi.importActual<typeof import('../src/lib/research/model')>(path.join(snapshot, 'src/lib/research/model.ts'));
      const request = await vi.importActual<typeof import('../src/lib/research/v3/request')>(path.join(snapshot, 'src/lib/research/v3/request.ts'));
      const planning = await vi.importActual<typeof import('../src/lib/research/v3/planning')>(path.join(snapshot, 'src/lib/research/v3/planning.ts'));
      const guard = async (context: { userId: string; purpose: string; memoryVersionIds: readonly string[] }) => {
        budget(); ensure(context.userId === OWNER, 'NON_ISOLATED_USER_FORBIDDEN'); purpose = context.purpose;
      };
      const operation = async (name: string, body: Record<string, unknown>, fn: () => Promise<ResearchRunView>) => {
        budget(); const row = await db!.validationRun.findUniqueOrThrow({ where: { id: runId! } });
        const command = { ...body, expectedRevision: JSON.parse(row.researchState).revision, expectedUpdatedAt: row.updatedAt.toISOString(), idempotencyKey: `${execution}:${randomUUID()}` };
        return model.withResearchModelGuard(guard, () => request.researchMutation(row, OWNER, name, command, fn, () => controller!.getResearchRun(runId!)));
      };
      if (!resume && manifest.mode === 'sealed_evaluation_replay') {
        const sealedBytes = await readFile(path.join(folder, 'sealed-parent.json'));
        ensure(sha(sealedBytes) === manifest.parent.sealedFileSha256, 'REPLAY_SEAL_FILE_CHANGED');
        const sealed = JSON.parse(sealedBytes.toString());
        const sealModule = await vi.importActual<typeof import('../src/lib/research/v3/bound-evaluation')>(path.join(snapshot, 'src/lib/research/v3/bound-evaluation.ts'));
        sealModule.assertBoundEvaluation(sealed.evaluation, sealed.plan, sealed.evidence);
        ensure(await db.user.count() === 0 && await db.project.count() === 0, 'FRESH_DATABASE_REQUIRED');
        await db.user.create({data:{id:OWNER,email:'designer-comparison@example.invalid',passwordHash:'fixture-not-a-login'}});
        const project = await db.project.create({data:{userId:OWNER,title:'设计师案例：同一封存输入的简报修订对照',ideaDescription:sealed.plan.objective}});
        last = await controller.createResearchRun({projectId:project.id,ownerId:OWNER,objective:sealed.plan.objective,inputKind:'question',markets:sealed.plan.markets,sourceIds:sealed.plan.sourceIds});
        runId = last.id;
        await db.$transaction(async tx => {
          const row = await tx.validationRun.findUniqueOrThrow({where:{id:runId!}}), state = JSON.parse(row.researchState);
          state.planVersion=1;state.sourceStatuses=[];state.stopReason=manifest.parent.stopReason;
          await tx.researchPlan.create({data:{runId:runId!,revision:1,version:1,data:JSON.stringify(sealed.plan),approvedAt:new Date()}});
          for (const [index, record] of sealed.evidence.entries()) await tx.researchEvidence.create({data:{id:record.id,runId:runId!,revision:1,dedupeKey:record.id,contentHash:record.contentHash,independentKey:record.independentKey,sourceId:record.sourceId,kind:record.kind,url:record.url,data:JSON.stringify(record),hypothesisIds:JSON.stringify(record.hypothesisIds),createdAt:new Date(1700000000000+index)}});
          await tx.researchEvaluation.create({data:{runId:runId!,revision:1,round:1,data:JSON.stringify(sealed.evaluation),newEvidenceCount:0}});
          await tx.agentDecision.create({data:{runId:runId!,decision:'SEALED_INPUT_REPLAY',rationale:JSON.stringify(manifest.parent)}});
          await tx.validationRun.update({where:{id:runId!},data:{researchState:JSON.stringify(state),currentStage:'reporting',status:'running'}});
        });
        last = await controller.getResearchRun(runId);
        ensure(sha(JSON.stringify(last.research.plan))===manifest.parent.planSha256 && sha(JSON.stringify(last.research.evidence))===manifest.parent.evidenceSha256 && sha(JSON.stringify(last.research.evaluation))===manifest.parent.evaluationSha256,'REPLAY_INPUT_PROJECTION_CHANGED');
        await writeJson(path.join(folder,'identity.json'),{runId,projectId:project.id,parent:manifest.parent});
      } else if (!resume) {
        ensure(await db.user.count() === 0 && await db.project.count() === 0, 'FRESH_DATABASE_REQUIRED');
        await db.user.create({ data: { id: OWNER, email: 'designer-comparison@example.invalid', passwordHash: 'fixture-not-a-login' } });
        const plan = planning.planSchema.parse(input.plan) as ResearchPlan;
        const project = await db.project.create({ data: { userId: OWNER, title: '设计师处理客户修改意见：固定资料对照', ideaDescription: plan.objective, targetUsers: plan.targetUsers } });
        last = await controller.createResearchRun({ projectId: project.id, ownerId: OWNER, objective: plan.objective, inputKind: 'question', markets: plan.markets, sourceIds: plan.sourceIds });
        runId = last.id;
        const identity = await vi.importActual<typeof import('../src/lib/research/evidence')>(path.join(snapshot, 'src/lib/research/evidence.ts'));
        const policy = await vi.importActual<typeof import('../src/lib/research/memory/policy')>(path.join(snapshot, 'src/lib/research/memory/policy.ts'));
        const store = await vi.importActual<typeof import('../src/lib/research/memory/store')>(path.join(snapshot, 'src/lib/research/memory/store.ts'));
        // Input staging only: mirror current v3 canonical identity/document storage.
        // No extracted claim, review, qualification, verdict or evaluation is inserted.
        const records: EvidenceInput[] = input.materials.sources.flatMap((source: { id: string; sourceId: string; url: string; title: string; kind: EvidenceInput['kind']; author: string; publishedAt: string | null; language: string; sourceNature: string; excerptLocation: string; formatting: string; publishedLabelObserved?: string; excerpts: string[]; excerptHashes: string[] }) => source.excerpts.map((text, index) => ({
          sourceId: source.sourceId, externalId: `${source.id}:excerpt:${index + 1}`, canonicalUrl: source.url, url: source.url, title: source.title, text,
          kind: source.kind, author: source.author, publishedAt: source.publishedAt, retrievedAt: input.materials.retrievedAt + 'T00:00:00.000Z', language: source.language,
          method: 'fixed_public_original_excerpt', completeness: 'partial' as const, parentId: source.id,
          metadata: { fixture: KIND, inputSha256: manifest.inputSha256, originalExcerptSha256: source.excerptHashes[index], sourceNature: source.sourceNature, excerptLocation: source.excerptLocation,
            formatting: source.formatting, publishedLabelObserved: source.publishedLabelObserved || null, retrievedAtPrecision: 'date_only_midnight_normalized', languageVerified: true, marketVerified: false, paymentVerified: false, directFeedbackVerified: false, fixedMaterialNotFullPage: true },
        })));
        await db.$transaction(async tx => {
          const row = await tx.validationRun.findUniqueOrThrow({ where: { id: runId! } }), state = JSON.parse(row.researchState);
          state.planVersion = 1; state.sourceStatuses = [];
          await tx.researchPlan.create({ data: { runId: runId!, revision: 1, version: 1, data: JSON.stringify(plan), approvedAt: new Date() } });
          for (const record of records) {
            const keys = identity.evidenceIdentity(record); keys.dedupeKey = sha(keys.dedupeKey + policy.evidenceContentHash(record));
            const saved = await tx.researchEvidence.create({ data: { runId: runId!, revision: 1, ...keys, sourceId: record.sourceId, kind: record.kind, url: record.url, data: JSON.stringify(record), hypothesisIds: JSON.stringify(['workflow']) } });
            await store.saveDocumentVersion(tx, { userId: OWNER, projectId: project.id, evidence: record, evidenceId: saved.id });
          }
          for (const gap of planning.initialGaps(plan)) await tx.researchGapV3.create({ data: { runId: runId!, revision: 1, gapKey: gap.id, hypothesisId: gap.hypothesisId, kind: gap.kind, language: gap.language, region: gap.region, status: gap.status, data: JSON.stringify(gap) } });
          await tx.agentDecision.create({ data: { runId: runId!, decision: 'FIXED_MATERIAL_COMPARISON_INPUT', rationale: 'Operator supplied fixed excerpts and one research question. Discovery and planning deliberately bypassed. No research conclusion approved.' } });
          await tx.validationRun.update({ where: { id: runId! }, data: { researchState: JSON.stringify(state), currentStage: 'analyzing', status: 'running' } });
        });
        await writeJson(path.join(folder, 'identity.json'), { runId, projectId: project.id, inputSha256: manifest.inputSha256 });
        last = await controller.getResearchRun(runId);
      } else {
        const runs = await db.validationRun.findMany(), users = await db.user.findMany(), projects = await db.project.findMany();
        ensure(runs.length === 1 && users.length === 1 && projects.length === 1 && users[0].id === OWNER && projects[0].userId === OWNER && !users[0].llmApiKey, 'RESUME_ISOLATION_FAILED');
        runId = runs[0].id; last = await controller.getResearchRun(runId);
        if (['failed', 'paused'].includes(last.status)) last = await operation('resume', {}, () => controller!.controlResearch(runId!, 'resume', {}));
      }
      const configured = await provider.getAiClient(OWNER);
      ensure(configured.client && configured.model === manifest.target.model && configured.client.baseURL.replace(/\/$/, '') === manifest.target.endpoint.replace(/\/$/, ''), 'MODEL_CONFIGURATION_MISMATCH');
      await checkpoint(resume ? 'resumed_current_checkpoint' : 'fixed_original_inputs_registered');
      const artifacts = await vi.importActual<typeof import('../src/lib/research/v3/artifacts')>(path.join(snapshot, 'src/lib/research/v3/artifacts.ts'));
      const briefModule = await vi.importActual<typeof import('../src/lib/research/v3/decision-brief')>(path.join(snapshot, 'src/lib/research/v3/decision-brief.ts'));
      const sealModule = await vi.importActual<typeof import('../src/lib/research/v3/bound-evaluation')>(path.join(snapshot, 'src/lib/research/v3/bound-evaluation.ts'));
      while (last.status === 'running' && action < 220) {
        budget();
        if (last.current_stage === 'reporting' && last.research.evaluation) {
          const { plan, evaluation, evidence } = last.research; ensure(plan, 'PLAN_MISSING');
          sealModule.assertBoundEvaluation(evaluation, plan!, evidence);
          await save('sealed-evaluation.json', { plan, evaluation, evidence, sha256: sha(JSON.stringify(evaluation)) });
          await saveText('before-report.md', artifacts.renderResearchReport(plan!, evaluation, evidence));
        }
        ensure(!['planning', 'executing', 'replanning'].includes(last.current_stage), 'FIXED_MATERIAL_NETWORK_OR_REPLANNING_UNEXPECTED');
        last = await operation('advance', {}, () => controller!.advanceResearchRun(runId!));
        await checkpoint('advance_actual_engine');
      }
      if (last.status === 'awaiting_approval' && last.research.artifacts?.decisionBrief) {
        const { plan, evaluation, evidence, artifacts: result } = last.research; ensure(plan && evaluation, 'RESULT_CONTEXT_MISSING');
        briefModule.assertDecisionBrief(result!.decisionBrief!, plan!, evaluation!, evidence);
        await saveText('before-report.md', artifacts.renderResearchReport(plan!, evaluation!, evidence));
        await saveText('after-decision-brief.md', briefModule.renderDecisionBrief(result!.decisionBrief!, plan!, evaluation!, evidence));
        await save('comparison.json', { sameEvaluationSha256: sha(JSON.stringify(evaluation)), plan, evaluation, evidence, brief: result!.decisionBrief, sourceCount: input.materials.sources.length,
          review: 'Actual model semantic/quote/bound/brief audits passed their respective contracts; independent human quality acceptance remains pending.' });
        status = 'comparison_ready_for_independent_review';
      } else status = budgetReached ? 'budget_stopped_checkpoint_preserved' : 'engine_stopped_without_accepted_brief';
    } catch (error) {
      status = budgetReached ? 'budget_stopped_checkpoint_preserved' : 'failed_checkpoint_preserved';
      failure = { code: error instanceof Error && /^[A-Z0-9_:-]+$/.test(error.message) ? error.message : typeof (error as { code?: unknown })?.code === 'string' ? String((error as { code: string }).code) : error instanceof Error ? error.name : 'UnknownError' };
    } finally {
      try {
        if (controller && runId) last = await controller.getResearchRun(runId).catch(() => last);
        await save('final-run.json', last || null);
        await save('controller-run.json', last || null);
        if (db && runId) {
          const persisted = await db.validationRun.findUniqueOrThrow({ where: { id: runId } });
          await save('controller-state.json', JSON.parse(persisted.researchState));
          const operations = await db.researchMemoryOperation.findMany({ where: { userId: OWNER, scope: { startsWith: `research-model:v1:${runId}:` } } });
          await save('model-attempt-journal.json', operations);
        }
        await save('metrics.json', { status, failure, runId, currentStage: last?.current_stage, runStatus: last?.status, sourceSha256: manifest.sourceSha256,
          inputSha256: manifest.inputSha256, sourceSnapshotUnchanged: await digestTree(path.join(snapshot, 'src')) === manifest.sourceSha256,
          physicalRequestsThisExecution: callCount - previousCallCount, physicalRequestsCumulative: callCount, maxCallsCumulative: maxCalls,
          elapsedMs: Date.now() - started, usage: last?.research.usage, stopReason: last?.research.stopReason, qualityAcceptance: false, humanReview: 'not_performed',
          productionDatabaseWritten: false, discoveryAndPlanningCompared: false, evidenceAndReviewsManuallyFabricated: false, browserUiTested: false, target: manifest.target });
        await writeJson(path.join(folder, 'latest.json'), { execution, output, status, failure, runId, calls: callCount }, secrets);
        console.log('DESIGNER_RESULT', JSON.stringify({ output, status, failure, calls: callCount, stage: last?.current_stage, runStatus: last?.status }));
      } finally { if (db) await db.$disconnect(); globals.prisma = previousDb; globalThis.fetch = originalFetch; }
    }
    expect(status).toBe('comparison_ready_for_independent_review');
  });
});
