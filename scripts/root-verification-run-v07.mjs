/** Reusable offline verification child; no model/source credentials or live DB.
 * Reuses the established root environment guard, not a research executor. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rootVerificationEnvironment } from './root-verification-environment-v07.mjs';
import { treeDigest } from './current-agent-acceptance-v07.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const [mode,...files]=process.argv.slice(2);
const uiMode=['ui-prepare','ui-serve','ui-inspect','ui-seed-usage'].includes(mode);
const configuredTests=mode==='test-config';
assert(['test','test-config','typecheck','lint','build','ui-prepare','ui-serve','ui-inspect','ui-seed-usage'].includes(mode),'OFFLINE_VERIFICATION_MODE');
assert(uiMode?files.length===1&&/^ui-\d{8}-r\d+$/.test(files[0]):configuredTests?files.length>=1:mode==='test'||files.length===0,'OFFLINE_VERIFICATION_FILES');
if(configuredTests)assert(/^scripts\/[\w.-]+\.config\.(ts|mts)$/.test(files[0]),'OFFLINE_TEST_CONFIG_PATH');
const testFiles=configuredTests?files.slice(1):files;
assert(uiMode||testFiles.every(f=>/^(src|scripts)\/[\w/.-]+\.test\.(ts|mts)$/.test(f)&&!f.split('/').includes('..')),'OFFLINE_TEST_PATH');
const parent=path.join(root,'prisma/backups/verification');
await mkdir(parent,{recursive:true});
const output=await mkdtemp(path.join(parent,'efficiency-recovery-'+mode+'-'));
const sandbox=path.join(output,'environment');await mkdir(sandbox);
for(const folder of ['home','appdata','localappdata','tmp','npm-cache'])await mkdir(path.join(sandbox,folder));
for(const name of ['empty.npmrc','empty-global.npmrc'])await writeFile(path.join(sandbox,name),'',{flag:'wx'});
const {env,diagnostic,inventory}=rootVerificationEnvironment({root,sandbox,phase:mode==='build'?'build':'checks',nodeEnv:['build','ui-serve'].includes(mode)?'production':'test'});
const pins=async()=>({sourceSha256:await treeDigest(root),scriptsSha256:await treeDigest(root,'scripts'),...Object.fromEntries(await Promise.all(['package.json','package-lock.json'].map(async f=>[f,createHash('sha256').update(await readFile(path.join(root,f))).digest('hex')])))});
const before=await pins();
const args=uiMode?[path.join(root,'scripts/ui-control-acceptance-v07.mjs'),mode.slice(3),files[0]]
  :mode==='test'||configuredTests?[path.join(root,'node_modules/vitest/vitest.mjs'),'run','--config',path.join(root,configuredTests?files[0]:'scripts/root-offline-regression-v07.config.ts'),'--maxWorkers=2','--testTimeout=30000','--reporter=json','--outputFile='+path.join(output,'tests.json'),...testFiles]
  :mode==='typecheck'?[path.join(root,'node_modules/typescript/bin/tsc'),'--noEmit','--incremental','false']
  :mode==='lint'?[path.join(root,'node_modules/eslint/bin/eslint.js'),'src']
  :[path.join(root,'node_modules/next/dist/bin/next'),'build','--no-lint'];
await writeFile(path.join(output,'input.json'),JSON.stringify({mode,files,before,diagnostic,inventory,startedAt:new Date().toISOString()},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({mode,output,status:'starting_offline_verification'}));
const log=createWriteStream(path.join(output,'output.log'),{flags:'wx'});
const startedAt=new Date().toISOString();
const result=await new Promise(resolve=>{
  const child=spawn(process.execPath,args,{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  if(mode==='ui-serve'){
    // Only our own supervisor is signalled; it forwards shutdown to its Next
    // child. No process-name search or unrelated application is terminated.
    const stop=()=>{if(child.exitCode===null)child.kill('SIGTERM');};
    process.once('SIGINT',stop);process.once('SIGTERM',stop);
  }
  child.stdout.pipe(log,{end:false});child.stderr.pipe(log,{end:false});
  let spawnError;child.on('error',e=>{spawnError=e.code||'SPAWN_ERROR';});
  child.on('close',(exitCode,signal)=>resolve({exitCode,signal,pid:child.pid||null,...(spawnError?{spawnError}:{})}));
});
await new Promise(resolve=>log.end(resolve));
const after=await pins();
const receipt={mode,files,startedAt,finishedAt:new Date().toISOString(),...result,before,after,sourceStable:JSON.stringify(before)===JSON.stringify(after),publicNetworkPolicy:mode==='build'?'google-font-assets-only':'denied',actualResearchAcceptance:false};
await writeFile(path.join(output,'process-result.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({output,...receipt}));
process.exitCode=result.exitCode===0&&receipt.sourceStable?0:1;
