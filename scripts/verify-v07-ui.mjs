// Read-only assertions after real browser interactions with deliberately synthetic fixtures.
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const database=path.resolve('prisma/backups/verification-v07-ui/ui.db');
const db=new PrismaClient({datasourceUrl:`file:${database.replaceAll('\\','/')}`});
try {
  const corrections=await db.researchCorrectionV3.findMany({where:{runId:'v07-ui-run'}});
  const first=await db.validationRun.findUniqueOrThrow({where:{id:'v07-ui-run'}});
  assert.equal(JSON.parse(first.researchState).revision,2);
  assert(corrections.some(c=>c.status==='applied'));
  const older=await db.researchSnapshot.findUniqueOrThrow({where:{id:'ui-snapshot-r1'}});
  assert(JSON.parse(older.evidence).every(e=>e.metadata?.excluded!==true));
  const current=await db.researchEvidence.findMany({where:{runId:first.id,revision:2}});
  assert(current.some(e=>JSON.parse(e.data).metadata.excluded===true));
  const versions=await db.researchExperimentVersionV3.findMany({where:{experimentId:'ui-experiment'},orderBy:{version:'asc'}});
  assert.equal(versions.length,2);assert.equal(versions[0].status,'draft');assert.equal(versions[1].status,'ready');
  const result=await db.researchExperimentResultV3.findFirstOrThrow({where:{runId:'v07-ui-experiment-run'}});
  assert.equal(result.appliedRevision,2);assert.equal(result.kind,'self_report');
  const data=JSON.parse(result.data);assert.equal(data.paymentVerified,false);assert.equal(data.independentlyVerified,false);assert.equal(data.directObservationConfirmed,false);
  const second=await db.validationRun.findUniqueOrThrow({where:{id:'v07-ui-experiment-run'}});
  assert.equal(JSON.parse(second.researchState).revision,2);
  assert.equal(await db.researchSnapshot.count({where:{id:'result-ui-snapshot-r1'}}),1);
  const record={checkedAt:new Date().toISOString(),environment:'isolated SQLite + localhost production browser, synthetic fixtures only',database:path.relative(process.cwd(),database),reviewer:'Codex browser actions and engineering assertions; not human or market-effectiveness acceptance',passed:['correction draft applied to r2','r1 original evidence snapshot unchanged','r2 evidence excluded','experiment draft v1 and confirmed v2 both retained','self-report result creates r2','self-report not upgraded to independently verified, first-hand or paid evidence','experiment r1 snapshot retained'],browserObserved:['two actual tabs: stale r1 experiment write refused after r2 created','pause persisted after refresh','historical r1 report readable'],notAccepted:['real model reassessment after correction/result (provider balance unavailable)','platform manual login/expiry/relogin','real market validity of synthetic fixtures']};
  const out=path.resolve('docs/research-validation-v07/ui.json');mkdirSync(path.dirname(out),{recursive:true});writeFileSync(out,JSON.stringify(record,null,2)+'\n');console.log(JSON.stringify(record,null,2));
} finally {await db.$disconnect();}
