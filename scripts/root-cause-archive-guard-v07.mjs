/** Read-only inventory of the immutable failures and interrupted parent.
 * Writes only a new receipt; never opens a database or reads configuration. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'prisma/backups/verification/root-cause-20261016-r1');
const targets = [
  'prisma/backups/verification/bench-v07/acceptance-runtime-20261015-r5',
  'prisma/backups/verification/bench-v07/acceptance-runtime-20261016-interruption-r3',
  'prisma/backups/verification/bench-v07/same-material-bound-20261016-r6-sparse',
];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function inventory() {
  const files = {};
  async function walk(relative) {
    for (const item of (await readdir(path.join(root, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      assert(!item.isSymbolicLink(), 'ARCHIVE_LINK_FORBIDDEN');
      const name = relative + '/' + item.name;
      if (item.isDirectory()) await walk(name);
      else { assert(item.isFile(), 'ARCHIVE_REGULAR_FILE_REQUIRED'); const bytes = await readFile(path.join(root, name)); files[name] = { bytes: bytes.length, sha256: sha(bytes) }; }
    }
  }
  for (const target of targets) await walk(target);
  return files;
}
const mode = process.argv[2];
assert(['capture', 'verify'].includes(mode), 'ARCHIVE_GUARD_MODE');
const files = await inventory();
const receipt = { protocol: 'root-cause-immutable-archive-inventory-v1', observedAt: new Date().toISOString(), targets, fileCount: Object.keys(files).length, inventorySha256: sha(JSON.stringify(files)), files, networkCalls: 0, credentialsRead: false, archiveWrites: 0 };
await mkdir(output, { recursive: true });
if (mode === 'capture') await writeFile(path.join(output, 'archive-before.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
else {
  const before = JSON.parse(await readFile(path.join(output, 'archive-before.json'), 'utf8'));
  assert.deepEqual(files, before.files, 'IMMUTABLE_ARCHIVE_CHANGED');
  await writeFile(path.join(output, 'archive-verified-' + Date.now() + '.json'), JSON.stringify({ ...receipt, matchesBefore: true }, null, 2) + '\n', { flag: 'wx' });
}
console.log(JSON.stringify({ mode, fileCount: receipt.fileCount, inventorySha256: receipt.inventorySha256, matchesBefore: mode === 'verify', networkCalls: 0, archiveWrites: 0 }));
