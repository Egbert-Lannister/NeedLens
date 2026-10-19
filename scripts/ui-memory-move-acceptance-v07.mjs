// Synthetic local UI authorization fixture. Not a research/source/model benchmark.
// prepare is the only DB writer; status/verify use an explicitly read-only SQLite
// connection. No operation deletes data, creates grants, or moves memberships.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const OWNER = 'v07-ui-owner';
export const PROJECTS = Object.freeze({ A: 'ui-memory-move-A', B: 'ui-memory-move-B', C: 'ui-memory-move-C' });
export const GROUP_NAMES = Object.freeze({ G1: '[Synthetic memory] G1', G2: '[Synthetic memory] G2' });
export const LABELS = Object.freeze(['P', 'R', 'X', 'Y']);
export const PHASES = Object.freeze(['initial', 'ready', 'source-moved', 'source-returned', 'restored', 'receiver-moved', 'stale-revision']);
const BATCH = 'verification-v07-ui-memory-move-20261004-r2';
const RUN = 'ui-memory-move-source-run';
const OS_ENV = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|HOMEDRIVE|HOMEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i;
export const EMPTY_ENV = Object.freeze([
  'OPENAI_API_KEY', 'DEEPSEEK_API_KEY', 'TAVILY_API_KEY', 'FIRECRAWL_API_KEY', 'GITHUB_TOKEN', 'STACKEXCHANGE_KEY',
  'PRODUCTHUNT_TOKEN', 'PRODUCTHUNT_API_TOKEN', 'PRODUCT_HUNT_TOKEN', 'YOUTUBE_API_KEY', 'V2EX_TOKEN',
  'REDDIT_ACCESS_TOKEN', 'REDDIT_USER_AGENT', 'TWITTER_AUTH_TOKEN', 'TWITTER_CT0', 'LINKEDIN_COOKIE',
  'ZHIHU_ACCESS_SECRET', 'ZHIHU_OPENAPI_SECRET', 'ZHIHU_COOKIE', 'XHS_COOKIE', 'XIAOHONGSHU_COOKIE',
  'BROWSER_SIDECAR_TOKEN', 'XHS_SIDECAR_TOKEN', 'CRAWL4AI_API_TOKEN',
  'BROWSER_SIDECAR_URL', 'XHS_SIDECAR_URL', 'CRAWL4AI_URL', 'SEARXNG_URL', 'DISCOURSE_BASE_URL', 'ZHIHU_OPENAPI_BASE_URL',
  'BROWSER_PROXY', 'XHS_PROXY', 'GOOGLE_PLAY_PROXY', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy', 'XHS_EXTRACT_CMD', 'MEDIACRAWLER_ROOT',
  'CRON_SECRET', 'CREDENTIALS_ENCRYPTION_KEY', 'SIGNUP_INVITE_CODE', 'DEEPSEEK_BASE_URL', 'DEEPSEEK_MODEL',
  'OPENAI_ORG_ID', 'OPENAI_PROJECT_ID', 'RESEARCH_MODEL_PRICES_JSON',
]);
export const sha = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
export function fixturePaths(root) {
  const folder = path.resolve(root, 'prisma/backups', BATCH);
  return { root: path.resolve(root), folder, database: path.join(folder, 'ui.db'), manifest: path.join(folder, 'fixture.json') };
}
export function fixtureEnvironment(parent, locations) {
  return { ...Object.fromEntries(Object.entries(parent).filter(([key, value]) => OS_ENV.test(key) && typeof value === 'string')),
    ...Object.fromEntries(EMPTY_ENV.map(key => [key, ''])),
    DATABASE_URL: `file:${locations.database.replaceAll('\\', '/')}`, V07_UI_FIXTURE_FOLDER: locations.folder,
    NEXTAUTH_URL: 'http://localhost:3067', NEXT_PUBLIC_APP_URL: 'http://localhost:3067',
    NEXTAUTH_SECRET: 'synthetic-local-memory-move-not-a-production-secret',
    AI_PROVIDER: 'openai', OPENAI_BASE_URL: 'http://127.0.0.1:1/v1', OPENAI_MODEL: 'unconfigured-synthetic-fixture',
    ALLOW_PRIVATE_LLM_BASE_URL: '0', RESEARCH_AGENT_ENGINE: 'v3', REDDIT_API_ACCESS_APPROVED: 'false',
    BROWSER_SCRAPE_INPROCESS: '0', NEXT_TELEMETRY_DISABLED: '1', WEB_SEARCH_PROVIDER: 'tavily', WEB_SCRAPE_PROVIDER: 'firecrawl',
  };
}
export function syntheticEvidence(label, retrievedAt = '2026-10-04T00:00:00.000Z') {
  assert(LABELS.includes(label), 'Unknown synthetic fixture label');
  const isPublic = ['P', 'R'].includes(label);
  const record = {
    id: `ui-memory-move-evidence-${label}`, sourceId: isPublic ? 'web' : 'manual', externalId: `synthetic-memory-${label}`,
    url: isPublic ? `https://synthetic-memory-ui.example.invalid/${label}` : `manual:synthetic-memory-${label}`,
    kind: isPublic ? 'article' : 'manual', title: `[Synthetic memory ${label}] Authorization fixture, not a collected source`,
    text: `[Synthetic memory ${label}] 合成权限夹具。This text was authored only for local UI authorization tests. It was not collected from a platform and is not user, market, payment or product evidence.`,
    retrievedAt, language: 'en', method: 'engineering_fixture', completeness: 'full', hypothesisIds: [],
    metadata: { fixture: true, synthetic: true, neverCollected: true, private: !isPublic, visibility: isPublic ? 'public' : 'private',
      notice: 'Public/private is a synthetic authorization test label, not a finding about an external website.' },
  };
  // These are fixture constructors matching current content identity semantics,
  // not an invocation or verification of the production collection pipeline.
  record.contentHash = sha({ text: record.text, title: record.title, deleted: false });
  record.independentKey = `synthetic-ui-memory:${label}`;
  return record;
}
function saveExclusive(folder, name, value) {
  assert(/^[a-z0-9][a-z0-9_.-]*\.json$/.test(name));
  writeFileSync(path.join(folder, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}
function assertWorkspace(locations) {
  assert.equal(realpathSync(locations.root), realpathSync(path.resolve(fileURLToPath(new URL('..', import.meta.url)))), 'Run from this workspace root only');
  assert(existsSync(path.join(locations.root, 'prisma/schema.prisma')), 'Expected project schema missing');
  const relative = path.relative(locations.root, locations.folder);
  assert.equal(relative, path.join('prisma', 'backups', BATCH));
  // Existing ancestor links/junctions must not route the fixture into another DB.
  let cursor = locations.root;
  for (const segment of relative.split(path.sep)) {
    cursor = path.join(cursor, segment);
    if (!existsSync(cursor)) break;
    assert(!lstatSync(cursor).isSymbolicLink(), 'Fixture ancestors must not be links');
    assert.equal(realpathSync(cursor), path.resolve(cursor), 'Unexpected fixture ancestor realpath');
  }
}
function loadManifest(locations) {
  assertWorkspace(locations);
  assert(existsSync(locations.manifest) && existsSync(locations.database), 'Prepare the isolated fixture first');
  assert(!lstatSync(locations.database).isSymbolicLink(), 'Fixture DB cannot be a link');
  const manifest = JSON.parse(readFileSync(locations.manifest, 'utf8'));
  assert.equal(manifest.schema, 'ui-memory-move-fixture-v1');
  assert.equal(manifest.database, locations.database);
  assert.equal(manifest.owner, OWNER); assert.deepEqual(manifest.projects, PROJECTS);
  assert.equal(manifest.modelConfigured, false); assert.equal(manifest.syntheticOnly, true);
  for (const label of LABELS) assert.equal(manifest.materials[label].evidenceHash, sha(syntheticEvidence(label)));
  return manifest;
}
export function accessMatrix({ documents, memberships }) {
  return Object.fromEntries(Object.entries(PROJECTS).map(([name, projectId]) => {
    const group = memberships.find(m => m.projectId === projectId)?.groupId;
    return [name, Object.fromEntries(LABELS.map(label => {
      const d = documents.find(doc => doc.label === label);
      const allowed = !!d && !d.deletedAt && (d.originProjectId === projectId || !!group && d.grants.some(g => g.groupId === group && !g.revokedAt && (d.visibility === 'public' || g.explicitPrivate)));
      return [label, allowed];
    }))];
  }));
}
export function assertPhase(state, phase, previous) {
  assert(PHASES.includes(phase), 'Choose a registered verification milestone');
  const no = { P: false, R: false, X: false, Y: false }, all = { P: true, R: true, X: true, Y: true };
  assert.deepEqual(state.access.A, all, 'Owner project must retain every intact original');
  if (phase === 'initial') {
    assert.equal(state.groups.length, 0); assert.equal(state.memberships.length, 0);
    assert(state.documents.every(d => d.grants.length === 0));
    assert.deepEqual(state.access.B, no); assert.deepEqual(state.access.C, no); return;
  }
  assert.equal(state.groups.length, 2, 'Use exactly the two named synthetic UI groups');
  const group = name => { const found = state.groups.filter(g => g.name === GROUP_NAMES[name]); assert.equal(found.length, 1, `Missing/duplicate ${name}`); return found[0].id; };
  const member = name => state.memberships.find(m => m.projectId === PROJECTS[name]);
  const assertMembership = (name, expected) => assert.equal(member(name)?.groupId, group(expected), `${name} membership mismatch`);
  assert.equal(state.memberships.length, 3, 'Only A/B/C should join groups');
  assertMembership('C', 'G2');
  const moved = ['source-moved', 'stale-revision'].includes(phase);
  assertMembership('A', moved ? 'G2' : 'G1');
  assertMembership('B', ['receiver-moved', 'stale-revision'].includes(phase) ? 'G2' : 'G1');
  const expectedB = ['ready', 'restored'].includes(phase) ? { P: true, R: false, X: true, Y: false } : no;
  assert.deepEqual(state.access.B, expectedB);
  assert.deepEqual(state.access.C, phase === 'source-moved' ? { P: true, R: true, X: false, Y: false } : no);
  assert.equal(state.documents.find(d => d.label === 'Y').grants.length, 0, 'Y must never be authorized, even temporarily');
  const grant = (label, name) => state.documents.find(d => d.label === label).grants.find(g => g.groupId === group(name));
  assert(grant('R', 'G1')?.revokedAt, 'Explicitly revoked R/G1 must remain revoked');
  if (['ready', 'restored'].includes(phase)) assert.equal(grant('X', 'G1')?.explicitPrivate, true);
  if (['source-moved', 'source-returned', 'receiver-moved', 'stale-revision'].includes(phase)) {
    assert(grant('R', 'G1')?.revokedAt);
  }
  if (phase === 'source-returned') for (const label of ['P', 'R', 'X']) assert(grant(label, 'G1')?.revokedAt, 'Rejoining must not resurrect grants');
  if (['source-returned', 'restored', 'receiver-moved', 'stale-revision'].includes(phase)) for (const label of ['P', 'R']) assert(grant(label, 'G2')?.revokedAt, 'Prior G2 grants remain revoked');
  if (phase === 'stale-revision') {
    assert(previous?.phase === 'receiver-moved', 'Capture receiver-moved before the two-tab stale-preview attempt');
    const old = previous.state.memberships.find(m => m.projectId === PROJECTS.A);
    assert.equal(member('A').revision, old.revision + 1, 'Exactly one source membership mutation may succeed');
    assert.equal(state.audit.filter(a => a.action === 'membership_changed' && a.targetId === PROJECTS.A).length,
      previous.state.audit.filter(a => a.action === 'membership_changed' && a.targetId === PROJECTS.A).length + 1);
  }
}
async function readState(locations, manifest) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(locations.database, { readOnly: true });
  let transaction = false;
  try {
    db.exec('PRAGMA busy_timeout=5000; BEGIN'); // One consistent read snapshot; no writes/commit.
    transaction = true;
    const all = (sql, ...parameters) => db.prepare(sql).all(...parameters);
    const count = sql => Number(db.prepare(sql).get().n);
    const users = all('SELECT id,email,llmApiKey,tavilyApiKey,firecrawlApiKey,githubToken FROM User');
    assert.equal(users.length, 1); assert.equal(users[0].id, OWNER);
    for (const field of ['llmApiKey', 'tavilyApiKey', 'firecrawlApiKey', 'githubToken']) assert.equal(users[0][field], null, 'Credentials must remain unconfigured');
    assert.equal(count('SELECT COUNT(*) AS n FROM ResearchUsage'), 0, 'UI-only test must not call a model/tool');
    assert.equal(count('SELECT COUNT(*) AS n FROM ResearchMemoryUsage'), 0, 'UI-only test must not run model applicability');
    const projects = all('SELECT id,userId FROM Project');
    assert.deepEqual(projects.map(p => p.id).sort(), ['v07-ui-project', ...Object.values(PROJECTS)].sort());
    assert(projects.every(p => p.userId === OWNER));
    const runs = all('SELECT id,projectId,engineVersion,serverAdvance,status,leaseToken,leaseUntil FROM ValidationRun');
    assert(runs.every(r => r.engineVersion === 3 && !r.serverAdvance && !r.leaseToken && !r.leaseUntil));
    assert.equal(runs.length, 4); assert.equal(runs.find(r => r.id === RUN)?.status, 'paused');
    assert.equal(count('SELECT COUNT(*) AS n FROM ResearchDocument'), 4, 'No extra/unscoped document may enter this fixture');
    const documents = LABELS.map(label => {
      const expected = manifest.materials[label], evidence = syntheticEvidence(label);
      const doc = db.prepare('SELECT * FROM ResearchDocument WHERE id=?').get(expected.documentId);
      assert(doc && doc.userId === OWNER && doc.originProjectId === PROJECTS.A && !doc.deletedAt);
      assert.equal(doc.visibility, evidence.metadata.visibility); assert.equal(doc.sourceUrl, evidence.url);
      assert.equal(doc.currentVersionId, expected.versionId);
      const versions = all('SELECT * FROM ResearchDocumentVersion WHERE documentId=?', doc.id);
      assert.equal(versions.length, 1); assert.equal(versions[0].id, expected.versionId);
      assert.equal(sha(JSON.parse(versions[0].data)), expected.evidenceHash, 'Fixture original must remain unchanged');
      const raw = db.prepare('SELECT data FROM ResearchEvidence WHERE id=?').get(evidence.id);
      assert.equal(sha(JSON.parse(raw.data)), expected.evidenceHash);
      const links = all('SELECT * FROM ResearchEvidenceLink WHERE versionId=?', expected.versionId);
      assert.equal(links.length, 1); assert.equal(links[0].evidenceId, evidence.id); assert.equal(links[0].projectId, PROJECTS.A);
      assert.equal(all('SELECT versionId FROM ResearchMemoryFts WHERE versionId=?', expected.versionId).length, 1);
      return { label, id: doc.id, revision: doc.revision, sourceUrl: doc.sourceUrl, originProjectId: doc.originProjectId, visibility: doc.visibility, deletedAt: doc.deletedAt,
        grants: all('SELECT groupId,explicitPrivate,revision,revokedAt FROM ResearchMemoryGrant WHERE documentId=? ORDER BY groupId', doc.id).map(g => ({ ...g, explicitPrivate: !!g.explicitPrivate })) };
    });
    const groups = all('SELECT id,userId,name,revision FROM ResearchProjectGroup ORDER BY name');
    const memberships = all('SELECT userId,projectId,groupId,revision FROM ResearchGroupMembership ORDER BY projectId');
    assert(groups.every(g => g.userId === OWNER)); assert(memberships.every(m => m.userId === OWNER && Object.values(PROJECTS).includes(m.projectId)));
    const audit = all('SELECT id,action,targetId,data,createdAt FROM ResearchMemoryAudit ORDER BY createdAt,id');
    assert(audit.every(a => !/purge|deleted/.test(a.action)), 'No destructive action is part of this fixture');
    const state = { observedAt: new Date().toISOString(), groups, memberships, documents, audit,
      preferences: all('SELECT id,groupId,kind,text,revision,revokedAt FROM ResearchPreference ORDER BY id'),
      zeroModelUsage: true, zeroMemoryReuse: true, unchangedOriginals: true };
    return { ...state, access: accessMatrix(state) };
  } finally { try { if (transaction) db.exec('ROLLBACK'); } finally { db.close(); } }
}
async function assertPortFree() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(3067, '127.0.0.1', resolve); });
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
export async function main(args = process.argv.slice(2)) {
  const [action, phase] = args;
  assert(['prepare', 'serve', 'status', 'verify'].includes(action) && args.length <= (action === 'verify' ? 2 : 1), 'Usage: prepare|serve|status|verify <registered-phase>');
  if (action === 'verify') assert(PHASES.includes(phase), 'Specify a registered verification milestone');
  const locations = fixturePaths(process.cwd()); assertWorkspace(locations);
  const env = fixtureEnvironment(process.env, locations);
  if (action === 'prepare') {
    assert(!existsSync(locations.folder), 'Never overwrite or reuse an earlier fixture folder');
    mkdirSync(locations.folder, { recursive: true });
    const seed = spawnSync(process.execPath, ['scripts/seed-v07-ui.mjs'], { cwd: locations.root, env, stdio: 'inherit', windowsHide: true });
    assert.equal(seed.status, 0, 'UI seed failed; retain folder and diagnostics, do not silently rerun');
    const { PrismaClient } = await import('@prisma/client');
    const db = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
    const materials = {};
    try {
      await db.$transaction(async tx => {
        for (const [label, id] of Object.entries(PROJECTS)) await tx.project.create({ data: { id, userId: OWNER,
          title: `[Synthetic memory] ${label} ${label === 'A' ? 'source' : 'receiver'}`, ideaDescription: 'Synthetic local group authorization UI fixture; not real market research.', targetUsers: 'Synthetic UI fixture only' } });
        await tx.validationRun.create({ data: { id: RUN, projectId: PROJECTS.A, engineVersion: 3, serverAdvance: false, status: 'paused', currentStage: 'analyzing',
          objective: '[Synthetic memory] Archive only; do not advance research', researchState: JSON.stringify({ revision: 1, inputKind: 'question', markets: [], sourceIds: [], answers: {}, messages: [], questions: [], planVersion: 0, round: 0, noProgressRounds: 0, lastEvidenceCount: 4, sourceStatuses: [], pauseReason: 'UI authorization fixture; no model configured' }) } });
        for (const label of LABELS) {
          const record = syntheticEvidence(label), documentId = `ui-memory-move-doc-${label}`, versionId = `ui-memory-move-version-${label}`;
          await tx.researchEvidence.create({ data: { id: record.id, runId: RUN, revision: 1, dedupeKey: record.id, contentHash: record.contentHash, independentKey: record.independentKey,
            sourceId: record.sourceId, kind: record.kind, url: record.url, data: JSON.stringify(record), hypothesisIds: '[]' } });
          await tx.researchDocument.create({ data: { id: documentId, userId: OWNER, originProjectId: PROJECTS.A,
            originKey: sha(`${PROJECTS.A}\n${record.sourceId}\n${record.externalId}\n${record.kind}`), sourceUrl: record.url, visibility: record.metadata.visibility, kind: 'evidence', currentVersionId: versionId } });
          await tx.researchDocumentVersion.create({ data: { id: versionId, documentId, contentHash: record.contentHash, data: JSON.stringify(record) } });
          await tx.researchEvidenceLink.create({ data: { evidenceId: record.id, versionId, projectId: PROJECTS.A } });
          // Test-only FTS tokens. This verifies permissions/index presence, not the tokenizer.
          await tx.$executeRaw`INSERT INTO ResearchMemoryFts (versionId,tokens) VALUES (${versionId},${`synthetic memory fixture ${label.toLowerCase()}`})`;
          materials[label] = { documentId, versionId, evidenceId: record.id, evidenceHash: sha(record), visibility: record.metadata.visibility };
        }
      });
    } finally { await db.$disconnect(); }
    saveExclusive(locations.folder, 'fixture.json', { schema: 'ui-memory-move-fixture-v1', preparedAt: new Date().toISOString(), database: locations.database,
      owner: OWNER, projects: PROJECTS, groupNames: GROUP_NAMES, materials, syntheticOnly: true, modelConfigured: false,
      construction: 'Direct explicit fixture modeling after seed-v07-ui.mjs; not production collection or public-source verification',
      app: 'http://localhost:3067', existingSeedFixtureRetained: true, unsharedInitially: true });
    const state = await readState(locations, loadManifest(locations)); assertPhase(state, 'initial');
    saveExclusive(locations.folder, 'initial.json', { phase: 'initial', state, databaseSha256: sha(readFileSync(locations.database)) });
    console.log(JSON.stringify({ prepared: true, database: locations.database, projects: PROJECTS, groupNames: GROUP_NAMES, zeroNetworkClaims: 'No source/model requests initiated by prepare' }, null, 2));
    return;
  }
  const manifest = loadManifest(locations), state = await readState(locations, manifest);
  if (action === 'status') { console.log(JSON.stringify(state, null, 2)); return; }
  if (action === 'verify') {
    const previous = phase === 'stale-revision' ? JSON.parse(readFileSync(path.join(locations.folder, 'verified-receiver-moved.json'), 'utf8')) : undefined;
    assertPhase(state, phase, previous);
    const result = { checkedAt: new Date().toISOString(), phase, state, databaseReadOnly: true,
      reviewer: 'Codex deterministic DB postconditions, not proof of browser action/HTTP response or human semantic acceptance',
      notClaimed: ['Actual UI clicks/HTTP status: record separately', 'Real research or platform login', 'Permission revocation removes previously obtained copies', 'Permanent deletion'] };
    saveExclusive(locations.folder, `verified-${phase}.json`, result); console.log(JSON.stringify(result, null, 2)); return;
  }
  await assertPortFree(); // Never terminate an existing 3067 server.
  const buildId = readFileSync(path.join(locations.root, '.next/BUILD_ID'), 'utf8').trim();
  saveExclusive(locations.folder, `server-${Date.now()}-${randomUUID()}.json`, { startedAt: new Date().toISOString(), pid: process.pid, buildId, database: locations.database,
    address: '127.0.0.1:3067', credentials: 'All model/source credentials explicitly blank; normal .env loading cannot replace present environment keys', sourceHashNotice: 'Built application identity is BUILD_ID; later workspace edits are not retroactively included' });
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', '3067', '-H', '127.0.0.1'], { cwd: locations.root, env, stdio: 'inherit', windowsHide: true });
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
