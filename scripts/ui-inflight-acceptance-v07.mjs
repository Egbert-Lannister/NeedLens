// Real browser/HTTP/SQLite reliability check with an explicitly SYNTHETIC local model.
// No market/effectiveness claim. The harness does not load real credentials;
// Next/Prisma may read .env, but explicit fixture overrides pin model transport
// to loopback and the synthetic database contains no user-model credential.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const action = process.argv[2];
assert(['prepare', 'serve', 'status', 'release', 'verify'].includes(action));
const root = process.cwd(), folder = path.resolve('prisma/backups/verification-v07-ui-inflight-20261004-r1');
const database = path.join(folder, 'ui.db'), datasourceUrl = `file:${database.replaceAll('\\', '/')}`;
const projectId = 'ui-inflight-project', runId = 'ui-inflight-run', evidenceId = 'ui-inflight-evidence';
const text = '[Synthetic inflight] This is a disposable transport and lease test, not market evidence.';
const model = 'synthetic-ui-fault-test', token = 'synthetic-loopback-only-not-a-secret';
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(key)));
Object.assign(env, { DATABASE_URL: datasourceUrl, V07_UI_FIXTURE_FOLDER: folder, NEXTAUTH_URL: 'http://localhost:3068',
  NEXTAUTH_SECRET: 'synthetic-local-inflight-ui-test', AI_PROVIDER: 'openai', OPENAI_API_KEY: token,
  OPENAI_BASE_URL: 'http://127.0.0.1:3069/v1', OPENAI_MODEL: model, DEEPSEEK_API_KEY: '', TAVILY_API_KEY: '',
  FIRECRAWL_API_KEY: '', GITHUB_TOKEN: '', RESEARCH_AGENT_ENGINE: 'v3', NEXT_TELEMETRY_DISABLED: '1',
  RESEARCH_MODEL_TIMEOUT_MS: '300000' });
