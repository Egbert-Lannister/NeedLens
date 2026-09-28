// Local upgrade: backup first, reconcile only the known db-push queue migration,
// then apply checked-in migrations. Never reset or silently accept schema drift.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
require('@next/env').loadEnvConfig(process.cwd());
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient();
const queueMigration = '20260811000100_agent_server_queue';
const credentialsMigration = '20260928000200_user_credentials_baseline';
const cli = path.resolve('node_modules/prisma/build/index.js');
try {
  const folder = path.resolve('prisma/backups');
  mkdirSync(folder, { recursive: true });
  const backup = path.join(folder, `before-research-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  await db.$executeRawUnsafe(`VACUUM INTO '${backup.replaceAll("'", "''")}'`);
  console.log(`Database backup: ${backup}`);
  const hasHistory = await db.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table' AND name='_prisma_migrations'");
  const migrations = hasHistory.length ? await db.$queryRawUnsafe('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL') : [];
  if (!migrations.some(row => row.migration_name === queueMigration)) {
    const columns = await db.$queryRawUnsafe('PRAGMA table_info(ValidationRun)');
    const expected = ['serverAdvance', 'leaseUntil', 'lastServerTickAt'];
    const present = expected.filter(name => columns.some(col => col.name === name));
    if (present.length && present.length !== expected.length) throw new Error('Partial queue schema: manual reconciliation required. Backup preserved.');
    if (present.length === expected.length) {
      const server = columns.find(col => col.name === 'serverAdvance');
      if (server.type !== 'BOOLEAN' || Number(server.notnull) !== 1 || !['true', '1'].includes(String(server.dflt_value).toLowerCase())) throw new Error('Queue column defaults do not match migration.');
      if (columns.filter(col => ['leaseUntil', 'lastServerTickAt'].includes(col.name)).some(col => col.type !== 'DATETIME' || Number(col.notnull) !== 0)) throw new Error('Queue timestamp columns differ from migration.');
      const indices = await db.$queryRawUnsafe('PRAGMA index_info(ValidationRun_status_serverAdvance_leaseUntil_idx)');
      if (indices.map(row => row.name).join(',') !== 'status,serverAdvance,leaseUntil') throw new Error('Queue index differs from migration; baseline not changed.');
      await db.$disconnect();
      execFileSync(process.execPath, [cli, 'migrate', 'resolve', '--applied', queueMigration], { stdio: 'inherit' });
    }
  }
  if (!migrations.some(row => row.migration_name === credentialsMigration)) {
    const columns = await db.$queryRawUnsafe('PRAGMA table_info(User)');
    const names = ['llmProvider', 'llmApiKey', 'llmBaseUrl', 'llmModel', 'tavilyApiKey', 'firecrawlApiKey', 'githubToken'];
    const present = columns.filter(col => names.includes(col.name));
    if (present.length && present.length !== names.length) throw new Error('Partial credential schema: manual reconciliation required. No migration marked applied.');
    if (present.length === names.length) {
      if (present.some(col => col.type !== 'TEXT' || Number(col.notnull) !== 0 || col.dflt_value !== null)) throw new Error('Credential columns differ from expected nullable TEXT fields.');
      await db.$disconnect();
      execFileSync(process.execPath, [cli, 'migrate', 'resolve', '--applied', credentialsMigration], { stdio: 'inherit' });
    }
  }
  await db.$disconnect();
  execFileSync(process.execPath, [cli, 'migrate', 'deploy'], { stdio: 'inherit' });
} finally { await db.$disconnect(); }
