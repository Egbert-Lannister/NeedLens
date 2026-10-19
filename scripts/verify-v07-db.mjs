// Real SQLite upgrade validation. Production DB is opened read-only solely to VACUUM INTO an isolated copy.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
require('@next/env').loadEnvConfig(process.cwd());
const { PrismaClient } = require('@prisma/client');
const root = path.resolve('prisma/backups');
mkdirSync(root, { recursive: true });
const folder = mkdtempSync(path.join(root, 'verification-v07-'));
const cli = path.resolve('node_modules/prisma/build/index.js');
const url = file => `file:${file.replaceAll('\\', '/')}`;
const digest = rows => createHash('sha256').update(JSON.stringify(rows, (_, value) => typeof value === 'bigint' ? value.toString() : value)).digest('hex');
function deploy(file) {
  execFileSync(process.execPath, [cli, 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: url(file) }, stdio: 'pipe', timeout: 120_000 });
}
async function signature(client) {
  const result = {};
  for (const table of ['User', 'Project', 'ValidationRun', 'ResearchEvidence', 'ResearchSnapshot', 'AiOutput']) {
    const rows = await client.$queryRawUnsafe(`SELECT * FROM "${table}" ORDER BY id`);
    result[table] = { count: rows.length, digest: digest(rows) };
  }
  return result;
}
async function verifyFile(file, before) {
  deploy(file);
  const client = new PrismaClient({ datasourceUrl: url(file) });
  try {
    if (before) assert.deepEqual(await signature(client), before, 'Upgrade changed existing business rows');
    const tables = await client.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table'");
    for (const name of ['ResearchMemoryFts', 'ResearchDocumentVersion', 'ResearchClaimV3', 'CollectionCheckpointV3', 'ResearchCorrectionV3', 'ResearchExperimentVersionV3']) assert(tables.some(t => t.name === name), `Missing ${name}`);
    const firstHistory = await client.$queryRawUnsafe('SELECT migration_name,checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name');
    await client.$disconnect();
    deploy(file);
    assert.deepEqual(await client.$queryRawUnsafe('SELECT migration_name,checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name'), firstHistory, 'Repeated deploy changed migration history');
    if (before) assert.deepEqual(await signature(client), before, 'Repeated upgrade changed business rows');
    const user = await client.user.create({ data: { email: `isolated-${Date.now()}@example.invalid`, passwordHash: 'not-a-real-login' } });
    const project = await client.project.create({ data: { userId: user.id, title: 'v07 migration fixture', ideaDescription: 'No real research' } });
    const legacy = await client.validationRun.create({ data: { projectId: project.id, objective: 'legacy', status: 'running' } });
    const v2 = await client.validationRun.create({ data: { projectId: project.id, objective: 'v2', engineVersion: 2, serverAdvance: false, status: 'running' } });
    const v3 = await client.validationRun.create({ data: { projectId: project.id, objective: 'v3', engineVersion: 3, serverAdvance: false, status: 'running' } });
    assert.equal(legacy.engineVersion, 1);
    const queue = await client.validationRun.findMany({ where: { projectId: project.id, engineVersion: 1, serverAdvance: true, status: { in: ['pending', 'running'] } } });
    assert.deepEqual(queue.map(r => r.id), [legacy.id]);
    await client.researchSnapshot.create({ data: { runId: v3.id, revision: 1, plan: '{}', evidence: '[]', evaluation: '{}', report: 'Immutable fixture', approvedAt: new Date() } });
    await client.validationRun.create({ data: { projectId: project.id, objective: 'rollback new v2', engineVersion: 2, serverAdvance: false } });
    assert.equal((await client.researchSnapshot.findUniqueOrThrow({ where: { runId_revision: { runId: v3.id, revision: 1 } } })).report, 'Immutable fixture');
    assert.equal((await client.validationRun.findUniqueOrThrow({ where: { id: v2.id } })).engineVersion, 2);
    await client.$executeRaw`INSERT INTO "ResearchMemoryFts" (versionId,tokens) VALUES ('migration-fixture', '收藏 藏内 内容 research')`;
    assert.equal((await client.$queryRaw`SELECT versionId FROM "ResearchMemoryFts" WHERE "ResearchMemoryFts" MATCH '收藏'`).length, 1);
    return { migrationCount: firstHistory.length, checks: ['all incremental migrations including experiment history', 'repeat deploy preserves migration checksums', 'existing business rows unchanged', 'legacy default retained', 'v2/v3 foreground queue isolation', 'new v2 rollback run does not erase v3 snapshot', 'Chinese FTS5 operational'] };
  } finally { await client.$disconnect(); }
}
const freshFile = path.join(folder, 'fresh.db');
writeFileSync(freshFile, '');
const fresh = await verifyFile(freshFile);
const configured = process.env.DATABASE_URL || 'file:./dev.db';
assert(configured.startsWith('file:'), 'Only SQLite sources supported');
const raw = configured.slice(5).split('?')[0];
const sourcePath = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve('prisma', raw);
const copiedFile = path.join(folder, 'existing-copy.db');
assert.notEqual(sourcePath, path.resolve(copiedFile));
const source = new PrismaClient({ datasourceUrl: `${url(sourcePath)}?mode=ro` });
let before;
try {
  before = await signature(source);
  await source.$executeRawUnsafe(`VACUUM INTO '${copiedFile.replaceAll("'", "''")}'`);
  assert.deepEqual(await signature(source), before, 'Copy operation changed production business rows');
} finally { await source.$disconnect(); }
const upgradedCopy = await verifyFile(copiedFile, before);
const report = { checkedAt: new Date().toISOString(), status: 'passed', note: 'Actual Prisma migrations on a new SQLite DB and a read-only snapshot of the existing DB. Business contents/digests are not included in this report. No production migration or research action. Engine selection UI/runtime dispatch has separate tests.', fresh, upgradedCopy, isolatedDirectory: path.relative(process.cwd(), folder).replaceAll('\\', '/') };
mkdirSync('docs/research-validation-v07', { recursive: true });
writeFileSync('docs/research-validation-v07/database.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