const json = file => JSON.parse(readFileSync(path.join(folder, file), 'utf8'));
const save = (file, value) => writeFileSync(path.join(folder, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const snapshot = async db => {
  assert.equal(await db.user.count(), 1);
  assert.equal(await db.user.count({ where: { id: 'v07-ui-owner', llmApiKey: null } }), 1);
  const run = await db.validationRun.findUniqueOrThrow({ where: { id: runId } });
  assert.equal(run.projectId, projectId); assert.equal(run.engineVersion, 3); assert.equal(run.serverAdvance, false);
  return { observedAt: new Date().toISOString(), status: run.status, stage: run.currentStage, revision: JSON.parse(run.researchState).revision,
    leaseHeld: Boolean(run.leaseToken), claims: await db.researchClaimV3.count({ where: { runId } }),
    processed: await db.researchProcessedEvidenceV3.count({ where: { runId } }),
    evaluations: await db.researchEvaluation.count({ where: { runId } }), snapshots: await db.researchSnapshot.count({ where: { runId } }),
    usage: await db.researchUsage.count({ where: { runId } }), evidence: await db.researchEvidence.count({ where: { runId } }) };
};
if (action === 'prepare') {
  assert(!existsSync(folder), 'Never overwrite a prior acceptance fixture'); mkdirSync(folder, { recursive: true });
  const seed = spawnSync(process.execPath, ['scripts/seed-v07-ui.mjs'], { env, stdio: 'inherit', windowsHide: true });
  assert.equal(seed.status, 0);
  const db = new PrismaClient({ datasourceUrl });
  try {
    await db.project.create({ data: { id: projectId, userId: 'v07-ui-owner', title: '[Synthetic UI] In-flight cancellation', ideaDescription: text, targetUsers: 'Synthetic reliability fixture only' } });
    const plan = { objective: text, targetUsers: 'Synthetic reliability fixture only', markets: [{ language: 'en', priority: 1 }],
      sourceIds: ['web'], hypotheses: [{ id: 'h1', question: '[Synthetic] Can the old executor commit after cancellation?', importance: 'core', requiresDirectFeedback: false }], tasks: [], assumptions: ['Synthetic transport reliability check, not research'] };
    const state = { revision: 1, inputKind: 'question', markets: plan.markets, sourceIds: plan.sourceIds, answers: {}, messages: [], questions: [], planVersion: 1, round: 1, noProgressRounds: 0, lastEvidenceCount: 0, sourceStatuses: [] };
    await db.validationRun.create({ data: { id: runId, projectId, engineVersion: 3, serverAdvance: false, objective: text, status: 'running', currentStage: 'analyzing', researchState: JSON.stringify(state) } });
    await db.researchPlan.create({ data: { runId, revision: 1, version: 1, data: JSON.stringify(plan), approvedAt: new Date() } });
    const record = { id: evidenceId, sourceId: 'manual', externalId: 'synthetic-inflight', url: 'manual:synthetic-inflight', kind: 'manual', text,
      retrievedAt: new Date().toISOString(), language: 'en', method: 'existing_project_import', completeness: 'full', contentHash: 'synthetic-inflight', independentKey: 'synthetic-inflight',
      hypothesisIds: ['h1'], metadata: { imported: true, private: true, fixture: true } };
    await db.researchEvidence.create({ data: { id: evidenceId, runId, revision: 1, sourceId: 'manual', kind: 'manual', url: record.url,
      contentHash: record.contentHash, independentKey: record.independentKey, dedupeKey: evidenceId, hypothesisIds: '["h1"]', data: JSON.stringify(record) } });
    save('fixture.json', { preparedAt: new Date().toISOString(), syntheticOnly: true, realProvider: false, businessDatabase: false, database, projectId, runId, endpoint: 'http://127.0.0.1:3069/v1', application: 'http://localhost:3068' });
    save('before.json', await snapshot(db)); console.log(JSON.stringify({ prepared: true, database, projectId }));
  } finally { await db.$disconnect(); }
} else {
  assert(existsSync(path.join(folder, 'fixture.json')), 'Prepare isolated fixture first');
  if (action === 'release') {
    const db = new PrismaClient({ datasourceUrl });
    try {
      const state = await snapshot(db); assert(['paused', 'cancelled'].includes(state.status) && !state.leaseHeld, 'Must formally stop the run before releasing its old response');
      save('release.json', { ...state, operator: 'engineering_test_operator', reason: 'Return late synthetic output only after UI stop has revoked lease' }); console.log(JSON.stringify(state));
    } finally { await db.$disconnect(); }
  } else if (action === 'status' || action === 'verify') {
    const db = new PrismaClient({ datasourceUrl });
    try {
      const state = await snapshot(db);
      if (action === 'verify') {
        assert.equal(state.status, 'cancelled'); assert.equal(state.leaseHeld, false); assert.equal(state.claims, 0); assert.equal(state.processed, 0);
        assert.equal(state.evaluations, 0); assert.equal(state.snapshots, 0); assert.equal(state.evidence, 1); assert.equal(state.usage, 1);
        assert.equal(json('request.json').count, 1); assert(json('returned.json').returnedAt); assert(json('release.json').status === 'cancelled');
        save('verification.json', { ...state, checkedAt: new Date().toISOString(), syntheticModel: true,
          passed: ['real HTTP call held', 'UI cancellation revoked lease before response', 'late response accounted once', 'no claims/processed/evaluation/snapshot committed', 'original fixture evidence preserved'],
          notClaimed: ['real model quality', 'market research', 'live platform login', 'crash takeover'] });
      }
      console.log(JSON.stringify({ ...state, requestObserved: existsSync(path.join(folder, 'request.json')), responseReturned: existsSync(path.join(folder, 'returned.json')) }));
    } finally { await db.$disconnect(); }
  } else {
    assert(!existsSync(path.join(folder, 'server-start.json')), 'One server execution per fixture; preserve interrupted evidence');
    save('server-start.json', { startedAt: new Date().toISOString(), pid: process.pid, buildId: readFileSync(path.join(root, '.next/BUILD_ID'), 'utf8').trim(), localOnly: true });
    let count = 0;
    const server = createServer(async (req, res) => {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || req.headers.authorization !== `Bearer ${token}`) { res.writeHead(403); res.end(); return; }
      const parts = []; let size = 0;
      for await (const part of req) { size += part.length; if (size > 300_000) { res.writeHead(413); res.end(); return; } parts.push(part); }
      const body = JSON.parse(Buffer.concat(parts).toString('utf8')), input = JSON.parse(body.messages.at(-1).content);
      assert.equal(body.model, model); assert.equal(input.goal.objective, text); assert(input.passages.every(p => p.quote === text));
      count++; assert.equal(count, 1, 'Unexpected duplicate model transport');
      save('request.json', { count, receivedAt: new Date().toISOString(), syntheticOnly: true, purpose: 'research_claims', model, quoteCount: input.passages.length });
      console.log('SYNTHETIC_REQUEST_HELD');
      const timer = setInterval(() => {
        if (!existsSync(path.join(folder, 'release.json'))) return;
        clearInterval(timer);
        const result = { claims: [{ hypothesisId: 'h1', semanticKey: 'synthetic-held-response', statement: text, stance: 'context', passageRefs: ['p0'], limitations: ['Synthetic reliability fixture'], relation: 'new' }] };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'synthetic-late-output', object: 'chat.completion', model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(result) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
        save('returned.json', { returnedAt: new Date().toISOString(), syntheticOnly: true });
        console.log('SYNTHETIC_LATE_RESPONSE_RETURNED');
      }, 250);
      res.on('close', () => clearInterval(timer));
    });
    await new Promise(resolve => server.listen(3069, '127.0.0.1', resolve));
    const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', '3068', '-H', '127.0.0.1'], { env, stdio: 'inherit', windowsHide: true });
    app.on('exit', code => { server.close(); process.exitCode = code ?? 1; });
    console.log('SYNTHETIC_LOCAL_ONLY_MODEL http://127.0.0.1:3069/v1');
  }
}
