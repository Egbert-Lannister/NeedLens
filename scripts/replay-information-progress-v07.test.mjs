import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {assertPinnedDigest,assertReplayOutcome,replayInformationProgress,writeNewReportPair} from './replay-information-progress-v07.mjs';

test('closed historical input reproduces old 22/3/8 and fresh new 22/3/4 without model calls',async()=>{
 const r=await replayInformationProgress();
 assert.deepEqual(r.rounds.map(x=>x.oldDeltaRebuilt),[22,3,8]);
 assert.deepEqual(r.rounds.map(x=>x.newProtocolDelta),[22,3,4]);
 assert.equal(r.closedInput.kind,'closed_failed_isolated_database');
 assert.equal(r.closedInput.closure.allArchiveHashesVerified,true);
 assert.equal(r.migrationAtRound3.newInformationCount,null);
 assert.equal(r.rowsSha256,r.previousReadOnlyObservation.rowsSha256);
 for(const mutate of [
  v=>{v.rounds[2].newProtocolDelta=8;},
  v=>{v.falseRecounts[0].newIdentityUnchanged=false;},
  v=>{v.rounds[0].historicalCanonicalProofCount--;},
  v=>{v.migrationAtRound3.newInformationCount=0;},
  v=>{v.migrationAtRound3.oldKeysPreserved=false;}
 ]){const changed=structuredClone(r);mutate(changed);assert.throws(()=>assertReplayOutcome(changed));}
 const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'n2c-accounting-replay-'));
 try{
  const j=path.join(temporary,'report.json'),m=path.join(temporary,'report.md');
  writeNewReportPair(j,m,r);
  assert.match(fs.readFileSync(m,'utf8'),/newInformationCount=null/);
  const before=fs.readFileSync(j);assert.throws(()=>writeNewReportPair(j,m,r),/refusing overwrite/);
  assert.deepEqual(fs.readFileSync(j),before);
 }finally{for(const name of ['report.json','report.md'])fs.rmSync(path.join(temporary,name),{force:true});fs.rmdirSync(temporary);}
});
test('pinned database/module digests reject tampering',()=>{
 assert.doesNotThrow(()=>assertPinnedDigest('a'.repeat(64),'a'.repeat(64)));
 assert.throws(()=>assertPinnedDigest('b'.repeat(64),'a'.repeat(64)),/changed/);
});
