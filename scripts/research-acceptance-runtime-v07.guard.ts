/** Entry/exit integrity only. Does not intercept formal research behavior. */
import {beforeAll,afterAll} from 'vitest';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {claimExecutionWorker,verifyExecutionBoundary,finalizeExecutionIntegrity} from './research-acceptance-runtime-adapter-v07.mjs';
beforeAll(async()=>{await claimExecutionWorker();await verifyExecutionBoundary();},2_147_000_000);
afterAll(async()=>{
  const checked=await finalizeExecutionIntegrity();
  const caseId=process.env.N2C_CURRENT_CASE!,execution=process.env.N2C_CURRENT_EXECUTION!;
  if(!checked.manifest.arms.some((a:{caseId:string})=>a.caseId===caseId)||!/^\w[\w-]*$/.test(execution))throw Error('RUNTIME_FINAL_RECEIPT_SCOPE');
  await writeFile(path.join(checked.folder,caseId+'-engine3',execution,'runtime-integrity.final.json'),JSON.stringify({kind:'versioned_acceptance_runtime_integrity_v1',checkedAt:new Date().toISOString(),manifestSha256:checked.manifestSha256,sourceSha256:checked.manifest.sourceSha256,dependencyFilesSha256:checked.manifest.dependencies.filesSha256,fullFinalInspection:true,qualityAcceptance:false},null,2)+'\n',{flag:'wx'});
},2_147_000_000);
