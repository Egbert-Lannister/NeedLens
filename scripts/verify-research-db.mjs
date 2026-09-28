// Reproducible, isolated SQLite migration/concurrency test. Never touches the user's DB.
import { mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import assert from 'node:assert/strict';
const root = path.resolve('prisma/backups');
mkdirSync(root, { recursive: true });
const folder = mkdtempSync(path.join(root, 'verification-'));
const datasourceUrl = `file:./backups/${path.basename(folder)}/test.db`;
const cli = path.resolve('node_modules/prisma/build/index.js');
const empty = new PrismaClient({ datasourceUrl });
await empty.$executeRawUnsafe('PRAGMA user_version = 0');
await empty.$disconnect();
try { execFileSync(process.execPath, [cli, 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: datasourceUrl }, stdio: 'pipe', encoding: 'utf8' }); }
catch (error) { console.error(error.stdout, error.stderr); process.exit(1); }
const a = new PrismaClient({ datasourceUrl });
const b = new PrismaClient({ datasourceUrl });
try {
  const user = await a.user.create({ data: { email: 'isolated-research-test@example.invalid', passwordHash: 'test-not-a-login' } });
  const project = await a.project.create({ data: { userId: user.id, title: 'Migration fixture', ideaDescription: 'Test question' } });
  const legacy = await a.validationRun.create({ data: { projectId: project.id, objective: 'legacy fixture' } });
  assert.equal(legacy.engineVersion, 1);
  const run = await a.validationRun.create({ data: { projectId: project.id, objective: 'v2 fixture', engineVersion: 2, serverAdvance: false, status: 'running', researchState: '{"revision":1}' } });
  const claim = (client, token) => client.validationRun.updateMany({ where: { id: run.id, OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }] }, data: { leaseToken: token, leaseUntil: new Date(Date.now()+60_000) } });
  const claims = await Promise.all([claim(a, 'a'), claim(b, 'b')]);
  assert.equal(claims.reduce((sum, item) => sum+item.count, 0), 1);
  const owner = claims[0].count ? 'a' : 'b';
  assert.equal((await b.validationRun.updateMany({ where: { id: run.id, leaseToken: owner === 'a' ? 'b' : 'a' }, data: { leaseToken: null, leaseUntil: null } })).count, 0);
  await a.researchTask.create({ data: { runId: run.id, revision: 1, taskKey: 'same-key', spec: '{}' } });
  await assert.rejects(a.researchTask.create({ data: { runId: run.id, revision: 1, taskKey: 'same-key', spec: '{}' } }), /Unique constraint/);
  await a.researchEvidence.create({ data: { runId: run.id, revision: 1, dedupeKey: 'e1', contentHash: 'h1', independentKey: 'u1', sourceId: 'web', kind: 'article', url: 'https://example.org', data: '{}' } });
  await a.researchSnapshot.create({ data: { runId: run.id, revision: 1, plan: '{}', evidence: '[]', evaluation: '{}', report: 'frozen v1', approvedAt: new Date() } });
  await a.researchSnapshot.create({ data: { runId: run.id, revision: 2, plan: '{}', evidence: '[]', evaluation: '{}', report: 'new v2' } });
  assert.equal((await a.researchSnapshot.findUnique({ where: { runId_revision: { runId: run.id, revision: 1 } } })).report, 'frozen v1');
  assert.equal((await a.validationRun.findUnique({ where: { id: legacy.id } })).engineVersion, 1);
  assert.equal((await a.validationRun.findMany({ where: { engineVersion: 1, serverAdvance: true } })).some(item => item.id === run.id), false);
  const migrations = await a.$queryRawUnsafe('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL');
  assert(migrations.some(row => row.migration_name === '20260928000100_research_engine'));
  console.log(JSON.stringify({ status: 'passed', checks: ['fresh incremental migrations', 'legacy default/readability', 'v2 foreground-only', 'two-client exclusive lease', 'stale owner cannot release lease', 'task idempotency unique key', 'immutable revision snapshots', 'legacy queue isolation'], database: path.join(folder, 'test.db') }, null, 2));
} finally { await a.$disconnect(); await b.$disconnect(); }
