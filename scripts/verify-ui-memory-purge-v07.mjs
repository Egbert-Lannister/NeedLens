// Read-only verification after the human-authorized, real UI purge of ONE synthetic material.
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const database = path.resolve('prisma/backups/verification-v07-ui-ui-20261004-r2/ui.db');
const documentId = 'cmutyk3520008hv0cdyrf0zve';
const versionId = 'cmutyk354000ahv0cgewlx2ud';
const runIds = ['v07-ui-run', 'v07-ui-experiment-run', 'v07-ui-editor-run'];
const db = new PrismaClient({ datasourceUrl: `file:${database.replaceAll('\\', '/')}` });
try {
  assert.equal(await db.user.count(), 1);
  assert.equal(await db.user.count({ where: { id: 'v07-ui-owner', llmApiKey: null } }), 1);
  const document = await db.researchDocument.findUniqueOrThrow({ where: { id: documentId }, include: { versions: true, grants: true } });
  assert(document.deletedAt);
  assert.equal(document.currentVersionId, null);
  assert.equal(document.sourceUrl, '');
  assert(document.versions.length > 0 && document.versions.every(v => JSON.parse(v.data).purged === true));
  assert(document.grants.length > 0 && document.grants.every(g => g.revokedAt));
  assert.equal((await db.$queryRaw`SELECT versionId FROM "ResearchMemoryFts" WHERE versionId = ${versionId}`).length, 0);
  const links = await db.researchEvidenceLink.findMany({ where: { versionId } });
  assert.equal(links.length, 3);
  const evidence = await db.researchEvidence.findMany({ where: { id: { in: links.map(l => l.evidenceId) } } });
  assert.equal(evidence.length, 3);
  assert(evidence.every(e => e.url === '' && JSON.parse(e.data).purged === true));
  const runs = await db.validationRun.findMany({ where: { id: { in: runIds } } });
  assert.equal(runs.length, 3);
  assert(runs.every(r => r.status === 'cancelled' && !r.leaseToken && !r.leaseUntil && JSON.parse(r.researchState).purged === true));
  const snapshots = await db.researchSnapshot.findMany({ where: { runId: { in: runIds } } });
  assert.equal(snapshots.length, 3);
  assert(snapshots.every(s => s.report === '[Content removed by its owner; this report is invalidated.]' && s.evidence === '[]' && s.artifacts === null));
  const other = await db.researchDocument.findFirstOrThrow({ where: { sourceUrl: 'manual:ui-fixture-en', deletedAt: null }, include: { versions: true } });
  assert(other.currentVersionId && other.versions.some(v => JSON.parse(v.data).text === '[Synthetic fixture] I already use a weekly reminder; another tool may not help.'));
  assert.equal(await db.researchMemoryGrant.count({ where: { documentId: other.id, revokedAt: null } }), 0);
  const audits = await db.researchMemoryAudit.findMany({ where: { targetId: documentId, action: 'material_purged' } });
  assert.equal(audits.length, 1);
  assert.deepEqual([...JSON.parse(audits[0].data).affectedRunIds].sort(), [...runIds].sort());
  // Search logical TEXT values, not SQLite free pages, independent backups, or exported files.
  const needles = ['[合成夹具] 我经常收藏文章，但之后没有复习。'];
  const tables = await db.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
  let checkedColumns = 0;
  const identifier = value => `"${value.replaceAll('"', '""')}"`;
  for (const table of tables) {
    const columns = await db.$queryRawUnsafe(`PRAGMA table_info(${identifier(table.name)})`);
    for (const column of columns.filter(c => /TEXT|CHAR|CLOB/i.test(c.type))) {
      checkedColumns++;
      for (const needle of needles) {
        const found = await db.$queryRawUnsafe(`SELECT COUNT(*) AS total FROM ${identifier(table.name)} WHERE instr(${identifier(column.name)}, ?) > 0`, needle);
        assert.equal(Number(found[0].total), 0, `Purged text remains in ${table.name}.${column.name}`);
      }
    }
  }
  assert.equal(await db.researchUsage.count(), 0);
  const record = { checkedAt: new Date().toISOString(), database: path.relative(process.cwd(), database), syntheticOnly: true,
    reviewer: 'Codex real browser actions and read-only engineering assertions; not market or human semantic acceptance',
    documentId, versionId, affectedRunIds: runIds, checkedTextColumns: checkedColumns,
    passed: ['one explicitly confirmed material purged', 'original and linked evidence replaced by tombstones', 'FTS entry removed', 'three stored reports invalidated', 'body-free deletion audit retained', 'other private synthetic material preserved and not shared', 'no purged literal in logical application text columns', 'zero model calls'],
    limits: ['SQLite forensic erasure/free pages not claimed', 'independent backups, exported files and prior third-party copies are outside local purge', 'synthetic UI fixtures are not effectiveness evidence'] };
  const out = path.resolve('docs/research-validation-v07/ui-memory-purge-20261004.json');
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(record, null, 2) + '\n');
  console.log(JSON.stringify(record, null, 2));
} finally { await db.$disconnect(); }
