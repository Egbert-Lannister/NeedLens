// Pure offline helper tests: no DB creation, network, service or subprocess.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessMatrix, assertPhase, EMPTY_ENV, fixtureEnvironment, fixturePaths, GROUP_NAMES, LABELS, PROJECTS, syntheticEvidence } from './ui-memory-move-acceptance-v07.mjs';

test('isolates fixed folder and clears every explicit provider/source secret', () => {
  const places = fixturePaths('WORKSPACE/Need2Code');
  const env = fixtureEnvironment({ PATH: 'safe', NODE_OPTIONS: '--require evil', OPENAI_API_KEY: 'secret', UNKNOWN_API_KEY: 'hidden', HTTP_PROXY: 'secret-proxy' }, places);
  assert.equal(env.PATH, 'safe'); assert.equal(env.NODE_OPTIONS, undefined); assert.equal(env.UNKNOWN_API_KEY, undefined);
  for (const key of EMPTY_ENV) assert.equal(env[key], '');
  assert.match(env.DATABASE_URL, /verification-v07-ui-memory-move-20261004-r2\/ui\.db$/);
  assert.equal(env.REDDIT_API_ACCESS_APPROVED, 'false'); assert.equal(env.BROWSER_SCRAPE_INPROCESS, '0');
  assert.equal(env.NEXTAUTH_URL, 'http://localhost:3067');
});
test('materials cannot be mistaken for observed platform sources', () => {
  for (const label of LABELS) {
    const e = syntheticEvidence(label);
    assert.match(e.text, /^\[Synthetic memory /); assert.equal(e.method, 'engineering_fixture'); assert.equal(e.metadata.neverCollected, true);
    assert.equal(e.metadata.private, ['X', 'Y'].includes(label));
    if (['P', 'R'].includes(label)) assert(new URL(e.url).hostname.endsWith('.invalid'));
    else assert.equal(e.kind, 'manual');
    assert.equal(e.contentHash.length, 64);
  }
  assert.throws(() => syntheticEvidence('secret'));
});
function stateFor(phase = 'initial') {
  const groups = phase === 'initial' ? [] : [{ id: 'g1', name: GROUP_NAMES.G1 }, { id: 'g2', name: GROUP_NAMES.G2 }];
  const memberships = phase === 'initial' ? [] : [
    { projectId: PROJECTS.A, groupId: ['source-moved', 'stale-revision'].includes(phase) ? 'g2' : 'g1', revision: phase === 'stale-revision' ? 5 : 4 },
    { projectId: PROJECTS.B, groupId: ['receiver-moved', 'stale-revision'].includes(phase) ? 'g2' : 'g1', revision: 2 },
    { projectId: PROJECTS.C, groupId: 'g2', revision: 1 },
  ];
  const documents = LABELS.map(label => ({ label, originProjectId: PROJECTS.A, visibility: ['P', 'R'].includes(label) ? 'public' : 'private', deletedAt: null,
    grants: phase === 'initial' || label === 'Y' ? [] : [{ groupId: 'g1', explicitPrivate: label === 'X', revokedAt: ['ready', 'restored'].includes(phase) && label !== 'R' ? null : '2026-10-04' },
      ...(['P', 'R'].includes(label) && phase !== 'ready' ? [{ groupId: 'g2', explicitPrivate: false, revokedAt: phase === 'source-moved' ? null : '2026-10-04' }] : [])] }));
  const audit = Array.from({ length: phase === 'stale-revision' ? 2 : 1 }, () => ({ action: 'membership_changed', targetId: PROJECTS.A }));
  return { groups, memberships, documents, audit, access: accessMatrix({ documents, memberships }) };
}
test('registered milestone assertions cover source and receiver moves without writes', () => {
  for (const phase of ['initial', 'ready', 'source-moved', 'source-returned', 'restored', 'receiver-moved']) assertPhase(stateFor(phase), phase);
  assertPhase(stateFor('stale-revision'), 'stale-revision', { phase: 'receiver-moved', state: stateFor('receiver-moved') });
});
test('rejects private leakage, hidden grant resurrection, and duplicate stale confirmation', () => {
  const privateLeak = stateFor('source-moved'); privateLeak.access.C.X = true;
  assert.throws(() => assertPhase(privateLeak, 'source-moved'));
  const resurrected = stateFor('source-returned'); resurrected.documents[0].grants[0].revokedAt = null;
  resurrected.access = accessMatrix(resurrected); assert.throws(() => assertPhase(resurrected, 'source-returned'));
  const stale = stateFor('stale-revision'); stale.memberships[0].revision++;
  assert.throws(() => assertPhase(stale, 'stale-revision', { phase: 'receiver-moved', state: stateFor('receiver-moved') }));
  assert.throws(() => assertPhase(stateFor(), 'invented'));
});
test('group membership alone never authorizes private material', () => {
  const state = stateFor('ready'); state.documents.find(d => d.label === 'X').grants[0].explicitPrivate = false;
  assert.equal(accessMatrix(state).B.X, false); assert.equal(accessMatrix(state).A.X, true);
});
